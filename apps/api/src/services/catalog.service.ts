import { eq } from 'drizzle-orm';
import {
  calculateTravelMinutes,
  findAllergenConflicts,
  isDietCompatible,
  sanitizeUntrustedText,
  type VegType,
} from '@twiggy/shared';
import { schema, type DbInstance } from '../db/index.js';
import type { UserProfile } from './auth.service.js';

export interface SearchRestaurantsFilters {
  city?: string;
  cuisine?: string;
  query?: string;
  maxPrice?: number;
  minRating?: number;
  maxEtaMinutes?: number;
  openOnly?: boolean;
  vegOnly?: boolean;
  limit?: number;
}

export async function searchRestaurants(
  db: DbInstance,
  user: UserProfile,
  filters: SearchRestaurantsFilters = {}
) {
  const targetCity = filters.city ?? user.city;
  const allRestaurants = await db.select().from(schema.restaurants);
  const allDishes = await db.select().from(schema.dishes);

  const dishesByRest = new Map<string, Array<typeof schema.dishes.$inferSelect>>();
  for (const d of allDishes) {
    const list = dishesByRest.get(d.restaurantId) ?? [];
    list.push(d);
    dishesByRest.set(d.restaurantId, list);
  }

  const queryLower = filters.query?.trim().toLowerCase();
  const cuisineLower = filters.cuisine?.trim().toLowerCase();

  const results = [];

  for (const r of allRestaurants) {
    if (targetCity && r.city.toLowerCase() !== targetCity.toLowerCase()) continue;
    if (filters.openOnly !== false && !r.isOpen) continue;
    if (cuisineLower && !r.cuisine.toLowerCase().includes(cuisineLower)) continue;
    if (filters.minRating !== undefined && r.rating < filters.minRating) continue;

    const restDishes = dishesByRest.get(r.id) ?? [];
    const travelMins = calculateTravelMinutes(r.lat, r.lng, user.lat, user.lng);

    // Filter dishes that match user's diet & allergen safety + optional search filters
    const matchingSafeDishes = restDishes.filter((d) => {
      if (!isDietCompatible(user.diet, d.vegType as VegType, d.jainFriendly)) return false;
      if (findAllergenConflicts(user.allergens, d.allergens).length > 0) return false;
      if (filters.vegOnly && d.vegType !== 'veg') return false;
      if (filters.maxPrice !== undefined && d.price > filters.maxPrice) return false;
      if (filters.maxEtaMinutes !== undefined && d.prepMinutes + travelMins > filters.maxEtaMinutes) {
        return false;
      }
      if (queryLower) {
        const restMatch =
          r.name.toLowerCase().includes(queryLower) ||
          r.cuisine.toLowerCase().includes(queryLower);
        const dishMatch = d.name.toLowerCase().includes(queryLower);
        if (!restMatch && !dishMatch) return false;
      }
      return true;
    });

    if (matchingSafeDishes.length === 0) continue;

    const minPrep = Math.min(...matchingSafeDishes.map((d) => d.prepMinutes));
    const minPrice = Math.min(...matchingSafeDishes.map((d) => d.price));
    const estimatedEtaMinutes = minPrep + travelMins;

    results.push({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      description: sanitizeUntrustedText(r.description),
      rating: r.rating,
      openHours: r.openHours,
      isOpen: r.isOpen,
      priceBand: r.priceBand,
      travelMinutes: travelMins,
      estimatedEtaMinutes,
      startingPrice: minPrice,
      matchingDishCount: matchingSafeDishes.length,
      sampleDishes: matchingSafeDishes.slice(0, 3).map((d) => ({
        id: d.id,
        name: d.name,
        price: d.price,
        vegType: d.vegType,
        spiceLevel: d.spiceLevel,
        etaMinutes: d.prepMinutes + travelMins,
      })),
    });
  }

  results.sort((a, b) => b.rating - a.rating || a.estimatedEtaMinutes - b.estimatedEtaMinutes);
  const limit = filters.limit ?? 10;
  return results.slice(0, limit);
}

export interface GetMenuFilters {
  query?: string;
  maxPrice?: number;
  minSpice?: number;
  maxSpice?: number;
  safeOnly?: boolean;
}

export async function getMenu(
  db: DbInstance,
  user: UserProfile,
  restaurantId: string,
  filters: GetMenuFilters = {}
) {
  const [restaurant] = await db
    .select()
    .from(schema.restaurants)
    .where(eq(schema.restaurants.id, restaurantId))
    .limit(1);

  if (!restaurant) {
    throw new Error('RESTAURANT_NOT_FOUND');
  }

  const restDishes = await db
    .select()
    .from(schema.dishes)
    .where(eq(schema.dishes.restaurantId, restaurantId));

  const travelMinutes = calculateTravelMinutes(restaurant.lat, restaurant.lng, user.lat, user.lng);
  const queryLower = filters.query?.trim().toLowerCase();

  const dishes = restDishes
    .map((d) => {
      const dietCompatible = isDietCompatible(user.diet, d.vegType as VegType, d.jainFriendly);
      const allergenConflicts = findAllergenConflicts(user.allergens, d.allergens);
      return {
        id: d.id,
        restaurantId: d.restaurantId,
        name: d.name,
        vegType: d.vegType,
        jainFriendly: d.jainFriendly,
        spiceLevel: d.spiceLevel,
        allergens: d.allergens,
        price: d.price,
        prepMinutes: d.prepMinutes,
        estimatedEtaMinutes: d.prepMinutes + travelMinutes,
        rating: d.rating,
        dietCompatible,
        allergenConflicts,
        safeForUser: dietCompatible && allergenConflicts.length === 0,
      };
    })
    .filter((d) => {
      if (filters.safeOnly && !d.safeForUser) return false;
      if (filters.maxPrice !== undefined && d.price > filters.maxPrice) return false;
      if (filters.minSpice !== undefined && d.spiceLevel < filters.minSpice) return false;
      if (filters.maxSpice !== undefined && d.spiceLevel > filters.maxSpice) return false;
      if (queryLower && !d.name.toLowerCase().includes(queryLower)) return false;
      return true;
    });

  return {
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      description: sanitizeUntrustedText(restaurant.description),
      rating: restaurant.rating,
      openHours: restaurant.openHours,
      isOpen: restaurant.isOpen,
      priceBand: restaurant.priceBand,
      travelMinutes,
    },
    dishes,
  };
}
