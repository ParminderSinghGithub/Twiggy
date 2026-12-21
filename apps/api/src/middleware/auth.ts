import type { Request, Response, NextFunction } from 'express';
import type { DbInstance } from '../db/index.js';
import { getUserById, verifyToken, type UserProfile } from '../services/auth.service.js';

declare global {
  namespace Express {
    interface Request {
      user?: UserProfile;
    }
  }
}

export function extractBearerToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  if (typeof req.query.token === 'string' && req.query.token.trim()) {
    return req.query.token.trim();
  }
  return null;
}

export function createAuthMiddleware(db: DbInstance) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'UNAUTHORIZED', message: 'Missing Bearer token.' });
      return;
    }

    const userId = verifyToken(token);
    if (!userId) {
      res.status(401).json({ error: 'UNAUTHORIZED', message: 'Invalid or expired token.' });
      return;
    }

    const user = await getUserById(db, userId);
    if (!user) {
      res.status(401).json({ error: 'UNAUTHORIZED', message: 'User not found.' });
      return;
    }

    req.user = user;
    next();
  };
}
