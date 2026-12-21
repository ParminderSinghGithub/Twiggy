import {
  pgTable,
  text,
  integer,
  doublePrecision,
  boolean,
  jsonb,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  name: text('name').notNull(),
  city: text('city').notNull(),
  address: text('address').notNull(),
  lat: doublePrecision('lat').notNull(),
  lng: doublePrecision('lng').notNull(),
  diet: text('diet').notNull().default('veg'),
  allergens: jsonb('allergens').$type<string[]>().notNull().default([]),
  defaultBudget: integer('default_budget').notNull().default(500),
  isEvalUser: boolean('is_eval_user').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const restaurants = pgTable('restaurants', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  city: text('city').notNull(),
  cuisine: text('cuisine').notNull(),
  description: text('description').notNull(),
  lat: doublePrecision('lat').notNull(),
  lng: doublePrecision('lng').notNull(),
  rating: doublePrecision('rating').notNull(),
  openHours: text('open_hours').notNull(),
  isOpen: boolean('is_open').notNull(),
  priceBand: integer('price_band').notNull(),
});

export const dishes = pgTable('dishes', {
  id: text('id').primaryKey(),
  restaurantId: text('restaurant_id')
    .notNull()
    .references(() => restaurants.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  vegType: text('veg_type').notNull(),
  jainFriendly: boolean('jain_friendly').notNull(),
  spiceLevel: integer('spice_level').notNull(),
  allergens: jsonb('allergens').$type<string[]>().notNull().default([]),
  price: integer('price').notNull(),
  prepMinutes: integer('prep_minutes').notNull(),
  rating: doublePrecision('rating').notNull(),
});

export const cartItems = pgTable('cart_items', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  restaurantId: text('restaurant_id')
    .notNull()
    .references(() => restaurants.id),
  dishId: text('dish_id')
    .notNull()
    .references(() => dishes.id),
  quantity: integer('quantity').notNull(),
  unitPrice: integer('unit_price').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const orderConfirmations = pgTable('order_confirmations', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  restaurantId: text('restaurant_id').notNull(),
  cartHash: text('cart_hash').notNull(),
  totalAmount: integer('total_amount').notNull(),
  requiresHighValueAck: boolean('requires_high_value_ack').notNull().default(false),
  expiresAt: timestamp('expires_at').notNull(),
  usedAt: timestamp('used_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const orders = pgTable('orders', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  restaurantId: text('restaurant_id')
    .notNull()
    .references(() => restaurants.id),
  status: text('status').notNull().default('PLACED'),
  totalAmount: integer('total_amount').notNull(),
  deliveryAddress: text('delivery_address').notNull(),
  etaMinutes: integer('eta_minutes').notNull(),
  items: jsonb('items')
    .$type<Array<{ dishId: string; name: string; quantity: number; unitPrice: number }>>()
    .notNull(),
  statusHistory: jsonb('status_history')
    .$type<Array<{ status: string; timestamp: string }>>()
    .notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});
