import { GAS_TRADES, type Trade } from '../../../../shared/validation/agent/index.js';
import type { Candidate } from './types.js';

export const GAS_SAFE_FLAG = 'Verify on the Gas Safe register';

/** UK phone to comparable digits: "+44 7700 900123" and "07700 900123" match. */
export function normalisePhone(phone: string | null): string | null {
  if (!phone) return null;
  let digits = phone.replace(/[^\d+]/g, '');
  if (digits.startsWith('+44')) digits = digits.slice(3);
  else if (digits.startsWith('0044')) digits = digits.slice(4);
  digits = digits.replace(/^0+/, '').replace(/\D/g, '');
  return digits.length >= 9 ? digits : null;
}

export function websiteDomain(url: string | null): string | null {
  if (!url) return null;
  try {
    const host = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.toLowerCase();
    return host.replace(/^www\./, '');
  } catch {
    return null;
  }
}

const NOISE = new Set(['ltd', 'limited', 'services', 'service', 'and', 'the', 'co', 'uk', 'plc', 'llp']);

function nameTokens(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t && !NOISE.has(t));
}

/** Fuzzy name match: same significant words, or one name wholly contained in the other. */
export function similarNames(a: string, b: string): boolean {
  const ta = new Set(nameTokens(a));
  const tb = new Set(nameTokens(b));
  if (!ta.size || !tb.size) return false;
  const inter = [...ta].filter((t) => tb.has(t)).length;
  const union = new Set([...ta, ...tb]).size;
  const smaller = Math.min(ta.size, tb.size);
  return inter / union >= 0.7 || (smaller >= 2 && inter === smaller);
}

function sameBusiness(a: Candidate, b: Candidate): boolean {
  const pa = normalisePhone(a.phone);
  const pb = normalisePhone(b.phone);
  if (pa && pb && pa === pb) return true;
  const da = websiteDomain(a.website);
  const db = websiteDomain(b.website);
  // Directory sites host many tradespeople, so a shared directory domain proves nothing.
  if (da && db && da === db && !/checkatrade|mybuilder|trustatrader|yell\.com|facebook|google/.test(da)) {
    return true;
  }
  return similarNames(a.name, b.name);
}

const SOURCE_PRIORITY = { directory: 0, places: 1, web: 2 } as const;

function combine(into: Candidate, other: Candidate): Candidate {
  const [primary, secondary] =
    SOURCE_PRIORITY[into.source] <= SOURCE_PRIORITY[other.source] ? [into, other] : [other, into];
  return {
    ...primary,
    phone: primary.phone ?? secondary.phone,
    website: primary.website ?? secondary.website,
    // Email may only come from the directory, never be adopted from elsewhere.
    email: primary.source === 'directory' ? primary.email : null,
    rating: primary.rating ?? secondary.rating,
    reviewCount: primary.reviewCount ?? secondary.reviewCount,
    proximity: Math.min(primary.proximity, secondary.proximity),
    verified: primary.verified || secondary.verified,
    gasSafeNumber: primary.gasSafeNumber ?? secondary.gasSafeNumber,
    flags: [...new Set([...primary.flags, ...secondary.flags.filter((f) => !/Unverified/.test(f) || !primary.verified)])],
  };
}

/** Dedupe by normalised phone, website domain and fuzzy name. */
export function mergeCandidates(all: Candidate[]): Candidate[] {
  const merged: Candidate[] = [];
  for (const candidate of all) {
    const index = merged.findIndex((m) => sameBusiness(m, candidate));
    if (index === -1) merged.push(candidate);
    else merged[index] = combine(merged[index], candidate);
  }
  return merged;
}

function score(c: Candidate): number {
  if (c.rating === null) return 0;
  return c.rating * Math.log(1 + (c.reviewCount ?? 0));
}

/** Gas jobs: anyone without a Gas Safe number is flagged (and ranked below those with one). */
export function applyCredentialFilter(candidates: Candidate[], trade: Trade): Candidate[] {
  if (!GAS_TRADES.includes(trade)) return candidates;
  return candidates.map((c) =>
    c.gasSafeNumber || c.flags.includes(GAS_SAFE_FLAG) ? c : { ...c, flags: [...c.flags, GAS_SAFE_FLAG] }
  );
}

/**
 * Directory first (preferred, then good history and own rating), then
 * rating x log(review count), then proximity. For gas work a Gas Safe number
 * outranks everything.
 */
export function rankCandidates(candidates: Candidate[], trade: Trade): Candidate[] {
  const gas = GAS_TRADES.includes(trade);
  const keyed = candidates.map((c) => ({ c, credentialed: gas ? (c.gasSafeNumber ? 1 : 0) : 0 }));
  keyed.sort((x, y) => {
    return (
      y.credentialed - x.credentialed ||
      Number(y.c.source === 'directory') - Number(x.c.source === 'directory') ||
      Number(y.c.preferred) - Number(x.c.preferred) ||
      y.c.history - x.c.history ||
      (y.c.ownRating ?? 0) - (x.c.ownRating ?? 0) ||
      score(y.c) - score(x.c) ||
      x.c.proximity - y.c.proximity
    );
  });
  return keyed.map((k) => k.c);
}

/** Display text for the shortlist: rating and review count live in the flags. */
export function ratingFlag(c: Candidate): string | null {
  if (c.rating === null) return null;
  return `${c.rating.toFixed(1)} stars${c.reviewCount ? ` (${c.reviewCount} reviews)` : ''}`;
}
