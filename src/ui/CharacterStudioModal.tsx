"use client";

import React, { useState } from "react";
import { arcadeAudio } from "@/audio/soundEngine";
import { fp } from "@/engine/fixed";
import {
  deleteCustomFighter,
  saveCustomFighter,
  validateFighterDef,
  type CustomFighterBundle,
} from "@/fighters/customFighters";
import { FIGHTER_LIST } from "@/fighters/registry";

interface CharacterStudioModalProps {
  readonly customBundles: readonly CustomFighterBundle[];
  readonly onChangeBundles: (next: CustomFighterBundle[]) => void;
  readonly onBack: () => void;
}

export function CharacterStudioModal({
  customBundles,
  onChangeBundles,
  onBack,
}: CharacterStudioModalProps) {
  const [templateId, setTemplateId] = useState("kairo");
  const [customId, setCustomId] = useState("kenji_custom");
  const [customName, setCustomName] = useState("KENJI");
  const [customSubtitle, setCustomSubtitle] = useState("CUSTOM MUGEN CHALLENGER");
  const [maxHp, setMaxHp] = useState(10200);
  const [walkSpeedPx, setWalkSpeedPx] = useState(3.5);
  const [primaryHex, setPrimaryHex] = useState("#dc2626");
  const [secondaryHex, setSecondaryHex] = useState("#facc15");
  const [auraHex, setAuraHex] = useState("#22d3ee");
  const [jsonText, setJsonText] = useState(() => JSON.stringify(FIGHTER_LIST[0], null, 2));
  const [statusMsg, setStatusMsg] = useState<string>("");

  const syncQuickBuilderToJson = () => {
    const base = FIGHTER_LIST.find((f) => f.id === templateId) ?? FIGHTER_LIST[0];
    const built = {
      ...base,
      id: customId
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, "_"),
      name: customName.trim().toUpperCase() || "CUSTOM",
      subtitle: customSubtitle.trim().toUpperCase(),
      archetype: "CUSTOM MOD",
      maxHp: Number(maxHp) || 10000,
      walkForwardSpeed: fp(Number(walkSpeedPx) || 3.2),
      palettes: base.palettes.map((p, idx) =>
        idx === 0
          ? {
              ...p,
              name: "CUSTOM PALETTE",
              primary: primaryHex,
              secondary: secondaryHex,
              aura: auraHex,
            }
          : p,
      ),
    };
    setJsonText(JSON.stringify(built, null, 2));
    setStatusMsg("Synced parameters into MUGEN FighterDef JSON.");
  };

  const handleSaveFromJson = () => {
    try {
      const parsed = JSON.parse(jsonText) as unknown;
      const check = validateFighterDef(parsed);
      if (!check.valid || !check.def) {
        setStatusMsg(`Validation Error: ${check.error}`);
        return;
      }
      if (FIGHTER_LIST.some((b) => b.id === check.def?.id)) {
        setStatusMsg("Cannot overwrite built-in fighter ID; pick a unique `id`.");
        return;
      }
      const next = saveCustomFighter({ def: check.def });
      onChangeBundles(next);
      arcadeAudio.playSfx("ui_confirm");
      setStatusMsg(`Registered custom fighter "${check.def.name}" (${check.def.id})!`);
    } catch (err) {
      setStatusMsg(`Invalid JSON syntax: ${(err as Error).message}`);
    }
  };

  const handleDownloadJson = () => {
    const blob = new Blob([jsonText], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${customId || "custom_fighter"}.mugen.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setJsonText(reader.result);
        setStatusMsg(`Loaded ${file.name}. Click "SAVE TO ROSTER" to activate.`);
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="min-h-[100dvh] w-full bg-[#0b0c0e] p-4 flex flex-col gap-3">
      <header className="max-w-6xl w-full mx-auto flex items-center justify-between border-b border-[#2b2f38] pb-2">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[40px] px-3 py-1.5 border border-[#2b2f38] bg-[#14161a] text-xs"
        >
          &lt; BACK TO TITLE
        </button>
        <h1 className="font-arcade text-xs sm:text-sm text-[#fde047]">MUGEN CHARACTER STUDIO</h1>
        <button
          type="button"
          onClick={handleSaveFromJson}
          className="min-h-[40px] px-4 py-1.5 bg-[#e53935] text-[#0b0c0e] font-bold text-xs"
        >
          SAVE TO ROSTER
        </button>
      </header>

      <div className="max-w-6xl w-full mx-auto grid grid-cols-1 lg:grid-cols-[340px_1fr] gap-4 flex-1">
        {/* Left Quick Builder + Installed Custom Fighters */}
        <div className="bg-[#14161a] border border-[#2b2f38] p-3 flex flex-col gap-3 text-xs">
          <div className="font-bold text-[#f59e0b] uppercase tracking-wider">
            1. QUICK ARCHETYPE CLONER
          </div>

          <label className="flex flex-col gap-1">
            <span className="text-[#9ca3af]">Base Sprite & Moveset Rig:</span>
            <select
              value={templateId}
              onChange={(e) => setTemplateId(e.target.value)}
              className="bg-[#0b0c0e] border border-[#2b2f38] px-2 py-1.5"
            >
              {FIGHTER_LIST.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name} ({f.archetype})
                </option>
              ))}
            </select>
          </label>

          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-[#9ca3af]">Fighter ID:</span>
              <input
                value={customId}
                onChange={(e) => setCustomId(e.target.value)}
                className="bg-[#0b0c0e] border border-[#2b2f38] px-2 py-1"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[#9ca3af]">Display Name:</span>
              <input
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                className="bg-[#0b0c0e] border border-[#2b2f38] px-2 py-1"
              />
            </label>
          </div>

          <label className="flex flex-col gap-1">
            <span className="text-[#9ca3af]">Subtitle:</span>
            <input
              value={customSubtitle}
              onChange={(e) => setCustomSubtitle(e.target.value)}
              className="bg-[#0b0c0e] border border-[#2b2f38] px-2 py-1"
            />
          </label>

          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-[#9ca3af]">Max HP:</span>
              <input
                type="number"
                value={maxHp}
                onChange={(e) => setMaxHp(Number(e.target.value))}
                className="bg-[#0b0c0e] border border-[#2b2f38] px-2 py-1"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[#9ca3af]">Walk Speed (px/f):</span>
              <input
                type="number"
                step="0.1"
                value={walkSpeedPx}
                onChange={(e) => setWalkSpeedPx(Number(e.target.value))}
                className="bg-[#0b0c0e] border border-[#2b2f38] px-2 py-1"
              />
            </label>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-[#9ca3af]">Primary:</span>
              <input
                type="color"
                value={primaryHex}
                onChange={(e) => setPrimaryHex(e.target.value)}
                className="w-full h-8 bg-[#0b0c0e] border border-[#2b2f38]"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[#9ca3af]">Secondary:</span>
              <input
                type="color"
                value={secondaryHex}
                onChange={(e) => setSecondaryHex(e.target.value)}
                className="w-full h-8 bg-[#0b0c0e] border border-[#2b2f38]"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[#9ca3af]">Aura:</span>
              <input
                type="color"
                value={auraHex}
                onChange={(e) => setAuraHex(e.target.value)}
                className="w-full h-8 bg-[#0b0c0e] border border-[#2b2f38]"
              />
            </label>
          </div>

          <button
            type="button"
            onClick={syncQuickBuilderToJson}
            className="min-h-[40px] border border-[#22d3ee] bg-[#102229] text-[#22d3ee] font-bold"
          >
            GENERATE JSON FROM PARAMS
          </button>

          <div className="border-t border-[#2b2f38] pt-2.5 flex flex-col gap-1.5">
            <div className="font-bold text-[#9ca3af]">
              INSTALLED MOD FIGHTERS ({customBundles.length})
            </div>
            {customBundles.length === 0 ? (
              <div className="text-[#6b7280] text-[11px]">No custom fighters saved yet.</div>
            ) : (
              customBundles.map((b) => (
                <div
                  key={b.def.id}
                  className="flex items-center justify-between bg-[#0b0c0e] border border-[#2b2f38] px-2.5 py-1.5"
                >
                  <div>
                    <div className="font-bold text-[#f4f4f0]">{b.def.name}</div>
                    <div className="text-[10px] text-[#9ca3af]">
                      ID: {b.def.id} | HP {b.def.maxHp}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onChangeBundles(deleteCustomFighter(b.def.id))}
                    className="px-2 py-1 border border-rose-600 text-rose-400 text-[10px]"
                  >
                    DELETE
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Right Raw MUGEN FighterDef JSON Editor & File Import/Export */}
        <div className="bg-[#14161a] border border-[#2b2f38] p-3 flex flex-col gap-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-[#f59e0b]">
              2. MUGEN FIGHTER SCHEMA JSON (.DEF / .CNS / .CMD)
            </span>
            <div className="flex items-center gap-2">
              <label className="px-3 py-1.5 border border-[#2b2f38] bg-[#0b0c0e] cursor-pointer">
                IMPORT .JSON
                <input type="file" accept=".json" onChange={handleImportFile} className="hidden" />
              </label>
              <button
                type="button"
                onClick={handleDownloadJson}
                className="px-3 py-1.5 border border-[#2b2f38] bg-[#0b0c0e]"
              >
                EXPORT .JSON
              </button>
            </div>
          </div>

          {statusMsg && (
            <div className="px-3 py-1.5 bg-[#0b0c0e] border border-[#22d3ee] text-[#22d3ee] text-[11px]">
              {statusMsg}
            </div>
          )}

          <textarea
            value={jsonText}
            onChange={(e) => setJsonText(e.target.value)}
            spellCheck={false}
            className="flex-1 min-h-[340px] w-full bg-[#090a10] border border-[#2b2f38] p-2.5 font-mono text-[11px] text-[#e5e7eb] leading-relaxed"
          />
        </div>
      </div>
    </div>
  );
}
