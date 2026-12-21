import express from 'express';
import cors from 'cors';
import type { DbInstance } from './db/index.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { createApiRouter } from './routes/api.js';
import { createMcpHandler } from './mcp/server.js';

export function createApp(db: DbInstance) {
  const app = express();

  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: '2mb' }));

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'twiggy-api' });
  });

  app.use('/api', createApiRouter(db));

  const requireAuth = createAuthMiddleware(db);
  const mcpHandler = createMcpHandler(db);
  app.all('/mcp', requireAuth, mcpHandler);

  return app;
}
