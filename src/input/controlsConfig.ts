import { INPUT_BITS } from "@/engine/input";

export type BindableAction =
  "UP" | "DOWN" | "LEFT" | "RIGHT" | "L" | "M" | "H" | "S" | "DASH" | "SUPER" | "BURST";

export const BINDABLE_ACTIONS: ReadonlyArray<{
  key: BindableAction;
  label: string;
  bit: number;
}> = [
  { key: "UP", label: "Jump / Up", bit: INPUT_BITS.UP },
  { key: "DOWN", label: "Crouch / Down", bit: INPUT_BITS.DOWN },
  { key: "LEFT", label: "Left", bit: INPUT_BITS.LEFT },
  { key: "RIGHT", label: "Right", bit: INPUT_BITS.RIGHT },
  { key: "L", label: "Light (L)", bit: INPUT_BITS.L },
  { key: "M", label: "Medium (M)", bit: INPUT_BITS.M },
  { key: "H", label: "Heavy (H)", bit: INPUT_BITS.H },
  { key: "S", label: "Special (S)", bit: INPUT_BITS.S },
  { key: "DASH", label: "Dash Macro", bit: INPUT_BITS.DASH },
  { key: "SUPER", label: "Super / Ult", bit: INPUT_BITS.SUPER },
  { key: "BURST", label: "Burst Escape", bit: INPUT_BITS.BURST },
];

export type PlayerKeyMap = Record<BindableAction, string>;

export interface TouchHudSettings {
  padStyle: "stick" | "dpad";
  scale: 0.85 | 1 | 1.2;
  opacity: number;
  leftOffsetX: number;
  leftOffsetY: number;
  rightOffsetX: number;
  rightOffsetY: number;
  haptics: boolean;
  showOnDesktop: boolean;
}

export interface GameSettings {
  p1Keys: PlayerKeyMap;
  p2Keys: PlayerKeyMap;
  simpleInputP1: boolean;
  simpleInputP2: boolean;
  sfxEnabled: boolean;
  bgmEnabled: boolean;
  scanlines: boolean;
  touch: TouchHudSettings;
}

export const DEFAULT_P1_KEYS: PlayerKeyMap = {
  UP: "KeyW",
  DOWN: "KeyS",
  LEFT: "KeyA",
  RIGHT: "KeyD",
  L: "KeyJ",
  M: "KeyK",
  H: "KeyL",
  S: "KeyU",
  DASH: "KeyI",
  SUPER: "KeyO",
  BURST: "KeyP",
};

export const DEFAULT_P2_KEYS: PlayerKeyMap = {
  UP: "ArrowUp",
  DOWN: "ArrowDown",
  LEFT: "ArrowLeft",
  RIGHT: "ArrowRight",
  L: "Comma",
  M: "Period",
  H: "Slash",
  S: "Semicolon",
  DASH: "Quote",
  SUPER: "BracketLeft",
  BURST: "BracketRight",
};

export const DEFAULT_TOUCH_HUD: TouchHudSettings = {
  padStyle: "stick",
  scale: 1,
  opacity: 0.82,
  leftOffsetX: 0,
  leftOffsetY: 0,
  rightOffsetX: 0,
  rightOffsetY: 0,
  haptics: true,
  showOnDesktop: false,
};

export function isCoarseTouchDevice(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia?.("(pointer: coarse)").matches === true || navigator.maxTouchPoints > 0;
}

export function createDefaultSettings(): GameSettings {
  const isTouch = isCoarseTouchDevice();
  return {
    p1Keys: { ...DEFAULT_P1_KEYS },
    p2Keys: { ...DEFAULT_P2_KEYS },
    simpleInputP1: isTouch ? true : true,
    simpleInputP2: true,
    sfxEnabled: true,
    bgmEnabled: false,
    scanlines: true,
    touch: { ...DEFAULT_TOUCH_HUD },
  };
}

const SETTINGS_STORAGE_KEY = "pixel_clash_settings_v1";

export function loadGameSettings(): GameSettings {
  const defaults = createDefaultSettings();
  if (typeof window === "undefined") return defaults;
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<GameSettings>;
    return {
      ...defaults,
      ...parsed,
      p1Keys: { ...defaults.p1Keys, ...(parsed.p1Keys ?? {}) },
      p2Keys: { ...defaults.p2Keys, ...(parsed.p2Keys ?? {}) },
      touch: { ...defaults.touch, ...(parsed.touch ?? {}) },
    };
  } catch {
    return defaults;
  }
}

export function saveGameSettings(settings: GameSettings): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}

export function buildCodeToBitLookup(keyMap: PlayerKeyMap): Record<string, number> {
  const out: Record<string, number> = {};
  for (const item of BINDABLE_ACTIONS) {
    const code = keyMap[item.key];
    if (code) out[code] = (out[code] ?? 0) | item.bit;
  }
  return out;
}

export function formatKeyCodeLabel(code: string): string {
  return code
    .replace(/^Key/, "")
    .replace(/^Digit/, "")
    .replace(/^Arrow/, "ARR_")
    .replace("Semicolon", ";")
    .replace("Quote", "'")
    .replace("Comma", ",")
    .replace("Period", ".")
    .replace("Slash", "/")
    .replace("BracketLeft", "[")
    .replace("BracketRight", "]");
}

export function triggerHaptic(durationMs: number, enabled: boolean): void {
  if (!enabled || typeof navigator === "undefined") return;
  try {
    navigator.vibrate?.(durationMs);
  } catch {
    // Ignored on iOS Safari / unsupported browsers
  }
}
