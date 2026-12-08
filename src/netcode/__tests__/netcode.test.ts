import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { computeChecksum, createMatchState, INPUT_BITS, nextRandomInt } from "@/engine";
import { FIGHTER_REGISTRY } from "@/fighters/registry";
import {
  base64ToBytes,
  bytesToBase64,
  decodeNetPacket,
  encodeChecksumPacket,
  encodeInputPacket,
  encodePingPongPacket,
} from "../packets";
import type { ClientRoomAction } from "../protocol";
import { RollbackSession } from "../rollbackSession";
import {
  applyClientRoomAction,
  createRoom,
  getFilteredRoomEventsAfter,
  getRoomEventsAfter,
  joinRoom,
  listOpenRooms,
  quickMatchJoinOrCreate,
  resetLocalRoomHubForTests,
} from "../roomStore";

describe("Phase 4 — Binary Wire Protocol, Live Rooms, Adaptive Relay Pacing & Anti-Drop WebRTC", () => {
  beforeEach(() => {
    resetLocalRoomHubForTests();
  });

  afterEach(() => {
    // Restore globalThis.RTCPeerConnection if mocked in any test
    if ("__origRTC" in globalThis) {
      const g = globalThis as unknown as {
        RTCPeerConnection?: typeof RTCPeerConnection;
        __origRTC?: typeof RTCPeerConnection;
      };
      g.RTCPeerConnection = g.__origRTC;
      delete g.__origRTC;
    }
  });

  it("encodes and decodes 28-byte 9-frame redundant input, ping/pong, and checksum packets losslessly", () => {
    const masks = [
      INPUT_BITS.RIGHT | INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE,
      INPUT_BITS.DOWN | INPUT_BITS.RIGHT,
      INPUT_BITS.DOWN,
      0,
      INPUT_BITS.L,
      INPUT_BITS.M,
      INPUT_BITS.H,
      INPUT_BITS.DASH,
      INPUT_BITS.SUPER,
    ];

    const encoded = encodeInputPacket({
      slot: 1,
      platform: "MOBILE",
      latestFrame: 482,
      peerAckFrame: 479,
      masks,
    });
    expect(encoded.byteLength).toBe(28);

    const b64 = bytesToBase64(encoded);
    const decoded = decodeNetPacket(base64ToBytes(b64));
    expect(decoded).toEqual({
      kind: "input",
      slot: 1,
      platform: "MOBILE",
      latestFrame: 482,
      peerAckFrame: 479,
      masks,
    });

    const ping = decodeNetPacket(encodePingPongPacket("ping", 0, 123456));
    expect(ping).toEqual({ kind: "ping", slot: 0, timestampLow32: 123456 });

    const hashPkt = decodeNetPacket(encodeChecksumPacket(1, 180, 0xdeadbeef));
    expect(hashPkt).toEqual({ kind: "checksum", slot: 1, frame: 180, checksum: 0xdeadbeef });
  });

  it("lists public rooms in Live Rooms Browser, hides private rooms, and handles fighting disconnect cleanly", async () => {
    const pubRoom = await createRoom({
      clientId: "host_pub",
      displayName: "LUFFY_CAPTAIN",
      platform: "PC",
      fighterId: "luffy",
      stageId: "final_valley",
      isPublic: true,
    });
    await createRoom({
      clientId: "host_priv",
      displayName: "SECRET_MATCH",
      platform: "MOBILE",
      fighterId: "gojo",
      isPublic: false,
    });

    const list1 = await listOpenRooms();
    expect(list1).toHaveLength(1);
    expect(list1[0].roomCode).toBe(pubRoom.room.roomCode);
    expect(list1[0].playerCount).toBe(1);
    expect(list1[0].status).toBe("staging");

    // P2 joins & both ready up -> fighting
    await joinRoom({
      clientId: "peer_p2",
      displayName: "GOJO_MAIN",
      platform: "MOBILE",
      roomCode: pubRoom.room.roomCode,
      fighterId: "gojo",
    });
    await applyClientRoomAction(pubRoom.room.roomCode, "host_pub", {
      type: "update_selection",
      ready: true,
    });
    await applyClientRoomAction(pubRoom.room.roomCode, "peer_p2", {
      type: "update_selection",
      ready: true,
    });

    // P2 leaves mid-fight -> emits peer_disconnected and resets room to staging!
    const afterLeave = await applyClientRoomAction(pubRoom.room.roomCode, "peer_p2", {
      type: "leave_room",
    });
    expect(afterLeave?.status).toBe("staging");
    expect(afterLeave?.participants).toHaveLength(1);

    const p1Events = await getFilteredRoomEventsAfter(pubRoom.room.roomCode, 0, "host_pub");
    expect(
      p1Events.some(
        (e) => e.payload.type === "match_control" && e.payload.action === "peer_disconnected",
      ),
    ).toBe(true);
  });

  it("pairs Quick Match players, assigns 3rd visitor to Spectator, and transitions staging -> fighting -> rematch", async () => {
    const p1Res = await quickMatchJoinOrCreate({
      clientId: "client_pc_1",
      displayName: "AKIRA_MAIN",
      platform: "PC",
      fighterId: "akira",
      paletteIndex: 2,
    });
    expect(p1Res.role).toBe("p1");

    const p2Res = await quickMatchJoinOrCreate({
      clientId: "client_mobile_2",
      displayName: "PHONE_NINJA",
      platform: "MOBILE",
      fighterId: "akira",
      paletteIndex: 2,
    });
    expect(p2Res.role).toBe("p2");
    expect(p2Res.room.roomCode).toBe(p1Res.room.roomCode);
    const p2Part = p2Res.room.participants.find((p) => p.role === "p2");
    expect(p2Part?.paletteIndex).not.toBe(2);

    const specRes = await joinRoom({
      clientId: "client_spec_3",
      displayName: "WATCHER",
      platform: "PAD",
      roomCode: p1Res.room.roomCode,
    });
    expect(specRes?.role).toBe("spectator");

    await applyClientRoomAction(p1Res.room.roomCode, "client_pc_1", {
      type: "update_selection",
      ready: true,
    });
    const fightingRoom = await applyClientRoomAction(p1Res.room.roomCode, "client_mobile_2", {
      type: "update_selection",
      ready: true,
    });
    expect(fightingRoom?.status).toBe("fighting");
    const firstSeed = fightingRoom!.seed;

    const rematched = await applyClientRoomAction(p1Res.room.roomCode, "client_pc_1", {
      type: "match_control",
      action: "rematch",
    });
    expect(rematched?.matchNumber).toBe(2);
    expect(rematched?.seed).not.toBe(firstSeed);

    const events = await getRoomEventsAfter(p1Res.room.roomCode, 0);
    expect(events.length).toBeGreaterThanOrEqual(4);
  });

  it("enforces Adaptive Relay Pacing (30Hz WS / 20Hz HTTP) and maintains 100% Rollback parity with 25% packet loss", () => {
    const sharedInitial = createMatchState(FIGHTER_REGISTRY, {
      p1FighterId: "sasuke",
      p2FighterId: "ichigo",
      stageId: "final_valley",
      seed: 0x20269999,
      skipIntro: true,
    });

    // 1. Verify exact pacing counts over 60 ticks: WS = 30Hz (30 input pkts), HTTP/SSE = 20Hz (20 input pkts)
    let wsInputPackets = 0;
    const wsSession = new RollbackSession({
      localSlot: 0,
      localPlatform: "PC",
      initialState: sharedInitial,
      registry: FIGHTER_REGISTRY,
      getSignalingTransport: () => "websocket",
      sendSignal: (a) => {
        if (a.type === "relay_packet" && decodeNetPacket(base64ToBytes(a.b64))?.kind === "input") {
          wsInputPackets++;
        }
      },
    });
    expect(wsSession.getAdaptiveRelayHz()).toBe(30);
    for (let f = 1; f <= 60; f++) {
      wsSession.receiveRawBytes(
        encodeInputPacket({
          slot: 1,
          platform: "PC",
          latestFrame: f + 2,
          peerAckFrame: f,
          masks: [0],
        }),
      );
      wsSession.tick60Hz(0);
    }
    expect(wsInputPackets).toBe(30);
    wsSession.dispose();

    let httpInputPackets = 0;
    const httpSession = new RollbackSession({
      localSlot: 0,
      localPlatform: "MOBILE",
      initialState: sharedInitial,
      registry: FIGHTER_REGISTRY,
      getSignalingTransport: () => "polling",
      sendSignal: (a) => {
        if (a.type === "relay_packet" && decodeNetPacket(base64ToBytes(a.b64))?.kind === "input") {
          httpInputPackets++;
        }
      },
    });
    expect(httpSession.getAdaptiveRelayHz()).toBe(20);
    for (let f = 1; f <= 60; f++) {
      httpSession.receiveRawBytes(
        encodeInputPacket({
          slot: 1,
          platform: "PC",
          latestFrame: f + 2,
          peerAckFrame: f,
          masks: [0],
        }),
      );
      httpSession.tick60Hz(0);
    }
    expect(httpInputPackets).toBe(20);
    httpSession.dispose();

    // 2. Full 300-frame Crossplay Rollback parity test (P1 @ 30Hz WS vs P2 @ 20Hz HTTP Polling, 25% packet loss!)
    interface WireItem {
      deliverTick: number;
      toSlot: 0 | 1;
      b64: string;
    }
    const wireQueue: WireItem[] = [];
    let currentTick = 0;
    let sentCounter = 0;
    const netRng = { rngState: 0x42424242 };

    const sessionP1 = new RollbackSession({
      localSlot: 0,
      localPlatform: "PC",
      initialState: sharedInitial,
      registry: FIGHTER_REGISTRY,
      inputDelayFrames: 2,
      getSignalingTransport: () => "websocket",
      sendSignal: (action) => {
        if (action.type === "relay_packet") {
          sentCounter++;
          if (sentCounter % 4 === 0) return;
          wireQueue.push({
            deliverTick: currentTick + nextRandomInt(netRng, 2, 5),
            toSlot: 1,
            b64: action.b64,
          });
        }
      },
    });

    const sessionP2 = new RollbackSession({
      localSlot: 1,
      localPlatform: "MOBILE",
      initialState: sharedInitial,
      registry: FIGHTER_REGISTRY,
      inputDelayFrames: 2,
      getSignalingTransport: () => "polling",
      sendSignal: (action) => {
        if (action.type === "relay_packet") {
          sentCounter++;
          if (sentCounter % 4 === 0) return;
          wireQueue.push({
            deliverTick: currentTick + nextRandomInt(netRng, 2, 5),
            toSlot: 0,
            b64: action.b64,
          });
        }
      },
    });

    const inputRng = { rngState: 0x98765432 };
    const choices = [
      0,
      INPUT_BITS.RIGHT | INPUT_BITS.L,
      INPUT_BITS.LEFT | INPUT_BITS.M,
      INPUT_BITS.DOWN | INPUT_BITS.H,
      INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE,
      INPUT_BITS.DASH,
    ];

    for (let t = 1; t <= 300; t++) {
      currentTick = t;

      for (let i = wireQueue.length - 1; i >= 0; i--) {
        if (wireQueue[i].deliverTick <= t) {
          const item = wireQueue.splice(i, 1)[0];
          if (item.toSlot === 0) sessionP1.handleRelayPacketBase64(item.b64);
          else sessionP2.handleRelayPacketBase64(item.b64);
        }
      }

      const m1 = choices[nextRandomInt(inputRng, 0, choices.length - 1)];
      const m2 = choices[nextRandomInt(inputRng, 0, choices.length - 1)];
      sessionP1.tick60Hz(m1);
      sessionP2.tick60Hz(m2);
    }

    for (const item of wireQueue) {
      if (item.toSlot === 0) sessionP1.handleRelayPacketBase64(item.b64);
      else sessionP2.handleRelayPacketBase64(item.b64);
    }

    // Flush clean final tail sync from both peers
    sentCounter = 1;
    wireQueue.length = 0;
    sessionP1.flushLatestInputs();
    sentCounter = 1;
    sessionP2.flushLatestInputs();
    for (const item of wireQueue) {
      if (item.toSlot === 0) sessionP1.handleRelayPacketBase64(item.b64);
      else sessionP2.handleRelayPacketBase64(item.b64);
    }

    expect(sessionP1.desync).toBeNull();
    expect(sessionP2.desync).toBeNull();
    expect(sessionP1.getTelemetry().remotePlatform).toBe("MOBILE");
    expect(sessionP2.getTelemetry().remotePlatform).toBe("PC");

    // Verify confirmed historical frame matches bit-for-bit on both peers!
    expect(sessionP1.driver.getChecksum(285)).toBe(sessionP2.driver.getChecksum(285));
    expect(computeChecksum(sessionP1.driver.state)).toBeDefined();

    // Verify Desync Detector catches forged checksum & disconnect callback fires cleanly
    sessionP1.receiveRawBytes(encodeChecksumPacket(1, 60, 0xbad0beef));
    expect(sessionP1.desync?.frame).toBe(60);

    sessionP1.markPeerDisconnected();
    expect(sessionP1.getTelemetry().peerHealth).toBe("disconnected");

    sessionP1.dispose();
    sessionP2.dispose();
  });

  it("buffers early WebRTC SDP/ICE signals before startNetworking and resends Offer on peer_ready", async () => {
    const addedIce: RTCIceCandidateInit[] = [];
    const remoteDescLog: string[] = [];

    class FakeRTCPeerConnection {
      signalingState: RTCSignalingState = "stable";
      remoteDescription: RTCSessionDescriptionInit | null = null;
      onicecandidate: ((ev: { candidate: null }) => void) | null = null;
      ondatachannel: ((ev: { channel: unknown }) => void) | null = null;
      onconnectionstatechange: (() => void) | null = null;

      createDataChannel() {
        return {
          binaryType: "arraybuffer",
          readyState: "connecting",
          onopen: null,
          onmessage: null,
          onclose: null,
          close() {},
        };
      }
      async createOffer() {
        return { type: "offer" as const, sdp: "v=0-fake-offer-sdp" };
      }
      async createAnswer() {
        return { type: "answer" as const, sdp: "v=0-fake-answer-sdp" };
      }
      async setLocalDescription(desc: RTCSessionDescriptionInit) {
        this.signalingState = desc.type === "offer" ? "have-local-offer" : "stable";
      }
      async setRemoteDescription(desc: RTCSessionDescriptionInit) {
        this.remoteDescription = desc;
        remoteDescLog.push(`${desc.type}:${desc.sdp}`);
        if (desc.type === "offer") this.signalingState = "have-remote-offer";
        else this.signalingState = "stable";
      }
      async addIceCandidate(cand: RTCIceCandidateInit) {
        addedIce.push(cand);
      }
      close() {}
    }

    const g = globalThis as unknown as {
      RTCPeerConnection?: unknown;
      __origRTC?: unknown;
    };
    g.__origRTC = g.RTCPeerConnection;
    g.RTCPeerConnection = FakeRTCPeerConnection;

    const initial = createMatchState(FIGHTER_REGISTRY, {
      p1FighterId: "goku",
      p2FighterId: "gojo",
      skipIntro: true,
    });

    const p1Sent: ClientRoomAction[] = [];
    const p2Sent: ClientRoomAction[] = [];

    const p1 = new RollbackSession({
      localSlot: 0,
      localPlatform: "PC",
      initialState: initial,
      registry: FIGHTER_REGISTRY,
      sendSignal: (a) => {
        p1Sent.push(a);
      },
    });
    const p2 = new RollbackSession({
      localSlot: 1,
      localPlatform: "MOBILE",
      initialState: initial,
      registry: FIGHTER_REGISTRY,
      sendSignal: (a) => {
        p2Sent.push(a);
      },
    });

    // 1. P2 receives an ICE candidate + Offer BEFORE `p2.startNetworking()` is called (race condition!)
    p2.ingestSignal({
      type: "webrtc_ice",
      candidate: { candidate: "candidate:early-1", sdpMid: "0", sdpMLineIndex: 0 },
    });
    p2.ingestSignal({
      type: "webrtc_sdp",
      sdpType: "offer",
      sdp: "v=0-fake-offer-sdp",
      senderId: "p1_id",
    });

    // 2. Now P2 starts networking -> emits peer_ready AND drains early Offer + ICE and sends Answer!
    p2.startNetworking("p1_id", 12345);
    await new Promise((r) => setTimeout(r, 20));

    expect(p2Sent.some((a) => a.type === "peer_ready" && a.seed === 12345)).toBe(true);
    expect(remoteDescLog).toContain("offer:v=0-fake-offer-sdp");
    expect(addedIce.some((c) => c.candidate === "candidate:early-1")).toBe(true);
    expect(p2Sent.some((a) => a.type === "webrtc_sdp" && a.sdpType === "answer")).toBe(true);

    // 3. P1 starts networking -> sends initial Offer; when P1 receives P2's `peer_ready`, P1 automatically re-sends Offer!
    p1.startNetworking("p2_id", 12345);
    await new Promise((r) => setTimeout(r, 20));
    const offersBefore = p1Sent.filter(
      (a) => a.type === "webrtc_sdp" && a.sdpType === "offer",
    ).length;
    expect(offersBefore).toBe(1);

    p1.handlePeerReady("p2_id");
    await new Promise((r) => setTimeout(r, 20));
    const offersAfter = p1Sent.filter(
      (a) => a.type === "webrtc_sdp" && a.sdpType === "offer",
    ).length;
    expect(offersAfter).toBe(2);

    p1.dispose();
    p2.dispose();
  });
});
