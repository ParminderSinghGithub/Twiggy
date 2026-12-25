import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Request, Response } from 'express';
import { z } from 'zod';
import type { DbInstance } from '../db/index.js';
import type { UserProfile } from '../services/auth.service.js';
import { getMenu, searchRestaurants } from '../services/catalog.service.js';
import { addToCart, GuardrailError, setCartItemQuantity, viewCart } from '../services/cart.service.js';
import { cancelOrder, placeOrder, previewOrder, trackOrder } from '../services/order.service.js';

function toolSuccess(data: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
  };
}

function toolError(err: unknown) {
  const payload =
    err instanceof GuardrailError
      ? { error: err.code, message: err.message, details: err.details }
      : { error: 'TOOL_ERROR', message: err instanceof Error ? err.message : String(err) };
  return {
    isError: true,
    content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }],
  };
}

export function createUserMcpServer(db: DbInstance, user: UserProfile): McpServer {
  const server = new McpServer({
    name: 'twiggy-mcp',
    version: '1.0.0',
  });

  // 1. search_restaurants
  server.tool(
    'search_restaurants',
    'Search open restaurants in the user city (or specified city) with dietary, allergen, price, rating, and ETA filters.',
    {
      city: z.string().optional().describe('City name (defaults to user profile city)'),
      cuisine: z.string().optional().describe('Cuisine filter, e.g. South Indian, Biryani, Chinese'),
      query: z.string().optional().describe('Search keyword matching restaurant or dish name'),
      maxPrice: z.number().positive().optional().describe('Maximum dish price in INR'),
      minRating: z.number().min(1).max(5).optional().describe('Minimum restaurant rating'),
      maxEtaMinutes: z.number().positive().optional().describe('Maximum delivery ETA in minutes'),
      vegOnly: z.boolean().optional().describe('Filter to strictly vegetarian dishes'),
      openOnly: z.boolean().optional().default(true).describe('Only return currently open restaurants'),
      limit: z.number().int().min(1).max(30).optional().default(10),
    },
    async (args) => {
      try {
        const restaurants = await searchRestaurants(db, user, args);
        return toolSuccess({
          userProfile: { city: user.city, diet: user.diet, allergens: user.allergens },
          count: restaurants.length,
          restaurants,
        });
      } catch (err) {
        return toolError(err);
      }
    }
  );

  // 2. get_menu
  server.tool(
    'get_menu',
    'Get a restaurant menu by restaurantId (e.g. R001), including per-dish diet/allergen safety flags and delivery ETA.',
    {
      restaurantId: z.string().min(1).describe('Restaurant ID (e.g. R001)'),
      query: z.string().optional().describe('Filter dish names by keyword'),
      maxPrice: z.number().positive().optional().describe('Maximum dish price in INR'),
      minSpice: z.number().int().min(1).max(5).optional().describe('Minimum spice level (1-5)'),
      maxSpice: z.number().int().min(1).max(5).optional().describe('Maximum spice level (1-5)'),
      safeOnly: z.boolean().optional().default(false).describe('Return only dishes safe for user diet and allergens'),
    },
    async (args) => {
      try {
        const result = await getMenu(db, user, args.restaurantId, args);
        return toolSuccess(result);
      } catch (err) {
        return toolError(err);
      }
    }
  );

  // 3. add_to_cart
  server.tool(
    'add_to_cart',
    'Add a dish (by dishId, e.g. D0001) to the user cart or set its exact quantity. Enforces open-restaurant, diet, and allergen guardrails in code. Pass quantity <= 0 to remove.',
    {
      dishId: z.string().min(1).describe('Dish ID (e.g. D0001)'),
      quantity: z.number().int().default(1).describe('Quantity to add or set (<= 0 removes)'),
      mode: z
        .enum(['add', 'set'])
        .optional()
        .default('add')
        .describe('Use "add" to increment existing quantity, or "set" to set exact quantity (e.g. "make it two")'),
    },
    async (args) => {
      try {
        const cart =
          args.mode === 'set'
            ? await setCartItemQuantity(db, user, args.dishId, args.quantity)
            : await addToCart(db, user, args.dishId, args.quantity);
        return toolSuccess({ cart });
      } catch (err) {
        return toolError(err);
      }
    }
  );

  // 4. view_cart
  server.tool(
    'view_cart',
    'View the current user cart, item totals, ETA, and budget/high-value flags.',
    {},
    async () => {
      try {
        const cart = await viewCart(db, user);
        return toolSuccess({ cart });
      } catch (err) {
        return toolError(err);
      }
    }
  );

  // 5. preview_order
  server.tool(
    'preview_order',
    'Validate the cart and generate a short-lived confirmationId required by place_order.',
    {},
    async () => {
      try {
        const preview = await previewOrder(db, user);
        return toolSuccess({ preview });
      } catch (err) {
        return toolError(err);
      }
    }
  );

  // 6. place_order
  server.tool(
    'place_order',
    'Place the order using a valid, unexpired confirmationId from preview_order. Orders above ₹2000 require highValueConfirmed: true.',
    {
      confirmationId: z.string().min(1).describe('Confirmation ID returned by preview_order'),
      highValueConfirmed: z
        .boolean()
        .optional()
        .default(false)
        .describe('Must be true if order total exceeds ₹2000 and user explicitly confirmed'),
    },
    async (args) => {
      try {
        const order = await placeOrder(db, user, args.confirmationId, args.highValueConfirmed);
        return toolSuccess({ order });
      } catch (err) {
        return toolError(err);
      }
    }
  );

  // 7. track_order
  server.tool(
    'track_order',
    'Track an existing order status (PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED) by orderId.',
    {
      orderId: z.string().min(1).describe('Order ID (e.g. ord_...)'),
    },
    async (args) => {
      try {
        const order = await trackOrder(db, user, args.orderId);
        return toolSuccess({ order });
      } catch (err) {
        return toolError(err);
      }
    }
  );

  // 8. cancel_order
  server.tool(
    'cancel_order',
    'Cancel an active order if it has not yet reached PREPARING/OUT_FOR_DELIVERY/DELIVERED.',
    {
      orderId: z.string().min(1).describe('Order ID to cancel'),
    },
    async (args) => {
      try {
        const order = await cancelOrder(db, user, args.orderId);
        return toolSuccess({ order });
      } catch (err) {
        return toolError(err);
      }
    }
  );

  return server;
}

export function createMcpHandler(db: DbInstance) {
  return async (req: Request, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'UNAUTHORIZED', message: 'Bearer token required for /mcp.' });
      return;
    }

    const server = createUserMcpServer(db, req.user);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    res.on('close', () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      console.error('[MCP Error]', err);
      if (!res.headersSent) {
        res.status(500).json({ error: 'MCP_INTERNAL_ERROR', message: 'Failed to handle MCP request.' });
      }
    }
  };
}
