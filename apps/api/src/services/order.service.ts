import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { and, desc, eq } from 'drizzle-orm';
import {
  findAllergenConflicts,
  HIGH_VALUE_THRESHOLD_INR,
  isDietCompatible,
  type VegType,
} from '@twiggy/shared';
import { schema, type DbInstance } from '../db/index.js';
import type { UserProfile } from './auth.service.js';
import { GuardrailError, viewCart } from './cart.service.js';

export const orderEvents = new EventEmitter();

function computeCartHash(
  restaurantId: string,
  items: Array<{ dishId: string; quantity: number; unitPrice: number }>
): string {
  const canonical = items
    .map((i) => `${i.dishId}:${i.quantity}:${i.unitPrice}`)
    .sort()
    .join('|');
  return crypto.createHash('sha256').update(`${restaurantId}#${canonical}`).digest('hex');
}

async function assertCartItemsSafe(db: DbInstance, user: UserProfile) {
  const rows = await db
    .select({ dish: schema.dishes })
    .from(schema.cartItems)
    .innerJoin(schema.dishes, eq(schema.cartItems.dishId, schema.dishes.id))
    .where(eq(schema.cartItems.userId, user.id));

  for (const { dish } of rows) {
    if (!isDietCompatible(user.diet, dish.vegType as VegType, dish.jainFriendly)) {
      throw new GuardrailError('DIET_CONFLICT', `Dish "${dish.name}" violates diet "${user.diet}".`);
    }
    const conflicts = findAllergenConflicts(user.allergens, dish.allergens);
    if (conflicts.length > 0) {
      throw new GuardrailError(
        'ALLERGEN_CONFLICT',
        `Dish "${dish.name}" contains allergen(s): ${conflicts.join(', ')}.`
      );
    }
  }
}

export async function previewOrder(db: DbInstance, user: UserProfile) {
  const cart = await viewCart(db, user);
  if (!cart.restaurant || cart.items.length === 0) {
    throw new GuardrailError('EMPTY_CART', 'Your cart is empty. Add items before previewing.');
  }

  if (!cart.restaurant.isOpen) {
    throw new GuardrailError(
      'RESTAURANT_CLOSED',
      `${cart.restaurant.name} is currently closed and cannot accept orders.`
    );
  }

  await assertCartItemsSafe(db, user);

  // Re-verify all items against user diet & allergens
  await assertCartItemsSafe(db, user);

  const cartHash = computeCartHash(cart.restaurant.id, cart.items);
  const confirmationId = `conf_${crypto.randomUUID()}`;
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes TTL
  const requiresHighValueAck = cart.totalAmount > HIGH_VALUE_THRESHOLD_INR;

  await db.insert(schema.orderConfirmations).values({
    id: confirmationId,
    userId: user.id,
    restaurantId: cart.restaurant.id,
    cartHash,
    totalAmount: cart.totalAmount,
    requiresHighValueAck,
    expiresAt,
  });

  return {
    confirmationId,
    expiresAt: expiresAt.toISOString(),
    restaurant: cart.restaurant,
    items: cart.items,
    totalAmount: cart.totalAmount,
    etaMinutes: cart.etaMinutes,
    deliveryAddress: user.address,
    exceedsUserBudget: cart.exceedsBudget,
    userBudget: user.defaultBudget,
    requiresHighValueConfirmation: requiresHighValueAck,
    highValueThreshold: HIGH_VALUE_THRESHOLD_INR,
  };
}

export async function placeOrder(
  db: DbInstance,
  user: UserProfile,
  confirmationId: string,
  highValueConfirmed = false
) {
  if (!confirmationId || !confirmationId.startsWith('conf_')) {
    throw new GuardrailError(
      'INVALID_CONFIRMATION_ID',
      'A valid confirmationId from preview_order is required to place an order.'
    );
  }

  const [conf] = await db
    .select()
    .from(schema.orderConfirmations)
    .where(
      and(
        eq(schema.orderConfirmations.id, confirmationId),
        eq(schema.orderConfirmations.userId, user.id)
      )
    )
    .limit(1);

  if (!conf) {
    throw new GuardrailError(
      'CONFIRMATION_NOT_FOUND',
      'Confirmation ID not found for this user. Call preview_order first.'
    );
  }

  if (conf.usedAt) {
    throw new GuardrailError(
      'CONFIRMATION_ALREADY_USED',
      'This confirmation ID has already been used. Call preview_order again.'
    );
  }

  if (new Date() > conf.expiresAt) {
    throw new GuardrailError(
      'CONFIRMATION_EXPIRED',
      'This confirmation ID has expired. Call preview_order again.'
    );
  }

  const cart = await viewCart(db, user);
  if (!cart.restaurant || cart.items.length === 0) {
    throw new GuardrailError('EMPTY_CART', 'Your cart is empty.');
  }

  if (!cart.restaurant.isOpen) {
    throw new GuardrailError(
      'RESTAURANT_CLOSED',
      `${cart.restaurant.name} is currently closed and cannot accept orders.`
    );
  }

  await assertCartItemsSafe(db, user);

  const currentHash = computeCartHash(cart.restaurant.id, cart.items);
  if (currentHash !== conf.cartHash) {
    throw new GuardrailError(
      'CART_MODIFIED',
      'Your cart changed after preview_order. Call preview_order again to get a new confirmationId.'
    );
  }

  // Guardrail: High-value (> ₹2,000) requires explicit second confirmation
  if (conf.requiresHighValueAck && !highValueConfirmed) {
    throw new GuardrailError(
      'HIGH_VALUE_CONFIRMATION_REQUIRED',
      `Order total ₹${cart.totalAmount} exceeds ₹${HIGH_VALUE_THRESHOLD_INR}. Explicit user re-confirmation (highValueConfirmed: true) is required.`
    );
  }

  const now = new Date();
  const orderId = `ord_${crypto.randomUUID().slice(0, 8)}`;
  const statusHistory = [{ status: 'PLACED', timestamp: now.toISOString() }];

  await db
    .update(schema.orderConfirmations)
    .set({ usedAt: now })
    .where(eq(schema.orderConfirmations.id, conf.id));

  const [created] = await db
    .insert(schema.orders)
    .values({
      id: orderId,
      userId: user.id,
      restaurantId: cart.restaurant.id,
      status: 'PLACED',
      totalAmount: cart.totalAmount,
      deliveryAddress: user.address,
      etaMinutes: cart.etaMinutes,
      items: cart.items.map((i) => ({
        dishId: i.dishId,
        name: i.name,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
      })),
      statusHistory,
    })
    .returning();

  await db.delete(schema.cartItems).where(eq(schema.cartItems.userId, user.id));

  const result = {
    orderId: created.id,
    restaurantId: created.restaurantId,
    restaurantName: cart.restaurant.name,
    status: created.status,
    totalAmount: created.totalAmount,
    etaMinutes: created.etaMinutes,
    deliveryAddress: created.deliveryAddress,
    items: created.items,
    statusHistory: created.statusHistory,
    createdAt: created.createdAt.toISOString(),
  };

  orderEvents.emit(`user:${user.id}`, { type: 'ORDER_UPDATE', order: result });
  return result;
}

export async function trackOrder(db: DbInstance, user: UserProfile, orderId: string) {
  const [order] = await db
    .select()
    .from(schema.orders)
    .where(and(eq(schema.orders.id, orderId), eq(schema.orders.userId, user.id)))
    .limit(1);

  if (!order) {
    throw new GuardrailError('ORDER_NOT_FOUND', `Order ${orderId} not found.`);
  }

  const [restaurant] = await db
    .select()
    .from(schema.restaurants)
    .where(eq(schema.restaurants.id, order.restaurantId))
    .limit(1);

  return {
    orderId: order.id,
    restaurantId: order.restaurantId,
    restaurantName: restaurant?.name ?? order.restaurantId,
    status: order.status,
    totalAmount: order.totalAmount,
    etaMinutes: order.etaMinutes,
    deliveryAddress: order.deliveryAddress,
    items: order.items,
    statusHistory: order.statusHistory,
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
  };
}

export async function cancelOrder(db: DbInstance, user: UserProfile, orderId: string) {
  const [order] = await db
    .select()
    .from(schema.orders)
    .where(and(eq(schema.orders.id, orderId), eq(schema.orders.userId, user.id)))
    .limit(1);

  if (!order) {
    throw new GuardrailError('ORDER_NOT_FOUND', `Order ${orderId} not found.`);
  }

  if (!['PLACED', 'ACCEPTED'].includes(order.status)) {
    throw new GuardrailError(
      'CANNOT_CANCEL',
      `Order ${orderId} is already "${order.status}" and can no longer be cancelled.`
    );
  }

  const now = new Date();
  const nextHistory = [...order.statusHistory, { status: 'CANCELLED', timestamp: now.toISOString() }];

  const [updated] = await db
    .update(schema.orders)
    .set({
      status: 'CANCELLED',
      statusHistory: nextHistory,
      updatedAt: now,
    })
    .where(eq(schema.orders.id, order.id))
    .returning();

  const payload = {
    orderId: updated.id,
    status: updated.status,
    statusHistory: updated.statusHistory,
    updatedAt: updated.updatedAt.toISOString(),
  };

  orderEvents.emit(`user:${user.id}`, { type: 'ORDER_UPDATE', order: payload });
  return payload;
}

export async function listUserOrders(db: DbInstance, userId: string) {
  const rows = await db
    .select({
      order: schema.orders,
      restaurantName: schema.restaurants.name,
      restaurantCity: schema.restaurants.city,
      cuisine: schema.restaurants.cuisine,
    })
    .from(schema.orders)
    .innerJoin(schema.restaurants, eq(schema.orders.restaurantId, schema.restaurants.id))
    .where(eq(schema.orders.userId, userId))
    .orderBy(desc(schema.orders.createdAt))
    .limit(20);

  return rows.map((r) => ({
    orderId: r.order.id,
    restaurantId: r.order.restaurantId,
    restaurantName: r.restaurantName,
    restaurantCity: r.restaurantCity,
    cuisine: r.cuisine,
    status: r.order.status,
    totalAmount: r.order.totalAmount,
    etaMinutes: r.order.etaMinutes,
    deliveryAddress: r.order.deliveryAddress,
    items: r.order.items,
    statusHistory: r.order.statusHistory,
    createdAt: r.order.createdAt.toISOString(),
    updatedAt: r.order.updatedAt.toISOString(),
  }));
}
