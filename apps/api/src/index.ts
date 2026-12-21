import 'dotenv/config';
import path from 'node:path';
import dotenv from 'dotenv';
import { getDb } from './db/index.js';
import { seedDatabase } from './db/seed.js';
import { createApp } from './app.js';
import { startOrderSimulator } from './services/simulator.service.js';

// Load root .env if present
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

const PORT = Number(process.env.PORT || 4000);
const SIMULATOR_TICK_MS = Number(process.env.SIMULATOR_TICK_MS || 8000);

async function main() {
  const db = await getDb();
  const seeded = await seedDatabase(db);
  console.log(`[Twiggy API] Database ready (${seeded.restaurants} restaurants, ${seeded.dishes} dishes).`);

  startOrderSimulator(db, SIMULATOR_TICK_MS);
  console.log(`[Twiggy API] Order simulator running every ${SIMULATOR_TICK_MS}ms.`);

  const app = createApp(db);
  app.listen(PORT, () => {
    console.log(`[Twiggy API] Listening on http://localhost:${PORT}`);
    console.log(`[Twiggy MCP] Streamable HTTP endpoint at http://localhost:${PORT}/mcp`);
  });
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
