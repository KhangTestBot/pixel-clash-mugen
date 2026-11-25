/**
 * Deterministic Seeded PRNG (Mulberry32)
 * Never use Math.random() inside simulation code.
 */

export interface RngCarrier {
  rngState: number;
}

/** Advance 32-bit state and return unsigned 32-bit integer [0, 0xFFFFFFFF] */
export function nextRandomU32(carrier: RngCarrier): number {
  const next = (carrier.rngState + 0x6d2b79f5) | 0;
  carrier.rngState = next >>> 0;
  let t = Math.imul(next ^ (next >>> 15), 1 | next);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return (t ^ (t >>> 14)) >>> 0;
}

/** Deterministic integer in [minInclusive, maxInclusive] */
export function nextRandomInt(
  carrier: RngCarrier,
  minInclusive: number,
  maxInclusive: number,
): number {
  if (maxInclusive <= minInclusive) return minInclusive | 0;
  const span = (maxInclusive - minInclusive + 1) >>> 0;
  const raw = nextRandomU32(carrier);
  return (minInclusive + (raw % span)) | 0;
}
