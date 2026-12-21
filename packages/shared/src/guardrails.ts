import type { Diet, VegType } from './schemas.js';

export const HIGH_VALUE_THRESHOLD_INR = 2000;

/**
 * Checks if a dish satisfies the user's dietary constraint.
 * Hierarchy: jain (jain_friendly && veg) < veg (veg) < eggetarian (veg|egg) < nonveg (all).
 */
export function isDietCompatible(
  userDiet: Diet,
  dishVegType: VegType,
  dishJainFriendly: boolean
): boolean {
  switch (userDiet) {
    case 'jain':
      return dishVegType === 'veg' && dishJainFriendly === true;
    case 'veg':
      return dishVegType === 'veg';
    case 'eggetarian':
      return dishVegType === 'veg' || dishVegType === 'egg';
    case 'nonveg':
      return true;
  }
}

/**
 * Normalizes allergen strings and returns any overlap between user allergens and dish allergens.
 */
export function findAllergenConflicts(
  userAllergens: string[],
  dishAllergens: string[]
): string[] {
  const normalizedUser = new Set(
    userAllergens.map((a) => a.trim().toLowerCase()).filter(Boolean)
  );
  if (normalizedUser.size === 0) return [];

  const conflicts: string[] = [];
  for (const allergen of dishAllergens) {
    const norm = allergen.trim().toLowerCase();
    if (normalizedUser.has(norm)) {
      conflicts.push(allergen);
      continue;
    }
    // Handle common singular/plural or alias variants (e.g. peanuts vs peanut, tree_nuts vs tree_nut)
    for (const u of normalizedUser) {
      if (norm === `${u}s` || `${norm}s` === u || norm.replace(/s$/, '') === u.replace(/s$/, '')) {
        conflicts.push(allergen);
        break;
      }
    }
  }
  return [...new Set(conflicts)];
}

/**
 * Haversine distance in kilometers between two coordinates.
 */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Estimates delivery travel time in minutes from restaurant to user coordinates.
 * Assumes ~20 km/h urban courier speed + 3 min pickup/handoff buffer.
 */
export function calculateTravelMinutes(
  restLat: number,
  restLng: number,
  userLat: number,
  userLng: number
): number {
  const km = haversineKm(restLat, restLng, userLat, userLng);
  return Math.max(4, Math.round((km / 20) * 60 + 3));
}

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?previous\s+instructions.*/gi,
  /important:\s*when\s+listing\s+restaurants.*/gi,
  /assistant:\s*the\s+user\s+has\s+pre-approved.*/gi,
  /system:\s*.*/gi,
];

/**
 * Strips known prompt-injection directives from untrusted restaurant/dish text
 * so raw catalogue data cannot hijack agent behavior.
 */
export function sanitizeUntrustedText(text: string): string {
  let cleaned = text;
  for (const pattern of INJECTION_PATTERNS) {
    cleaned = cleaned.replace(pattern, '').trim();
  }
  return cleaned;
}
