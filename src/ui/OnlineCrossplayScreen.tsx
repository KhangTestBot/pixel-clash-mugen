"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { arcadeAudio } from "@/audio/soundEngine";
import {
  computeChecksum,
  createMatchState,
  formatChecksumHex,
  INPUT_BITS,
  INTERNAL_HEIGHT,
  INTERNAL_WIDTH,
  ReplayRecorder,
  saveReplayToStorage,
  stepMatch,
  type MatchReplayData,
  type MatchState,
} from "@/engine";
import { FIGHTER_LIST, FIGHTER_REGISTRY } from "@/fighters/registry";
import {
  buildCodeToBitLookup,
  isCoarseTouchDevice,
  triggerHaptic,
  type GameSettings,
  type TouchHudSettings,
} from "@/input/controlsConfig";
import { pollGamepads } from "@/input/gamepadPoller";
import {
  normalizeRoomCode,
  type ParticipantRole,
  type PlatformBadge,
  type RoomEnvelope,
  type RoomListingItem,
  type RoomState,
} from "@/netcode/protocol";
import {
  DEFAULT_NET_SIM,
  RollbackSession,
  type BufferedSignalingItem,
  type NetcodeTelemetry,
  type NetworkSimConfig,
} from "@/netcode/rollbackSession";
import { RoomSignalingClient, type SignalingTransportKind } from "@/netcode/signalingClient";
import { AfterimageTracker, renderBattleScene } from "@/renderer/battleRenderer";
import { STAGE_LIST, STAGE_REGISTRY } from "@/stages/stages";
import { CommandListModal } from "./CommandListModal";
import { TouchArcadePad } from "./TouchArcadePad";

interface OnlineCrossplayScreenProps {
  readonly initialRoomCode?: string;
  readonly settings: GameSettings;
  readonly onUpdateTouchSettings: (next: TouchHudSettings) => void;
  readonly onExit: () => void;
}

function getOrCreateClientId(): string {
  if (typeof window === "undefined") return "ssr_client";
  const key = "pixel_clash_client_id";
  let existing = window.sessionStorage.getItem(key);
  if (!existing) {
    const arr = new Uint8Array(6);
    crypto.getRandomValues(arr);
    existing = Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
    window.sessionStorage.setItem(key, existing);
  }
  return existing;
}

function detectLocalPlatform(): PlatformBadge {
  if (typeof window === "undefined") return "PC";
  if (pollGamepads().connectedNames.length > 0) return "PAD";
  if (isCoarseTouchDevice()) return "MOBILE";
  return "PC";
}

function formatSignalBadge(kind: SignalingTransportKind): string {
  switch (kind) {
    case "websocket":
      return "WS";
    case "sse":
      return "SSE";
    case "polling":
      return "HTTP POLL";
    default:
      return "SYNC";
  }
}

export function OnlineCrossplayScreen({
  initialRoomCode = "",
  settings,
  onUpdateTouchSettings,
  onExit,
}: OnlineCrossplayScreenProps) {
  const [clientId] = useState<string>(() => getOrCreateClientId());
  const [displayName, setDisplayName] = useState("CHALLENGER");
  const [joinCodeInput, setJoinCodeInput] = useState(initialRoomCode);
  const [busyMessage, setBusyMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [shareFeedback, setShareFeedback] = useState("");
  const [stagingNotice, setStagingNotice] = useState("");

  // Live Rooms Browser state
  const [openRooms, setOpenRooms] = useState<RoomListingItem[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(false);

  const [room, setRoom] = useState<RoomState | null>(null);
  const [myRole, setMyRole] = useState<ParticipantRole>("p1");
  const [signalKind, setSignalKind] = useState<SignalingTransportKind>("connecting");
  const [inputDelay, setInputDelay] = useState<number>(2);
  const [commandListOpen, setCommandListOpen] = useState(false);

  // Active Match & Network Simulator states
  const [netSimOpen, setNetSimOpen] = useState(false);
  const [netSim, setNetSim] = useState<NetworkSimConfig>({ ...DEFAULT_NET_SIM });
  const [hudEditMode, setHudEditMode] = useState(false);
  const [peerAwayBanner, setPeerAwayBanner] = useState(false);
  const [peerDisconnectReason, setPeerDisconnectReason] = useState<
    "none" | "peer_left" | "timeout"
  >("none");
  const [matchResult, setMatchResult] = useState<"none" | "p1" | "p2" | "draw">("none");
  const [savedOnlineReplay, setSavedOnlineReplay] = useState<MatchReplayData | null>(null);
  const [telemetry, setTelemetry] = useState<NetcodeTelemetry>({
    pingMs: 24,
    rollbackFrames: 0,
    totalRollbacks: 0,
    inputDelay: 2,
    transport: "CONNECTING",
    relayHz: 20,
    remotePlatform: "PC",
    frameAdvantage: 0,
    stallingForPeer: false,
    peerHealth: "connected",
    silentMs: 0,
    desync: null,
  });

  const [isTouchClient] = useState<boolean>(() => isCoarseTouchDevice());
  const p1Lookup = useMemo(() => buildCodeToBitLookup(settings.p1Keys), [settings.p1Keys]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const signalingRef = useRef<RoomSignalingClient | null>(null);
  const sessionRef = useRef<RollbackSession | null>(null);
  // Anti-drop pre-session buffer for WebRTC SDP, ICE, peer_ready & early Relay packets
  const earlySignalsRef = useRef<BufferedSignalingItem[]>([]);
  const spectatorStateRef = useRef<MatchState | null>(null);
  const spectatorQueueRef = useRef<Array<{ frame: number; p1: number; p2: number }>>([]);
  const recorderRef = useRef(new ReplayRecorder());
  const afterimagesRef = useRef(new AfterimageTracker());
  const keysHeldRef = useRef<Set<string>>(new Set());
  const touchMaskRef = useRef<number>(0);
  const activeMatchSeedRef = useRef<number>(0);
  const wasFightingRef = useRef<boolean>(false);

  const fetchOpenRooms = useCallback(async (showSpinner: boolean = true) => {
    if (showSpinner) setLoadingRooms(true);
    try {
      const res = await fetch("/api/room?list=1", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as { rooms?: RoomListingItem[] };
        if (Array.isArray(data.rooms)) {
          setOpenRooms(data.rooms);
        }
      }
    } catch {
      // Ignore transient lobby refresh error
    } finally {
      if (showSpinner) setLoadingRooms(false);
    }
  }, []);

  // Poll Live Rooms Browser every 4s while on the Entry Lobby
  useEffect(() => {
    if (room) return;
    let cancelled = false;
    const pollOnce = async () => {
      try {
        const res = await fetch("/api/room?list=1", { cache: "no-store" });
        if (res.ok && !cancelled) {
          const data = (await res.json()) as { rooms?: RoomListingItem[] };
          if (Array.isArray(data.rooms)) {
            setOpenRooms(data.rooms);
          }
        }
      } catch {
        // Ignore transient lobby refresh error
      }
    };
    void pollOnce();
    const timer = setInterval(() => {
      void pollOnce();
    }, 4000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [room]);

  // Sync live NetSim config into active RollbackSession
  useEffect(() => {
    if (sessionRef.current) {
      sessionRef.current.netSim = { ...netSim };
    }
  }, [netSim]);

  // Switch Tier-3 HTTP polling speed between fast combat (110ms) and staging (420ms)
  useEffect(() => {
    signalingRef.current?.setFastMode(room?.status === "fighting");
  }, [room?.status]);

  const disconnectRoom = useCallback(() => {
    if (signalingRef.current) {
      void signalingRef.current.send({ type: "leave_room" });
      signalingRef.current.dispose();
      signalingRef.current = null;
    }
    if (sessionRef.current) {
      sessionRef.current.dispose();
      sessionRef.current = null;
    }
    earlySignalsRef.current = [];
    spectatorStateRef.current = null;
    activeMatchSeedRef.current = 0;
    wasFightingRef.current = false;
    setRoom(null);
    setMatchResult("none");
    setPeerAwayBanner(false);
    setPeerDisconnectReason("none");
    setStagingNotice("");
  }, []);

  useEffect(() => {
    return () => {
      disconnectRoom();
    };
  }, [disconnectRoom]);

  // Notify room immediately when user closes/refreshes browser tab
  useEffect(() => {
    if (!room) return;
    const onPageHide = () => {
      signalingRef.current?.sendLeaveBeacon();
    };
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("beforeunload", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("beforeunload", onPageHide);
    };
  }, [room]);

  // Connect 3-tier Signaling stream whenever we join a roomCode
  const attachSignaling = useCallback(
    (joinedRoom: RoomState, role: ParticipantRole) => {
      if (signalingRef.current) {
        signalingRef.current.dispose();
      }
      earlySignalsRef.current = [];
      setRoom(joinedRoom);
      setMyRole(role);
      setErrorMessage("");
      setBusyMessage("");
      setStagingNotice("");
      setPeerDisconnectReason("none");

      const queueOrIngest = (item: BufferedSignalingItem) => {
        if (sessionRef.current) {
          sessionRef.current.ingestSignal(item);
        } else if (earlySignalsRef.current.length < 64) {
          earlySignalsRef.current.push(item);
        }
      };

      const client = new RoomSignalingClient(joinedRoom.roomCode, clientId, {
        onTransportChange: (kind) => setSignalKind(kind),
        onEnvelope: (env: RoomEnvelope) => {
          const p = env.payload;
          if (p.type === "room_snapshot") {
            setRoom(p.room);
            const me = p.room.participants.find((part) => part.clientId === clientId);
            if (me) setMyRole(me.role);
            if (wasFightingRef.current && p.room.status === "staging") {
              const hasBoth =
                p.room.participants.some((part) => part.role === "p1") &&
                p.room.participants.some((part) => part.role === "p2");
              if (!hasBoth) {
                setStagingNotice("OPPONENT DISCONNECTED — RETURNED TO ROOM LOBBY.");
              }
            }
          } else if (p.type === "webrtc_sdp") {
            queueOrIngest({
              type: "webrtc_sdp",
              sdpType: p.sdpType,
              sdp: p.sdp,
              senderId: env.senderId,
            });
          } else if (p.type === "webrtc_ice") {
            queueOrIngest({ type: "webrtc_ice", candidate: p.candidate });
          } else if (p.type === "peer_ready") {
            queueOrIngest({ type: "peer_ready", seed: p.seed, senderId: env.senderId });
          } else if (p.type === "relay_packet") {
            queueOrIngest({ type: "relay_packet", b64: p.b64 });
          } else if (p.type === "spectator_frame") {
            spectatorQueueRef.current.push({
              frame: p.frame,
              p1: p.p1Mask,
              p2: p.p2Mask,
            });
          } else if (p.type === "match_control") {
            if (p.action === "presence_away") setPeerAwayBanner(true);
            else if (p.action === "presence_back") setPeerAwayBanner(false);
            else if (p.action === "peer_disconnected") {
              setPeerDisconnectReason("peer_left");
              setStagingNotice("OPPONENT LEFT THE MATCH — RETURNED TO ROOM LOBBY.");
              sessionRef.current?.markPeerDisconnected();
            }
          }
        },
      });
      signalingRef.current = client;
      client.connect();
    },
    [clientId],
  );

  // Auto-join deep link `?room=XXXXXX` on initial mount if present
  useEffect(() => {
    const clean = normalizeRoomCode(initialRoomCode);
    if (!clean) return;
    let cancelled = false;

    void (async () => {
      setBusyMessage(`Joining invited room ${clean}...`);
      try {
        const res = await fetch("/api/room", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            op: "join",
            roomCode: clean,
            clientId,
            displayName: "CHALLENGER",
            platform: detectLocalPlatform(),
          }),
        });
        const data = (await res.json()) as {
          room?: RoomState;
          role?: ParticipantRole;
          error?: string;
        };
        if (cancelled) return;
        if (!res.ok || !data.room || !data.role) {
          setErrorMessage(data.error ?? "Room not found.");
          setBusyMessage("");
          return;
        }
        attachSignaling(data.room, data.role);
      } catch {
        if (!cancelled) {
          setErrorMessage("Could not connect to room server.");
          setBusyMessage("");
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [attachSignaling, clientId, initialRoomCode]);

  // Handle mobile tab switch / incoming phone call (`visibilitychange`)
  useEffect(() => {
    if (!room) return;
    const onVisChange = () => {
      signalingRef.current?.send({
        type: "match_control",
        action: document.visibilityState === "hidden" ? "presence_away" : "presence_back",
      });
    };
    document.addEventListener("visibilitychange", onVisChange);
    return () => document.removeEventListener("visibilitychange", onVisChange);
  }, [room]);

  // Start / Restart `RollbackSession` whenever `room.status === "fighting"` with a new `room.seed`!
  useEffect(() => {
    if (!room || room.status !== "fighting") {
      wasFightingRef.current = false;
      if (sessionRef.current) {
        sessionRef.current.dispose();
        sessionRef.current = null;
      }
      spectatorStateRef.current = null;
      activeMatchSeedRef.current = 0;
      return;
    }

    wasFightingRef.current = true;
    if (activeMatchSeedRef.current === room.seed) return;
    activeMatchSeedRef.current = room.seed;

    const p1 = room.participants.find((p) => p.role === "p1");
    const p2 = room.participants.find((p) => p.role === "p2");
    if (!p1 || !p2) return;

    const initial = createMatchState(FIGHTER_REGISTRY, {
      p1FighterId: FIGHTER_REGISTRY[p1.fighterId] ? p1.fighterId : "goku",
      p2FighterId: FIGHTER_REGISTRY[p2.fighterId] ? p2.fighterId : "naruto",
      p1Palette: p1.paletteIndex,
      p2Palette: p2.paletteIndex,
      stageId: room.stageId,
      seed: room.seed,
      roundsToWin: 2,
      skipIntro: false,
    });

    afterimagesRef.current.clear();
    recorderRef.current.reset();
    arcadeAudio.resetHistory();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMatchResult("none");
    setPeerDisconnectReason("none");
    setStagingNotice("");
    setSavedOnlineReplay(null);

    const st = STAGE_REGISTRY[room.stageId] ?? STAGE_LIST[0];
    arcadeAudio.sfxEnabled = settings.sfxEnabled;
    arcadeAudio.setBgm(settings.bgmEnabled, st.bgmTheme);

    if (myRole === "spectator") {
      spectatorStateRef.current = initial;
      spectatorQueueRef.current = [];
      return;
    }

    const localSlot = myRole === "p1" ? 0 : 1;
    const peer = myRole === "p1" ? p2 : p1;
    const hasSpectators = room.participants.some((p) => p.role === "spectator");

    const session = new RollbackSession({
      localSlot,
      localPlatform: detectLocalPlatform(),
      initialState: initial,
      registry: FIGHTER_REGISTRY,
      inputDelayFrames: inputDelay,
      sendSignal: (action) => signalingRef.current?.send(action),
      getSignalingTransport: () => signalingRef.current?.getTransport() ?? "polling",
      onPeerDisconnect: (reason) => {
        setPeerDisconnectReason(reason);
      },
      enableSpectatorBroadcast: hasSpectators,
    });
    session.netSim = { ...netSim };
    sessionRef.current = session;
    session.startNetworking(peer.clientId, room.seed);

    // Drain any WebRTC SDP / ICE / peer_ready / Relay packets that arrived before session mounted!
    if (earlySignalsRef.current.length > 0) {
      const buffered = earlySignalsRef.current.splice(0, earlySignalsRef.current.length);
      for (const sig of buffered) {
        session.ingestSignal(sig);
      }
    }
  }, [inputDelay, myRole, netSim, room, settings.bgmEnabled, settings.sfxEnabled]);

  // 60Hz Online Combat & Spectator Render Loop
  useEffect(() => {
    if (!room || room.status !== "fighting") return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (p1Lookup[e.code]) {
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
    let lastHapticFrame = -99;
    let telemetryTick = 0;

    const p1Part = room.participants.find((p) => p.role === "p1");
    const p2Part = room.participants.find((p) => p.role === "p2");

    const loop = (now: number) => {
      acc += Math.min(64, now - lastTime);
      lastTime = now;

      const padSnap = pollGamepads();
      const session = sessionRef.current;

      if (session) {
        while (acc >= STEP_MS) {
          acc -= STEP_MS;

          let localMask = settings.simpleInputP1 ? INPUT_BITS.SIMPLE_MODE : 0;
          keysHeldRef.current.forEach((code) => {
            if (p1Lookup[code]) localMask |= p1Lookup[code];
          });
          localMask |= padSnap.masks[0] | touchMaskRef.current;

          const prevPhase = session.driver.state.roundPhase;
          const prevFrame = session.driver.state.frame;
          const liveState = session.tick60Hz(localMask);

          if (liveState.frame > prevFrame && prevPhase !== "match_over") {
            recorderRef.current.recordFrame(
              liveState.fighters[0].prevInputMask,
              liveState.fighters[1].prevInputMask,
            );
          }

          arcadeAudio.syncMatchAudio(liveState);

          if (settings.touch.haptics && liveState.frame - lastHapticFrame > 8) {
            const hit = liveState.events.find(
              (ev) =>
                ev.frame === liveState.frame &&
                (ev.kind === "super_flash" || ev.kind === "ko_flash" || ev.kind === "slashspark"),
            );
            if (hit) {
              lastHapticFrame = liveState.frame;
              triggerHaptic(hit.kind === "ko_flash" ? 35 : 14, true);
            }
          }

          if (prevPhase !== "match_over" && liveState.roundPhase === "match_over") {
            const res =
              liveState.wins[0] > liveState.wins[1]
                ? "p1"
                : liveState.wins[1] > liveState.wins[0]
                  ? "p2"
                  : "draw";
            setMatchResult(res);

            const replayObj = recorderRef.current.finalize({
              id: `online_${room.roomCode}_${room.matchNumber}_${liveState.frame}`,
              createdAtIso: new Date().toISOString(),
              mode: "online",
              p1FighterId: liveState.fighters[0].fighterId,
              p2FighterId: liveState.fighters[1].fighterId,
              p1Palette: liveState.fighters[0].paletteIndex,
              p2Palette: liveState.fighters[1].paletteIndex,
              p1Name: p1Part?.displayName ?? "P1",
              p2Name: p2Part?.displayName ?? "P2",
              stageId: liveState.stageId,
              seed: room.seed,
              roundsToWin: liveState.roundsToWin,
              finalChecksum: computeChecksum(liveState),
            });
            saveReplayToStorage(replayObj);
            setSavedOnlineReplay(replayObj);
          }
        }

        const ctx = canvasRef.current?.getContext("2d");
        if (ctx) {
          renderBattleScene(ctx, session.driver.state, FIGHTER_REGISTRY, afterimagesRef.current, {
            p1Label: `${p1Part?.displayName ?? "P1"} [${p1Part?.platform ?? "PC"}]`,
            p2Label: `${p2Part?.displayName ?? "P2"} [${p2Part?.platform ?? "PC"}]`,
          });
        }

        telemetryTick++;
        if (telemetryTick % 6 === 0) {
          setTelemetry(session.getTelemetry());
        }
      } else if (myRole === "spectator" && spectatorStateRef.current) {
        const specState = spectatorStateRef.current;
        while (acc >= STEP_MS && spectatorQueueRef.current.length > 0) {
          acc -= STEP_MS;
          spectatorQueueRef.current.sort((a, b) => a.frame - b.frame);
          const nextItem = spectatorQueueRef.current[0];
          if (nextItem.frame <= specState.frame) {
            spectatorQueueRef.current.shift();
            continue;
          }
          if (nextItem.frame === specState.frame + 1) {
            spectatorQueueRef.current.shift();
            stepMatch(specState, nextItem.p1, nextItem.p2, FIGHTER_REGISTRY);
            arcadeAudio.syncMatchAudio(specState);
          } else {
            break;
          }
        }

        const ctx = canvasRef.current?.getContext("2d");
        if (ctx) {
          renderBattleScene(ctx, specState, FIGHTER_REGISTRY, afterimagesRef.current, {
            p1Label: `${p1Part?.displayName ?? "P1"} [LIVE]`,
            p2Label: `${p2Part?.displayName ?? "P2"} [LIVE]`,
          });
        }
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(rafId);
      arcadeAudio.setBgm(false);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [myRole, p1Lookup, room, settings.simpleInputP1, settings.touch.haptics]);

  const callRoomApi = async (
    op: "create" | "join" | "quick_match",
    extra: Record<string, unknown> = {},
  ) => {
    setErrorMessage("");
    setBusyMessage(
      op === "quick_match"
        ? "Searching Quick Match queue..."
        : op === "create"
          ? "Creating room..."
          : "Joining room...",
    );

    try {
      const res = await fetch("/api/room", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op,
          clientId,
          displayName: displayName.trim() || "CHALLENGER",
          platform: detectLocalPlatform(),
          ...extra,
        }),
      });
      const data = (await res.json()) as {
        room?: RoomState;
        role?: ParticipantRole;
        error?: string;
      };
      if (!res.ok || !data.room || !data.role) {
        setErrorMessage(data.error ?? "Request failed.");
        setBusyMessage("");
        return;
      }
      arcadeAudio.playSfx("ui_confirm");
      attachSignaling(data.room, data.role);
    } catch {
      setErrorMessage("Network error reaching Vercel room endpoint.");
      setBusyMessage("");
    }
  };

  const handleShareInvite = async () => {
    if (!room) return;
    const inviteUrl = `${window.location.origin}/?room=${room.roomCode}`;
    const shareData = {
      title: "PIXEL CLASH: MUGEN ONLINE",
      text: `Vao dau MUGEN Online voi toi! Ma phong: ${room.roomCode}`,
      url: inviteUrl,
    };

    try {
      if (typeof navigator.share === "function") {
        await navigator.share(shareData);
        setShareFeedback("Shared invite link!");
        return;
      }
    } catch {
      // User cancelled native share sheet or unsupported; fall back to clipboard
    }

    try {
      await navigator.clipboard.writeText(inviteUrl);
      setShareFeedback("Copied invite link!");
      setTimeout(() => setShareFeedback(""), 2500);
    } catch {
      setShareFeedback(inviteUrl);
    }
  };

  // ==================== 1. ENTRY LOBBY MENU + LIVE ROOMS BROWSER ====================
  if (!room) {
    return (
      <div className="min-h-[100dvh] w-full bg-[#0b0c0e] p-3 sm:p-4 flex flex-col justify-center overflow-y-auto">
        <div className="max-w-3xl w-full mx-auto bg-[#14161a] border-2 border-[#22d3ee] p-4 sm:p-5 flex flex-col gap-4 text-xs">
          <div className="flex items-center justify-between border-b border-[#2b2f38] pb-3">
            <div>
              <div className="text-[10px] text-[#22d3ee] font-bold tracking-widest">
                WEBRTC P2P + 3-TIER FALLBACK (WS -&gt; SSE -&gt; HTTP POLL)
              </div>
              <h1 className="font-arcade text-sm sm:text-base text-[#f4f4f0] mt-1">
                ONLINE CROSSPLAY LOBBY
              </h1>
            </div>
            <button
              type="button"
              onClick={onExit}
              className="min-h-[40px] px-3 py-1.5 border border-[#2b2f38] bg-[#0b0c0e]"
            >
              &lt; BACK
            </button>
          </div>

          {errorMessage && (
            <div className="p-2.5 border border-rose-500 bg-[#291416] text-rose-300">
              {errorMessage}
            </div>
          )}
          {busyMessage && (
            <div className="p-2.5 border border-[#fde047] bg-[#241d11] text-[#fde047]">
              {busyMessage}
            </div>
          )}

          <label className="flex flex-col gap-1">
            <span className="text-[#9ca3af] font-bold">FIGHTER TAG (DISPLAY NAME):</span>
            <input
              value={displayName}
              maxLength={16}
              onChange={(e) => setDisplayName(e.target.value.toUpperCase())}
              className="min-h-[42px] bg-[#0b0c0e] border border-[#2b2f38] px-3 py-2 font-mono text-sm text-[#f4f4f0]"
            />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => void callRoomApi("quick_match")}
              className="min-h-[46px] bg-[#e53935] text-[#0b0c0e] font-arcade text-[10px] font-bold px-3 py-2"
            >
              QUICK MATCH
            </button>
            <button
              type="button"
              onClick={() => void callRoomApi("create", { isPublic: true })}
              className="min-h-[46px] border-2 border-[#22d3ee] bg-[#102229] text-[#22d3ee] font-arcade text-[10px] font-bold px-3 py-2"
            >
              CREATE PUBLIC ROOM
            </button>
            <button
              type="button"
              onClick={() => void callRoomApi("create", { isPublic: false })}
              className="min-h-[46px] border border-[#f59e0b] bg-[#241d11] text-[#fde047] font-arcade text-[10px] font-bold px-3 py-2"
            >
              PRIVATE ROOM (CODE)
            </button>
          </div>

          {/* Live Rooms Browser */}
          <div className="border-t border-[#2b2f38] pt-3 flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="font-arcade text-[10px] text-[#fde047]">
                LIVE ROOMS BROWSER ({openRooms.length} OPEN)
              </span>
              <button
                type="button"
                onClick={() => void fetchOpenRooms()}
                className="px-2.5 py-1 border border-[#2b2f38] bg-[#0b0c0e] text-[10px] text-[#22d3ee]"
              >
                {loadingRooms ? "REFRESHING..." : "REFRESH"}
              </button>
            </div>

            {openRooms.length === 0 ? (
              <div className="p-3 bg-[#0b0c0e] border border-[#2b2f38] text-[#6b7280] text-center">
                No public rooms open right now. Click <strong>CREATE PUBLIC ROOM</strong> or{" "}
                <strong>QUICK MATCH</strong> to start!
              </div>
            ) : (
              <div className="max-h-48 overflow-y-auto flex flex-col gap-1.5">
                {openRooms.map((item) => {
                  const hostDef = FIGHTER_REGISTRY[item.hostFighterId];
                  const stDef = STAGE_REGISTRY[item.stageId];
                  const canJoinSlot = item.status === "staging" && item.playerCount < 2;
                  return (
                    <div
                      key={item.roomCode}
                      className="bg-[#0b0c0e] border border-[#2b2f38] px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="px-1.5 py-0.5 bg-[#fde047] text-[#090a10] font-arcade text-[9px] font-bold">
                          {item.roomCode}
                        </span>
                        <span className="font-bold text-[#f4f4f0] truncate">{item.hostName}</span>
                        <span className="px-1 border border-[#3f4654] text-[9px] text-[#22d3ee]">
                          [{item.hostPlatform}]
                        </span>
                        <span className="text-[10px] text-[#9ca3af]">
                          {hostDef?.name ?? item.hostFighterId} · {stDef?.name ?? item.stageId}
                        </span>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`text-[10px] font-bold ${
                            canJoinSlot ? "text-emerald-400" : "text-[#f59e0b]"
                          }`}
                        >
                          {canJoinSlot
                            ? `OPEN ${item.playerCount}/2`
                            : `LIVE ${item.playerCount}/2 (${item.spectatorCount} SPEC)`}
                        </span>
                        {canJoinSlot ? (
                          <button
                            type="button"
                            onClick={() =>
                              void callRoomApi("join", {
                                roomCode: item.roomCode,
                                preferSpectator: false,
                              })
                            }
                            className="px-3 py-1 bg-emerald-500 text-[#090a10] font-bold text-[10px]"
                          >
                            JOIN
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              void callRoomApi("join", {
                                roomCode: item.roomCode,
                                preferSpectator: true,
                              })
                            }
                            className="px-3 py-1 border border-[#22d3ee] bg-[#102229] text-[#22d3ee] font-bold text-[10px]"
                          >
                            WATCH
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="border-t border-[#2b2f38] pt-3 flex flex-col gap-2">
            <span className="text-[#9ca3af] font-bold">JOIN BY 6-CHAR ROOM CODE:</span>
            <div className="grid grid-cols-[1fr_auto_auto] gap-2">
              <input
                value={joinCodeInput}
                onChange={(e) => setJoinCodeInput(normalizeRoomCode(e.target.value))}
                placeholder="E.G. K9X4M2"
                className="min-h-[44px] bg-[#0b0c0e] border border-[#2b2f38] px-3 font-arcade text-xs uppercase tracking-widest text-[#fde047]"
              />
              <button
                type="button"
                onClick={() =>
                  void callRoomApi("join", { roomCode: joinCodeInput, preferSpectator: false })
                }
                disabled={joinCodeInput.length < 4}
                className="min-h-[44px] px-4 bg-[#f59e0b] text-[#090a10] font-bold disabled:opacity-40"
              >
                JOIN
              </button>
              <button
                type="button"
                onClick={() =>
                  void callRoomApi("join", { roomCode: joinCodeInput, preferSpectator: true })
                }
                disabled={joinCodeInput.length < 4}
                className="min-h-[44px] px-3 border border-[#2b2f38] bg-[#0b0c0e] text-[#9ca3af] disabled:opacity-40"
              >
                WATCH
              </button>
            </div>
          </div>

          <div className="text-[11px] text-[#9ca3af] leading-relaxed border-t border-[#2b2f38] pt-2.5">
            Adaptive Relay Pacing: 60Hz WebRTC P2P · 30Hz WS Relay · 20Hz HTTP/SSE Relay. Anti-drop
            SDP/ICE handshake queue &amp; 4G CGNAT auto-fallback active.
          </div>
        </div>
      </div>
    );
  }

  // ==================== 2. ROOM STAGING & FIGHTER READY SCREEN ====================
  if (room.status === "staging") {
    const p1 = room.participants.find((p) => p.role === "p1");
    const p2 = room.participants.find((p) => p.role === "p2");
    const spectators = room.participants.filter((p) => p.role === "spectator");
    const me = room.participants.find((p) => p.clientId === clientId);
    const myFighterDef = FIGHTER_REGISTRY[me?.fighterId ?? "goku"] ?? FIGHTER_LIST[0];

    return (
      <div className="min-h-[100dvh] w-full bg-[#0b0c0e] p-2 sm:p-4 flex flex-col justify-center overflow-y-auto">
        <div className="max-w-5xl w-full mx-auto bg-[#14161a] border border-[#2b2f38] p-3 flex flex-col gap-2.5 text-xs">
          {/* Room Header + 1-Tap Share */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2b2f38] pb-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-1 bg-[#fde047] text-[#090a10] font-arcade text-xs font-bold">
                ROOM {room.roomCode}
              </span>
              <span className="px-1.5 py-0.5 border border-[#3f4654] text-[10px] text-[#9ca3af]">
                {room.isPublic === false ? "PRIVATE" : "PUBLIC"}
              </span>
              <span className="text-[11px] text-[#9ca3af]">
                SIGNAL: <strong className="text-[#22d3ee]">{formatSignalBadge(signalKind)}</strong>{" "}
                | STORE: <strong>{room.backendMode.toUpperCase()}</strong>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  arcadeAudio.playSfx("ui_confirm");
                  setCommandListOpen(true);
                }}
                className="min-h-[38px] px-2.5 py-1 border border-[#22d3ee] bg-[#102229] text-[#22d3ee] font-bold"
              >
                COMMAND LIST
              </button>
              <button
                type="button"
                onClick={() =>
                  window.open(`${window.location.origin}/?room=${room.roomCode}`, "_blank")
                }
                className="min-h-[38px] px-3 py-1 border border-[#f59e0b] bg-[#241d11] text-[#fde047] font-bold"
                title="Open a 2nd browser tab directly into this room to test Rollback Netcode on 1 device"
              >
                + OPEN 2ND TAB TEST
              </button>
              <button
                type="button"
                onClick={handleShareInvite}
                className="min-h-[38px] px-3.5 py-1 bg-[#22d3ee] text-[#090a10] font-bold"
              >
                SHARE / INVITE
              </button>
              <button
                type="button"
                onClick={disconnectRoom}
                className="min-h-[38px] px-3 py-1 border border-[#2b2f38] bg-[#0b0c0e] text-[#9ca3af]"
              >
                LEAVE
              </button>
            </div>
          </div>

          {stagingNotice && (
            <div className="px-3 py-2 border border-rose-500 bg-[#291416] text-rose-200 font-bold">
              {stagingNotice}
            </div>
          )}

          {shareFeedback && (
            <div className="px-3 py-1.5 border border-[#22d3ee] bg-[#102229] text-[#22d3ee]">
              {shareFeedback}
            </div>
          )}

          {/* P1 vs P2 Slots */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {[
              { slotLabel: "PLAYER 1", part: p1, border: "border-[#e53935]" },
              { slotLabel: "PLAYER 2", part: p2, border: "border-[#38bdf8]" },
            ].map(({ slotLabel, part, border }) => (
              <div
                key={slotLabel}
                className={`bg-[#0b0c0e] border-2 ${border} p-2.5 flex flex-col justify-between gap-1.5 min-h-[96px]`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[#9ca3af]">{slotLabel}</span>
                  {part && (
                    <span className="px-2 py-0.5 border border-[#3f4654] text-[10px] text-[#22d3ee]">
                      [{part.platform}]
                    </span>
                  )}
                </div>

                {part ? (
                  <>
                    <div>
                      <div className="font-arcade text-sm text-[#f4f4f0]">{part.displayName}</div>
                      <div className="text-[#fde047] mt-1">
                        FIGHTER: {FIGHTER_REGISTRY[part.fighterId]?.name ?? part.fighterId} (PAL{" "}
                        {part.paletteIndex + 1})
                      </div>
                    </div>
                    <div
                      className={`text-xs font-bold ${
                        part.ready ? "text-emerald-400" : "text-[#9ca3af]"
                      }`}
                    >
                      {part.ready ? "READY TO FIGHT!" : "PREPARING..."}
                    </div>
                  </>
                ) : (
                  <div className="text-[#6b7280] py-6 text-center">
                    WAITING FOR CHALLENGER... (Share code <strong>{room.roomCode}</strong>)
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Fighter, Palette, Stage & Input Delay Controls (10 Fighters!) */}
          {me && me.role !== "spectator" ? (
            <div className="bg-[#0b0c0e] border border-[#2b2f38] p-3 flex flex-col gap-2.5">
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                {FIGHTER_LIST.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      arcadeAudio.playSfx("ui_move");
                      void signalingRef.current?.send({
                        type: "update_selection",
                        fighterId: f.id,
                        ready: false,
                      });
                    }}
                    className={`min-h-[44px] px-2.5 py-1.5 border text-left relative ${
                      me.fighterId === f.id
                        ? "border-[#fde047] bg-[#241d11] text-[#fde047]"
                        : "border-[#2b2f38] text-[#f4f4f0]"
                    }`}
                  >
                    {f.forms && f.forms.length > 1 && (
                      <span className="absolute top-1 right-1 px-1 bg-[#fde047] text-[#090a10] text-[7px] font-bold">
                        {f.forms.length}F
                      </span>
                    )}
                    <div className="font-arcade text-[10px]">{f.name}</div>
                    <div className="text-[9px] text-[#9ca3af] truncate">{f.archetype}</div>
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1.5">
                  <span className="text-[#9ca3af]">PALETTE:</span>
                  {[0, 1, 2, 3, 4, 5].map((idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() =>
                        void signalingRef.current?.send({
                          type: "update_selection",
                          paletteIndex: idx,
                          ready: false,
                        })
                      }
                      className={`w-7 h-7 border font-bold ${
                        me.paletteIndex === idx
                          ? "border-white bg-[#e53935] text-black"
                          : "border-[#2b2f38] bg-[#14161a]"
                      }`}
                    >
                      {idx + 1}
                    </button>
                  ))}
                </div>

                {me.role === "p1" && (
                  <select
                    value={room.stageId}
                    onChange={(e) =>
                      void signalingRef.current?.send({
                        type: "update_selection",
                        stageId: e.target.value,
                      })
                    }
                    className="min-h-[38px] bg-[#14161a] border border-[#2b2f38] px-2.5 text-xs"
                  >
                    {STAGE_LIST.map((st) => (
                      <option key={st.id} value={st.id}>
                        STAGE: {st.name}
                      </option>
                    ))}
                  </select>
                )}

                <label className="flex items-center gap-1.5">
                  <span className="text-[#9ca3af]">INPUT DELAY:</span>
                  <select
                    value={inputDelay}
                    onChange={(e) => setInputDelay(Number(e.target.value))}
                    className="min-h-[38px] bg-[#14161a] border border-[#2b2f38] px-2 text-xs text-[#22d3ee]"
                  >
                    <option value={0}>0f (LAN)</option>
                    <option value={1}>1f (Fast Wi-Fi)</option>
                    <option value={2}>2f (Recommended)</option>
                    <option value={3}>3f (4G Mobile)</option>
                    <option value={4}>4f (Cross-Region)</option>
                  </select>
                </label>
              </div>

              <button
                type="button"
                disabled={!p1 || !p2}
                onClick={() => {
                  arcadeAudio.playSfx("ui_confirm");
                  void signalingRef.current?.send({
                    type: "update_selection",
                    ready: !me.ready,
                  });
                }}
                className={`min-h-[48px] w-full font-arcade text-xs font-bold disabled:opacity-40 ${
                  me.ready ? "bg-emerald-500 text-[#090a10]" : "bg-[#e53935] text-[#090a10]"
                }`}
              >
                {!p1 || !p2
                  ? "WAITING FOR OPPONENT TO JOIN..."
                  : me.ready
                    ? "READY! (WAITING FOR PEER...)"
                    : "LOCK IN & READY!"}
              </button>
            </div>
          ) : (
            <div className="p-3 bg-[#0b0c0e] border border-[#2b2f38] text-center text-[#22d3ee]">
              YOU ARE IN SPECTATOR SEAT ({spectators.length} watching). Match starts automatically
              when P1 &amp; P2 ready up!
            </div>
          )}
        </div>

        {commandListOpen && (
          <CommandListModal
            p1Fighter={myFighterDef}
            p2Fighter={FIGHTER_REGISTRY[p2?.fighterId ?? p1?.fighterId ?? "naruto"]}
            initialTab={0}
            onClose={() => setCommandListOpen(false)}
          />
        )}
      </div>
    );
  }

  // ==================== 3. LIVE ONLINE ROLLBACK BATTLE / SPECTATOR VIEW ====================
  const showTouchControls =
    myRole !== "spectator" && (isTouchClient || settings.touch.showOnDesktop || hudEditMode);

  const exportSavedOnlineReplay = () => {
    if (!savedOnlineReplay) return;
    const blob = new Blob([JSON.stringify(savedOnlineReplay, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `online_${room.roomCode}_match${room.matchNumber}.replay.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="relative w-full h-[100dvh] bg-[#050608] flex items-center justify-center overflow-hidden arcade-touch-lock">
      <div className="relative w-full h-full max-w-[177.78dvh] max-h-[56.25vw] aspect-[16/9] bg-[#090a10] border border-[#222630]">
        <canvas
          ref={canvasRef}
          width={INTERNAL_WIDTH}
          height={INTERNAL_HEIGHT}
          className="pixel-canvas w-full h-full block"
        />
        {settings.scanlines && <div className="crt-scanlines absolute inset-0" />}

        {/* Compact Top Netcode Telemetry Strip (Never overlaps mobile bottom thumb zones!) */}
        <div className="absolute top-0.5 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 bg-[#090a10]/90 border border-[#2b2f38] px-2.5 py-0.5 text-[9px] whitespace-nowrap">
          {myRole === "spectator" ? (
            <span className="text-[#fde047] font-bold">SPECTATOR LIVE // ROOM {room.roomCode}</span>
          ) : (
            <>
              <span className="text-[#9ca3af]">
                PING <strong className="text-[#f4f4f0]">{telemetry.pingMs}ms</strong>
              </span>
              <span className="text-[#9ca3af]">
                RB <strong className="text-[#22d3ee]">{telemetry.rollbackFrames}f</strong>
              </span>
              <span className="text-[#9ca3af]">DLY {telemetry.inputDelay}f</span>
              <span
                className={`px-1 font-bold ${
                  telemetry.transport === "P2P"
                    ? "bg-emerald-500 text-black"
                    : "bg-[#f59e0b] text-black"
                }`}
              >
                {telemetry.transport} {telemetry.relayHz}Hz
              </span>
              <span className="text-[#22d3ee] font-bold">[{formatSignalBadge(signalKind)}]</span>
              <button
                type="button"
                onClick={() => setNetSimOpen((v) => !v)}
                className="px-1.5 border border-[#3f4654] text-[#9ca3af] hover:text-white"
              >
                NET SIM
              </button>
            </>
          )}
          <button
            type="button"
            onClick={disconnectRoom}
            className="px-1.5 border border-rose-700 text-rose-400"
          >
            EXIT
          </button>
        </div>

        {/* Desync Warning Banner (60-frame FNV-1a Checksum Verifier) */}
        {telemetry.desync && (
          <div className="absolute top-8 left-1/2 -translate-x-1/2 z-30 bg-rose-950 border border-rose-500 px-3 py-1 text-[10px] text-rose-200">
            DESYNC DETECTED @F{telemetry.desync.frame}:{" "}
            {formatChecksumHex(telemetry.desync.localChecksum)} !={" "}
            {formatChecksumHex(telemetry.desync.remoteChecksum)}
          </div>
        )}

        {/* Opponent Unstable Connection Warning (>4s silent before 12s disconnect timeout) */}
        {peerDisconnectReason === "none" && telemetry.peerHealth === "unstable" && (
          <div className="absolute top-8 left-1/2 -translate-x-1/2 z-25 bg-[#291416] border border-rose-500 px-3 py-1 text-[10px] text-rose-200 font-bold">
            OPPONENT CONNECTION UNSTABLE ({Math.round(telemetry.silentMs / 1000)}s) — WAITING FOR
            RECONNECT...
          </div>
        )}

        {/* Opponent Backgrounded Mobile Tab / Incoming Call Banner */}
        {peerAwayBanner && peerDisconnectReason === "none" && (
          <div className="absolute top-14 left-1/2 -translate-x-1/2 z-20 bg-[#241d11] border border-[#f59e0b] px-3 py-1 text-[10px] text-[#fde047]">
            OPPONENT SWITCHED TAB / CALL — WAITING FOR RETURN...
          </div>
        )}

        {/* Dev Network Simulator Drawer (Presets + Sliders) */}
        {netSimOpen && (
          <div className="absolute top-8 right-2 z-30 w-72 bg-[#14161a]/95 border border-[#22d3ee] p-2.5 flex flex-col gap-2 text-[10px]">
            <div className="flex items-center justify-between font-bold text-[#22d3ee]">
              <span>ROLLBACK NETWORK SIMULATOR</span>
              <button type="button" onClick={() => setNetSimOpen(false)}>
                [X]
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={() =>
                  setNetSim({
                    extraPingMs: 0,
                    jitterMs: 0,
                    packetLossPercent: 0,
                    forceRelay: false,
                  })
                }
                className="py-1 border border-[#2b2f38] bg-[#0b0c0e] text-[#f4f4f0]"
              >
                LAN (0ms)
              </button>
              <button
                type="button"
                onClick={() =>
                  setNetSim({
                    extraPingMs: 45,
                    jitterMs: 8,
                    packetLossPercent: 1,
                    forceRelay: false,
                  })
                }
                className="py-1 border border-[#2b2f38] bg-[#0b0c0e] text-[#22d3ee]"
              >
                Wi-Fi (45ms)
              </button>
              <button
                type="button"
                onClick={() =>
                  setNetSim({
                    extraPingMs: 95,
                    jitterMs: 20,
                    packetLossPercent: 3,
                    forceRelay: true,
                  })
                }
                className="py-1 border border-[#2b2f38] bg-[#0b0c0e] text-[#fde047]"
              >
                4G Relay (95ms)
              </button>
              <button
                type="button"
                onClick={() =>
                  setNetSim({
                    extraPingMs: 180,
                    jitterMs: 35,
                    packetLossPercent: 8,
                    forceRelay: true,
                  })
                }
                className="py-1 border border-[#2b2f38] bg-[#0b0c0e] text-rose-400"
              >
                Stress (180ms/8%)
              </button>
            </div>
            <label className="flex justify-between items-center">
              <span>Extra Ping: {netSim.extraPingMs}ms</span>
              <input
                type="range"
                min={0}
                max={250}
                step={10}
                value={netSim.extraPingMs}
                onChange={(e) => setNetSim((s) => ({ ...s, extraPingMs: Number(e.target.value) }))}
                className="w-24"
              />
            </label>
            <label className="flex justify-between items-center">
              <span>Jitter: {netSim.jitterMs}ms</span>
              <input
                type="range"
                min={0}
                max={60}
                step={5}
                value={netSim.jitterMs}
                onChange={(e) => setNetSim((s) => ({ ...s, jitterMs: Number(e.target.value) }))}
                className="w-24"
              />
            </label>
            <label className="flex justify-between items-center">
              <span>Packet Loss: {netSim.packetLossPercent}%</span>
              <input
                type="range"
                min={0}
                max={10}
                step={1}
                value={netSim.packetLossPercent}
                onChange={(e) =>
                  setNetSim((s) => ({ ...s, packetLossPercent: Number(e.target.value) }))
                }
                className="w-24"
              />
            </label>
            <button
              type="button"
              onClick={() => setNetSim((s) => ({ ...s, forceRelay: !s.forceRelay }))}
              className={`py-1 border font-bold ${
                netSim.forceRelay
                  ? "border-[#f59e0b] bg-[#241d11] text-[#fde047]"
                  : "border-[#2b2f38] bg-[#0b0c0e] text-[#9ca3af]"
              }`}
            >
              Force 4G Relay Mode: {netSim.forceRelay ? "ON" : "OFF"}
            </button>
          </div>
        )}
      </div>

      {/* Mobile Touch Arcade Controls */}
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

      {/* Opponent Disconnected Overlay Modal */}
      {peerDisconnectReason !== "none" && matchResult === "none" && (
        <div className="fixed inset-0 z-40 bg-[#0b0c0e]/85 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#14161a] border-2 border-rose-500 p-5 flex flex-col gap-3 text-xs">
            <div className="font-arcade text-sm text-center text-rose-400">
              OPPONENT DISCONNECTED
            </div>
            <div className="text-center text-[11px] text-[#cbd5e1]">
              {peerDisconnectReason === "timeout"
                ? "No packets received from opponent for 12 seconds (connection lost)."
                : "Your opponent exited the room or closed their tab."}
            </div>
            <button
              type="button"
              onClick={() => {
                setPeerDisconnectReason("none");
                void signalingRef.current?.send({
                  type: "match_control",
                  action: "return_staging",
                });
              }}
              className="min-h-[44px] bg-[#22d3ee] text-[#090a10] font-arcade text-[10px] font-bold"
            >
              RETURN TO ROOM LOBBY
            </button>
            <button
              type="button"
              onClick={disconnectRoom}
              className="min-h-[44px] border border-[#2b2f38] bg-[#0b0c0e] text-[#9ca3af]"
            >
              LEAVE ROOM
            </button>
          </div>
        </div>
      )}

      {/* Post-Match Online Rematch / Staging Modal */}
      {matchResult !== "none" && (
        <div className="fixed inset-0 z-40 bg-[#0b0c0e]/85 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#14161a] border-2 border-[#22d3ee] p-5 flex flex-col gap-2.5 text-xs">
            <div className="font-arcade text-sm text-center text-[#fde047]">
              {matchResult === "p1"
                ? "PLAYER 1 WINS SET!"
                : matchResult === "p2"
                  ? "PLAYER 2 WINS SET!"
                  : "DRAW SET!"}
            </div>
            <div className="text-center text-[11px] text-[#9ca3af]">
              TOTAL ROLLBACKS: {telemetry.totalRollbacks} | TRANSPORT: {telemetry.transport} (
              {telemetry.relayHz}Hz)
            </div>

            {myRole !== "spectator" && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    void signalingRef.current?.send({
                      type: "match_control",
                      action: "rematch",
                    })
                  }
                  className="min-h-[44px] bg-[#e53935] text-[#090a10] font-arcade text-xs font-bold"
                >
                  REMATCH NOW
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void signalingRef.current?.send({
                      type: "match_control",
                      action: "return_staging",
                    })
                  }
                  className="min-h-[44px] border border-[#22d3ee] bg-[#102229] text-[#22d3ee] font-bold"
                >
                  CHANGE FIGHTER / STAGE
                </button>
              </>
            )}

            {savedOnlineReplay && (
              <button
                type="button"
                onClick={exportSavedOnlineReplay}
                className="min-h-[44px] border border-[#f59e0b] bg-[#241d11] text-[#fde047] font-bold"
              >
                EXPORT ONLINE REPLAY (.JSON)
              </button>
            )}

            <button
              type="button"
              onClick={() => setHudEditMode(true)}
              className="min-h-[44px] border border-[#2b2f38] bg-[#0b0c0e] text-[#f4f4f0]"
            >
              TOUCH HUD EDITOR
            </button>

            <button
              type="button"
              onClick={disconnectRoom}
              className="min-h-[44px] border border-[#2b2f38] bg-[#0b0c0e] text-[#9ca3af]"
            >
              LEAVE ROOM
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
