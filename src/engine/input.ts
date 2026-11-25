import type { Facing } from "./fixed";
import type { InputBufferEntry, MotionType, NumpadDirection } from "./types";

/**
 * Deterministic 16-bit Input Bitmask (2 bytes per player per frame over WebRTC/Relay)
 */
export const INPUT_BITS = {
  UP: 1 << 0,
  DOWN: 1 << 1,
  LEFT: 1 << 2,
  RIGHT: 1 << 3,
  L: 1 << 4,
  M: 1 << 5,
  H: 1 << 6,
  S: 1 << 7,
  DASH: 1 << 8,
  SUPER: 1 << 9,
  BURST: 1 << 10,
  SIMPLE_MODE: 1 << 11,
} as const;

export const INPUT_HISTORY_CAPACITY = 20;
export const MOTION_BUFFER_WINDOW = 14;
export const BUTTON_BUFFER_WINDOW = 6;
export const DASH_TAP_WINDOW = 10;

/**
 * Tournament-standard SOCD cleaner:
 * LEFT + RIGHT => Neutral, UP + DOWN => Neutral.
 */
export function cleanSocd(mask: number): number {
  let out = mask & 0xffff;
  const lr = INPUT_BITS.LEFT | INPUT_BITS.RIGHT;
  const ud = INPUT_BITS.UP | INPUT_BITS.DOWN;
  if ((out & lr) === lr) {
    out &= ~lr;
  }
  if ((out & ud) === ud) {
    out &= ~ud;
  }
  return out;
}

/**
 * Convert world cardinal bits into facing-relative Numpad direction (1..9):
 *   7 8 9
 *   4 5 6   (6 = toward opponent, 4 = away from opponent)
 *   1 2 3
 */
export function maskToNumpadDirection(mask: number, facing: Facing): NumpadDirection {
  const cleaned = cleanSocd(mask);
  let dx = 0;
  if (cleaned & INPUT_BITS.RIGHT) dx = 1;
  else if (cleaned & INPUT_BITS.LEFT) dx = -1;

  // Flip relative to facing so 6 is always forward
  const relX = dx * facing;

  let dy = 0;
  if (cleaned & INPUT_BITS.UP) dy = 1;
  else if (cleaned & INPUT_BITS.DOWN) dy = -1;

  if (dy === -1) {
    if (relX === -1) return 1;
    if (relX === 1) return 3;
    return 2;
  }
  if (dy === 1) {
    if (relX === -1) return 7;
    if (relX === 1) return 9;
    return 8;
  }
  if (relX === -1) return 4;
  if (relX === 1) return 6;
  return 5;
}

/** Append current frame's input to fixed-size rolling input buffer */
export function pushInputBuffer(
  history: InputBufferEntry[],
  frame: number,
  rawMask: number,
  prevMask: number,
  facing: Facing,
): InputBufferEntry {
  const cleaned = cleanSocd(rawMask);
  const cleanedPrev = cleanSocd(prevMask);
  const pressedMask = cleaned & ~cleanedPrev;
  const entry: InputBufferEntry = {
    frame,
    rawMask: cleaned,
    direction: maskToNumpadDirection(cleaned, facing),
    pressedMask,
  };
  history.push(entry);
  if (history.length > INPUT_HISTORY_CAPACITY) {
    history.shift();
  }
  return entry;
}

/** Recompute buffered relative directions if fighter crossed up (changed facing) */
export function refreshHistoryDirections(history: InputBufferEntry[], facing: Facing): void {
  for (let i = 0; i < history.length; i++) {
    history[i].direction = maskToNumpadDirection(history[i].rawMask, facing);
  }
}

/** Check if a button bit was newly pressed within the last `windowFrames` frames */
export function wasButtonBuffered(
  history: InputBufferEntry[],
  currentFrame: number,
  buttonBit: number,
  windowFrames: number = BUTTON_BUFFER_WINDOW,
): boolean {
  const minFrame = currentFrame - windowFrames + 1;
  for (let i = history.length - 1; i >= 0; i--) {
    const item = history[i];
    if (item.frame < minFrame) break;
    if ((item.pressedMask & buttonBit) !== 0) return true;
  }
  return false;
}

/** Check 2-frame lenient simultaneous L+M throw input or dedicated THROW/BURST chord */
export function wasChordBuffered(
  history: InputBufferEntry[],
  currentFrame: number,
  bitA: number,
  bitB: number,
  windowFrames: number = 3,
): boolean {
  const latest = history[history.length - 1];
  if (!latest) return false;
  const bothHeldNow = (latest.rawMask & (bitA | bitB)) === (bitA | bitB);
  if (!bothHeldNow) return false;
  const aRecent = wasButtonBuffered(history, currentFrame, bitA, windowFrames);
  const bRecent = wasButtonBuffered(history, currentFrame, bitB, windowFrames);
  return aRecent && bRecent;
}

/**
 * Match ordered sequence of direction predicates inside rolling buffer window.
 * Supports lenient diagonals/cardinals just like modern anime fighters & MUGEN.
 */
function matchSequenceInWindow(
  history: InputBufferEntry[],
  currentFrame: number,
  windowFrames: number,
  predicates: ReadonlyArray<(dir: NumpadDirection) => boolean>,
): boolean {
  const minFrame = currentFrame - windowFrames;
  let stepIndex = predicates.length - 1;

  for (let i = history.length - 1; i >= 0 && stepIndex >= 0; i--) {
    const entry = history[i];
    if (entry.frame < minFrame) break;
    if (predicates[stepIndex](entry.direction)) {
      stepIndex--;
    }
  }
  return stepIndex < 0;
}

const isDown = (d: NumpadDirection) => d === 2;
const isDownForward = (d: NumpadDirection) => d === 3;
const isForward = (d: NumpadDirection) => d === 6;
const isDownBack = (d: NumpadDirection) => d === 1;
const isBack = (d: NumpadDirection) => d === 4;
const isNeutral = (d: NumpadDirection) => d === 5 || d === 8 || d === 2;

/**
 * Detect MUGEN / Anime Fighter motion commands in the 14-frame rolling window.
 */
export function detectMotion(
  history: InputBufferEntry[],
  currentFrame: number,
  motion: MotionType,
): boolean {
  switch (motion) {
    case "none":
      return true;

    case "236":
      // Down -> Down-Forward -> Forward (also accepts 2 -> 6 lenient shortcut if 3 was 1-frame skipped on keyboard)
      return (
        matchSequenceInWindow(history, currentFrame, MOTION_BUFFER_WINDOW, [
          isDown,
          isDownForward,
          isForward,
        ]) || matchSequenceInWindow(history, currentFrame, 10, [isDown, isForward])
      );

    case "214":
      return (
        matchSequenceInWindow(history, currentFrame, MOTION_BUFFER_WINDOW, [
          isDown,
          isDownBack,
          isBack,
        ]) || matchSequenceInWindow(history, currentFrame, 10, [isDown, isBack])
      );

    case "623":
      // Dragon Punch: Forward -> Down -> Down-Forward (or Forward -> Down -> Forward)
      return (
        matchSequenceInWindow(history, currentFrame, MOTION_BUFFER_WINDOW, [
          isForward,
          isDown,
          isDownForward,
        ]) ||
        matchSequenceInWindow(history, currentFrame, MOTION_BUFFER_WINDOW, [
          isForward,
          isDown,
          (d) => d === 3 || d === 6,
        ])
      );

    case "22":
      return matchSequenceInWindow(history, currentFrame, 12, [isDown, isNeutral, isDown]);

    case "66":
      return matchSequenceInWindow(history, currentFrame, DASH_TAP_WINDOW, [
        isForward,
        (d) => d === 5,
        isForward,
      ]);

    case "44":
      return matchSequenceInWindow(history, currentFrame, DASH_TAP_WINDOW, [
        isBack,
        (d) => d === 5,
        isBack,
      ]);

    case "236236":
      return matchSequenceInWindow(history, currentFrame, 20, [
        isDown,
        isForward,
        isDown,
        isForward,
      ]);

    case "214214":
      return matchSequenceInWindow(history, currentFrame, 20, [isDown, isBack, isDown, isBack]);
  }
}

/** Consume buffered button presses once an action triggers so a single tap doesn't double-fire */
export function consumeBufferedButtons(history: InputBufferEntry[]): void {
  for (let i = 0; i < history.length; i++) {
    history[i].pressedMask = 0;
  }
}
