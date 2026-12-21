import { eq, inArray } from 'drizzle-orm';
import { schema, type DbInstance } from '../db/index.js';
import { orderEvents } from './order.service.js';

const LIFECYCLE = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const;

export async function advanceActiveOrders(db: DbInstance): Promise<number> {
  const active = await db
    .select()
    .from(schema.orders)
    .where(inArray(schema.orders.status, ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY']));

  let advancedCount = 0;
  const now = new Date();

  for (const order of active) {
    const idx = LIFECYCLE.indexOf(order.status as (typeof LIFECYCLE)[number]);
    if (idx === -1 || idx >= LIFECYCLE.length - 1) continue;

    const nextStatus = LIFECYCLE[idx + 1];
    const nextHistory = [
      ...order.statusHistory,
      { status: nextStatus, timestamp: now.toISOString() },
    ];

    const [updated] = await db
      .update(schema.orders)
      .set({
        status: nextStatus,
        statusHistory: nextHistory,
        updatedAt: now,
      })
      .where(eq(schema.orders.id, order.id))
      .returning();

    orderEvents.emit(`user:${order.userId}`, {
      type: 'ORDER_UPDATE',
      order: {
        orderId: updated.id,
        restaurantId: updated.restaurantId,
        status: updated.status,
        totalAmount: updated.totalAmount,
        etaMinutes: updated.etaMinutes,
        items: updated.items,
        statusHistory: updated.statusHistory,
        updatedAt: updated.updatedAt.toISOString(),
      },
    });
    advancedCount++;
  }

  return advancedCount;
}

export function startOrderSimulator(db: DbInstance, intervalMs = 8000): NodeJS.Timeout {
  return setInterval(() => {
    advanceActiveOrders(db).catch((err) => {
      console.error('[Simulator] Error advancing orders:', err);
    });
  }, intervalMs);
}
