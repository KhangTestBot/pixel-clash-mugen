"use client";

import React, { useEffect, useMemo, useState } from "react";
import { arcadeAudio } from "@/audio/soundEngine";
import { loadSavedReplays, type MatchReplayData } from "@/engine/replay";
import {
  buildMergedFighterRegistry,
  loadCustomFighters,
  type CustomFighterBundle,
} from "@/fighters/customFighters";
import { FIGHTER_LIST } from "@/fighters/registry";
import {
  createDefaultSettings,
  loadGameSettings,
  saveGameSettings,
  type GameSettings,
  type TouchHudSettings,
} from "@/input/controlsConfig";
import { STAGE_LIST } from "@/stages/stages";
import { BattleScreen } from "./BattleScreen";
import { CharacterSelectScreen, type MatchSelectionResult } from "./CharacterSelectScreen";
import { CharacterStudioModal } from "./CharacterStudioModal";
import { MobileOrientationGuard } from "./MobileOrientationGuard";
import { OnlineCrossplayScreen } from "./OnlineCrossplayScreen";
import { OptionsScreen } from "./OptionsScreen";
import { ReplayTheaterScreen } from "./ReplayTheaterScreen";
import { TitleScreen, type MainMenuAction } from "./TitleScreen";
import { VsSplashScreen } from "./VsSplashScreen";

type ScreenRoute =
  "title" | "select" | "vs_splash" | "battle" | "replays" | "studio" | "options" | "online";

export const ARCADE_LADDER: ReadonlyArray<{
  opponentId: string;
  stageId: string;
  difficulty: "normal" | "boss";
  banner: string;
}> = [
  {
    opponentId: "luffy",
    stageId: "shibuya_rooftop",
    difficulty: "normal",
    banner: "ARCADE STAGE 1/6 // STRAW HAT EMPEROR",
  },
  {
    opponentId: "ichigo",
    stageId: "sakura_dojo",
    difficulty: "normal",
    banner: "ARCADE STAGE 2/6 // SUBSTITUTE SOUL REAPER",
  },
  {
    opponentId: "sasuke",
    stageId: "final_valley",
    difficulty: "normal",
    banner: "ARCADE STAGE 3/6 // UCHIHA LIGHTNING BLADE",
  },
  {
    opponentId: "naruto",
    stageId: "final_valley",
    difficulty: "boss",
    banner: "ARCADE STAGE 4/6 // NINE-TAILS JINCHURIKI",
  },
  {
    opponentId: "gojo",
    stageId: "shibuya_rooftop",
    difficulty: "boss",
    banner: "SEMI-FINAL 5/6 // THE STRONGEST SORCERER",
  },
  {
    opponentId: "goku",
    stageId: "crater_wasteland",
    difficulty: "boss",
    banner: "FINAL STAGE 6/6 // ULTRA INSTINCT LEGEND",
  },
];

export function GameRoot() {
  const [route, setRoute] = useState<ScreenRoute>("title");
  const [activeMode, setActiveMode] = useState<
    "arcade" | "versus" | "training" | "replay" | "online"
  >("arcade");

  const [settings, setSettings] = useState<GameSettings>(() => createDefaultSettings());
  const [customBundles, setCustomBundles] = useState<CustomFighterBundle[]>([]);
  const [arcadeStageIdx, setArcadeStageIdx] = useState(0);
  const [replayToWatch, setReplayToWatch] = useState<MatchReplayData | undefined>(undefined);
  const [deepLinkRoomCode, setDeepLinkRoomCode] = useState<string>("");

  const [selection, setSelection] = useState<MatchSelectionResult>({
    p1FighterId: FIGHTER_LIST[0].id,
    p2FighterId: FIGHTER_LIST[1].id,
    p1Palette: 0,
    p2Palette: 0,
    stageId: STAGE_LIST[0].id,
    p2IsCpu: true,
    cpuDifficulty: "normal",
  });

  useEffect(() => {
    arcadeAudio.installUnlockListeners();
    const loadedSettings = loadGameSettings();
    const loadedCustom = loadCustomFighters();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSettings(loadedSettings);
    setCustomBundles(loadedCustom);

    const params = new URLSearchParams(window.location.search);
    const invitedRoom = params.get("room");
    if (invitedRoom) {
      setDeepLinkRoomCode(invitedRoom);
      setActiveMode("online");
      setRoute("online");
    }
  }, []);

  const mergedRegistry = useMemo(() => buildMergedFighterRegistry(customBundles), [customBundles]);

  const updateSettings = (next: GameSettings) => {
    setSettings(next);
    saveGameSettings(next);
    arcadeAudio.sfxEnabled = next.sfxEnabled;
  };

  const updateTouchSettings = (nextTouch: TouchHudSettings) => {
    updateSettings({ ...settings, touch: nextTouch });
  };

  const handleMenuAction = (action: MainMenuAction) => {
    switch (action) {
      case "arcade":
        setActiveMode("arcade");
        setArcadeStageIdx(0);
        setRoute("select");
        break;
      case "versus":
        setActiveMode("versus");
        setRoute("select");
        break;
      case "training":
        setActiveMode("training");
        setRoute("select");
        break;
      case "online":
        setActiveMode("online");
        setRoute("online");
        break;
      case "replays":
        setRoute("replays");
        break;
      case "studio":
        setRoute("studio");
        break;
      case "options":
        setRoute("options");
        break;
    }
  };

  const handleConfirmSelection = (sel: MatchSelectionResult) => {
    if (activeMode === "arcade") {
      const rung = ARCADE_LADDER[0];
      const oppPal = sel.p1FighterId === rung.opponentId && sel.p1Palette === 0 ? 1 : 0;
      setSelection({
        ...sel,
        p2FighterId: rung.opponentId,
        p2Palette: oppPal,
        stageId: rung.stageId,
        p2IsCpu: true,
        cpuDifficulty: rung.difficulty,
      });
      setRoute("vs_splash");
    } else if (activeMode === "training") {
      setSelection(sel);
      setRoute("battle");
    } else {
      setSelection(sel);
      setRoute("vs_splash");
    }
  };

  const handleAdvanceArcadeStage = () => {
    const nextIdx = arcadeStageIdx + 1;
    if (nextIdx >= ARCADE_LADDER.length) {
      setRoute("title");
      return;
    }
    const rung = ARCADE_LADDER[nextIdx];
    const oppPal = selection.p1FighterId === rung.opponentId && selection.p1Palette === 0 ? 1 : 0;
    setArcadeStageIdx(nextIdx);
    setSelection((prev) => ({
      ...prev,
      p2FighterId: rung.opponentId,
      p2Palette: oppPal,
      stageId: rung.stageId,
      p2IsCpu: true,
      cpuDifficulty: rung.difficulty,
    }));
    setRoute("vs_splash");
  };

  return (
    <>
      <MobileOrientationGuard />

      {route === "title" && (
        <TitleScreen
          registry={mergedRegistry}
          scanlines={settings.scanlines}
          onSelectAction={handleMenuAction}
        />
      )}

      {route === "select" && (
        <CharacterSelectScreen
          mode={
            activeMode === "online" ? "online" : activeMode === "replay" ? "versus" : activeMode
          }
          registry={mergedRegistry}
          initialP1={selection.p1FighterId}
          initialP2={selection.p2FighterId}
          onConfirm={handleConfirmSelection}
          onBack={() => setRoute("title")}
        />
      )}

      {route === "vs_splash" && (
        <VsSplashScreen
          p1FighterId={selection.p1FighterId}
          p2FighterId={selection.p2FighterId}
          p1Palette={selection.p1Palette}
          p2Palette={selection.p2Palette}
          stageId={selection.stageId}
          subtitleBanner={
            activeMode === "arcade" ? ARCADE_LADDER[arcadeStageIdx]?.banner : undefined
          }
          registry={mergedRegistry}
          onComplete={() => setRoute("battle")}
        />
      )}

      {route === "battle" && (
        <BattleScreen
          mode={activeMode === "online" ? "versus" : activeMode}
          registry={mergedRegistry}
          p1FighterId={selection.p1FighterId}
          p2FighterId={selection.p2FighterId}
          p1Palette={selection.p1Palette}
          p2Palette={selection.p2Palette}
          stageId={selection.stageId}
          p2IsCpu={selection.p2IsCpu}
          cpuDifficulty={selection.cpuDifficulty}
          arcadeStageIndex={arcadeStageIdx + 1}
          replayToWatch={replayToWatch}
          settings={settings}
          onUpdateTouchSettings={updateTouchSettings}
          onNextArcadeStage={
            activeMode === "arcade" && arcadeStageIdx + 1 < ARCADE_LADDER.length
              ? handleAdvanceArcadeStage
              : undefined
          }
          onChangeCharacters={() => setRoute("select")}
          onExitToTitle={() => setRoute("title")}
        />
      )}

      {route === "replays" && (
        <ReplayTheaterScreen
          initialReplays={loadSavedReplays()}
          onWatchReplay={(rep) => {
            setReplayToWatch(rep);
            setActiveMode("replay");
            setRoute("battle");
          }}
          onBack={() => setRoute("title")}
        />
      )}

      {route === "studio" && (
        <CharacterStudioModal
          customBundles={customBundles}
          onChangeBundles={setCustomBundles}
          onBack={() => setRoute("title")}
        />
      )}

      {route === "options" && (
        <OptionsScreen
          settings={settings}
          onUpdateSettings={updateSettings}
          onBack={() => setRoute("title")}
        />
      )}

      {route === "online" && (
        <OnlineCrossplayScreen
          initialRoomCode={deepLinkRoomCode}
          settings={settings}
          onUpdateTouchSettings={updateTouchSettings}
          onExit={() => {
            setDeepLinkRoomCode("");
            if (window.location.search.includes("room=")) {
              window.history.replaceState({}, "", "/");
            }
            setRoute("title");
          }}
        />
      )}
    </>
  );
}
