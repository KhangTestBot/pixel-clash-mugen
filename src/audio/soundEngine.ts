import type { MatchState } from "@/engine/types";
import type { StageDef } from "@/stages/stages";

type SfxKind =
  | "hit"
  | "slash"
  | "block"
  | "super_flash"
  | "burst"
  | "bounce"
  | "dust"
  | "ko"
  | "round_fight"
  | "ui_move"
  | "ui_confirm"
  | "ui_back";

const NOTE_FREQ: Readonly<Record<string, number>> = {
  A2: 110.0,
  C3: 130.81,
  D3: 146.83,
  E3: 164.81,
  F3: 174.61,
  G3: 196.0,
  A3: 220.0,
  B3: 246.94,
  C4: 261.63,
  D4: 293.66,
  E4: 329.63,
  F4: 349.23,
  G4: 392.0,
  A4: 440.0,
  B4: 493.88,
  C5: 523.25,
  D5: 587.33,
  E5: 659.25,
};

const BGM_PATTERNS: Readonly<
  Record<
    StageDef["bgmTheme"],
    { tempoBpm: number; lead: readonly string[]; bass: readonly string[] }
  >
> = {
  shibuya: {
    tempoBpm: 142,
    lead: [
      "A4",
      "C5",
      "E5",
      "D5",
      "C5",
      "A4",
      "G4",
      "A4",
      "F4",
      "A4",
      "C5",
      "E5",
      "D5",
      "C5",
      "B4",
      "G4",
    ],
    bass: [
      "A2",
      "A2",
      "A3",
      "A2",
      "G3",
      "G3",
      "E3",
      "G3",
      "F3",
      "F3",
      "C3",
      "F3",
      "G3",
      "G3",
      "E3",
      "G3",
    ],
  },
  sakura: {
    tempoBpm: 132,
    lead: [
      "E4",
      "F4",
      "A4",
      "B4",
      "C5",
      "B4",
      "A4",
      "F4",
      "E4",
      "A4",
      "B4",
      "E5",
      "C5",
      "B4",
      "A4",
      "E4",
    ],
    bass: [
      "A2",
      "E3",
      "A2",
      "E3",
      "F3",
      "C3",
      "F3",
      "C3",
      "D3",
      "A2",
      "D3",
      "A2",
      "E3",
      "B3",
      "E3",
      "E3",
    ],
  },
  crater: {
    tempoBpm: 156,
    lead: [
      "D4",
      "F4",
      "A4",
      "D5",
      "C5",
      "A4",
      "G4",
      "F4",
      "E4",
      "G4",
      "B4",
      "E5",
      "D5",
      "C5",
      "A4",
      "E4",
    ],
    bass: [
      "D3",
      "D3",
      "A2",
      "D3",
      "C3",
      "C3",
      "G3",
      "C3",
      "F3",
      "F3",
      "C3",
      "F3",
      "A2",
      "A2",
      "E3",
      "A2",
    ],
  },
  final_valley: {
    tempoBpm: 148,
    lead: [
      "E4",
      "G4",
      "B4",
      "E5",
      "D5",
      "B4",
      "A4",
      "G4",
      "F4",
      "A4",
      "C5",
      "D5",
      "E5",
      "D5",
      "B4",
      "A4",
    ],
    bass: [
      "E3",
      "E3",
      "B3",
      "E3",
      "D3",
      "D3",
      "A2",
      "D3",
      "C3",
      "C3",
      "G3",
      "C3",
      "B3",
      "A2",
      "E3",
      "E3",
    ],
  },
};

class RetroArcadeAudio {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private unlocked = false;
  private listenersAttached = false;

  public sfxEnabled = true;
  public bgmEnabled = false;
  private currentTheme: StageDef["bgmTheme"] = "shibuya";
  private bgmTimer: ReturnType<typeof setInterval> | null = null;
  private bgmStep = 0;

  /** Rollback deduplication set so re-simulated frames never double-trigger SFX */
  private playedEventKeys = new Set<string>();
  private lastRoundPhase = "";

  public installUnlockListeners(): void {
    if (typeof window === "undefined" || this.listenersAttached) return;
    this.listenersAttached = true;

    const unlockHandler = () => {
      this.unlock();
    };

    window.addEventListener("pointerdown", unlockHandler, { passive: true });
    window.addEventListener("touchstart", unlockHandler, { passive: true });
    window.addEventListener("keydown", unlockHandler, { passive: true });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && this.ctx?.state === "suspended") {
        void this.ctx.resume();
      }
    });
  }

  /**
   * Unlock AudioContext on first user gesture (mandatory on iOS Safari & mobile WebKit).
   */
  public unlock(): void {
    if (typeof window === "undefined") return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.buildNoiseBuffer();
    }

    if (this.ctx.state === "suspended") {
      void this.ctx.resume();
    }

    if (!this.unlocked && this.ctx) {
      // Play a 1-sample silent buffer to satisfy strict iOS Safari audio unlock
      const silent = this.ctx.createBuffer(1, 1, 22050);
      const src = this.ctx.createBufferSource();
      src.buffer = silent;
      src.connect(this.ctx.destination);
      src.start(0);
      this.unlocked = true;
    }
  }

  private buildNoiseBuffer(): void {
    if (!this.ctx) return;
    const length = Math.floor(this.ctx.sampleRate * 0.25);
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let seed = 0x13579bdf;
    for (let i = 0; i < length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      data[i] = (seed / 0xffffffff) * 2 - 1;
    }
    this.noiseBuffer = buffer;
  }

  private playTone(
    type: OscillatorType,
    startFreq: number,
    endFreq: number,
    durationSec: number,
    gainPeak: number,
    delaySec: number = 0,
  ): void {
    if (!this.ctx || !this.sfxEnabled || this.ctx.state !== "running") return;
    const t0 = this.ctx.currentTime + delaySec;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, t0);
    if (endFreq !== startFreq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t0 + durationSec);
    }

    gain.gain.setValueAtTime(gainPeak, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + durationSec);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(t0);
    osc.stop(t0 + durationSec + 0.01);
  }

  private playNoise(durationSec: number, filterFreq: number, gainPeak: number): void {
    if (!this.ctx || !this.noiseBuffer || !this.sfxEnabled || this.ctx.state !== "running") return;
    const t0 = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(filterFreq, t0);
    filter.Q.setValueAtTime(1.4, t0);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(gainPeak, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + durationSec);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(t0);
    src.stop(t0 + durationSec);
  }

  public playSfx(kind: SfxKind): void {
    this.unlock();
    if (!this.sfxEnabled) return;

    switch (kind) {
      case "hit":
        this.playTone("square", 210, 58, 0.09, 0.16);
        this.playNoise(0.06, 950, 0.14);
        break;
      case "slash":
        this.playNoise(0.11, 2800, 0.18);
        this.playTone("sawtooth", 680, 140, 0.11, 0.12);
        break;
      case "block":
        this.playTone("triangle", 620, 420, 0.07, 0.15);
        this.playTone("square", 930, 660, 0.06, 0.09, 0.015);
        break;
      case "super_flash":
        this.playTone("square", 261.63, 523.25, 0.14, 0.16, 0);
        this.playTone("square", 329.63, 659.25, 0.16, 0.16, 0.06);
        this.playTone("sawtooth", 523.25, 1046.5, 0.28, 0.18, 0.12);
        break;
      case "burst":
        this.playNoise(0.18, 1600, 0.2);
        this.playTone("sawtooth", 180, 740, 0.2, 0.16);
        break;
      case "bounce":
        this.playTone("triangle", 150, 42, 0.14, 0.2);
        this.playNoise(0.08, 500, 0.12);
        break;
      case "dust":
        this.playNoise(0.05, 1200, 0.06);
        break;
      case "ko":
        this.playNoise(0.24, 700, 0.24);
        this.playTone("sawtooth", 340, 55, 0.42, 0.22);
        this.playTone("square", 220, 44, 0.45, 0.16, 0.04);
        break;
      case "round_fight":
        this.playTone("square", 440, 440, 0.08, 0.12, 0);
        this.playTone("square", 587.33, 587.33, 0.16, 0.15, 0.09);
        break;
      case "ui_move":
        this.playTone("square", 520, 620, 0.035, 0.07);
        break;
      case "ui_confirm":
        this.playTone("square", 523.25, 783.99, 0.09, 0.11);
        break;
      case "ui_back":
        this.playTone("square", 420, 260, 0.08, 0.09);
        break;
    }
  }

  /**
   * Synchronize live MatchState events with arcade SFX without re-firing rolled-back frames.
   */
  public syncMatchAudio(state: MatchState): void {
    if (state.frame <= 2) {
      this.playedEventKeys.clear();
    } else if (this.playedEventKeys.size > 256) {
      const first = this.playedEventKeys.values().next().value;
      if (first) this.playedEventKeys.delete(first);
    }

    if (state.roundPhase !== this.lastRoundPhase) {
      if (state.roundPhase === "fighting") {
        this.playSfx("round_fight");
      }
      this.lastRoundPhase = state.roundPhase;
    }

    for (const ev of state.events) {
      if (state.frame - ev.frame > 3) continue;
      const key = `${ev.frame}:${ev.kind}:${ev.slot}:${ev.callout ?? ""}`;
      if (this.playedEventKeys.has(key)) continue;
      this.playedEventKeys.add(key);

      switch (ev.kind) {
        case "hitspark":
          this.playSfx("hit");
          break;
        case "slashspark":
          this.playSfx("slash");
          break;
        case "blockspark":
          this.playSfx("block");
          break;
        case "super_flash":
          this.playSfx("super_flash");
          break;
        case "burst_wave":
          this.playSfx("burst");
          break;
        case "wall_bounce":
        case "ground_bounce":
          this.playSfx("bounce");
          break;
        case "dust":
          this.playSfx("dust");
          break;
        case "ko_flash":
          this.playSfx("ko");
          break;
      }
    }
  }

  public setBgm(enabled: boolean, theme?: StageDef["bgmTheme"]): void {
    if (theme) this.currentTheme = theme;
    this.bgmEnabled = enabled;

    if (this.bgmTimer) {
      clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
    if (!enabled) return;

    this.unlock();
    const pattern = BGM_PATTERNS[this.currentTheme];
    const stepMs = Math.round((60 / pattern.tempoBpm / 2) * 1000);

    this.bgmTimer = setInterval(() => {
      if (!this.bgmEnabled || !this.ctx || this.ctx.state !== "running") return;
      const p = BGM_PATTERNS[this.currentTheme];
      const idx = this.bgmStep % p.lead.length;
      this.bgmStep++;

      const leadHz = NOTE_FREQ[p.lead[idx]] ?? 440;
      const bassHz = NOTE_FREQ[p.bass[idx]] ?? 110;

      const t0 = this.ctx.currentTime;
      // Chiptune Pulse Lead
      const oscL = this.ctx.createOscillator();
      const gainL = this.ctx.createGain();
      oscL.type = "square";
      oscL.frequency.setValueAtTime(leadHz, t0);
      gainL.gain.setValueAtTime(0.045, t0);
      gainL.gain.exponentialRampToValueAtTime(0.001, t0 + stepMs / 1100);
      oscL.connect(gainL);
      gainL.connect(this.ctx.destination);
      oscL.start(t0);
      oscL.stop(t0 + stepMs / 1000);

      // Chiptune Triangle Bass
      const oscB = this.ctx.createOscillator();
      const gainB = this.ctx.createGain();
      oscB.type = "triangle";
      oscB.frequency.setValueAtTime(bassHz, t0);
      gainB.gain.setValueAtTime(0.065, t0);
      gainB.gain.exponentialRampToValueAtTime(0.001, t0 + stepMs / 1050);
      oscB.connect(gainB);
      gainB.connect(this.ctx.destination);
      oscB.start(t0);
      oscB.stop(t0 + stepMs / 1000);
    }, stepMs);
  }

  public resetHistory(): void {
    this.playedEventKeys.clear();
    this.lastRoundPhase = "";
  }
}

export const arcadeAudio = new RetroArcadeAudio();
