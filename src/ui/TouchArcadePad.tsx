"use client";

import React, { useCallback, useRef, useState } from "react";
import { INPUT_BITS } from "@/engine/input";
import { triggerHaptic, type TouchHudSettings } from "@/input/controlsConfig";

interface TouchArcadePadProps {
  readonly settings: TouchHudSettings;
  readonly onInputMaskChange: (mask: number) => void;
  readonly editMode?: boolean;
  readonly onUpdateSettings?: (next: TouchHudSettings) => void;
  readonly onCloseEditMode?: () => void;
}

const ACTION_BUTTONS: ReadonlyArray<{
  id: string;
  label: string;
  sub: string;
  bits: number;
  x: number;
  y: number;
  size: number;
  accent: string;
}> = [
  // Main 4-button ergonomic thumb arc (bottom-right)
  {
    id: "L",
    label: "L",
    sub: "LIGHT",
    bits: INPUT_BITS.L,
    x: -136,
    y: -18,
    size: 56,
    accent: "#38bdf8",
  },
  {
    id: "M",
    label: "M",
    sub: "MED",
    bits: INPUT_BITS.M,
    x: -78,
    y: -58,
    size: 56,
    accent: "#22c55e",
  },
  {
    id: "H",
    label: "H",
    sub: "HEAVY",
    bits: INPUT_BITS.H,
    x: -12,
    y: -64,
    size: 58,
    accent: "#f59e0b",
  },
  {
    id: "S",
    label: "SP",
    sub: "SKILL",
    bits: INPUT_BITS.S,
    x: -68,
    y: 8,
    size: 60,
    accent: "#ef4444",
  },
  // Outer rim mobile convenience macros for fair Crossplay
  {
    id: "DASH",
    label: "DASH",
    sub: "66",
    bits: INPUT_BITS.DASH,
    x: -4,
    y: 8,
    size: 50,
    accent: "#e2e8f0",
  },
  {
    id: "THROW",
    label: "GRAB",
    sub: "L+M",
    bits: INPUT_BITS.L | INPUT_BITS.M,
    x: -144,
    y: -82,
    size: 46,
    accent: "#c084fc",
  },
  {
    id: "SUPER",
    label: "ULT",
    sub: "SUPER",
    bits: INPUT_BITS.SUPER,
    x: -84,
    y: -118,
    size: 48,
    accent: "#fde047",
  },
  {
    id: "BURST",
    label: "BRST",
    sub: "ESC",
    bits: INPUT_BITS.BURST,
    x: -18,
    y: -122,
    size: 46,
    accent: "#22d3ee",
  },
];

export function TouchArcadePad({
  settings,
  onInputMaskChange,
  editMode = false,
  onUpdateSettings,
  onCloseEditMode,
}: TouchArcadePadProps) {
  const dirMaskRef = useRef<number>(0);
  const activeButtonsRef = useRef<Map<number, number>>(new Map());
  const stickPointerIdRef = useRef<number | null>(null);
  const stickCenterRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const [knobOffset, setKnobOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [curDir, setCurDir] = useState<number>(0);
  const [pressedIds, setPressedIds] = useState<Record<string, boolean>>({});

  // HUD Editor drag tracking
  const dragRef = useRef<{
    side: "left" | "right";
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const emitCombinedMask = useCallback(() => {
    let btnMask = 0;
    activeButtonsRef.current.forEach((bits) => {
      btnMask |= bits;
    });
    onInputMaskChange(dirMaskRef.current | btnMask);
  }, [onInputMaskChange]);

  const compute8WayMask = useCallback((dx: number, dy: number, maxRadius: number): number => {
    const dist = Math.hypot(dx, dy);
    const deadzone = maxRadius * 0.22;
    if (dist < deadzone) return 0;

    const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI; // -180 .. +180 (0 = Right, 90 = Down, -90 = Up)
    let mask = 0;
    if (angleDeg >= -67.5 && angleDeg <= 67.5) mask |= INPUT_BITS.RIGHT;
    if (angleDeg >= 112.5 || angleDeg <= -112.5) mask |= INPUT_BITS.LEFT;
    if (angleDeg >= 22.5 && angleDeg <= 157.5) mask |= INPUT_BITS.DOWN;
    if (angleDeg <= -22.5 && angleDeg >= -157.5) mask |= INPUT_BITS.UP;
    return mask;
  }, []);

  const handlePadPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (editMode) {
      dragRef.current = {
        side: "left",
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        origX: settings.leftOffsetX,
        origY: settings.leftOffsetY,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    if (stickPointerIdRef.current !== null) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    stickPointerIdRef.current = e.pointerId;

    const rect = e.currentTarget.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    stickCenterRef.current = { x: cx, y: cy };

    const dx = e.clientX - cx;
    const dy = e.clientY - cy;
    const maxR = rect.width * 0.36;
    const clampedDist = Math.min(maxR, Math.hypot(dx, dy));
    const ang = Math.atan2(dy, dx);
    setKnobOffset({ x: Math.cos(ang) * clampedDist, y: Math.sin(ang) * clampedDist });

    const nextDir = compute8WayMask(dx, dy, maxR);
    if (nextDir !== dirMaskRef.current && nextDir !== 0) {
      triggerHaptic(8, settings.haptics);
    }
    dirMaskRef.current = nextDir;
    setCurDir(nextDir);
    emitCombinedMask();
  };

  const handlePadPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (editMode && dragRef.current?.side === "left" && dragRef.current.pointerId === e.pointerId) {
      onUpdateSettings?.({
        ...settings,
        leftOffsetX: Math.max(
          -40,
          Math.min(180, dragRef.current.origX + (e.clientX - dragRef.current.startX)),
        ),
        leftOffsetY: Math.max(
          -140,
          Math.min(40, dragRef.current.origY + (e.clientY - dragRef.current.startY)),
        ),
      });
      return;
    }

    if (stickPointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    const { x: cx, y: cy } = stickCenterRef.current;
    const dx = e.clientX - cx;
    const dy = e.clientY - cy;
    const maxR = 46 * settings.scale;
    const clampedDist = Math.min(maxR, Math.hypot(dx, dy));
    const ang = Math.atan2(dy, dx);
    setKnobOffset({ x: Math.cos(ang) * clampedDist, y: Math.sin(ang) * clampedDist });

    const nextDir = compute8WayMask(dx, dy, maxR);
    dirMaskRef.current = nextDir;
    setCurDir(nextDir);
    emitCombinedMask();
  };

  const handlePadPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (editMode && dragRef.current?.pointerId === e.pointerId) {
      dragRef.current = null;
      return;
    }
    if (stickPointerIdRef.current !== e.pointerId) return;
    stickPointerIdRef.current = null;
    dirMaskRef.current = 0;
    setCurDir(0);
    setKnobOffset({ x: 0, y: 0 });
    emitCombinedMask();
  };

  const handleRightClusterDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!editMode) return;
    dragRef.current = {
      side: "right",
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: settings.rightOffsetX,
      origY: settings.rightOffsetY,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleRightClusterDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (
      !editMode ||
      dragRef.current?.side !== "right" ||
      dragRef.current.pointerId !== e.pointerId
    ) {
      return;
    }
    onUpdateSettings?.({
      ...settings,
      rightOffsetX: Math.max(
        -180,
        Math.min(40, dragRef.current.origX + (e.clientX - dragRef.current.startX)),
      ),
      rightOffsetY: Math.max(
        -140,
        Math.min(40, dragRef.current.origY + (e.clientY - dragRef.current.startY)),
      ),
    });
  };

  const handleActionDown = (
    e: React.PointerEvent<HTMLButtonElement>,
    btnId: string,
    bits: number,
  ) => {
    if (editMode) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    activeButtonsRef.current.set(e.pointerId, bits);
    setPressedIds((prev) => ({ ...prev, [btnId]: true }));
    triggerHaptic(10, settings.haptics);
    emitCombinedMask();
  };

  const handleActionEnd = (e: React.PointerEvent<HTMLButtonElement>, btnId: string) => {
    if (editMode) return;
    activeButtonsRef.current.delete(e.pointerId);
    setPressedIds((prev) => ({ ...prev, [btnId]: false }));
    emitCombinedMask();
  };

  const padDiameter = Math.round(138 * settings.scale);

  return (
    <div
      className="pointer-events-none fixed inset-0 z-30 arcade-touch-lock"
      style={{ opacity: editMode ? 1 : settings.opacity }}
    >
      {/* Touch HUD Editor Toolbar */}
      {editMode && onUpdateSettings && (
        <div className="pointer-events-auto absolute top-3 left-1/2 -translate-x-1/2 bg-[#14161a] border-2 border-[#f59e0b] px-3 py-2 flex flex-wrap items-center gap-2 text-[11px] shadow-lg">
          <span className="font-arcade text-[9px] text-[#fde047]">HUD EDITOR (DRAG PADS)</span>
          <button
            type="button"
            onClick={() =>
              onUpdateSettings({
                ...settings,
                padStyle: settings.padStyle === "stick" ? "dpad" : "stick",
              })
            }
            className="px-2 py-1 border border-[#2b2f38] bg-[#0b0c0e] text-[#f4f4f0]"
          >
            Pad: {settings.padStyle === "stick" ? "STICK" : "D-PAD"}
          </button>
          <button
            type="button"
            onClick={() => {
              const nextScale = settings.scale === 0.85 ? 1 : settings.scale === 1 ? 1.2 : 0.85;
              onUpdateSettings({ ...settings, scale: nextScale });
            }}
            className="px-2 py-1 border border-[#2b2f38] bg-[#0b0c0e] text-[#f4f4f0]"
          >
            Size: {settings.scale}x
          </button>
          <label className="flex items-center gap-1 text-[#9ca3af]">
            <span>Alpha</span>
            <input
              type="range"
              min={0.35}
              max={1}
              step={0.05}
              value={settings.opacity}
              onChange={(e) => onUpdateSettings({ ...settings, opacity: Number(e.target.value) })}
              className="w-16"
            />
          </label>
          <button
            type="button"
            onClick={() =>
              onUpdateSettings({
                ...settings,
                leftOffsetX: 0,
                leftOffsetY: 0,
                rightOffsetX: 0,
                rightOffsetY: 0,
                scale: 1,
                opacity: 0.82,
              })
            }
            className="px-2 py-1 border border-[#2b2f38] bg-[#0b0c0e] text-[#9ca3af]"
          >
            Reset
          </button>
          <button
            type="button"
            onClick={onCloseEditMode}
            className="px-2.5 py-1 bg-[#e53935] text-[#0b0c0e] font-bold"
          >
            DONE
          </button>
        </div>
      )}

      {/* LEFT DIRECTIONAL ZONE (8-Way Stick OR Slide-Friendly Cross D-Pad) */}
      <div
        onPointerDown={handlePadPointerDown}
        onPointerMove={handlePadPointerMove}
        onPointerUp={handlePadPointerEnd}
        onPointerCancel={handlePadPointerEnd}
        style={{
          width: padDiameter,
          height: padDiameter,
          left: `calc(var(--safe-left) + ${18 + settings.leftOffsetX}px)`,
          bottom: `calc(var(--safe-bottom) + ${16 - settings.leftOffsetY}px)`,
        }}
        className={`pointer-events-auto absolute flex items-center justify-center ${
          editMode ? "ring-2 ring-dashed ring-[#fde047] cursor-move" : ""
        }`}
      >
        {settings.padStyle === "stick" ? (
          <div className="relative w-full h-full bg-[#0b0c0e]/80 border-2 border-[#3f4654] flex items-center justify-center">
            {/* Octagonal Gate Crosshair */}
            <div className="absolute inset-x-3 h-[1px] bg-[#2b2f38]" />
            <div className="absolute inset-y-3 w-[1px] bg-[#2b2f38]" />
            {/* Movable Stick Cap */}
            <div
              style={{
                transform: `translate(${Math.round(knobOffset.x)}px, ${Math.round(knobOffset.y)}px)`,
              }}
              className={`w-12 h-12 border-2 transition-none flex items-center justify-center ${
                curDir !== 0 ? "bg-[#e53935] border-[#fde047]" : "bg-[#1f2430] border-[#9ca3af]"
              }`}
            >
              <div className="w-3 h-3 bg-[#f4f4f0]" />
            </div>
          </div>
        ) : (
          /* Slide-across Cross D-Pad */
          <div className="relative w-full h-full bg-[#0b0c0e]/75 border-2 border-[#3f4654]">
            <div
              className={`absolute top-1 left-1/2 -translate-x-1/2 w-10 h-10 border flex items-center justify-center text-xs font-bold ${
                curDir & INPUT_BITS.UP
                  ? "bg-[#e53935] border-[#fde047] text-white"
                  : "bg-[#181c24] border-[#3f4654] text-[#9ca3af]"
              }`}
            >
              ▲
            </div>
            <div
              className={`absolute bottom-1 left-1/2 -translate-x-1/2 w-10 h-10 border flex items-center justify-center text-xs font-bold ${
                curDir & INPUT_BITS.DOWN
                  ? "bg-[#e53935] border-[#fde047] text-white"
                  : "bg-[#181c24] border-[#3f4654] text-[#9ca3af]"
              }`}
            >
              ▼
            </div>
            <div
              className={`absolute left-1 top-1/2 -translate-y-1/2 w-10 h-10 border flex items-center justify-center text-xs font-bold ${
                curDir & INPUT_BITS.LEFT
                  ? "bg-[#e53935] border-[#fde047] text-white"
                  : "bg-[#181c24] border-[#3f4654] text-[#9ca3af]"
              }`}
            >
              ◀
            </div>
            <div
              className={`absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 border flex items-center justify-center text-xs font-bold ${
                curDir & INPUT_BITS.RIGHT
                  ? "bg-[#e53935] border-[#fde047] text-white"
                  : "bg-[#181c24] border-[#3f4654] text-[#9ca3af]"
              }`}
            >
              ▶
            </div>
          </div>
        )}
      </div>

      {/* RIGHT ERGONOMIC ARCADE ACTION CLUSTER */}
      <div
        onPointerDown={handleRightClusterDragStart}
        onPointerMove={handleRightClusterDragMove}
        onPointerUp={() => {
          dragRef.current = null;
        }}
        style={{
          right: `calc(var(--safe-right) + ${18 - settings.rightOffsetX}px)`,
          bottom: `calc(var(--safe-bottom) + ${20 - settings.rightOffsetY}px)`,
          width: Math.round(210 * settings.scale),
          height: Math.round(185 * settings.scale),
        }}
        className={`pointer-events-auto absolute ${
          editMode ? "ring-2 ring-dashed ring-[#22d3ee] bg-[#14161a]/50 cursor-move" : ""
        }`}
      >
        {ACTION_BUTTONS.map((btn) => {
          const sz = Math.max(44, Math.round(btn.size * settings.scale));
          const active = Boolean(pressedIds[btn.id]);
          return (
            <button
              key={btn.id}
              type="button"
              onPointerDown={(e) => handleActionDown(e, btn.id, btn.bits)}
              onPointerUp={(e) => handleActionEnd(e, btn.id)}
              onPointerCancel={(e) => handleActionEnd(e, btn.id)}
              style={{
                width: sz,
                height: sz,
                right: Math.round(-btn.x * settings.scale),
                bottom: Math.round(-btn.y * settings.scale),
                borderColor: active ? "#ffffff" : btn.accent,
                backgroundColor: active ? btn.accent : "rgba(11, 12, 16, 0.86)",
                color: active ? "#090a10" : "#f4f4f0",
              }}
              className="absolute border-2 flex flex-col items-center justify-center leading-none select-none"
            >
              <span className="font-bold text-xs">{btn.label}</span>
              <span className="text-[8px] opacity-80 mt-0.5">{btn.sub}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
