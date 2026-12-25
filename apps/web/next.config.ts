import type { NextConfig } from 'next';
import fs from 'node:fs';
import path from 'node:path';

const rootEnv = path.resolve(process.cwd(), '../../.env');
if (fs.existsSync(rootEnv) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(rootEnv);
}

const nextConfig: NextConfig = {
  reactStrictMode: true,
};

export default nextConfig;
