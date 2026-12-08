"use client";

import React, { useState } from "react";
import { arcadeAudio } from "@/audio/soundEngine";
import type { FighterDef, MotionType, MoveDef, NumpadDirection } from "@/engine/types";

interface CommandListModalProps {
  readonly p1Fighter: FighterDef;
  readonly p2Fighter?: FighterDef;
  readonly initialTab?: 0 | 1;
  readonly onClose: () => void;
}

const MOTION_NOTATION: Readonly<Record<MotionType, string>> = {
  none: "",
  "236": "↓↘→",
  "214": "↓↙←",
  "623": "→↓↘",
  "22": "↓↓",
  "66": "→→",
  "44": "←←",
  "236236": "↓↘→↓↘→",
  "214214": "↓↙←↓↙←",
};

const DIR_NOTATION: Readonly<Record<NumpadDirection, string>> = {
  1: "↙",
  2: "↓",
  3: "↘",
  4: "←",
  5: "N",
  6: "→",
  7: "↖",
  8: "↑",
  9: "↗",
};

function formatClassicInput(move: MoveDef): string {
  if (move.button === "THROW") return "L + M";
  if (move.motion && move.motion !== "none") {
    return `${MOTION_NOTATION[move.motion]} + ${move.button}`;
  }
  if (move.commandDirection !== undefined) {
    return `${DIR_NOTATION[move.commandDirection]} + ${move.button}`;
  }
  if (move.crouchOnly) return `↓ + ${move.button}`;
  if (move.airOnly) return `AIR ${move.button}`;
  return move.button;
}

function formatSimpleInput(move: MoveDef): string | null {
  if (move.kind === "ultimate") return "↓ + SUPER";
  if (move.kind === "super") return "SUPER";
  if (move.simpleDirection !== undefined) {
    return move.simpleDirection === 5 ? "S (Neutral)" : `${DIR_NOTATION[move.simpleDirection]} + S`;
  }
  return null;
}

function formatMeterBadge(cost: number): string | null {
  if (cost <= 0) return null;
  const bars = cost / 1000;
  return bars === 1 ? "1 BAR" : `${bars} BARS`;
}

export function CommandListModal({
  p1Fighter,
  p2Fighter,
  initialTab = 0,
  onClose,
}: CommandListModalProps) {
  const [activeTab, setActiveTab] = useState<0 | 1>(p2Fighter ? initialTab : 0);
  const fighter = activeTab === 1 && p2Fighter ? p2Fighter : p1Fighter;

  const orderedMoves = fighter.commandOrder
    .map((id) => fighter.moves[id])
    .filter((m): m is MoveDef => Boolean(m));

  const transformMoves = orderedMoves.filter(
    (m) => m.transformsToForm !== undefined || m.requiredFormIndex !== undefined,
  );
  const superMoves = orderedMoves.filter((m) => m.kind === "ultimate" || m.kind === "super");
  const specialMoves = orderedMoves.filter(
    (m) =>
      (m.kind === "special" || m.kind === "ex") &&
      m.transformsToForm === undefined &&
      m.requiredFormIndex === undefined,
  );
  const commandAndThrow = orderedMoves.filter((m) => m.kind === "command" || m.kind === "throw");

  const renderMoveRow = (move: MoveDef) => {
    const classic = formatClassicInput(move);
    const simple = formatSimpleInput(move);
    const meterBadge = formatMeterBadge(move.meterCost);
    const reqForm =
      move.requiredFormIndex !== undefined ? fighter.forms?.[move.requiredFormIndex] : undefined;
    const targetForm =
      move.transformsToForm !== undefined ? fighter.forms?.[move.transformsToForm] : undefined;

    return (
      <div
        key={move.id}
        className="bg-[#0b0c0e] border border-[#2b2f38] px-2.5 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-bold text-[#f4f4f0] text-xs">{move.name}</span>
            {targetForm && (
              <span className="px-1.5 py-0.5 bg-[#fde047] text-[#090a10] text-[9px] font-bold">
                -&gt; {targetForm.shortTag}
              </span>
            )}
            {reqForm && !targetForm && (
              <span className="px-1.5 py-0.5 border border-[#c084fc] text-[#c084fc] text-[9px] font-bold">
                {reqForm.shortTag} ONLY
              </span>
            )}
            {meterBadge && (
              <span className="px-1.5 py-0.5 bg-[#38bdf8] text-[#090a10] text-[9px] font-bold">
                {meterBadge}
              </span>
            )}
            {move.airOk && (
              <span className="px-1 py-0.5 border border-[#3f4654] text-[#9ca3af] text-[8px]">
                AIR OK
              </span>
            )}
            {move.teleport && (
              <span className="px-1 py-0.5 border border-[#22d3ee] text-[#22d3ee] text-[8px]">
                TELEPORT
              </span>
            )}
            {move.counterWindow && (
              <span className="px-1 py-0.5 border border-[#f59e0b] text-[#fde047] text-[8px]">
                COUNTER
              </span>
            )}
            {move.wallBounce && (
              <span className="px-1 py-0.5 border border-rose-500 text-rose-300 text-[8px]">
                WALL BOUNCE
              </span>
            )}
          </div>
          <div className="text-[10px] text-[#9ca3af] mt-0.5">
            STARTUP {move.startup}f · DMG {move.damage}
            {move.hitLevel === "overhead" ? " · OVERHEAD" : ""}
            {move.hitLevel === "low" ? " · LOW" : ""}
            {move.hitLevel === "throw" ? " · UNBLOCKABLE GRAB" : ""}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <span className="px-2 py-1 bg-[#14161a] border border-[#f59e0b] text-[#fde047] font-mono text-[10px] font-bold">
            {classic}
          </span>
          {simple && (
            <span className="px-2 py-1 bg-[#102229] border border-[#22d3ee] text-[#22d3ee] font-mono text-[10px] font-bold">
              SIMPLE: {simple}
            </span>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0b0c0e]/90 flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[88dvh] bg-[#14161a] border-2 border-[#fde047] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#2b2f38] flex flex-wrap items-center justify-between gap-2 bg-[#0f1116]">
          <div>
            <div className="text-[9px] text-[#22d3ee] font-bold tracking-widest">
              MUGEN COMMAND LIST // FRAME DATA
            </div>
            <div className="font-arcade text-xs sm:text-sm text-[#fde047] mt-0.5">
              {fighter.name} — {fighter.subtitle}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {p2Fighter && p2Fighter.id !== p1Fighter.id && (
              <div className="flex border border-[#2b2f38]">
                <button
                  type="button"
                  onClick={() => {
                    arcadeAudio.playSfx("ui_move");
                    setActiveTab(0);
                  }}
                  className={`px-2.5 py-1.5 text-[10px] font-bold ${
                    activeTab === 0 ? "bg-[#e53935] text-[#090a10]" : "bg-[#0b0c0e] text-[#9ca3af]"
                  }`}
                >
                  P1: {p1Fighter.name}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    arcadeAudio.playSfx("ui_move");
                    setActiveTab(1);
                  }}
                  className={`px-2.5 py-1.5 text-[10px] font-bold ${
                    activeTab === 1 ? "bg-[#38bdf8] text-[#090a10]" : "bg-[#0b0c0e] text-[#9ca3af]"
                  }`}
                >
                  P2: {p2Fighter.name}
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                arcadeAudio.playSfx("ui_back");
                onClose();
              }}
              className="min-h-[36px] px-3 py-1 bg-[#e53935] text-[#090a10] font-arcade text-[10px] font-bold"
            >
              CLOSE [X]
            </button>
          </div>
        </div>

        {/* Scrollable Move Sheet */}
        <div className="p-3 sm:p-4 overflow-y-auto flex flex-col gap-4 text-xs">
          {/* Fighter Stats & Forms */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div className="bg-[#0b0c0e] border border-[#2b2f38] p-2.5">
              <div className="text-[10px] text-[#9ca3af] font-bold">ARCHETYPE &amp; VITALS</div>
              <div className="text-[#f4f4f0] font-bold mt-1">{fighter.archetype}</div>
              <div className="text-[11px] text-[#22d3ee] mt-0.5">
                MAX HP: {fighter.maxHp} · AIR DASHES: {fighter.maxAirDashes} · AIR JUMPS:{" "}
                {fighter.maxAirJumps}
              </div>
            </div>

            {fighter.forms && fighter.forms.length > 1 ? (
              <div className="bg-[#0b0c0e] border border-[#f59e0b] p-2.5">
                <div className="text-[10px] text-[#fde047] font-bold">
                  ANIME TRANSFORMATIONS ({fighter.forms.length} FORMS)
                </div>
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  {fighter.forms.map((form) => {
                    const spd = Math.round((form.speedMulPermille - 1000) / 10);
                    const dmg = Math.round((form.damageMulPermille - 1000) / 10);
                    return (
                      <div
                        key={form.id}
                        className="px-2 py-1 border border-[#3f4654] bg-[#14161a] text-[10px]"
                      >
                        <span className="font-bold" style={{ color: form.auraColor }}>
                          [{form.shortTag}]
                        </span>{" "}
                        <span className="text-[#f4f4f0]">{form.name}</span>
                        {form.formIndex > 0 && (
                          <span className="text-[#9ca3af]">
                            {" "}
                            (SPD +{spd}% / DMG +{dmg}%)
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="bg-[#0b0c0e] border border-[#2b2f38] p-2.5">
                <div className="text-[10px] text-[#9ca3af] font-bold">COMBO SYSTEM</div>
                <div className="text-[11px] text-[#f4f4f0] mt-1">
                  Gatling Chain: L -&gt; M -&gt; H -&gt; Special -&gt; Super / Ultimate
                </div>
                <div className="text-[10px] text-[#9ca3af] mt-0.5">
                  2H Launcher Jump-Cancels on hit into Air L -&gt; M -&gt; H!
                </div>
              </div>
            )}
          </div>

          {transformMoves.length > 0 && (
            <section className="flex flex-col gap-1.5">
              <div className="font-arcade text-[10px] text-[#fde047] tracking-wider">
                AWAKENINGS &amp; FORM SKILLS
              </div>
              {transformMoves.map(renderMoveRow)}
            </section>
          )}

          {superMoves.length > 0 && (
            <section className="flex flex-col gap-1.5">
              <div className="font-arcade text-[10px] text-[#e53935] tracking-wider">
                SUPER &amp; ULTIMATE ARTS
              </div>
              {superMoves.map(renderMoveRow)}
            </section>
          )}

          {specialMoves.length > 0 && (
            <section className="flex flex-col gap-1.5">
              <div className="font-arcade text-[10px] text-[#22d3ee] tracking-wider">
                SPECIAL TECHNIQUES
              </div>
              {specialMoves.map(renderMoveRow)}
            </section>
          )}

          {commandAndThrow.length > 0 && (
            <section className="flex flex-col gap-1.5">
              <div className="font-arcade text-[10px] text-[#9ca3af] tracking-wider">
                COMMAND NORMALS &amp; THROW
              </div>
              {commandAndThrow.map(renderMoveRow)}
            </section>
          )}

          {/* Universal System Mechanics */}
          <section className="border-t border-[#2b2f38] pt-3">
            <div className="font-arcade text-[10px] text-[#9ca3af] tracking-wider mb-1.5">
              UNIVERSAL MECHANICS
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] text-[#cbd5e1]">
              <div className="bg-[#0b0c0e] border border-[#2b2f38] px-2.5 py-1.5">
                <strong className="text-[#fde047]">KI CHARGE:</strong> Hold M + S on ground
              </div>
              <div className="bg-[#0b0c0e] border border-[#2b2f38] px-2.5 py-1.5">
                <strong className="text-[#22d3ee]">COMBO BURST:</strong> BURST button or H + S
              </div>
              <div className="bg-[#0b0c0e] border border-[#2b2f38] px-2.5 py-1.5">
                <strong className="text-[#38bdf8]">PUSHBLOCK:</strong> Press DASH while blocking
              </div>
              <div className="bg-[#0b0c0e] border border-[#2b2f38] px-2.5 py-1.5">
                <strong className="text-[#f472b6]">DASH / AIR DASH:</strong> →→ / ←← or DASH
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
