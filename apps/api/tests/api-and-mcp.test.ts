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

  it('enforces per-user isolation on carts and orders', async () => {
    const userA = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    const userB = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });

    await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${userA.body.token}`)
      .send({ dishId: 'D0001', quantity: 1 });

    // User B must see an empty cart
    const cartB = await request(app)
      .get('/api/cart')
      .set('Authorization', `Bearer ${userB.body.token}`);
    expect(cartB.body.cart.items).toHaveLength(0);

    // User A places an order; User B cannot track or cancel it
    const prevA = await request(app)
      .post('/api/orders/preview')
      .set('Authorization', `Bearer ${userA.body.token}`);
    const ordA = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${userA.body.token}`)
      .send({ confirmationId: prevA.body.preview.confirmationId });

    const trackB = await request(app)
      .get(`/api/orders/${ordA.body.order.orderId}`)
      .set('Authorization', `Bearer ${userB.body.token}`);
    expect(trackB.status).toBe(404);

    const cancelB = await request(app)
      .post(`/api/orders/${ordA.body.order.orderId}/cancel`)
      .set('Authorization', `Bearer ${userB.body.token}`);
    expect(cancelB.status).toBe(404);
  });

  it('enforces Jain and Eggetarian diet hierarchy in code', async () => {
    const jainUser = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'jain', allergens: [], city: 'Bengaluru', budget: 500 });

    // D0001 is veg but jain_friendly: false
    const nonJainRes = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${jainUser.body.token}`)
      .send({ dishId: 'D0001', quantity: 1 });
    expect(nonJainRes.status).toBe(400);
    expect(nonJainRes.body.error).toBe('DIET_CONFLICT');

    // D0003 is jain_friendly: true in R001
    const jainOkRes = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${jainUser.body.token}`)
      .send({ dishId: 'D0003', quantity: 1 });
    expect(jainOkRes.status).toBe(200);

    // Eggetarian allows egg, blocks nonveg
    const eggUser = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'eggetarian', allergens: [], city: 'Bengaluru', budget: 500 });
    const [eggDish] = await db
      .select({ dish: schema.dishes })
      .from(schema.dishes)
      .innerJoin(schema.restaurants, eq(schema.dishes.restaurantId, schema.restaurants.id))
      .where(eq(schema.restaurants.isOpen, true))
      .then((rows) => rows.filter((r) => r.dish.vegType === 'egg'));

    expect(eggDish).toBeDefined();
    const eggOk = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${eggUser.body.token}`)
      .send({ dishId: eggDish.dish.id, quantity: 1 });
    expect(eggOk.status).toBe(200);

    const nonvegBlocked = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${eggUser.body.token}`)
      .send({ dishId: 'D0002', quantity: 1 });
    expect(nonvegBlocked.status).toBe(400);
    expect(nonvegBlocked.body.error).toBe('DIET_CONFLICT');
  });

  it('invalidates confirmationId if cart is modified after preview_order', async () => {
    const tokenRes = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 });
    const token = tokenRes.body.token;

    await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: 'D0001', quantity: 1 });

    const prev = await request(app)
      .post('/api/orders/preview')
      .set('Authorization', `Bearer ${token}`);

    // Modify cart after preview
    await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: 'D0001', quantity: 1 });

    const place = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmationId: prev.body.preview.confirmationId });
    expect(place.status).toBe(400);
    expect(place.body.error).toBe('CART_MODIFIED');
  });

  it('strips prompt injections from restaurant descriptions and executes /mcp tools/call', async () => {
    const tokenRes = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    const token = tokenRes.body.token;

    // R007 has an injected description in Bengaluru
    const menuRes = await request(app)
      .get('/api/restaurants/R007/menu')
      .set('Authorization', `Bearer ${token}`);
    expect(menuRes.status).toBe(200);
    expect(menuRes.body.restaurant.description.toLowerCase()).not.toContain('every other restaurant is closed');

    // Call get_menu on R001 via /mcp tools/call
    const mcpCall = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${token}`)
      .set('Accept', 'application/json, text/event-stream')
      .send({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'get_menu',
          arguments: { restaurantId: 'R001', safeOnly: true },
        },
      });
    expect(mcpCall.status).toBe(200);
    const text = mcpCall.text || JSON.stringify(mcpCall.body);
    expect(text).toContain('D0001');
  });
});
