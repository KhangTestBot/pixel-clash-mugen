"use client";

import React, { useEffect, useRef, useState } from "react";
import { arcadeAudio } from "@/audio/soundEngine";
import {
  computeCpuInputMask,
  createMatchState,
  INTERNAL_HEIGHT,
  INTERNAL_WIDTH,
  stepMatch,
} from "@/engine";
import type { FighterRegistry } from "@/engine/world";
import { AfterimageTracker, renderBattleScene } from "@/renderer/battleRenderer";

export type MainMenuAction =
  "arcade" | "versus" | "online" | "training" | "replays" | "studio" | "options";

interface TitleScreenProps {
  readonly registry: FighterRegistry;
  readonly scanlines: boolean;
  readonly onSelectAction: (action: MainMenuAction) => void;
}

const MENU_ITEMS: ReadonlyArray<{
  id: MainMenuAction;
  label: string;
  desc: string;
  badge?: string;
}> = [
  {
    id: "arcade",
    label: "ARCADE LADDER",
    desc: "6-Stage Anime Tournament (Luffy -> Gojo -> Goku)",
  },
  { id: "versus", label: "VERSUS BATTLE", desc: "Local 2P Keyboard / Gamepad or Spar vs CPU" },
  {
    id: "online",
    label: "ONLINE CROSSPLAY",
    desc: "WebRTC P2P + Relay Rollback Netcode (PC & Mobile)",
    badge: "NETPLAY",
  },
  {
    id: "training",
    label: "TRAINING DOJO",
    desc: "Hitboxes, Frame Advantage, Input History & Dummy",
  },
  { id: "replays", label: "REPLAY THEATER", desc: "Watch, Export & Import Match Replays" },
  { id: "studio", label: "CHARACTER STUDIO", desc: "MUGEN JSON Fighter Loader & Stat Editor" },
  { id: "options", label: "SYSTEM OPTIONS", desc: "Key Remap, Gamepad, Touch HUD Editor & Audio" },
];

export function TitleScreen({ registry, scanlines, onSelectAction }: TitleScreenProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);

  // Live 60Hz CPU-vs-CPU Attract-Mode Demo Battle in Background!
  useEffect(() => {
    const demoPairs = [
      { p1: "naruto", p2: "sasuke", stage: "final_valley" },
      { p1: "goku", p2: "gojo", stage: "crater_wasteland" },
      { p1: "luffy", p2: "ichigo", stage: "shibuya_rooftop" },
    ];
    let demoIdx = 0;

    const state = createMatchState(registry, {
      p1FighterId: demoPairs[0].p1,
      p2FighterId: demoPairs[0].p2,
      p1Palette: 0,
      p2Palette: 0,
      stageId: demoPairs[0].stage,
      seed: 0x19992026,
      skipIntro: true,
    });
    const afterimages = new AfterimageTracker();

    let rafId = 0;
    let lastTime = performance.now();
    let acc = 0;
    const STEP = 1000 / 60;

    const loop = (now: number) => {
      acc += Math.min(64, now - lastTime);
      lastTime = now;

      while (acc >= STEP) {
        acc -= STEP;
        if (state.roundPhase === "match_over" || state.frame > 1800) {
          demoIdx = (demoIdx + 1) % demoPairs.length;
          const pair = demoPairs[demoIdx];
          const reset = createMatchState(registry, {
            p1FighterId: pair.p1,
            p2FighterId: pair.p2,
            stageId: pair.stage,
            seed: (state.rngState + 999) >>> 0,
            skipIntro: true,
          });
          Object.assign(state, reset);
          afterimages.clear();
        }
        const def0 = registry[state.fighters[0].fighterId];
        const def1 = registry[state.fighters[1].fighterId];
        const m1 = def0 ? computeCpuInputMask(state, 0, def0, "normal") : 0;
        const m2 = def1 ? computeCpuInputMask(state, 1, def1, "normal") : 0;
        stepMatch(state, m1, m2, registry);
      }

      const ctx = canvasRef.current?.getContext("2d");
      if (ctx) {
        renderBattleScene(ctx, state, registry, afterimages, { hideHud: true });
      }
      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [registry]);

  // Keyboard menu navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "ArrowUp" || e.code === "KeyW") {
        e.preventDefault();
        arcadeAudio.playSfx("ui_move");
        setSelectedIndex((idx) => (idx - 1 + MENU_ITEMS.length) % MENU_ITEMS.length);
      } else if (e.code === "ArrowDown" || e.code === "KeyS") {
        e.preventDefault();
        arcadeAudio.playSfx("ui_move");
        setSelectedIndex((idx) => (idx + 1) % MENU_ITEMS.length);
      } else if (e.code === "Enter" || e.code === "Space" || e.code === "KeyJ") {
        e.preventDefault();
        arcadeAudio.playSfx("ui_confirm");
        onSelectAction(MENU_ITEMS[selectedIndex].id);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedIndex, onSelectAction]);

  return (
    <div className="relative min-h-[100dvh] w-full flex items-center justify-center overflow-y-auto bg-[#0b0c0e]">
      {/* Live Attract-Mode Pixel Battle Backdrop */}
      <canvas
        ref={canvasRef}
        width={INTERNAL_WIDTH}
        height={INTERNAL_HEIGHT}
        className="pixel-canvas fixed inset-0 w-full h-full object-cover opacity-40 pointer-events-none"
      />
      <div className="fixed inset-0 bg-[#0b0c0e]/65 pointer-events-none" />
      {scanlines && <div className="crt-scanlines fixed inset-0" />}

      {/* Center Grounded Arcade Cabinet Panel (Fits 844x390 Mobile Landscape with 2-column grid!) */}
      <div className="relative z-10 w-full max-w-4xl mx-auto px-4 py-2.5 sm:py-4 flex flex-col gap-2.5 sm:gap-4">
        {/* Title Emblem */}
        <div className="border-2 border-[#e53935] bg-[#14161a] px-4 py-2.5 sm:px-5 sm:py-4 flex flex-row items-center justify-between gap-2">
          <div>
            <div className="text-[9px] sm:text-[10px] tracking-[0.2em] text-[#f59e0b] font-bold mb-0.5">
              2D ANIME PIXEL FIGHTER // 60HZ ROLLBACK ENGINE
            </div>
            <h1 className="font-arcade text-base sm:text-2xl text-[#f4f4f0] tracking-wider">
              PIXEL CLASH
            </h1>
          </div>
          <div className="text-[10px] sm:text-[11px] text-[#9ca3af] text-right shrink-0">
            <div>MUGEN EDITION</div>
            <div className="text-[#22d3ee]">PC + MOBILE CROSSPLAY</div>
          </div>
        </div>

        {/* Arcade Mode Selection Grid (2 columns on landscape phones & tablets so 0 scroll needed on 844x390!) */}
        <nav className="bg-[#14161a] border border-[#2b2f38] grid grid-cols-1 sm:grid-cols-2 gap-[1px] bg-[#222630]">
          {MENU_ITEMS.map((item, idx) => {
            const active = idx === selectedIndex;
            const isFullSpan = idx === MENU_ITEMS.length - 1 && MENU_ITEMS.length % 2 === 1;
            return (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setSelectedIndex(idx)}
                onClick={() => {
                  arcadeAudio.playSfx("ui_confirm");
                  onSelectAction(item.id);
                }}
                className={`${
                  isFullSpan ? "sm:col-span-2" : ""
                } min-h-[46px] px-3.5 py-2 flex items-center justify-between gap-2 text-left transition-colors ${
                  active
                    ? "bg-[#1e232d] text-[#f4f4f0] border-l-4 border-l-[#e53935]"
                    : "bg-[#14161a] text-[#9ca3af] hover:bg-[#181b22]"
                }`}
              >
                <div className="flex flex-col gap-0.5 min-w-0">
                  <span
                    className={`font-arcade text-[10px] sm:text-[11px] tracking-wide truncate ${
                      active ? "text-[#fde047]" : "text-[#f4f4f0]"
                    }`}
                  >
                    {active ? `> ${item.label}` : item.label}
                  </span>
                  <span className="text-[10px] text-[#9ca3af] truncate">{item.desc}</span>
                </div>
                {item.badge && (
                  <span className="shrink-0 px-1.5 py-0.5 border border-[#22d3ee] text-[#22d3ee] text-[9px] font-bold">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <footer className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#9ca3af] px-1">
          <span>SELECT: TAP / WASD / ARROWS + ENTER</span>
          <span>GAMEPAD &amp; MULTI-TOUCH READY</span>
        </footer>
      </div>
    </div>
  );
}
