import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { count } from 'drizzle-orm';
import { CITY_CENTROIDS } from '@twiggy/shared';
import { getDb, closeDb, schema, type DbInstance } from './index.js';

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

function resolveDatasetDir(): string {
  const candidates = [
    path.resolve(process.cwd(), 'data/twiggy_genie_v1'),
    path.resolve(process.cwd(), '../../data/twiggy_genie_v1'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'restaurants.json'))) {
      return dir;
    }
  }
  throw new Error('Could not locate data/twiggy_genie_v1/restaurants.json');
}

async function ensureDemoUser(db: DbInstance) {
  const demoCentroid = CITY_CENTROIDS.Bengaluru;
  const passwordHash = await bcrypt.hash('password123', 10);
  await db
    .insert(schema.users)
    .values({
      id: 'user_demo',
      email: 'demo@twiggy.in',
      passwordHash,
      name: 'Aarav Demo',
      city: 'Bengaluru',
      address: '100 Feet Road, Indiranagar, Bengaluru',
      lat: demoCentroid.lat,
      lng: demoCentroid.lng,
      diet: 'veg',
      allergens: ['peanut'],
      defaultBudget: 500,
      isEvalUser: false,
    })
    .onConflictDoNothing();
}

export async function seedDatabase(db: DbInstance, force = false): Promise<{ restaurants: number; dishes: number }> {
  await ensureDemoUser(db);
  const [{ value: existingCount }] = await db.select({ value: count() }).from(schema.restaurants);
  if (existingCount >= 120 && !force) {
    return { restaurants: existingCount, dishes: 3000 };
  }

  const datasetDir = resolveDatasetDir();
  const rawRestaurants: RawRestaurant[] = JSON.parse(
    fs.readFileSync(path.join(datasetDir, 'restaurants.json'), 'utf8')
  );
  const rawDishes: RawDish[] = JSON.parse(
    fs.readFileSync(path.join(datasetDir, 'dishes.json'), 'utf8')
  );

  if (force) {
    await db.delete(schema.cartItems);
    await db.delete(schema.orderConfirmations);
    await db.delete(schema.orders);
    await db.delete(schema.dishes);
    await db.delete(schema.restaurants);
  }

  // Insert restaurants in batches
  const restRows = rawRestaurants.map((r) => ({
    id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    description: r.description,
    lat: r.lat,
    lng: r.lng,
    rating: r.rating,
    openHours: r.open_hours,
    isOpen: r.is_open,
    priceBand: r.price_band,
  }));

  await db.insert(schema.restaurants).values(restRows).onConflictDoNothing();

  // Insert dishes in chunks of 250
  const chunkSize = 250;
  for (let i = 0; i < rawDishes.length; i += chunkSize) {
    const chunk = rawDishes.slice(i, i + chunkSize).map((d) => ({
      id: d.id,
      restaurantId: d.restaurant_id,
      name: d.name,
      vegType: d.veg_type,
      jainFriendly: d.jain_friendly,
      spiceLevel: d.spice_level,
      allergens: d.allergens,
      price: d.price,
      prepMinutes: d.prep_minutes,
      rating: d.rating,
    }));
    await db.insert(schema.dishes).values(chunk).onConflictDoNothing();
  }

  return { restaurants: restRows.length, dishes: rawDishes.length };
}

// Run directly via `tsx src/db/seed.ts`
const isMain = process.argv[1]?.endsWith('seed.ts') || process.argv[1]?.endsWith('seed.js');
if (isMain) {
  (async () => {
    const db = await getDb();
    const res = await seedDatabase(db, process.argv.includes('--force'));
    console.log(`Seeded ${res.restaurants} restaurants and ${res.dishes} dishes.`);
    await closeDb();
  })().catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  });
}
