"use client";

import React, { useEffect, useState } from "react";
import { arcadeAudio } from "@/audio/soundEngine";
import {
  BINDABLE_ACTIONS,
  createDefaultSettings,
  formatKeyCodeLabel,
  type BindableAction,
  type GameSettings,
} from "@/input/controlsConfig";
import { pollGamepads } from "@/input/gamepadPoller";
import { TouchArcadePad } from "./TouchArcadePad";

interface OptionsScreenProps {
  readonly settings: GameSettings;
  readonly onUpdateSettings: (next: GameSettings) => void;
  readonly onBack: () => void;
}

export function OptionsScreen({ settings, onUpdateSettings, onBack }: OptionsScreenProps) {
  const [listeningTarget, setListeningTarget] = useState<{
    player: 1 | 2;
    action: BindableAction;
  } | null>(null);
  const [connectedPads, setConnectedPads] = useState<string[]>([]);
  const [hudEditorOpen, setHudEditorOpen] = useState(false);

  // Poll connected USB/Bluetooth controllers every 500ms
  useEffect(() => {
    const id = setInterval(() => {
      setConnectedPads(pollGamepads().connectedNames);
    }, 500);
    return () => clearInterval(id);
  }, []);

  // Capture key press when remapping P1 or P2
  useEffect(() => {
    if (!listeningTarget) return;
    const handler = (e: KeyboardEvent) => {
      e.preventDefault();
      if (e.code === "Escape") {
        setListeningTarget(null);
        return;
      }
      arcadeAudio.playSfx("ui_confirm");
      if (listeningTarget.player === 1) {
        onUpdateSettings({
          ...settings,
          p1Keys: { ...settings.p1Keys, [listeningTarget.action]: e.code },
        });
      } else {
        onUpdateSettings({
          ...settings,
          p2Keys: { ...settings.p2Keys, [listeningTarget.action]: e.code },
        });
      }
      setListeningTarget(null);
    };
    window.addEventListener("keydown", handler, { passive: false });
    return () => window.removeEventListener("keydown", handler);
  }, [listeningTarget, onUpdateSettings, settings]);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignored on browsers disallowing programmatic fullscreen
    }
  };

  return (
    <div className="min-h-[100dvh] w-full bg-[#0b0c0e] p-4 flex flex-col gap-4">
      <header className="max-w-5xl w-full mx-auto flex items-center justify-between border-b border-[#2b2f38] pb-2">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[40px] px-3 py-1.5 border border-[#2b2f38] bg-[#14161a] text-xs"
        >
          &lt; BACK
        </button>
        <h1 className="font-arcade text-xs sm:text-sm text-[#fde047]">SYSTEM OPTIONS</h1>
        <button
          type="button"
          onClick={() => onUpdateSettings(createDefaultSettings())}
          className="min-h-[40px] px-3 py-1.5 border border-[#2b2f38] bg-[#14161a] text-xs text-[#9ca3af]"
        >
          RESET DEFAULTS
        </button>
      </header>

      <div className="max-w-5xl w-full mx-auto grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
        {/* Left: Audio, Display, Mobile Touch & Gamepads */}
        <div className="bg-[#14161a] border border-[#2b2f38] p-4 flex flex-col gap-3">
          <div className="font-bold text-[#f59e0b] uppercase tracking-wider">
            AUDIO, DISPLAY & MOBILE TOUCH
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onUpdateSettings({ ...settings, sfxEnabled: !settings.sfxEnabled })}
              className={`min-h-[42px] px-3 py-2 border text-left ${
                settings.sfxEnabled
                  ? "border-emerald-500 bg-[#12241c] text-white"
                  : "border-[#2b2f38] bg-[#0b0c0e] text-[#9ca3af]"
              }`}
            >
              16-Bit SFX: {settings.sfxEnabled ? "ON" : "MUTE"}
            </button>

            <button
              type="button"
              onClick={() => onUpdateSettings({ ...settings, bgmEnabled: !settings.bgmEnabled })}
              className={`min-h-[42px] px-3 py-2 border text-left ${
                settings.bgmEnabled
                  ? "border-[#f59e0b] bg-[#241d11] text-white"
                  : "border-[#2b2f38] bg-[#0b0c0e] text-[#9ca3af]"
              }`}
            >
              Chiptune BGM: {settings.bgmEnabled ? "ON" : "OFF"}
            </button>

            <button
              type="button"
              onClick={() => onUpdateSettings({ ...settings, scanlines: !settings.scanlines })}
              className={`min-h-[42px] px-3 py-2 border text-left ${
                settings.scanlines
                  ? "border-[#e53935] bg-[#291416] text-white"
                  : "border-[#2b2f38] bg-[#0b0c0e] text-[#9ca3af]"
              }`}
            >
              CRT Scanlines: {settings.scanlines ? "ON" : "OFF"}
            </button>

            <button
              type="button"
              onClick={toggleFullscreen}
              className="min-h-[42px] px-3 py-2 border border-[#22d3ee] bg-[#102229] text-[#22d3ee] text-left font-bold"
            >
              TOGGLE FULLSCREEN
            </button>

            <button
              type="button"
              onClick={() =>
                onUpdateSettings({ ...settings, simpleInputP1: !settings.simpleInputP1 })
              }
              className={`min-h-[42px] px-3 py-2 border text-left ${
                settings.simpleInputP1
                  ? "border-emerald-500 bg-[#12241c] text-white"
                  : "border-[#2b2f38] bg-[#0b0c0e] text-[#9ca3af]"
              }`}
            >
              P1 Simple SP: {settings.simpleInputP1 ? "ON" : "CLASSIC"}
            </button>

            <button
              type="button"
              onClick={() =>
                onUpdateSettings({ ...settings, simpleInputP2: !settings.simpleInputP2 })
              }
              className={`min-h-[42px] px-3 py-2 border text-left ${
                settings.simpleInputP2
                  ? "border-emerald-500 bg-[#12241c] text-white"
                  : "border-[#2b2f38] bg-[#0b0c0e] text-[#9ca3af]"
              }`}
            >
              P2 Simple SP: {settings.simpleInputP2 ? "ON" : "CLASSIC"}
            </button>
          </div>

          <div className="border-t border-[#2b2f38] pt-3 flex flex-col gap-2">
            <div className="font-bold text-[#22d3ee]">MOBILE ARCADE PAD CONFIG</div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() =>
                  onUpdateSettings({
                    ...settings,
                    touch: {
                      ...settings.touch,
                      padStyle: settings.touch.padStyle === "stick" ? "dpad" : "stick",
                    },
                  })
                }
                className="min-h-[42px] px-3 py-2 border border-[#2b2f38] bg-[#0b0c0e] text-left"
              >
                Pad Mode: <strong>{settings.touch.padStyle.toUpperCase()}</strong>
              </button>

              <button
                type="button"
                onClick={() =>
                  onUpdateSettings({
                    ...settings,
                    touch: { ...settings.touch, haptics: !settings.touch.haptics },
                  })
                }
                className="min-h-[42px] px-3 py-2 border border-[#2b2f38] bg-[#0b0c0e] text-left"
              >
                Haptic Vibrate: <strong>{settings.touch.haptics ? "ON" : "OFF"}</strong>
              </button>

              <button
                type="button"
                onClick={() =>
                  onUpdateSettings({
                    ...settings,
                    touch: {
                      ...settings.touch,
                      showOnDesktop: !settings.touch.showOnDesktop,
                    },
                  })
                }
                className="min-h-[42px] px-3 py-2 border border-[#2b2f38] bg-[#0b0c0e] text-left"
              >
                Desktop Touch Preview:{" "}
                <strong>{settings.touch.showOnDesktop ? "ON" : "AUTO"}</strong>
              </button>

              <button
                type="button"
                onClick={() => setHudEditorOpen(true)}
                className="min-h-[42px] px-3 py-2 bg-[#f59e0b] text-[#090a10] font-bold text-center"
              >
                OPEN TOUCH HUD EDITOR
              </button>
            </div>
          </div>

          <div className="border-t border-[#2b2f38] pt-3">
            <div className="font-bold text-[#9ca3af] mb-1">
              USB / BLUETOOTH GAMEPADS ({connectedPads.length})
            </div>
            {connectedPads.length === 0 ? (
              <div className="text-[11px] text-[#6b7280]">
                Press any button on an Xbox, PlayStation, or Fightstick controller to wake it up.
              </div>
            ) : (
              connectedPads.map((name, i) => (
                <div key={`${name}_${i}`} className="text-[11px] text-emerald-400">
                  P{i + 1}: {name}
                </div>
              ))
            )}
          </div>
        </div>

        {/* Right: Interactive P1 & P2 Keyboard Remapper */}
        <div className="bg-[#14161a] border border-[#2b2f38] p-4 flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="font-bold text-[#f59e0b] uppercase tracking-wider">
              KEYBOARD BINDINGS (CLICK TO REBIND)
            </span>
            {listeningTarget && (
              <span className="text-[#22d3ee] font-bold">
                PRESS KEY FOR P{listeningTarget.player} {listeningTarget.action}...
              </span>
            )}
          </div>

          <div className="divide-y divide-[#222630]">
            {BINDABLE_ACTIONS.map((act) => {
              const p1Listening =
                listeningTarget?.player === 1 && listeningTarget.action === act.key;
              const p2Listening =
                listeningTarget?.player === 2 && listeningTarget.action === act.key;
              return (
                <div
                  key={act.key}
                  className="py-1.5 grid grid-cols-[1fr_110px_110px] items-center gap-2"
                >
                  <span className="text-[#d1d5db]">{act.label}</span>
                  <button
                    type="button"
                    onClick={() => setListeningTarget({ player: 1, action: act.key })}
                    className={`min-h-[32px] px-2 py-1 border text-[11px] font-mono ${
                      p1Listening
                        ? "border-[#fde047] bg-[#292111] text-[#fde047]"
                        : "border-[#2b2f38] bg-[#0b0c0e] text-[#f4f4f0]"
                    }`}
                  >
                    P1: {p1Listening ? "..." : formatKeyCodeLabel(settings.p1Keys[act.key])}
                  </button>
                  <button
                    type="button"
                    onClick={() => setListeningTarget({ player: 2, action: act.key })}
                    className={`min-h-[32px] px-2 py-1 border text-[11px] font-mono ${
                      p2Listening
                        ? "border-[#fde047] bg-[#292111] text-[#fde047]"
                        : "border-[#2b2f38] bg-[#0b0c0e] text-[#38bdf8]"
                    }`}
                  >
                    P2: {p2Listening ? "..." : formatKeyCodeLabel(settings.p2Keys[act.key])}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {hudEditorOpen && (
        <div className="fixed inset-0 z-50 bg-[#0b0c0e]/90">
          <TouchArcadePad
            settings={settings.touch}
            onInputMaskChange={() => {}}
            editMode
            onUpdateSettings={(nextTouch) => onUpdateSettings({ ...settings, touch: nextTouch })}
            onCloseEditMode={() => setHudEditorOpen(false)}
          />
        </div>
      )}
    </div>
  );
}
