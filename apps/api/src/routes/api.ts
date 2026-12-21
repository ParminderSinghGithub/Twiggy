import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  EvalTokenRequestSchema,
  LoginRequestSchema,
  ProfileUpdateSchema,
  SignupRequestSchema,
} from '@twiggy/shared';
import type { DbInstance } from '../db/index.js';
import { createAuthMiddleware } from '../middleware/auth.js';
import {
  createEvalUserAndToken,
  loginUser,
  signupUser,
  updateUserProfile,
} from '../services/auth.service.js';
import { getMenu, searchRestaurants } from '../services/catalog.service.js';
import {
  addToCart,
  clearCart,
  GuardrailError,
  setCartItemQuantity,
  viewCart,
} from '../services/cart.service.js';
import {
  cancelOrder,
  listUserOrders,
  orderEvents,
  placeOrder,
  previewOrder,
  trackOrder,
} from '../services/order.service.js';

function handleError(res: Response, err: unknown) {
  if (err instanceof GuardrailError) {
    const status =
      err.code === 'DISH_NOT_FOUND' ||
      err.code === 'RESTAURANT_NOT_FOUND' ||
      err.code === 'ORDER_NOT_FOUND' ||
      err.code === 'CONFIRMATION_NOT_FOUND'
        ? 404
        : 400;
    res.status(status).json({ error: err.code, message: err.message, details: err.details });
    return;
  }
  if (err instanceof z.ZodError) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: err.message, issues: err.issues });
    return;
  }
  if (err instanceof Error) {
    if (err.message === 'EMAIL_ALREADY_EXISTS') {
      res.status(409).json({ error: 'EMAIL_ALREADY_EXISTS', message: 'Email already registered.' });
      return;
    }
    if (err.message === 'INVALID_CREDENTIALS') {
      res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' });
      return;
    }
    if (err.message === 'RESTAURANT_NOT_FOUND') {
      res.status(404).json({ error: 'RESTAURANT_NOT_FOUND', message: 'Restaurant not found.' });
      return;
    }
  }
  console.error('[API Error]', err);
  res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Unexpected server error.' });
}

export function createApiRouter(db: DbInstance): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  // Automated evaluation contract endpoint
  router.post('/eval/token', async (req: Request, res: Response) => {
    try {
      const parsed = EvalTokenRequestSchema.parse(req.body ?? {});
      const { user, token } = await createEvalUserAndToken(db, parsed);
      res.status(201).json({ token, user });
    } catch (err) {
      handleError(res, err);
    }
  });

  // Auth routes
  router.post('/auth/signup', async (req: Request, res: Response) => {
    try {
      const parsed = SignupRequestSchema.parse(req.body);
      const result = await signupUser(db, parsed);
      res.status(201).json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/auth/login', async (req: Request, res: Response) => {
    try {
      const parsed = LoginRequestSchema.parse(req.body);
      const result = await loginUser(db, parsed.email, parsed.password);
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  // Profile
  router.get('/profile', requireAuth, (req: Request, res: Response) => {
    res.json({ user: req.user });
  });

  router.patch('/profile', requireAuth, async (req: Request, res: Response) => {
    try {
      const parsed = ProfileUpdateSchema.parse(req.body);
      const user = await updateUserProfile(db, req.user!.id, parsed);
      res.json({ user });
    } catch (err) {
      handleError(res, err);
    }
  });

  // Catalog
  router.get('/restaurants', requireAuth, async (req: Request, res: Response) => {
    try {
      const q = req.query;
      const restaurants = await searchRestaurants(db, req.user!, {
        city: typeof q.city === 'string' ? q.city : undefined,
        cuisine: typeof q.cuisine === 'string' ? q.cuisine : undefined,
        query: typeof q.query === 'string' ? q.query : undefined,
        maxPrice: q.maxPrice ? Number(q.maxPrice) : undefined,
        minRating: q.minRating ? Number(q.minRating) : undefined,
        maxEtaMinutes: q.maxEtaMinutes ? Number(q.maxEtaMinutes) : undefined,
        openOnly: q.openOnly === 'false' ? false : true,
        vegOnly: q.vegOnly === 'true',
        limit: q.limit ? Number(q.limit) : undefined,
      });
      res.json({ restaurants });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get('/restaurants/:id/menu', requireAuth, async (req: Request, res: Response) => {
    try {
      const q = req.query;
      const result = await getMenu(db, req.user!, String(req.params.id), {
        query: typeof q.query === 'string' ? q.query : undefined,
        maxPrice: q.maxPrice ? Number(q.maxPrice) : undefined,
        minSpice: q.minSpice ? Number(q.minSpice) : undefined,
        maxSpice: q.maxSpice ? Number(q.maxSpice) : undefined,
        safeOnly: q.safeOnly === 'true',
      });
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  // Cart
  router.get('/cart', requireAuth, async (req: Request, res: Response) => {
    try {
      const cart = await viewCart(db, req.user!);
      res.json({ cart });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/cart/items', requireAuth, async (req: Request, res: Response) => {
    try {
      const body = z
        .object({
          dishId: z.string().min(1),
          quantity: z.number().int().default(1),
        })
        .parse(req.body);
      const cart = await addToCart(db, req.user!, body.dishId, body.quantity);
      res.json({ cart });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.patch('/cart/items/:dishId', requireAuth, async (req: Request, res: Response) => {
    try {
      const body = z.object({ quantity: z.number().int() }).parse(req.body);
      const cart = await setCartItemQuantity(
        db,
        req.user!,
        String(req.params.dishId),
        body.quantity
      );
      res.json({ cart });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.delete('/cart', requireAuth, async (req: Request, res: Response) => {
    try {
      await clearCart(db, req.user!.id);
      const cart = await viewCart(db, req.user!);
      res.json({ cart });
    } catch (err) {
      handleError(res, err);
    }
  });

  // Orders & SSE stream
  router.get('/orders/stream/sse', requireAuth, (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const eventKey = `user:${req.user!.id}`;
    const listener = (payload: unknown) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };
    orderEvents.on(eventKey, listener);

    const keepalive = setInterval(() => {
      res.write(': ping\n\n');
    }, 15000);

    req.on('close', () => {
      clearInterval(keepalive);
      orderEvents.off(eventKey, listener);
    });
  });

  router.get('/orders', requireAuth, async (req: Request, res: Response) => {
    try {
      const orders = await listUserOrders(db, req.user!.id);
      res.json({ orders });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/orders/preview', requireAuth, async (req: Request, res: Response) => {
    try {
      const preview = await previewOrder(db, req.user!);
      res.json({ preview });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/orders', requireAuth, async (req: Request, res: Response) => {
    try {
      const body = z
        .object({
          confirmationId: z.string().min(1),
          highValueConfirmed: z.boolean().optional(),
        })
        .parse(req.body);
      const order = await placeOrder(db, req.user!, body.confirmationId, body.highValueConfirmed);
      res.status(201).json({ order });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get('/orders/:id', requireAuth, async (req: Request, res: Response) => {
    try {
      const order = await trackOrder(db, req.user!, String(req.params.id));
      res.json({ order });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/orders/:id/cancel', requireAuth, async (req: Request, res: Response) => {
    try {
      const order = await cancelOrder(db, req.user!, String(req.params.id));
      res.json({ order });
    } catch (err) {
      handleError(res, err);
    }
  });

  return router;
}
