"use client";

import React, { useState } from "react";
import { formatChecksumHex } from "@/engine";
import { deleteSavedReplay, saveReplayToStorage, type MatchReplayData } from "@/engine/replay";

interface ReplayTheaterScreenProps {
  readonly initialReplays: MatchReplayData[];
  readonly onWatchReplay: (replay: MatchReplayData) => void;
  readonly onBack: () => void;
}

export function ReplayTheaterScreen({
  initialReplays,
  onWatchReplay,
  onBack,
}: ReplayTheaterScreenProps) {
  const [replays, setReplays] = useState<MatchReplayData[]>(initialReplays);
  const [errorMsg, setErrorMsg] = useState("");

  const handleImportReplay = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as MatchReplayData;
        if (parsed.version !== 1 || !Array.isArray(parsed.spans)) {
          setErrorMsg("Invalid replay file schema.");
          return;
        }
        setReplays(saveReplayToStorage(parsed));
        setErrorMsg("");
      } catch {
        setErrorMsg("Could not parse JSON replay file.");
      }
    };
    reader.readAsText(file);
  };

  const handleExport = (r: MatchReplayData) => {
    const blob = new Blob([JSON.stringify(r, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${r.p1Name}_vs_${r.p2Name}_${r.totalFrames}f.replay.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-[100dvh] w-full bg-[#0b0c0e] p-4 flex flex-col gap-4">
      <header className="max-w-4xl w-full mx-auto flex items-center justify-between border-b border-[#2b2f38] pb-2">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[40px] px-3 py-1.5 border border-[#2b2f38] bg-[#14161a] text-xs"
        >
          &lt; BACK
        </button>
        <h1 className="font-arcade text-xs sm:text-sm text-[#fde047]">REPLAY THEATER</h1>
        <label className="min-h-[40px] px-3 py-2 border border-[#22d3ee] bg-[#112229] text-[#22d3ee] text-xs font-bold cursor-pointer flex items-center">
          IMPORT .JSON
          <input type="file" accept=".json" onChange={handleImportReplay} className="hidden" />
        </label>
      </header>

      <div className="max-w-4xl w-full mx-auto flex flex-col gap-2 text-xs">
        {errorMsg && (
          <div className="p-2.5 border border-rose-500 bg-[#291416] text-rose-300">{errorMsg}</div>
        )}

        {replays.length === 0 ? (
          <div className="bg-[#14161a] border border-[#2b2f38] p-8 text-center text-[#9ca3af]">
            No match replays recorded yet. Finish any Arcade, Versus, or Online match to save its
            deterministic input stream automatically.
          </div>
        ) : (
          replays.map((r) => (
            <div
              key={r.id}
              className="bg-[#14161a] border border-[#2b2f38] p-3 flex flex-wrap items-center justify-between gap-3"
            >
              <div>
                <div className="font-arcade text-xs text-[#f4f4f0]">
                  {r.p1Name} <span className="text-[#e53935]">VS</span> {r.p2Name}
                </div>
                <div className="text-[11px] text-[#9ca3af] mt-1">
                  MODE: {r.mode.toUpperCase()} | STAGE: {r.stageId} | {r.totalFrames} FRAMES (
                  {Math.round(r.totalFrames / 60)}s) | HASH {formatChecksumHex(r.finalChecksum)}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onWatchReplay(r)}
                  className="min-h-[40px] px-3.5 py-1.5 bg-[#e53935] text-[#0b0c0e] font-bold"
                >
                  WATCH
                </button>
                <button
                  type="button"
                  onClick={() => handleExport(r)}
                  className="min-h-[40px] px-3 py-1.5 border border-[#2b2f38] bg-[#0b0c0e]"
                >
                  EXPORT
                </button>
                <button
                  type="button"
                  onClick={() => setReplays(deleteSavedReplay(r.id))}
                  className="min-h-[40px] px-2.5 py-1.5 border border-rose-700 text-rose-400"
                >
                  DEL
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
