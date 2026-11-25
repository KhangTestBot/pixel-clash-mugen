"use client";

import React, { useEffect, useRef } from "react";
import { arcadeAudio } from "@/audio/soundEngine";
import type { FighterRegistry } from "@/engine/world";
import { drawFighterSprite, getPrebakedFighterAtlas } from "@/fighters/spriteCompiler";
import { STAGE_REGISTRY } from "@/stages/stages";

interface VsSplashScreenProps {
  readonly p1FighterId: string;
  readonly p2FighterId: string;
  readonly p1Palette: number;
  readonly p2Palette: number;
  readonly stageId: string;
  readonly subtitleBanner?: string;
  readonly registry: FighterRegistry;
  readonly onComplete: () => void;
}

export function VsSplashScreen({
  p1FighterId,
  p2FighterId,
  p1Palette,
  p2Palette,
  stageId,
  subtitleBanner,
  registry,
  onComplete,
}: VsSplashScreenProps) {
  const p1CanvasRef = useRef<HTMLCanvasElement | null>(null);
  const p2CanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    arcadeAudio.playSfx("super_flash");
    const def1 = registry[p1FighterId];
    const def2 = registry[p2FighterId];

    const c1 = p1CanvasRef.current?.getContext("2d");
    if (c1 && def1) {
      c1.imageSmoothingEnabled = false;
      c1.clearRect(0, 0, 160, 150);
      const a1 = getPrebakedFighterAtlas(def1, p1Palette);
      drawFighterSprite(c1, a1, "special_1", 1, 70, 140, 1.65, false);
    }

    const c2 = p2CanvasRef.current?.getContext("2d");
    if (c2 && def2) {
      c2.imageSmoothingEnabled = false;
      c2.clearRect(0, 0, 160, 150);
      const a2 = getPrebakedFighterAtlas(def2, p2Palette);
      drawFighterSprite(c2, a2, "special_1", -1, 90, 140, 1.65, false);
    }

    const timer = setTimeout(onComplete, 2100);
    return () => clearTimeout(timer);
  }, [onComplete, p1FighterId, p2FighterId, p1Palette, p2Palette, registry]);

  const def1 = registry[p1FighterId];
  const def2 = registry[p2FighterId];
  const stage = STAGE_REGISTRY[stageId];

  return (
    <div
      onClick={onComplete}
      className="min-h-[100dvh] w-full bg-[#0b0c0e] flex flex-col items-center justify-center p-4 cursor-pointer select-none"
    >
      <div className="max-w-4xl w-full border-y-4 border-[#e53935] bg-[#14161a] px-6 py-6 flex flex-col gap-4">
        {subtitleBanner && (
          <div className="text-center font-arcade text-xs text-[#fde047]">{subtitleBanner}</div>
        )}

        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-4">
          {/* P1 Side */}
          <div className="flex flex-col items-center sm:items-start gap-2">
            <canvas ref={p1CanvasRef} width={160} height={150} className="pixel-canvas" />
            <div className="font-arcade text-base sm:text-xl text-[#f4f4f0]">
              {def1?.name ?? p1FighterId}
            </div>
            <div className="text-xs text-[#e53935] font-bold">{def1?.subtitle}</div>
          </div>

          {/* Center VS Emblem */}
          <div className="px-3 py-2 border-2 border-[#fde047] bg-[#0b0c0e] font-arcade text-xl sm:text-3xl text-[#fde047]">
            VS
          </div>

          {/* P2 Side */}
          <div className="flex flex-col items-center sm:items-end gap-2">
            <canvas ref={p2CanvasRef} width={160} height={150} className="pixel-canvas" />
            <div className="font-arcade text-base sm:text-xl text-[#f4f4f0]">
              {def2?.name ?? p2FighterId}
            </div>
            <div className="text-xs text-[#38bdf8] font-bold">{def2?.subtitle}</div>
          </div>
        </div>

        <div className="border-t border-[#2b2f38] pt-3 flex items-center justify-between text-xs text-[#9ca3af]">
          <span>STAGE: {stage?.name ?? stageId}</span>
          <span>TAP OR CLICK TO SKIP</span>
        </div>
      </div>
    </div>
  );
}
