import { beforeEach, describe, expect, it } from "vitest";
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
import { RollbackSession } from "../rollbackSession";
import {
  applyClientRoomAction,
  getRoomEventsAfter,
  joinRoom,
  quickMatchJoinOrCreate,
  resetLocalRoomHubForTests,
} from "../roomStore";

describe("Phase 4 — Binary Wire Protocol, Matchmaking Store & Crossplay RollbackSession", () => {
  beforeEach(() => {
    resetLocalRoomHubForTests();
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
    // Mirror palette collision resolved automatically!
    const p2Part = p2Res.room.participants.find((p) => p.role === "p2");
    expect(p2Part?.paletteIndex).not.toBe(2);

    // 3rd joiner enters as spectator automatically
    const specRes = await joinRoom({
      clientId: "client_spec_3",
      displayName: "WATCHER",
      platform: "PAD",
      roomCode: p1Res.room.roomCode,
    });
    expect(specRes?.role).toBe("spectator");

    // Both ready up -> transitions room to fighting!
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

    // Rematch increments matchNumber and rotates seed
    const rematched = await applyClientRoomAction(p1Res.room.roomCode, "client_pc_1", {
      type: "match_control",
      action: "rematch",
    });
    expect(rematched?.matchNumber).toBe(2);
    expect(rematched?.seed).not.toBe(firstSeed);

    const events = await getRoomEventsAfter(p1Res.room.roomCode, 0);
    expect(events.length).toBeGreaterThanOrEqual(4);
  });

  it("synchronizes two Crossplay RollbackSessions (PC vs MOBILE) across 300 frames with 25% packet loss & 3..6f latency", () => {
    const sharedInitial = createMatchState(FIGHTER_REGISTRY, {
      p1FighterId: "kairo",
      p2FighterId: "renji",
      seed: 0x20269999,
      skipIntro: true,
    });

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
      sendSignal: (action) => {
        if (action.type === "relay_packet") {
          sentCounter++;
          // Drop every 4th packet (25% packet loss!) — 9-frame redundant history heals it!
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

      // Deliver packets due on tick `t`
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

    // Flush remaining wire packets AND ensure final packet isn't dropped by the 25% test filter
    for (const item of wireQueue) {
      if (item.toSlot === 0) sessionP1.handleRelayPacketBase64(item.b64);
      else sessionP2.handleRelayPacketBase64(item.b64);
    }

    // Send 1 clean final sync packet from each side to flush any dropped tail packet
    sentCounter = 1;
    wireQueue.length = 0;
    currentTick = 301;
    sessionP1.tick60Hz(0);
    sentCounter = 1;
    sessionP2.tick60Hz(0);
    for (const item of wireQueue) {
      if (item.toSlot === 0) sessionP1.handleRelayPacketBase64(item.b64);
      else sessionP2.handleRelayPacketBase64(item.b64);
    }

    // Equalize to exact lowest common advanced frame if Time-Sync skipped 1 tick on either peer
    while (sessionP1.driver.state.frame < sessionP2.driver.state.frame) {
      sessionP1.tick60Hz(0);
    }
    while (sessionP2.driver.state.frame < sessionP1.driver.state.frame) {
      sessionP2.tick60Hz(0);
    }
    for (const item of wireQueue) {
      if (item.toSlot === 0) sessionP1.handleRelayPacketBase64(item.b64);
      else sessionP2.handleRelayPacketBase64(item.b64);
    }

    expect(sessionP1.desync).toBeNull();
    expect(sessionP2.desync).toBeNull();
    expect(sessionP1.getTelemetry().remotePlatform).toBe("MOBILE");
    expect(sessionP2.getTelemetry().remotePlatform).toBe("PC");

    // Verify confirmed historical frame (e.g. frame 280) matches bit-for-bit on both peers!
    expect(sessionP1.driver.getChecksum(295)).toBe(sessionP2.driver.getChecksum(295));
    expect(computeChecksum(sessionP1.driver.state)).toBeDefined();

    // Verify Desync Detector catches a forged remote checksum immediately!
    sessionP1.receiveRawBytes(encodeChecksumPacket(1, 60, 0xbad0beef));
    expect(sessionP1.desync?.frame).toBe(60);

    sessionP1.dispose();
    sessionP2.dispose();
  });
});
