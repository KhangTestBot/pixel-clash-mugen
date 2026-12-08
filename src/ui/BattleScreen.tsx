"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { arcadeAudio } from "@/audio/soundEngine";
import {
  computeChecksum,
  computeCpuInputMask,
  createMatchState,
  expandReplayInputs,
  formatChecksumHex,
  INPUT_BITS,
  INTERNAL_HEIGHT,
  INTERNAL_WIDTH,
  ReplayRecorder,
  saveReplayToStorage,
  stepMatch,
  type AiDifficulty,
  type MatchReplayData,
  type MatchState,
  type NumpadDirection,
} from "@/engine";
import type { FighterRegistry } from "@/engine/world";
import {
  buildCodeToBitLookup,
  isCoarseTouchDevice,
  triggerHaptic,
  type GameSettings,
  type TouchHudSettings,
} from "@/input/controlsConfig";
import { pollGamepads } from "@/input/gamepadPoller";
import { AfterimageTracker, renderBattleScene } from "@/renderer/battleRenderer";
import { STAGE_LIST, STAGE_REGISTRY } from "@/stages/stages";
import { CommandListModal } from "./CommandListModal";
import { TouchArcadePad } from "./TouchArcadePad";

export type DummyBehavior = "stand" | "crouch" | "auto_block" | "jump" | "counter_jab" | "cpu_spar";

interface BattleScreenProps {
  readonly mode: "arcade" | "versus" | "training" | "replay";
  readonly registry: FighterRegistry;
  readonly p1FighterId: string;
  readonly p2FighterId: string;
  readonly p1Palette: number;
  readonly p2Palette: number;
  readonly stageId: string;
  readonly p2IsCpu: boolean;
  readonly cpuDifficulty: AiDifficulty;
  readonly arcadeStageIndex?: number;
  readonly replayToWatch?: MatchReplayData;
  readonly settings: GameSettings;
  readonly onUpdateTouchSettings: (next: TouchHudSettings) => void;
  readonly onNextArcadeStage?: () => void;
  readonly onChangeCharacters: () => void;
  readonly onExitToTitle: () => void;
}

const DIR_ARROWS: Readonly<Record<NumpadDirection, string>> = {
  1: "↙",
  2: "↓",
  3: "↘",
  4: "←",
  5: "•",
  6: "→",
  7: "↖",
  8: "↑",
  9: "↗",
};

interface InputHistoryItem {
  frame: number;
  dir: NumpadDirection;
  buttons: string[];
}

export function BattleScreen({
  mode,
  registry,
  p1FighterId,
  p2FighterId,
  p1Palette,
  p2Palette,
  stageId,
  p2IsCpu,
  cpuDifficulty,
  arcadeStageIndex = 1,
  replayToWatch,
  settings,
  onUpdateTouchSettings,
  onNextArcadeStage,
  onChangeCharacters,
  onExitToTitle,
}: BattleScreenProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [paused, setPaused] = useState(false);
  const [commandListOpen, setCommandListOpen] = useState(false);
  const [hudEditMode, setHudEditMode] = useState(false);
  const [matchOverOutcome, setMatchOverOutcome] = useState<"none" | "p1" | "p2" | "draw">("none");
  const [savedReplay, setSavedReplay] = useState<MatchReplayData | null>(null);
  const [replaySpeed, setReplaySpeed] = useState<1 | 2>(1);

  // Training Dojo state
  const [showBoxes, setShowBoxes] = useState(mode === "training");
  const [dummyBehavior, setDummyBehavior] = useState<DummyBehavior>("auto_block");
  const [trainingHud, setTrainingHud] = useState<{
    advantage: number;
    scaling: number;
    comboDmg: number;
    checksum: string;
    history: InputHistoryItem[];
  }>({
    advantage: 0,
    scaling: 100,
    comboDmg: 0,
    checksum: "0x00000000",
    history: [],
  });

  const [isTouchClient] = useState<boolean>(() => isCoarseTouchDevice());

  const p1Lookup = useMemo(() => buildCodeToBitLookup(settings.p1Keys), [settings.p1Keys]);
  const p2Lookup = useMemo(() => buildCodeToBitLookup(settings.p2Keys), [settings.p2Keys]);

  const keysHeldRef = useRef<Set<string>>(new Set());
  const touchMaskRef = useRef<number>(0);
  const matchStateRef = useRef<MatchState | null>(null);
  const recorderRef = useRef(new ReplayRecorder());
  const afterimagesRef = useRef(new AfterimageTracker());
  const replayFramesRef = useRef<Array<[number, number]>>([]);
  const replayCursorRef = useRef(0);
  const lastHapticFrameRef = useRef(-99);
  const trainingIdleFramesRef = useRef(0);

  const liveOptsRef = useRef({
    paused: false,
    hudEditMode: false,
    showBoxes: mode === "training",
    dummyBehavior: "auto_block" as DummyBehavior,
    replaySpeed: 1 as 1 | 2,
    settings,
    p1Lookup,
    p2Lookup,
  });

  useEffect(() => {
    liveOptsRef.current = {
      paused,
      hudEditMode,
      showBoxes,
      dummyBehavior,
      replaySpeed,
      settings,
      p1Lookup,
      p2Lookup,
    };
  }, [paused, hudEditMode, showBoxes, dummyBehavior, replaySpeed, settings, p1Lookup, p2Lookup]);

  // Configure stage chiptune BGM
  useEffect(() => {
    arcadeAudio.sfxEnabled = settings.sfxEnabled;
    const st = STAGE_REGISTRY[stageId] ?? STAGE_LIST[0];
    arcadeAudio.setBgm(settings.bgmEnabled, st.bgmTheme);
    return () => {
      arcadeAudio.setBgm(false);
    };
  }, [settings.bgmEnabled, settings.sfxEnabled, stageId]);

  const setupSimulationRefs = useCallback(() => {
    const seed = replayToWatch ? replayToWatch.seed : 0x20261124 + arcadeStageIndex * 77;
    const state = createMatchState(registry, {
      p1FighterId: replayToWatch ? replayToWatch.p1FighterId : p1FighterId,
      p2FighterId: replayToWatch ? replayToWatch.p2FighterId : p2FighterId,
      p1Palette: replayToWatch ? replayToWatch.p1Palette : p1Palette,
      p2Palette: replayToWatch ? replayToWatch.p2Palette : p2Palette,
      stageId: replayToWatch ? replayToWatch.stageId : stageId,
      seed,
      roundsToWin: replayToWatch ? replayToWatch.roundsToWin : mode === "training" ? 99 : 2,
      skipIntro: mode === "training",
    });

    if (mode === "training") {
      state.fighters[0].meter = 3000;
      state.fighters[1].meter = 3000;
    }

    matchStateRef.current = state;
    recorderRef.current.reset();
    afterimagesRef.current.clear();
    arcadeAudio.resetHistory();

    if (mode === "replay" && replayToWatch) {
      replayFramesRef.current = expandReplayInputs(replayToWatch);
      replayCursorRef.current = 0;
    }
  }, [
    arcadeStageIndex,
    mode,
    p1FighterId,
    p1Palette,
    p2FighterId,
    p2Palette,
    registry,
    replayToWatch,
    stageId,
  ]);

  useEffect(() => {
    setupSimulationRefs();
  }, [setupSimulationRefs]);

  const handleRestartMatch = useCallback(() => {
    setupSimulationRefs();
    setMatchOverOutcome("none");
    setSavedReplay(null);
    setPaused(false);
  }, [setupSimulationRefs]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Escape") {
        e.preventDefault();
        setCommandListOpen((open) => {
          if (open) return false;
          setPaused((p) => !p);
          return false;
        });
        return;
      }
      if (liveOptsRef.current.p1Lookup[e.code] || liveOptsRef.current.p2Lookup[e.code]) {
        e.preventDefault();
        keysHeldRef.current.add(e.code);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keysHeldRef.current.delete(e.code);
    };
    const onBlur = () => {
      keysHeldRef.current.clear();
      touchMaskRef.current = 0;
    };

    window.addEventListener("keydown", onKeyDown, { passive: false });
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);

    let rafId = 0;
    let lastTime = performance.now();
    let acc = 0;
    const STEP_MS = 1000 / 60;

    const computeTrainingDummyMask = (state: MatchState, behavior: DummyBehavior): number => {
      const p1 = state.fighters[0];
      const dummy = state.fighters[1];
      const awayBit = dummy.x >= p1.x ? INPUT_BITS.RIGHT : INPUT_BITS.LEFT;

      switch (behavior) {
        case "stand":
          return 0;
        case "crouch":
          return INPUT_BITS.DOWN;
        case "jump":
          return INPUT_BITS.UP;
        case "auto_block": {
          if (p1.status === "attack" || state.projectiles.length > 0) {
            const moveId = p1.currentMoveId ?? "";
            const isLow = moveId.includes("crouch_l") || moveId.includes("crouch_m");
            return isLow ? awayBit | INPUT_BITS.DOWN : awayBit;
          }
          return 0;
        }
        case "counter_jab": {
          if (dummy.status === "block_stand" || dummy.status === "block_crouch") {
            return INPUT_BITS.L;
          }
          if (p1.status === "attack") return awayBit;
          return 0;
        }
        case "cpu_spar": {
          const def = registry[dummy.fighterId];
          return def ? computeCpuInputMask(state, 1, def, "normal") : 0;
        }
      }
    };

    const tick = (now: number) => {
      acc += Math.min(64, now - lastTime);
      lastTime = now;

      const opts = liveOptsRef.current;
      const padSnap = pollGamepads();
      if (padSnap.pausePressed) {
        setPaused((p) => !p);
      }

      const state = matchStateRef.current;
      if (state && !opts.paused && !opts.hudEditMode) {
        const stepsMultiplier = mode === "replay" ? opts.replaySpeed : 1;

        while (acc >= STEP_MS) {
          acc -= STEP_MS;

          for (let s = 0; s < stepsMultiplier; s++) {
            if (mode === "replay") {
              if (replayCursorRef.current < replayFramesRef.current.length) {
                const [rp1, rp2] = replayFramesRef.current[replayCursorRef.current++];
                stepMatch(state, rp1, rp2, registry);
              }
              continue;
            }

            let p1Mask = opts.settings.simpleInputP1 ? INPUT_BITS.SIMPLE_MODE : 0;
            let p2Mask = opts.settings.simpleInputP2 ? INPUT_BITS.SIMPLE_MODE : 0;

            keysHeldRef.current.forEach((code) => {
              if (opts.p1Lookup[code]) p1Mask |= opts.p1Lookup[code];
              if (opts.p2Lookup[code]) p2Mask |= opts.p2Lookup[code];
            });

            p1Mask |= padSnap.masks[0] | touchMaskRef.current;
            p2Mask |= padSnap.masks[1];

            if (mode === "training") {
              p2Mask = computeTrainingDummyMask(state, opts.dummyBehavior);
              // Keep timer infinite & auto-regenerate HP/Meter when neutral
              state.timerFrames = 99 * 60;
              if (
                state.fighters[0].status === "idle" &&
                state.fighters[1].status !== "hitstun" &&
                state.fighters[1].status !== "launch"
              ) {
                trainingIdleFramesRef.current++;
                if (trainingIdleFramesRef.current > 40) {
                  state.fighters[0].hp = state.fighters[0].maxHp;
                  state.fighters[0].recoverableHp = state.fighters[0].maxHp;
                  state.fighters[1].hp = state.fighters[1].maxHp;
                  state.fighters[1].recoverableHp = state.fighters[1].maxHp;
                  state.fighters[0].meter = 3000;
                  state.fighters[1].meter = 3000;
                  state.fighters[0].burstAvailable = true;
                  state.fighters[0].burstMeter = 1000;
                  state.fighters[1].burstAvailable = true;
                  state.fighters[1].burstMeter = 1000;
                }
              } else {
                trainingIdleFramesRef.current = 0;
              }
            } else if (p2IsCpu) {
              const botDef = registry[state.fighters[1].fighterId];
              if (botDef) {
                p2Mask = computeCpuInputMask(state, 1, botDef, cpuDifficulty);
              }
            }

            const wasMatchOver = state.roundPhase === "match_over";
            if (!wasMatchOver) {
              recorderRef.current.recordFrame(p1Mask, p2Mask);
            }

            stepMatch(state, p1Mask, p2Mask, registry);
            arcadeAudio.syncMatchAudio(state);

            // Haptic pulse on Android for heavy impacts / Super / KO
            if (opts.settings.touch.haptics && state.frame - lastHapticFrameRef.current > 8) {
              const majorEvent = state.events.find(
                (ev) =>
                  ev.frame === state.frame &&
                  (ev.kind === "super_flash" ||
                    ev.kind === "ko_flash" ||
                    ev.kind === "wall_bounce" ||
                    ev.kind === "slashspark"),
              );
              if (majorEvent) {
                lastHapticFrameRef.current = state.frame;
                triggerHaptic(majorEvent.kind === "ko_flash" ? 35 : 15, true);
              }
            }

            // Detect fresh transition into match_over
            if (!wasMatchOver && state.roundPhase === "match_over") {
              const outcome =
                state.wins[0] > state.wins[1]
                  ? "p1"
                  : state.wins[1] > state.wins[0]
                    ? "p2"
                    : "draw";
              setMatchOverOutcome(outcome);

              const def1 = registry[state.fighters[0].fighterId];
              const def2 = registry[state.fighters[1].fighterId];
              const replayObj = recorderRef.current.finalize({
                id: `rep_${state.frame}_${computeChecksum(state).toString(16)}`,
                createdAtIso: new Date().toISOString(),
                mode: mode === "arcade" ? "arcade" : "versus",
                p1FighterId: state.fighters[0].fighterId,
                p2FighterId: state.fighters[1].fighterId,
                p1Palette: state.fighters[0].paletteIndex,
                p2Palette: state.fighters[1].paletteIndex,
                p1Name: def1?.name ?? "P1",
                p2Name: def2?.name ?? "P2",
                stageId: state.stageId,
                seed: 0x20261124 + arcadeStageIndex * 77,
                roundsToWin: state.roundsToWin,
                finalChecksum: computeChecksum(state),
              });
              saveReplayToStorage(replayObj);
              setSavedReplay(replayObj);
            }
          }
        }

        const ctx = canvasRef.current?.getContext("2d");
        if (ctx) {
          renderBattleScene(ctx, state, registry, afterimagesRef.current, {
            showBoxes: opts.showBoxes,
            p1Label: registry[state.fighters[0].fighterId]?.name,
            p2Label: p2IsCpu
              ? `${registry[state.fighters[1].fighterId]?.name} [CPU]`
              : registry[state.fighters[1].fighterId]?.name,
          });
        }

        if (mode === "training" && state.frame % 4 === 0) {
          const hist: InputHistoryItem[] = state.fighters[0].inputHistory
            .filter((e) => e.pressedMask !== 0 || e.frame % 8 === 0)
            .slice(-8)
            .reverse()
            .map((e) => {
              const btns: string[] = [];
              if (e.rawMask & INPUT_BITS.L) btns.push("L");
              if (e.rawMask & INPUT_BITS.M) btns.push("M");
              if (e.rawMask & INPUT_BITS.H) btns.push("H");
              if (e.rawMask & INPUT_BITS.S) btns.push("S");
              if (e.rawMask & INPUT_BITS.DASH) btns.push("DSH");
              if (e.rawMask & INPUT_BITS.SUPER) btns.push("SUP");
              return { frame: e.frame, dir: e.direction, buttons: btns };
            });

          setTrainingHud({
            advantage: state.fighters[0].lastFrameAdvantage,
            scaling: Math.round(state.fighters[1].comboScalingPermille / 10),
            comboDmg: state.fighters[1].comboDamage,
            checksum: formatChecksumHex(computeChecksum(state)),
            history: hist,
          });
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [arcadeStageIndex, cpuDifficulty, mode, p2IsCpu, registry]);

  const showTouchControls =
    mode !== "replay" && (isTouchClient || settings.touch.showOnDesktop || hudEditMode);

  const downloadReplayJson = () => {
    if (!savedReplay) return;
    const blob = new Blob([JSON.stringify(savedReplay, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${savedReplay.p1Name}_vs_${savedReplay.p2Name}_replay.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="relative w-full h-[100dvh] bg-[#050608] flex items-center justify-center overflow-hidden arcade-touch-lock">
      {/* Centered 16:9 Pixel-Perfect Viewport */}
      <div className="relative w-full h-full max-w-[177.78dvh] max-h-[56.25vw] aspect-[16/9] bg-[#090a10] border border-[#222630]">
        <canvas
          ref={canvasRef}
          width={INTERNAL_WIDTH}
          height={INTERNAL_HEIGHT}
          className="pixel-canvas w-full h-full block"
        />
        {settings.scanlines && <div className="crt-scanlines absolute inset-0" />}

        {/* Compact Bottom-Center Pause / Replay Speed Pill (sits in empty gap between P1 & P2 Super Bars!) */}
        <div className="absolute bottom-1 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            className="min-h-[26px] px-2 py-0.5 bg-[#0b0c0e]/90 border border-[#3f4654] text-[9px] text-[#f4f4f0] font-bold"
          >
            {paused ? "RESUME" : "MENU ||"}
          </button>
          {mode === "replay" && (
            <button
              type="button"
              onClick={() => setReplaySpeed((s) => (s === 1 ? 2 : 1))}
              className="min-h-[26px] px-2 py-0.5 bg-[#14161a]/90 border border-[#22d3ee] text-[9px] text-[#22d3ee] font-bold"
            >
              {replaySpeed}X
            </button>
          )}
        </div>

        {/* Training Dojo Overlay (Input History + Frame Advantage + Dummy Quick Bar) */}
        {mode === "training" && !paused && (
          <>
            <div className="pointer-events-none absolute left-2 top-16 bg-[#0b0c0e]/80 border border-[#2b2f38] px-2 py-1 text-[9px] flex flex-col gap-0.5 min-w-[106px]">
              <div className="flex justify-between gap-2">
                <span className="text-[#9ca3af]">ADV:</span>
                <span
                  className={
                    trainingHud.advantage > 0
                      ? "text-emerald-400 font-bold"
                      : trainingHud.advantage < 0
                        ? "text-rose-400 font-bold"
                        : "text-[#f4f4f0]"
                  }
                >
                  {trainingHud.advantage > 0
                    ? `+${trainingHud.advantage}f`
                    : `${trainingHud.advantage}f`}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#9ca3af]">PRORATION:</span>
                <span className="text-[#fde047]">{trainingHud.scaling}%</span>
              </div>
              <div className="border-t border-[#2b2f38] pt-1 flex flex-col gap-0.5">
                {trainingHud.history.map((h) => (
                  <div key={h.frame} className="flex items-center gap-1 text-[10px]">
                    <span className="w-4 text-[#22d3ee]">{DIR_ARROWS[h.dir]}</span>
                    {h.buttons.map((b) => (
                      <span
                        key={b}
                        className="px-1 bg-[#e53935] text-[#090a10] font-bold text-[8px]"
                      >
                        {b}
                      </span>
                    ))}
                  </div>
                ))}
              </div>
            </div>

            <div className="absolute top-16 right-2 z-20 flex flex-wrap items-center gap-1 bg-[#0b0c0e]/85 border border-[#2b2f38] p-1 text-[9px]">
              <button
                type="button"
                onClick={() => setShowBoxes((v) => !v)}
                className={`px-2 py-1 border ${
                  showBoxes ? "border-[#22d3ee] text-[#22d3ee]" : "border-[#2b2f38] text-[#9ca3af]"
                }`}
              >
                BOXES
              </button>
              <select
                value={dummyBehavior}
                onChange={(e) => setDummyBehavior(e.target.value as DummyBehavior)}
                className="bg-[#14161a] border border-[#2b2f38] text-[#f4f4f0] px-1.5 py-1 text-[10px]"
              >
                <option value="auto_block">DUMMY: AUTO BLOCK</option>
                <option value="stand">DUMMY: STAND</option>
                <option value="crouch">DUMMY: CROUCH</option>
                <option value="jump">DUMMY: JUMP</option>
                <option value="counter_jab">DUMMY: REVERSAL JAB</option>
                <option value="cpu_spar">DUMMY: CPU SPAR</option>
              </select>
              <button
                type="button"
                onClick={() => {
                  const st = matchStateRef.current;
                  if (!st) return;
                  const f0 = st.fighters[0];
                  const def0 = registry[f0.fighterId];
                  const maxForms = def0?.forms?.length ?? 1;
                  if (maxForms > 1) {
                    f0.formIndex = (f0.formIndex + 1) % maxForms;
                    arcadeAudio.playSfx("super_flash");
                  }
                }}
                className="px-2 py-1 border border-[#fde047] text-[#fde047]"
                title="Cycle Transformation Form (Base / SSJ / MUI / Sage / Kurama)"
              >
                FORM+
              </button>
              <button
                type="button"
                onClick={handleRestartMatch}
                className="px-2 py-1 border border-[#f59e0b] text-[#fde047]"
              >
                RESET
              </button>
            </div>
          </>
        )}
      </div>

      {/* Multi-Touch Virtual Arcade Controls (Mobile / Tablet / Optional Desktop Test) */}
      {showTouchControls && (
        <TouchArcadePad
          settings={settings.touch}
          onInputMaskChange={(m) => {
            touchMaskRef.current = m;
          }}
          editMode={hudEditMode}
          onUpdateSettings={onUpdateTouchSettings}
          onCloseEditMode={() => setHudEditMode(false)}
        />
      )}

      {/* Pause or Post-Match Modal */}
      {(paused || matchOverOutcome !== "none") && !hudEditMode && !commandListOpen && (
        <div className="fixed inset-0 z-40 bg-[#0b0c0e]/85 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#14161a] border-2 border-[#e53935] p-5 flex flex-col gap-3">
            <div className="font-arcade text-sm text-center text-[#fde047]">
              {matchOverOutcome !== "none"
                ? matchOverOutcome === "p1"
                  ? mode === "arcade" && !onNextArcadeStage
                    ? "ARCADE CHAMPION!"
                    : "PLAYER 1 VICTORY!"
                  : matchOverOutcome === "p2"
                    ? "PLAYER 2 VICTORY!"
                    : "DOUBLE K.O. DRAW!"
                : "ARCADE PAUSE"}
            </div>

            {mode === "arcade" && matchOverOutcome === "p1" && onNextArcadeStage && (
              <button
                type="button"
                onClick={onNextArcadeStage}
                className="min-h-[44px] w-full bg-[#e53935] text-[#0b0c0e] font-arcade text-xs font-bold"
              >
                NEXT OPPONENT &gt;
              </button>
            )}

            {paused && matchOverOutcome === "none" && (
              <button
                type="button"
                onClick={() => setPaused(false)}
                className="min-h-[44px] w-full bg-[#e53935] text-[#0b0c0e] font-arcade text-xs font-bold"
              >
                RESUME FIGHT
              </button>
            )}

            {registry[p1FighterId] && (
              <button
                type="button"
                onClick={() => {
                  arcadeAudio.playSfx("ui_confirm");
                  setCommandListOpen(true);
                }}
                className="min-h-[44px] w-full border border-[#22d3ee] bg-[#102229] text-[#22d3ee] font-bold text-xs"
              >
                COMMAND LIST (MOVES &amp; FORMS)
              </button>
            )}

            <button
              type="button"
              onClick={handleRestartMatch}
              className="min-h-[44px] w-full border border-[#f59e0b] bg-[#241d11] text-[#fde047] font-bold text-xs"
            >
              {mode === "replay" ? "RESTART REPLAY" : "REMATCH"}
            </button>

            {savedReplay && (
              <button
                type="button"
                onClick={downloadReplayJson}
                className="min-h-[44px] w-full border border-[#22d3ee] bg-[#112229] text-[#22d3ee] text-xs font-bold"
              >
                EXPORT REPLAY (.JSON)
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setPaused(false);
                setHudEditMode(true);
              }}
              className="min-h-[44px] w-full border border-[#2b2f38] bg-[#0b0c0e] text-[#f4f4f0] text-xs"
            >
              TOUCH HUD LAYOUT EDITOR
            </button>

            {mode !== "replay" && (
              <button
                type="button"
                onClick={onChangeCharacters}
                className="min-h-[44px] w-full border border-[#2b2f38] bg-[#0b0c0e] text-[#f4f4f0] text-xs"
              >
                CHARACTER SELECT
              </button>
            )}

            <button
              type="button"
              onClick={onExitToTitle}
              className="min-h-[44px] w-full border border-[#2b2f38] bg-[#0b0c0e] text-[#9ca3af] text-xs"
            >
              EXIT TO TITLE MENU
            </button>
          </div>
        </div>
      )}

      {commandListOpen && registry[p1FighterId] && (
        <CommandListModal
          p1Fighter={registry[p1FighterId]}
          p2Fighter={registry[p2FighterId]}
          initialTab={0}
          onClose={() => setCommandListOpen(false)}
        />
      )}
    </div>
  );
}
