import type { FighterDef } from "@/engine/types";
import { FIGHTER_LIST, FIGHTER_REGISTRY } from "./registry";

const CUSTOM_FIGHTERS_KEY = "pixel_clash_custom_fighters_v1";

export interface CustomFighterBundle {
  readonly def: FighterDef;
  /** Optional base64 data URL of a custom PNG portrait or spritesheet */
  readonly customPortraitDataUrl?: string;
}

export function validateFighterDef(candidate: unknown): {
  valid: boolean;
  error?: string;
  def?: FighterDef;
} {
  if (!candidate || typeof candidate !== "object") {
    return { valid: false, error: "JSON root must be an object." };
  }
  const obj = candidate as Partial<FighterDef>;
  if (!obj.id || typeof obj.id !== "string" || !/^[a-z0-9_-]{2,28}$/i.test(obj.id)) {
    return { valid: false, error: "Fighter `id` must be 2..28 alphanumeric/underscore chars." };
  }
  if (!obj.name || typeof obj.name !== "string") {
    return { valid: false, error: "Fighter `name` is required." };
  }
  if (typeof obj.maxHp !== "number" || obj.maxHp < 1000 || obj.maxHp > 30000) {
    return { valid: false, error: "`maxHp` must be between 1000 and 30000." };
  }
  if (!Array.isArray(obj.palettes) || obj.palettes.length < 1) {
    return { valid: false, error: "At least 1 palette entry is required in `palettes`." };
  }
  if (!obj.moves || typeof obj.moves !== "object") {
    return { valid: false, error: "`moves` dictionary is required." };
  }
  if (!Array.isArray(obj.commandOrder) || obj.commandOrder.length < 1) {
    return { valid: false, error: "`commandOrder` array must list at least 1 move ID." };
  }

  for (const cmdId of obj.commandOrder) {
    if (!obj.moves[cmdId]) {
      return { valid: false, error: `Move "${cmdId}" in commandOrder is missing from moves.` };
    }
  }

  for (const [moveId, move] of Object.entries(obj.moves)) {
    if (!move || typeof move.totalFrames !== "number" || typeof move.startup !== "number") {
      return { valid: false, error: `Move "${moveId}" has invalid startup/totalFrames.` };
    }
    if (move.startup < 1 || move.totalFrames <= move.startup) {
      return {
        valid: false,
        error: `Move "${moveId}" must satisfy 1 <= startup < totalFrames.`,
      };
    }
  }

  // Pad palettes to 6 entries if user provided fewer than 6
  const paddedPalettes = [...obj.palettes];
  while (paddedPalettes.length < 6) {
    const base = obj.palettes[paddedPalettes.length % obj.palettes.length];
    paddedPalettes.push({
      ...base,
      id: `${base.id}_alt${paddedPalettes.length}`,
      name: `${base.name} ALT`,
    });
  }

  const normalized: FighterDef = {
    ...(FIGHTER_LIST[0] as FighterDef),
    ...obj,
    id: obj.id.toLowerCase(),
    palettes: paddedPalettes,
  };

  return { valid: true, def: normalized };
}

export function loadCustomFighters(): CustomFighterBundle[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_FIGHTERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const validBundles: CustomFighterBundle[] = [];
    for (const item of parsed) {
      if (item && typeof item === "object" && "def" in item) {
        const res = validateFighterDef((item as CustomFighterBundle).def);
        if (res.valid && res.def) {
          validBundles.push({
            def: res.def,
            customPortraitDataUrl: (item as CustomFighterBundle).customPortraitDataUrl,
          });
        }
      }
    }
    return validBundles;
  } catch {
    return [];
  }
}

export function saveCustomFighter(bundle: CustomFighterBundle): CustomFighterBundle[] {
  const existing = loadCustomFighters().filter((b) => b.def.id !== bundle.def.id);
  const next = [...existing, bundle];
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(CUSTOM_FIGHTERS_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage overflow
    }
  }
  return next;
}

export function deleteCustomFighter(fighterId: string): CustomFighterBundle[] {
  const next = loadCustomFighters().filter((b) => b.def.id !== fighterId);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(CUSTOM_FIGHTERS_KEY, JSON.stringify(next));
    } catch {
      // Ignore
    }
  }
  return next;
}

export function buildMergedFighterRegistry(
  customBundles: readonly CustomFighterBundle[],
): Record<string, FighterDef> {
  const merged: Record<string, FighterDef> = { ...FIGHTER_REGISTRY };
  for (const b of customBundles) {
    merged[b.def.id] = b.def;
  }
  return merged;
}
