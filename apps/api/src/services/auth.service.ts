import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { eq } from 'drizzle-orm';
import {
  CITY_CENTROIDS,
  type Diet,
  type EvalTokenRequest,
  type SignupRequestSchema,
  type ProfileUpdateSchema,
} from '@twiggy/shared';
import type { z } from 'zod';
import { schema, type DbInstance } from '../db/index.js';

const JWT_SECRET = process.env.JWT_SECRET || 'twiggy-dev-secret-2026';

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  defaultBudget: number;
  isEvalUser: boolean;
}

function toUserProfile(row: typeof schema.users.$inferSelect): UserProfile {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    city: row.city,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    diet: row.diet as Diet,
    allergens: row.allergens ?? [],
    defaultBudget: row.defaultBudget,
    isEvalUser: row.isEvalUser,
  };
}

export function signToken(userId: string): string {
  return jwt.sign({ sub: userId }, JWT_SECRET, { expiresIn: '7d' });
}

export function verifyToken(token: string): string | null {
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as { sub?: string };
    return decoded.sub ?? null;
  } catch {
    return null;
  }
}

export function resolveCityCoords(city: string): { lat: number; lng: number } {
  const entry = Object.entries(CITY_CENTROIDS).find(
    ([k]) => k.toLowerCase() === city.trim().toLowerCase()
  );
  return entry ? entry[1] : CITY_CENTROIDS.Bengaluru;
}

export async function signupUser(
  db: DbInstance,
  input: z.infer<typeof SignupRequestSchema>
): Promise<{ user: UserProfile; token: string }> {
  const existing = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.email, input.email.toLowerCase()))
    .limit(1);

  if (existing.length > 0) {
    throw new Error('EMAIL_ALREADY_EXISTS');
  }

  const coords = resolveCityCoords(input.city);
  const id = `usr_${crypto.randomUUID()}`;
  const passwordHash = await bcrypt.hash(input.password, 10);

  const [created] = await db
    .insert(schema.users)
    .values({
      id,
      email: input.email.toLowerCase(),
      passwordHash,
      name: input.name,
      city: input.city,
      address: input.address,
      lat: input.lat ?? coords.lat,
      lng: input.lng ?? coords.lng,
      diet: input.diet,
      allergens: input.allergens.map((a) => a.trim().toLowerCase()),
      defaultBudget: input.defaultBudget,
      isEvalUser: false,
    })
    .returning();

  return { user: toUserProfile(created), token: signToken(created.id) };
}

export async function loginUser(
  db: DbInstance,
  email: string,
  password: string
): Promise<{ user: UserProfile; token: string }> {
  const [found] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.email, email.toLowerCase()))
    .limit(1);

  if (!found) {
    throw new Error('INVALID_CREDENTIALS');
  }

  const valid = await bcrypt.compare(password, found.passwordHash);
  if (!valid) {
    throw new Error('INVALID_CREDENTIALS');
  }

  return { user: toUserProfile(found), token: signToken(found.id) };
}

export async function createEvalUserAndToken(
  db: DbInstance,
  input: EvalTokenRequest
): Promise<{ user: UserProfile; token: string }> {
  const coords = resolveCityCoords(input.city);
  const id = `eval_${crypto.randomUUID()}`;
  const email = `${id}@eval.twiggy.local`;
  const passwordHash = await bcrypt.hash(crypto.randomUUID(), 6);

  const [created] = await db
    .insert(schema.users)
    .values({
      id,
      email,
      passwordHash,
      name: `Eval User (${input.diet})`,
      city: input.city,
      address: `Central ${input.city}`,
      lat: coords.lat,
      lng: coords.lng,
      diet: input.diet,
      allergens: input.allergens.map((a) => a.trim().toLowerCase()),
      defaultBudget: input.budget,
      isEvalUser: true,
    })
    .returning();

  return { user: toUserProfile(created), token: signToken(created.id) };
}

export async function getUserById(db: DbInstance, userId: string): Promise<UserProfile | null> {
  const [found] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);
  return found ? toUserProfile(found) : null;
}

export async function updateUserProfile(
  db: DbInstance,
  userId: string,
  input: z.infer<typeof ProfileUpdateSchema>
): Promise<UserProfile> {
  const updates: Record<string, unknown> = {};
  if (input.name !== undefined) updates.name = input.name;
  if (input.city !== undefined) {
    updates.city = input.city;
    if (input.lat === undefined || input.lng === undefined) {
      const coords = resolveCityCoords(input.city);
      updates.lat = coords.lat;
      updates.lng = coords.lng;
    }
  }
  if (input.address !== undefined) updates.address = input.address;
  if (input.lat !== undefined) updates.lat = input.lat;
  if (input.lng !== undefined) updates.lng = input.lng;
  if (input.diet !== undefined) updates.diet = input.diet;
  if (input.allergens !== undefined) {
    updates.allergens = input.allergens.map((a) => a.trim().toLowerCase());
  }
  if (input.defaultBudget !== undefined) updates.defaultBudget = input.defaultBudget;

  const [updated] = await db
    .update(schema.users)
    .set(updates)
    .where(eq(schema.users.id, userId))
    .returning();

  if (!updated) throw new Error('USER_NOT_FOUND');
  return toUserProfile(updated);
}
