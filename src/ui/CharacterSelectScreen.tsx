"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { arcadeAudio } from "@/audio/soundEngine";
import type { AiDifficulty } from "@/engine/ai";
import type { FighterDef } from "@/engine/types";
import type { FighterRegistry } from "@/engine/world";
import {
  drawFighterSprite,
  getPrebakedFighterAtlas,
  type PoseKey,
} from "@/fighters/spriteCompiler";
import { STAGE_LIST } from "@/stages/stages";
import { CommandListModal } from "./CommandListModal";

export interface MatchSelectionResult {
  p1FighterId: string;
  p2FighterId: string;
  p1Palette: number;
  p2Palette: number;
  stageId: string;
  p2IsCpu: boolean;
  cpuDifficulty: AiDifficulty;
}

interface CharacterSelectScreenProps {
  readonly mode: "arcade" | "versus" | "training" | "online";
  readonly registry: FighterRegistry;
  readonly initialP1?: string;
  readonly initialP2?: string;
  readonly onConfirm: (selection: MatchSelectionResult) => void;
  readonly onBack: () => void;
}

export function CharacterSelectScreen({
  mode,
  registry,
  initialP1 = "goku",
  initialP2 = "naruto",
  onConfirm,
  onBack,
}: CharacterSelectScreenProps) {
  const fighters: FighterDef[] = useMemo(() => Object.values(registry), [registry]);

  const [p1FighterId, setP1FighterId] = useState(registry[initialP1] ? initialP1 : fighters[0].id);
  const [p2FighterId, setP2FighterId] = useState(
    registry[initialP2] ? initialP2 : fighters[Math.min(1, fighters.length - 1)].id,
  );
  const [p1Palette, setP1Palette] = useState(0);
  const [p2Palette, setP2Palette] = useState(0);
  const [p1PreviewForm, setP1PreviewForm] = useState(0);
  const [p2PreviewForm, setP2PreviewForm] = useState(0);
  const [stageId, setStageId] = useState<string>(STAGE_LIST[0].id);
  const [activeSlot, setActiveSlot] = useState<0 | 1>(0);
  const [p2IsCpu, setP2IsCpu] = useState(mode === "arcade");
  const [cpuDifficulty, setCpuDifficulty] = useState<AiDifficulty>("normal");
  const [commandListSlot, setCommandListSlot] = useState<0 | 1 | null>(null);

  const p1PreviewRef = useRef<HTMLCanvasElement | null>(null);
  const p2PreviewRef = useRef<HTMLCanvasElement | null>(null);
  const portraitRefs = useRef<Record<string, HTMLCanvasElement | null>>({});

  const p1Def = registry[p1FighterId] ?? fighters[0];
  const p2Def = registry[p2FighterId] ?? fighters[0];
  const safeP1Form = p1Def.forms ? Math.min(p1PreviewForm, p1Def.forms.length - 1) : 0;
  const safeP2Form = p2Def.forms ? Math.min(p2PreviewForm, p2Def.forms.length - 1) : 0;

  // Render crisp pixel portraits into grid tiles
  useEffect(() => {
    for (const def of fighters) {
      const canvas = portraitRefs.current[def.id];
      if (!canvas) continue;
      const ctx = canvas.getContext("2d");
      if (!ctx) continue;
      ctx.imageSmoothingEnabled = false;
      const atlas = getPrebakedFighterAtlas(def, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(atlas.portrait, 0, 0, canvas.width, canvas.height);
    }
  }, [fighters]);

  // Animate P1 & P2 idle stance previews (with live Form Preview & pixel aura flames!)
  useEffect(() => {
    let rafId = 0;
    let tickCount = 0;

    const renderPreviews = () => {
      tickCount++;
      const poseIdx = Math.floor(tickCount / 10) % 4;
      const pose = `idle_${poseIdx}` as PoseKey;

      const def1 = registry[p1FighterId] ?? fighters[0];
      const def2 = registry[p2FighterId] ?? fighters[0];
      const effP2Pal =
        def1.id === def2.id && p1Palette === p2Palette ? (p2Palette + 1) % 6 : p2Palette;

      const drawAuraFlames = (
        ctx: CanvasRenderingContext2D,
        def: FighterDef,
        formIdx: number,
        cx: number,
      ) => {
        if (formIdx <= 0) return;
        const form = def.forms?.[formIdx];
        if (!form) return;
        ctx.fillStyle = form.auraColor;
        const count = formIdx >= 2 ? 9 : 6;
        for (let k = 0; k < count; k++) {
          const ox = ((k * 13 + tickCount * 2) % 44) - 22;
          const oy = (tickCount * 2 + k * 17) % 72;
          ctx.fillRect(cx + ox, 98 - oy, 3, 7);
        }
      };

      const c1 = p1PreviewRef.current?.getContext("2d");
      if (c1) {
        c1.imageSmoothingEnabled = false;
        c1.clearRect(0, 0, 120, 110);
        drawAuraFlames(c1, def1, safeP1Form, 56);
        const a1 = getPrebakedFighterAtlas(def1, p1Palette, safeP1Form);
        drawFighterSprite(c1, a1, pose, 1, 56, 102, 1.22, false);
      }

      const c2 = p2PreviewRef.current?.getContext("2d");
      if (c2) {
        c2.imageSmoothingEnabled = false;
        c2.clearRect(0, 0, 120, 110);
        drawAuraFlames(c2, def2, safeP2Form, 64);
        const a2 = getPrebakedFighterAtlas(def2, effP2Pal, safeP2Form);
        drawFighterSprite(c2, a2, pose, -1, 64, 102, 1.22, false);
      }

      rafId = requestAnimationFrame(renderPreviews);
    };

    rafId = requestAnimationFrame(renderPreviews);
    return () => cancelAnimationFrame(rafId);
  }, [fighters, p1FighterId, p2FighterId, p1Palette, p2Palette, safeP1Form, safeP2Form, registry]);

  const selectFighterForSlot = (slot: 0 | 1, fighterId: string) => {
    if (slot === 0) {
      setP1FighterId(fighterId);
      setP1PreviewForm(0);
    } else {
      setP2FighterId(fighterId);
      setP2PreviewForm(0);
    }
  };

  const pickRandomForActiveSlot = () => {
    arcadeAudio.playSfx("ui_move");
    const randDef = fighters[Math.floor(Math.random() * fighters.length)];
    const randPal = Math.floor(Math.random() * 6);
    if (activeSlot === 0) {
      setP1FighterId(randDef.id);
      setP1Palette(randPal);
      setP1PreviewForm(0);
    } else {
      setP2FighterId(randDef.id);
      setP2Palette(randPal);
      setP2PreviewForm(0);
    }
  };

  const handleConfirm = () => {
    arcadeAudio.playSfx("ui_confirm");
    const effectiveP2Pal =
      p1FighterId === p2FighterId && p1Palette === p2Palette ? (p2Palette + 1) % 6 : p2Palette;
    onConfirm({
      p1FighterId,
      p2FighterId,
      p1Palette,
      p2Palette: effectiveP2Pal,
      stageId,
      p2IsCpu: mode === "arcade" ? true : mode === "training" ? false : p2IsCpu,
      cpuDifficulty,
    });
  };

  const p1ActiveFormDef = p1Def.forms?.[safeP1Form];
  const p2ActiveFormDef = p2Def.forms?.[safeP2Form];

  return (
    <div className="min-h-[100dvh] w-full bg-[#0b0c0e] px-3 py-3 flex flex-col justify-between gap-3">
      {/* Top Bar */}
      <header className="max-w-6xl w-full mx-auto flex items-center justify-between border-b border-[#2b2f38] pb-2 gap-2">
        <button
          type="button"
          onClick={() => {
            arcadeAudio.playSfx("ui_back");
            onBack();
          }}
          className="min-h-[40px] px-3 py-1.5 border border-[#2b2f38] bg-[#14161a] text-xs text-[#f4f4f0]"
        >
          &lt; BACK
        </button>
        <div className="text-center">
          <div className="font-arcade text-xs sm:text-sm text-[#fde047]">SELECT YOUR FIGHTER</div>
          <div className="text-[10px] uppercase tracking-widest text-[#9ca3af]">
            MODE: {mode.toUpperCase()} · {fighters.length} FIGHTERS
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              arcadeAudio.playSfx("ui_confirm");
              setCommandListSlot(activeSlot);
            }}
            className="min-h-[40px] px-3 py-1.5 border border-[#22d3ee] bg-[#102229] text-[#22d3ee] font-bold text-[10px]"
          >
            COMMAND LIST
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            className="min-h-[40px] px-4 py-1.5 bg-[#e53935] text-[#0b0c0e] font-arcade text-[10px] font-bold"
          >
            FIGHT! &gt;
          </button>
        </div>
      </header>

      {/* Main 3-Column MUGEN Select Arena */}
      <div className="max-w-6xl w-full mx-auto grid grid-cols-1 md:grid-cols-[238px_1fr_238px] gap-3 items-stretch">
        {/* P1 Fighter Card */}
        <div
          onClick={() => setActiveSlot(0)}
          className={`bg-[#14161a] border-2 p-3 flex flex-col justify-between gap-2 cursor-pointer ${
            activeSlot === 0 ? "border-[#e53935]" : "border-[#2b2f38]"
          }`}
        >
          <div>
            <div className="flex items-center justify-between text-[10px] font-bold gap-1">
              <span className="px-1.5 py-0.5 bg-[#e53935] text-[#0b0c0e]">P1 CURSOR</span>
              <span className="text-[#9ca3af] truncate">{p1Def.archetype}</span>
            </div>
            <div className="font-arcade text-sm text-[#f4f4f0] mt-1.5">{p1Def.name}</div>
            <div className="text-[11px] text-[#f59e0b]">{p1Def.subtitle}</div>
          </div>

          <div className="bg-[#0b0c0e] border border-[#2b2f38] flex flex-col items-center justify-center py-1 relative">
            <canvas ref={p1PreviewRef} width={120} height={110} className="pixel-canvas" />
            {p1ActiveFormDef && safeP1Form > 0 && (
              <div
                className="text-[9px] font-bold px-1.5 py-0.5 bg-[#090a10]/90 border border-[#3f4654]"
                style={{ color: p1ActiveFormDef.auraColor }}
              >
                {p1ActiveFormDef.name} (+
                {Math.round((p1ActiveFormDef.damageMulPermille - 1000) / 10)}% DMG)
              </div>
            )}
          </div>

          {/* Form Preview Switcher */}
          {p1Def.forms && p1Def.forms.length > 1 && (
            <div>
              <div className="text-[9px] text-[#fde047] font-bold mb-1">
                FORM PREVIEW (22+S / ↓+S):
              </div>
              <div className="flex flex-wrap gap-1">
                {p1Def.forms.map((form) => (
                  <button
                    key={form.id}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      arcadeAudio.playSfx("ui_move");
                      setP1PreviewForm(form.formIndex);
                    }}
                    className={`px-2 py-1 border text-[9px] font-bold ${
                      safeP1Form === form.formIndex
                        ? "border-[#fde047] bg-[#241d11] text-[#fde047]"
                        : "border-[#2b2f38] bg-[#0b0c0e] text-[#9ca3af]"
                    }`}
                  >
                    {form.shortTag}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <div className="text-[10px] text-[#9ca3af] truncate">
              PALETTE: {p1Def.palettes[p1Palette]?.name}
            </div>
            <div className="grid grid-cols-6 gap-1">
              {p1Def.palettes.map((pal, idx) => (
                <button
                  key={pal.id}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    arcadeAudio.playSfx("ui_move");
                    setP1Palette(idx);
                  }}
                  style={{ backgroundColor: pal.primary }}
                  className={`h-6 border-2 ${
                    p1Palette === idx ? "border-white scale-105" : "border-[#090a10]"
                  }`}
                  title={pal.name}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                arcadeAudio.playSfx("ui_confirm");
                setCommandListSlot(0);
              }}
              className="mt-1 py-1.5 border border-[#22d3ee] bg-[#102229] text-[#22d3ee] text-[10px] font-bold"
            >
              P1 MOVES / COMMAND LIST
            </button>
          </div>
        </div>

        {/* Center MUGEN Portrait Grid + Stage & Opponent Config */}
        <div className="bg-[#14161a] border border-[#2b2f38] p-3 flex flex-col justify-between gap-3">
          <div>
            <div className="flex items-center justify-between text-[11px] text-[#9ca3af] mb-2">
              <span>
                ACTIVE CURSOR:{" "}
                <strong className={activeSlot === 0 ? "text-[#e53935]" : "text-[#38bdf8]"}>
                  {activeSlot === 0 ? "PLAYER 1" : "PLAYER 2"}
                </strong>{" "}
                (Tap P1/P2 card to switch)
              </span>
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => setActiveSlot(0)}
                  className={`px-2 py-1 text-[10px] border ${
                    activeSlot === 0
                      ? "border-[#e53935] bg-[#291416] text-white"
                      : "border-[#2b2f38] text-[#9ca3af]"
                  }`}
                >
                  Edit P1
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSlot(1)}
                  className={`px-2 py-1 text-[10px] border ${
                    activeSlot === 1
                      ? "border-[#38bdf8] bg-[#12222b] text-white"
                      : "border-[#2b2f38] text-[#9ca3af]"
                  }`}
                >
                  Edit P2
                </button>
              </div>
            </div>

            {/* MUGEN Portrait Grid (10 Fighters + Custom Mods + Random) */}
            <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-1.5">
              {fighters.map((def) => {
                const isP1 = p1FighterId === def.id;
                const isP2 = p2FighterId === def.id;
                return (
                  <button
                    key={def.id}
                    type="button"
                    onClick={() => {
                      arcadeAudio.playSfx("ui_move");
                      if (activeSlot === 0) {
                        selectFighterForSlot(0, def.id);
                        if (mode !== "arcade") setActiveSlot(1);
                      } else {
                        selectFighterForSlot(1, def.id);
                      }
                    }}
                    className={`relative p-1.5 bg-[#0b0c0e] border-2 flex flex-col items-center gap-1 transition-transform ${
                      isP1 && isP2
                        ? "border-[#fde047]"
                        : isP1
                          ? "border-[#e53935]"
                          : isP2
                            ? "border-[#38bdf8]"
                            : "border-[#2b2f38] hover:border-[#6b7280]"
                    }`}
                  >
                    {def.forms && def.forms.length > 1 && (
                      <span className="absolute top-0.5 right-0.5 px-1 bg-[#fde047] text-[#090a10] text-[7px] font-bold">
                        {def.forms.length}F
                      </span>
                    )}
                    <canvas
                      ref={(el) => {
                        portraitRefs.current[def.id] = el;
                      }}
                      width={44}
                      height={44}
                      className="pixel-canvas w-11 h-11"
                    />
                    <span className="font-arcade text-[8px] text-[#f4f4f0] truncate max-w-full">
                      {def.name}
                    </span>
                    <div className="flex gap-1 text-[8px] font-bold h-3">
                      {isP1 && <span className="text-[#e53935]">P1</span>}
                      {isP2 && <span className="text-[#38bdf8]">P2</span>}
                    </div>
                  </button>
                );
              })}

              {/* Random Select Tile [?] */}
              <button
                type="button"
                onClick={pickRandomForActiveSlot}
                className="p-1.5 bg-[#0b0c0e] border-2 border-dashed border-[#f59e0b] flex flex-col items-center justify-center gap-1 min-h-[78px] hover:bg-[#1c1912]"
              >
                <span className="font-arcade text-base text-[#fde047]">?</span>
                <span className="font-arcade text-[7px] text-[#9ca3af]">RANDOM</span>
              </button>
            </div>
          </div>

          {/* Stage & Versus Opponent Mode Controls */}
          <div className="border-t border-[#2b2f38] pt-3 flex flex-col gap-2">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-1.5">
              {STAGE_LIST.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => {
                    arcadeAudio.playSfx("ui_move");
                    setStageId(st.id);
                  }}
                  className={`min-h-[42px] px-2 py-1.5 border text-left text-[10px] ${
                    stageId === st.id
                      ? "border-[#f59e0b] bg-[#241d11] text-[#fde047]"
                      : "border-[#2b2f38] bg-[#0b0c0e] text-[#9ca3af]"
                  }`}
                >
                  <div className="font-bold truncate">{st.name}</div>
                  <div className="text-[8px] opacity-75 truncate">{st.subtitle}</div>
                </button>
              ))}
            </div>

            {mode === "versus" && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                <div className="flex items-center gap-1.5">
                  <span className="text-[#9ca3af]">P2 CONTROLLER:</span>
                  <button
                    type="button"
                    onClick={() => setP2IsCpu(false)}
                    className={`min-h-[36px] px-2.5 py-1 border ${
                      !p2IsCpu
                        ? "border-[#38bdf8] bg-[#12222b] text-white"
                        : "border-[#2b2f38] text-[#9ca3af]"
                    }`}
                  >
                    HUMAN 2P
                  </button>
                  <button
                    type="button"
                    onClick={() => setP2IsCpu(true)}
                    className={`min-h-[36px] px-2.5 py-1 border ${
                      p2IsCpu
                        ? "border-[#f59e0b] bg-[#241d11] text-[#fde047]"
                        : "border-[#2b2f38] text-[#9ca3af]"
                    }`}
                  >
                    CPU AI
                  </button>
                </div>

                {p2IsCpu && (
                  <div className="flex items-center gap-1">
                    {(["easy", "normal", "boss"] as const).map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => setCpuDifficulty(lvl)}
                        className={`min-h-[36px] px-2.5 py-1 border uppercase text-[10px] ${
                          cpuDifficulty === lvl
                            ? "border-[#e53935] bg-[#291416] text-white font-bold"
                            : "border-[#2b2f38] text-[#9ca3af]"
                        }`}
                      >
                        {lvl}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* P2 Fighter Card */}
        <div
          onClick={() => setActiveSlot(1)}
          className={`bg-[#14161a] border-2 p-3 flex flex-col justify-between gap-2 cursor-pointer ${
            activeSlot === 1 ? "border-[#38bdf8]" : "border-[#2b2f38]"
          }`}
        >
          <div>
            <div className="flex items-center justify-between text-[10px] font-bold gap-1">
              <span className="px-1.5 py-0.5 bg-[#38bdf8] text-[#0b0c0e]">
                {mode === "arcade" || p2IsCpu
                  ? `CPU (${cpuDifficulty.toUpperCase()})`
                  : "P2 CURSOR"}
              </span>
              <span className="text-[#9ca3af] truncate">{p2Def.archetype}</span>
            </div>
            <div className="font-arcade text-sm text-[#f4f4f0] mt-1.5 text-right">{p2Def.name}</div>
            <div className="text-[11px] text-[#38bdf8] text-right">{p2Def.subtitle}</div>
          </div>

          <div className="bg-[#0b0c0e] border border-[#2b2f38] flex flex-col items-center justify-center py-1 relative">
            <canvas ref={p2PreviewRef} width={120} height={110} className="pixel-canvas" />
            {p2ActiveFormDef && safeP2Form > 0 && (
              <div
                className="text-[9px] font-bold px-1.5 py-0.5 bg-[#090a10]/90 border border-[#3f4654]"
                style={{ color: p2ActiveFormDef.auraColor }}
              >
                {p2ActiveFormDef.name} (+
                {Math.round((p2ActiveFormDef.damageMulPermille - 1000) / 10)}% DMG)
              </div>
            )}
          </div>

          {/* P2 Form Preview Switcher */}
          {p2Def.forms && p2Def.forms.length > 1 && (
            <div>
              <div className="text-[9px] text-[#38bdf8] font-bold mb-1 text-right">
                FORM PREVIEW (22+S / ↓+S):
              </div>
              <div className="flex flex-wrap justify-end gap-1">
                {p2Def.forms.map((form) => (
                  <button
                    key={form.id}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      arcadeAudio.playSfx("ui_move");
                      setP2PreviewForm(form.formIndex);
                    }}
                    className={`px-2 py-1 border text-[9px] font-bold ${
                      safeP2Form === form.formIndex
                        ? "border-[#38bdf8] bg-[#102229] text-[#38bdf8]"
                        : "border-[#2b2f38] bg-[#0b0c0e] text-[#9ca3af]"
                    }`}
                  >
                    {form.shortTag}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <div className="text-[10px] text-[#9ca3af] text-right truncate">
              PALETTE: {p2Def.palettes[p2Palette]?.name}
            </div>
            <div className="grid grid-cols-6 gap-1">
              {p2Def.palettes.map((pal, idx) => (
                <button
                  key={pal.id}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    arcadeAudio.playSfx("ui_move");
                    setP2Palette(idx);
                  }}
                  style={{ backgroundColor: pal.primary }}
                  className={`h-6 border-2 ${
                    p2Palette === idx ? "border-white scale-105" : "border-[#090a10]"
                  }`}
                  title={pal.name}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                arcadeAudio.playSfx("ui_confirm");
                setCommandListSlot(1);
              }}
              className="mt-1 py-1.5 border border-[#38bdf8] bg-[#102229] text-[#38bdf8] text-[10px] font-bold"
            >
              P2 MOVES / COMMAND LIST
            </button>
          </div>
        </div>
      </div>

      {/* Bottom Confirm Strip for Mobile Landscape Thumbs */}
      <div className="max-w-6xl w-full mx-auto flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#9ca3af]">
        <span>
          AWAKENING FORMS (GOKU / NARUTO / LUFFY / ICHIGO / SASUKE / GOJO): ↓+S or 22+S (1 Bar / 2
          Bars)
        </span>
        <button
          type="button"
          onClick={handleConfirm}
          className="min-h-[44px] px-6 py-2 bg-[#e53935] text-[#0b0c0e] font-arcade text-xs font-bold"
        >
          START BATTLE
        </button>
      </div>

      {commandListSlot !== null && (
        <CommandListModal
          p1Fighter={p1Def}
          p2Fighter={p2Def}
          initialTab={commandListSlot}
          onClose={() => setCommandListSlot(null)}
        />
      )}
    </div>
  );
}
