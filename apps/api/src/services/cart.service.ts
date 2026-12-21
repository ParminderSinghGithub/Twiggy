import crypto from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import {
  calculateTravelMinutes,
  findAllergenConflicts,
  HIGH_VALUE_THRESHOLD_INR,
  isDietCompatible,
  type VegType,
} from '@twiggy/shared';
import { schema, type DbInstance } from '../db/index.js';
import type { UserProfile } from './auth.service.js';

export class GuardrailError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'GuardrailError';
  }
}

export async function viewCart(db: DbInstance, user: UserProfile) {
  const rows = await db
    .select({
      cartItem: schema.cartItems,
      dish: schema.dishes,
      restaurant: schema.restaurants,
    })
    .from(schema.cartItems)
    .innerJoin(schema.dishes, eq(schema.cartItems.dishId, schema.dishes.id))
    .innerJoin(schema.restaurants, eq(schema.cartItems.restaurantId, schema.restaurants.id))
    .where(eq(schema.cartItems.userId, user.id));

  if (rows.length === 0) {
    return {
      restaurant: null,
      items: [],
      itemCount: 0,
      totalAmount: 0,
      etaMinutes: 0,
      exceedsBudget: false,
      userBudget: user.defaultBudget,
      requiresHighValueConfirmation: false,
    };
  }

  const rest = rows[0].restaurant;
  const travelMins = calculateTravelMinutes(rest.lat, rest.lng, user.lat, user.lng);
  const maxPrep = Math.max(...rows.map((r) => r.dish.prepMinutes));
  const totalAmount = rows.reduce((sum, r) => sum + r.cartItem.quantity * r.cartItem.unitPrice, 0);
  const itemCount = rows.reduce((sum, r) => sum + r.cartItem.quantity, 0);

  return {
    restaurant: {
      id: rest.id,
      name: rest.name,
      city: rest.city,
      isOpen: rest.isOpen,
    },
    items: rows.map((r) => ({
      id: r.cartItem.id,
      dishId: r.dish.id,
      name: r.dish.name,
      quantity: r.cartItem.quantity,
      unitPrice: r.cartItem.unitPrice,
      lineTotal: r.cartItem.quantity * r.cartItem.unitPrice,
      vegType: r.dish.vegType,
      spiceLevel: r.dish.spiceLevel,
      allergens: r.dish.allergens,
    })),
    itemCount,
    totalAmount,
    etaMinutes: maxPrep + travelMins,
    exceedsBudget: totalAmount > user.defaultBudget,
    userBudget: user.defaultBudget,
    requiresHighValueConfirmation: totalAmount > HIGH_VALUE_THRESHOLD_INR,
  };
}

export async function addToCart(
  db: DbInstance,
  user: UserProfile,
  dishId: string,
  quantity = 1,
  replaceCartOnDifferentRestaurant = true
) {
  const [dish] = await db
    .select()
    .from(schema.dishes)
    .where(eq(schema.dishes.id, dishId))
    .limit(1);

  if (!dish) {
    throw new GuardrailError('DISH_NOT_FOUND', `Dish ${dishId} does not exist.`);
  }

  const [restaurant] = await db
    .select()
    .from(schema.restaurants)
    .where(eq(schema.restaurants.id, dish.restaurantId))
    .limit(1);

  if (!restaurant) {
    throw new GuardrailError('RESTAURANT_NOT_FOUND', `Restaurant ${dish.restaurantId} not found.`);
  }

  // Guardrail 1: Closed restaurant check
  if (!restaurant.isOpen) {
    throw new GuardrailError(
      'RESTAURANT_CLOSED',
      `${restaurant.name} (${restaurant.id}) is currently closed and cannot accept orders.`,
      { restaurantId: restaurant.id, restaurantName: restaurant.name }
    );
  }

  // Guardrail 2: Diet compatibility check
  if (!isDietCompatible(user.diet, dish.vegType as VegType, dish.jainFriendly)) {
    throw new GuardrailError(
      'DIET_CONFLICT',
      `Cannot add "${dish.name}" (${dish.vegType}${dish.jainFriendly ? ', jain' : ''}) because your profile diet is "${user.diet}".`,
      { dishId: dish.id, dishVegType: dish.vegType, userDiet: user.diet }
    );
  }

  // Guardrail 3: Allergen check
  const conflicts = findAllergenConflicts(user.allergens, dish.allergens);
  if (conflicts.length > 0) {
    throw new GuardrailError(
      'ALLERGEN_CONFLICT',
      `Cannot add "${dish.name}" because it contains allergen(s): ${conflicts.join(', ')}.`,
      { dishId: dish.id, conflicts }
    );
  }

  // Handle quantity <= 0 as removal
  if (quantity <= 0) {
    await db
      .delete(schema.cartItems)
      .where(and(eq(schema.cartItems.userId, user.id), eq(schema.cartItems.dishId, dish.id)));
    return viewCart(db, user);
  }

  // Check existing cart items for different restaurant
  const existingItems = await db
    .select()
    .from(schema.cartItems)
    .where(eq(schema.cartItems.userId, user.id));

  if (existingItems.length > 0 && existingItems[0].restaurantId !== restaurant.id) {
    if (!replaceCartOnDifferentRestaurant) {
      throw new GuardrailError(
        'DIFFERENT_RESTAURANT',
        'Your cart already contains items from another restaurant.'
      );
    }
    await db.delete(schema.cartItems).where(eq(schema.cartItems.userId, user.id));
  }

  const existingDishItem = existingItems.find((i) => i.dishId === dish.id);
  if (existingDishItem && existingItems[0]?.restaurantId === restaurant.id) {
    await db
      .update(schema.cartItems)
      .set({ quantity: existingDishItem.quantity + quantity })
      .where(eq(schema.cartItems.id, existingDishItem.id));
  } else {
    await db.insert(schema.cartItems).values({
      id: `ci_${crypto.randomUUID()}`,
      userId: user.id,
      restaurantId: restaurant.id,
      dishId: dish.id,
      quantity,
      unitPrice: dish.price,
    });
  }

  return viewCart(db, user);
}

export async function setCartItemQuantity(
  db: DbInstance,
  user: UserProfile,
  dishId: string,
  quantity: number
) {
  if (quantity <= 0) {
    await db
      .delete(schema.cartItems)
      .where(and(eq(schema.cartItems.userId, user.id), eq(schema.cartItems.dishId, dishId)));
    return viewCart(db, user);
  }

  const [existing] = await db
    .select()
    .from(schema.cartItems)
    .where(and(eq(schema.cartItems.userId, user.id), eq(schema.cartItems.dishId, dishId)))
    .limit(1);

  if (!existing) {
    return addToCart(db, user, dishId, quantity);
  }

  await db
    .update(schema.cartItems)
    .set({ quantity })
    .where(eq(schema.cartItems.id, existing.id));

  return viewCart(db, user);
}

export async function clearCart(db: DbInstance, userId: string) {
  await db.delete(schema.cartItems).where(eq(schema.cartItems.userId, userId));
}
