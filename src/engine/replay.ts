/**
 * Deterministic Input Replay Format (Tiny JSON ~2-8 KB per full match!)
 * Run-Length Encodes per-frame [p1Mask, p2Mask] pairs so both Local & Online matches
 * can be saved, shared, downloaded, and re-simulated identically at 60Hz.
 */

export interface ReplaySpan {
  /** Number of consecutive frames with identical (p1, p2) masks */
  readonly count: number;
  readonly p1: number;
  readonly p2: number;
}

export interface MatchReplayData {
  readonly version: 1;
  readonly id: string;
  readonly createdAtIso: string;
  readonly mode: "arcade" | "versus" | "online" | "training";
  readonly p1FighterId: string;
  readonly p2FighterId: string;
  readonly p1Palette: number;
  readonly p2Palette: number;
  readonly p1Name: string;
  readonly p2Name: string;
  readonly stageId: string;
  readonly seed: number;
  readonly roundsToWin: number;
  readonly totalFrames: number;
  readonly finalChecksum: number;
  readonly spans: readonly ReplaySpan[];
}

export class ReplayRecorder {
  private spans: Array<{ count: number; p1: number; p2: number }> = [];
  private frameCount = 0;

  recordFrame(p1Mask: number, p2Mask: number): void {
    const p1 = p1Mask & 0xffff;
    const p2 = p2Mask & 0xffff;
    const last = this.spans[this.spans.length - 1];
    if (last && last.p1 === p1 && last.p2 === p2) {
      last.count++;
    } else {
      this.spans.push({ count: 1, p1, p2 });
    }
    this.frameCount++;
  }

  reset(): void {
    this.spans = [];
    this.frameCount = 0;
  }

  getTotalFrames(): number {
    return this.frameCount;
  }

  finalize(meta: {
    id: string;
    createdAtIso: string;
    mode: MatchReplayData["mode"];
    p1FighterId: string;
    p2FighterId: string;
    p1Palette: number;
    p2Palette: number;
    p1Name: string;
    p2Name: string;
    stageId: string;
    seed: number;
    roundsToWin: number;
    finalChecksum: number;
  }): MatchReplayData {
    return {
      version: 1,
      ...meta,
      totalFrames: this.frameCount,
      spans: this.spans.map((s) => ({ ...s })),
    };
  }
}

export function expandReplayInputs(replay: MatchReplayData): Array<[number, number]> {
  const frames: Array<[number, number]> = [];
  for (const span of replay.spans) {
    for (let i = 0; i < span.count; i++) {
      frames.push([span.p1, span.p2]);
    }
  }
  return frames;
}

const REPLAY_STORAGE_KEY = "pixel_clash_replays_v1";
const MAX_SAVED_REPLAYS = 12;

export function loadSavedReplays(): MatchReplayData[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(REPLAY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is MatchReplayData =>
        typeof item === "object" &&
        item !== null &&
        (item as MatchReplayData).version === 1 &&
        Array.isArray((item as MatchReplayData).spans),
    );
  } catch {
    return [];
  }
}

export function saveReplayToStorage(replay: MatchReplayData): MatchReplayData[] {
  if (typeof window === "undefined") return [replay];
  const current = loadSavedReplays().filter((r) => r.id !== replay.id);
  const updated = [replay, ...current].slice(0, MAX_SAVED_REPLAYS);
  try {
    window.localStorage.setItem(REPLAY_STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // Ignore storage quota overflow gracefully
  }
  return updated;
}

export function deleteSavedReplay(replayId: string): MatchReplayData[] {
  if (typeof window === "undefined") return [];
  const updated = loadSavedReplays().filter((r) => r.id !== replayId);
  try {
    window.localStorage.setItem(REPLAY_STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // Ignore
  }
  return updated;
}
