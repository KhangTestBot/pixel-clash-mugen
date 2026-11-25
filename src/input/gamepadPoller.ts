import { INPUT_BITS } from "@/engine/input";

export type InputPlatformTag = "PC" | "PAD" | "MOBILE";

export interface GamepadSnapshot {
  masks: [number, number];
  connectedNames: string[];
  pausePressed: boolean;
}

const STICK_DEADZONE = 0.34;
let prevStartHeld = false;

/**
 * Poll up to 2 USB/Bluetooth W3C Standard Gamepads (Xbox, PlayStation, Fightstick).
 * Works seamlessly on both Desktop and Mobile browsers.
 */
export function pollGamepads(): GamepadSnapshot {
  if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") {
    return { masks: [0, 0], connectedNames: [], pausePressed: false };
  }

  let pads: Array<Gamepad | null> = [];
  try {
    pads = Array.from(navigator.getGamepads());
  } catch {
    return { masks: [0, 0], connectedNames: [], pausePressed: false };
  }

  const masks: [number, number] = [0, 0];
  const connectedNames: string[] = [];
  let startHeldNow = false;
  let slotIndex = 0;

  for (let i = 0; i < pads.length && slotIndex < 2; i++) {
    const pad = pads[i];
    if (!pad || !pad.connected) continue;
    connectedNames.push(pad.id || `Controller ${slotIndex + 1}`);

    let m = 0;
    const b = pad.buttons;
    const ax0 = pad.axes[0] ?? 0;
    const ax1 = pad.axes[1] ?? 0;

    // D-Pad + Left Analog Stick
    if (b[12]?.pressed || ax1 < -STICK_DEADZONE) m |= INPUT_BITS.UP;
    if (b[13]?.pressed || ax1 > STICK_DEADZONE) m |= INPUT_BITS.DOWN;
    if (b[14]?.pressed || ax0 < -STICK_DEADZONE) m |= INPUT_BITS.LEFT;
    if (b[15]?.pressed || ax0 > STICK_DEADZONE) m |= INPUT_BITS.RIGHT;

    // Face Buttons: X/Square -> L, Y/Triangle -> M, B/Circle -> H, A/Cross -> S
    if (b[2]?.pressed) m |= INPUT_BITS.L;
    if (b[3]?.pressed) m |= INPUT_BITS.M;
    if (b[1]?.pressed) m |= INPUT_BITS.H;
    if (b[0]?.pressed) m |= INPUT_BITS.S;

    // Shoulders & Triggers: RB -> DASH, RT -> SUPER, LB -> BURST, LT -> THROW (L+M)
    if (b[5]?.pressed) m |= INPUT_BITS.DASH;
    if (b[7]?.pressed || (b[7]?.value ?? 0) > 0.5) m |= INPUT_BITS.SUPER;
    if (b[4]?.pressed) m |= INPUT_BITS.BURST;
    if (b[6]?.pressed || (b[6]?.value ?? 0) > 0.5) m |= INPUT_BITS.L | INPUT_BITS.M;

    if (b[9]?.pressed) {
      startHeldNow = true;
    }

    masks[slotIndex] = m;
    slotIndex++;
  }

  const pausePressed = startHeldNow && !prevStartHeld;
  prevStartHeld = startHeldNow;

  return { masks, connectedNames, pausePressed };
}
