import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { getDb, closeDb, schema, type DbInstance } from '../src/db/index.js';
import { seedDatabase } from '../src/db/seed.js';
import { createApp } from '../src/app.js';
import { advanceActiveOrders } from '../src/services/simulator.service.js';
import type { Express } from 'express';

describe('Twiggy Commerce API, Guardrails & MCP Server', () => {
  let db: DbInstance;
  let app: Express;

  beforeAll(async () => {
    process.env.PGLITE_DATA_DIR = 'memory://';
    db = await getDb();
    await seedDatabase(db, true);
    app = createApp(db);
  });

  afterAll(async () => {
    await closeDb();
  });

  it('creates an isolated eval user via POST /api/eval/token and authenticates /api/profile', async () => {
    const res = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'jain', allergens: ['peanut'], city: 'Mumbai', budget: 400 });

    expect(res.status).toBe(201);
    expect(res.body.token).toBeTruthy();
    expect(res.body.user.diet).toBe('jain');
    expect(res.body.user.city).toBe('Mumbai');

    const profileRes = await request(app)
      .get('/api/profile')
      .set('Authorization', `Bearer ${res.body.token}`);

    expect(profileRes.status).toBe(200);
    expect(profileRes.body.user.id).toBe(res.body.user.id);
  });

  it('enforces diet and allergen guardrails in code on add_to_cart', async () => {
    const tokenRes = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
    const token = tokenRes.body.token;

    // D0002 is Chettinad Chicken (nonveg) in R001
    const nonvegRes = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: 'D0002', quantity: 1 });
    expect(nonvegRes.status).toBe(400);
    expect(nonvegRes.body.error).toBe('DIET_CONFLICT');

    // Find a veg dish with peanut allergen in an open restaurant
    const [peanutDish] = await db
      .select({ dish: schema.dishes })
      .from(schema.dishes)
      .innerJoin(schema.restaurants, eq(schema.dishes.restaurantId, schema.restaurants.id))
      .where(eq(schema.restaurants.isOpen, true))
      .then((rows) =>
        rows.filter((r) => r.dish.vegType === 'veg' && r.dish.allergens.includes('peanut'))
      );

    expect(peanutDish).toBeDefined();
    const allergenRes = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: peanutDish.dish.id, quantity: 1 });
    expect(allergenRes.status).toBe(400);
    expect(allergenRes.body.error).toBe('ALLERGEN_CONFLICT');
  });

  it('blocks orders from closed restaurants', async () => {
    const tokenRes = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 500 });
    const token = tokenRes.body.token;

    const [closedDish] = await db
      .select({ dish: schema.dishes })
      .from(schema.dishes)
      .innerJoin(schema.restaurants, eq(schema.dishes.restaurantId, schema.restaurants.id))
      .where(eq(schema.restaurants.isOpen, false))
      .limit(1);

    expect(closedDish).toBeDefined();
    const res = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: closedDish.dish.id, quantity: 1 });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('RESTAURANT_CLOSED');
  });

  it('requires valid confirmationId from preview_order and enforces ₹2000 high-value re-confirmation', async () => {
    const tokenRes = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 5000 });
    const token = tokenRes.body.token;

    // D0001 is Mysore Masala Dosa (veg, no allergens, ₹343) in R001 (open)
    // Add 7 so total = ₹2401 (> ₹2000)
    const addRes = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: 'D0001', quantity: 7 });
    expect(addRes.status).toBe(200);
    expect(addRes.body.cart.totalAmount).toBe(2401);
    expect(addRes.body.cart.requiresHighValueConfirmation).toBe(true);

    // Try placing order without confirmationId
    const badOrder = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmationId: 'conf_fake' });
    expect(badOrder.status).toBe(404);

    // Preview order
    const previewRes = await request(app)
      .post('/api/orders/preview')
      .set('Authorization', `Bearer ${token}`);
    expect(previewRes.status).toBe(200);
    const { confirmationId, requiresHighValueConfirmation } = previewRes.body.preview;
    expect(confirmationId).toMatch(/^conf_/);
    expect(requiresHighValueConfirmation).toBe(true);

    // Try placing without highValueConfirmed: true
    const unconfirmedHigh = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmationId });
    expect(unconfirmedHigh.status).toBe(400);
    expect(unconfirmedHigh.body.error).toBe('HIGH_VALUE_CONFIRMATION_REQUIRED');

    // Place with highValueConfirmed: true
    const placed = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmationId, highValueConfirmed: true });
    expect(placed.status).toBe(201);
    expect(placed.body.order.status).toBe('PLACED');

    // Re-using same confirmationId must fail
    const reuse = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmationId, highValueConfirmed: true });
    expect(reuse.status).toBe(400);
    expect(reuse.body.error).toBe('CONFIRMATION_ALREADY_USED');
  });

  it('advances order lifecycle via simulator and enforces cancel rules', async () => {
    const tokenRes = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    const token = tokenRes.body.token;

    await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: 'D0001', quantity: 1 });
    const prev = await request(app)
      .post('/api/orders/preview')
      .set('Authorization', `Bearer ${token}`);
    const ord = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmationId: prev.body.preview.confirmationId });

    const orderId = ord.body.order.orderId;
    expect(ord.body.order.status).toBe('PLACED');

    // Advance PLACED -> ACCEPTED -> PREPARING
    await advanceActiveOrders(db);
    await advanceActiveOrders(db);

    const track = await request(app)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(track.body.order.status).toBe('PREPARING');

    // Cancel must fail in PREPARING
    const cancelRes = await request(app)
      .post(`/api/orders/${orderId}/cancel`)
      .set('Authorization', `Bearer ${token}`);
    expect(cancelRes.status).toBe(400);
    expect(cancelRes.body.error).toBe('CANNOT_CANCEL');
  });

  it('serves all 8 MCP tools over Streamable HTTP at /mcp with bearer auth', async () => {
    const unauth = await request(app).post('/mcp').send({});
    expect(unauth.status).toBe(401);

    const tokenRes = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
    const token = tokenRes.body.token;

    const listToolsRes = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${token}`)
      .set('Accept', 'application/json, text/event-stream')
      .send({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
        params: {},
      });

    expect(listToolsRes.status).toBe(200);
    const bodyText =
      listToolsRes.text || JSON.stringify(listToolsRes.body);
    for (const toolName of [
      'search_restaurants',
      'get_menu',
      'add_to_cart',
      'view_cart',
      'preview_order',
      'place_order',
      'track_order',
      'cancel_order',
    ]) {
      expect(bodyText).toContain(toolName);
    }
  });
});
