import { nextRandomInt } from "@/engine/prng";
import { RollbackDriver } from "@/engine/snapshot";
import type { MatchState, PlayerSlot } from "@/engine/types";
import type { FighterRegistry } from "@/engine/world";
import {
  base64ToBytes,
  bytesToBase64,
  decodeNetPacket,
  encodeChecksumPacket,
  encodeInputPacket,
  encodePingPongPacket,
  MAX_REDUNDANT_FRAMES,
} from "./packets";
import type { ClientRoomAction, PlatformBadge } from "./protocol";

export interface NetworkSimConfig {
  extraPingMs: number;
  jitterMs: number;
  packetLossPercent: number;
  forceRelay: boolean;
}

export const DEFAULT_NET_SIM: NetworkSimConfig = {
  extraPingMs: 0,
  jitterMs: 0,
  packetLossPercent: 0,
  forceRelay: false,
};

export interface DesyncReport {
  frame: number;
  localChecksum: number;
  remoteChecksum: number;
}

export interface NetcodeTelemetry {
  pingMs: number;
  rollbackFrames: number;
  totalRollbacks: number;
  inputDelay: number;
  transport: "P2P" | "RELAY" | "CONNECTING";
  remotePlatform: PlatformBadge;
  frameAdvantage: number;
  stallingForPeer: boolean;
  desync: DesyncReport | null;
}

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" },
];

export function resolveIceServers(): RTCIceServer[] {
  const raw = process.env.NEXT_PUBLIC_ICE_SERVERS;
  if (!raw) return DEFAULT_ICE_SERVERS;
  try {
    const parsed = JSON.parse(raw) as RTCIceServer[];
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_ICE_SERVERS;
  } catch {
    return DEFAULT_ICE_SERVERS;
  }
}

export interface RollbackSessionOptions {
  readonly localSlot: PlayerSlot;
  readonly localPlatform: PlatformBadge;
  readonly initialState: MatchState;
  readonly registry: FighterRegistry;
  readonly inputDelayFrames?: number;
  readonly sendSignal: (action: ClientRoomAction) => void | Promise<void>;
  readonly enableSpectatorBroadcast?: boolean;
}

/**
 * Production GGPO-Style Rollback Netcode Session for PC & Mobile Crossplay:
 * - Primary: Unordered, zero-retransmit WebRTC DataChannel (UDP-like)
 * - Automatic 3.5s Relay Fallback over Vercel WebSocket/SSE for 4G/5G Symmetric NAT
 * - 9-frame redundant binary input stream (heals up to 8 consecutive lost packets)
 * - Time-sync frame-advantage drift correction + 60-frame FNV-1a Checksum Desync Detector
 */
export class RollbackSession {
  public readonly localSlot: PlayerSlot;
  public readonly remoteSlot: PlayerSlot;
  public readonly driver: RollbackDriver;
  public inputDelayFrames: number;
  public netSim: NetworkSimConfig = { ...DEFAULT_NET_SIM };

  private localPlatform: PlatformBadge;
  private remotePlatform: PlatformBadge = "PC";
  private readonly sendSignal: (action: ClientRoomAction) => void | Promise<void>;
  private readonly enableSpectatorBroadcast: boolean;

  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private pendingIceCandidates: RTCIceCandidateInit[] = [];
  private p2pOpen = false;
  private relayFallbackForcedByTimeout = false;
  private fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private disposed = false;

  private localSentMasks = new Map<number, number>();
  private receivedRemoteFrames = new Set<number>();
  private highestRemoteFrame = 0;
  private remotePeerAckFrame = 0;
  private pingMs = 24;
  private stallingForPeer = false;
  private riftWaitTicks = 0;

  private localChecksums60 = new Map<number, number>();
  private remoteChecksums60 = new Map<number, number>();
  private simRng = { rngState: 0x7f4a7c15 };
  public desync: DesyncReport | null = null;

  constructor(options: RollbackSessionOptions) {
    this.localSlot = options.localSlot;
    this.remoteSlot = options.localSlot === 0 ? 1 : 0;
    this.localPlatform = options.localPlatform;
    this.inputDelayFrames = Math.max(0, Math.min(4, options.inputDelayFrames ?? 2));
    this.sendSignal = options.sendSignal;
    this.enableSpectatorBroadcast = Boolean(options.enableSpectatorBroadcast);

    this.driver = new RollbackDriver(options.initialState, options.registry, 12);

    // Pre-seed initial input delay frames (1 .. inputDelayFrames) with neutral 0 on both sides
    for (let f = 1; f <= this.inputDelayFrames; f++) {
      this.localSentMasks.set(f, 0);
      this.driver.submitInput(this.localSlot, f, 0);
      this.driver.submitInput(this.remoteSlot, f, 0);
      this.receivedRemoteFrames.add(f);
    }
    this.highestRemoteFrame = this.inputDelayFrames;
  }

  /** Initiate WebRTC P2P handshake + 3.5-second 4G/5G Relay Fallback guard */
  public startNetworking(remoteClientId?: string): void {
    if (this.disposed) return;

    // 3.5-second automatic fallback to Relay if WebRTC ICE is blocked by 4G CGNAT
    this.fallbackTimer = setTimeout(() => {
      if (!this.p2pOpen && !this.disposed) {
        this.relayFallbackForcedByTimeout = true;
      }
    }, 3500);

    this.pingTimer = setInterval(() => {
      if (this.disposed) return;
      const now32 = (Math.floor(performance.now()) & 0xffffffff) >>> 0;
      this.transmitPacket(encodePingPongPacket("ping", this.localSlot, now32));
    }, 1000);

    if (typeof RTCPeerConnection === "undefined") {
      this.relayFallbackForcedByTimeout = true;
      return;
    }

    try {
      const pc = new RTCPeerConnection({ iceServers: resolveIceServers() });
      this.pc = pc;

      pc.onicecandidate = (ev) => {
        if (ev.candidate && !this.disposed) {
          void this.sendSignal({
            type: "webrtc_ice",
            targetId: remoteClientId,
            candidate: ev.candidate.toJSON(),
          });
        }
      };

      if (this.localSlot === 0) {
        // P1 creates UDP-like unordered, 0-retransmit combat DataChannel
        const dc = pc.createDataChannel("pixel-clash-udp", {
          ordered: false,
          maxRetransmits: 0,
        });
        this.bindDataChannel(dc);

        void (async () => {
          try {
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            if (offer.sdp) {
              void this.sendSignal({
                type: "webrtc_sdp",
                targetId: remoteClientId,
                sdpType: "offer",
                sdp: offer.sdp,
              });
            }
          } catch {
            this.relayFallbackForcedByTimeout = true;
          }
        })();
      } else {
        pc.ondatachannel = (ev) => {
          this.bindDataChannel(ev.channel);
        };
      }
    } catch {
      this.relayFallbackForcedByTimeout = true;
    }
  }

  private bindDataChannel(dc: RTCDataChannel): void {
    this.dc = dc;
    dc.binaryType = "arraybuffer";

    dc.onopen = () => {
      this.p2pOpen = true;
      if (this.fallbackTimer) {
        clearTimeout(this.fallbackTimer);
        this.fallbackTimer = null;
      }
    };

    dc.onmessage = (ev) => {
      if (ev.data instanceof ArrayBuffer) {
        this.receiveRawBytes(new Uint8Array(ev.data));
      }
    };

    dc.onclose = () => {
      this.p2pOpen = false;
      this.relayFallbackForcedByTimeout = true;
    };
  }

  public async handleRemoteSdp(
    sdpType: "offer" | "answer",
    sdp: string,
    senderClientId?: string,
  ): Promise<void> {
    if (!this.pc || this.disposed) return;
    try {
      await this.pc.setRemoteDescription({ type: sdpType, sdp });
      for (const cand of this.pendingIceCandidates) {
        await this.pc.addIceCandidate(cand);
      }
      this.pendingIceCandidates = [];

      if (sdpType === "offer" && this.localSlot === 1) {
        const answer = await this.pc.createAnswer();
        await this.pc.setLocalDescription(answer);
        if (answer.sdp) {
          void this.sendSignal({
            type: "webrtc_sdp",
            targetId: senderClientId,
            sdpType: "answer",
            sdp: answer.sdp,
          });
        }
      }
    } catch {
      this.relayFallbackForcedByTimeout = true;
    }
  }

  public async handleRemoteIce(candidate: RTCIceCandidateInit): Promise<void> {
    if (!this.pc || this.disposed) return;
    try {
      if (this.pc.remoteDescription) {
        await this.pc.addIceCandidate(candidate);
      } else {
        this.pendingIceCandidates.push(candidate);
      }
    } catch {
      // Ignore non-fatal ICE candidate mismatch
    }
  }

  /** Handle Relay Fallback packet arriving via WebSocket / SSE */
  public handleRelayPacketBase64(b64: string): void {
    if (this.disposed) return;
    this.receiveRawBytes(base64ToBytes(b64));
  }

  private transmitPacket(bytes: Uint8Array): void {
    if (this.disposed) return;

    // Optional Dev Network Simulator (Packet Loss + Ping + Jitter)
    if (this.netSim.packetLossPercent > 0) {
      if (nextRandomInt(this.simRng, 1, 100) <= this.netSim.packetLossPercent) {
        return; // Simulated UDP drop! Redundant 8-frame history in next packet will heal it!
      }
    }

    const dispatchNow = () => {
      if (this.disposed) return;
      const canUseP2p =
        !this.netSim.forceRelay && this.p2pOpen && this.dc && this.dc.readyState === "open";

      if (canUseP2p && this.dc) {
        try {
          const slice = bytes.buffer.slice(
            bytes.byteOffset,
            bytes.byteOffset + bytes.byteLength,
          ) as ArrayBuffer;
          this.dc.send(slice);
          return;
        } catch {
          // Fall through to Relay
        }
      }

      // Send over Vercel WebSocket / SSE Relay channel (both during initial 0-3.5s ICE gathering AND on CGNAT fallback!)
      void this.sendSignal({
        type: "relay_packet",
        b64: bytesToBase64(bytes),
      });
    };

    const simDelay =
      this.netSim.extraPingMs > 0 || this.netSim.jitterMs > 0
        ? Math.max(
            0,
            Math.round(
              this.netSim.extraPingMs * 0.5 +
                nextRandomInt(this.simRng, -this.netSim.jitterMs, this.netSim.jitterMs),
            ),
          )
        : 0;

    if (simDelay > 0) {
      setTimeout(dispatchNow, simDelay);
    } else {
      dispatchNow();
    }
  }

  /** Inject decoded packet directly (also used in deterministic Node unit tests without WebRTC DOM!) */
  public receiveRawBytes(bytes: Uint8Array): void {
    const pkt = decodeNetPacket(bytes);
    if (!pkt || pkt.slot === this.localSlot) return;

    if (pkt.kind === "ping") {
      this.transmitPacket(encodePingPongPacket("pong", this.localSlot, pkt.timestampLow32));
      return;
    }

    if (pkt.kind === "pong") {
      const now32 = (Math.floor(performance.now()) & 0xffffffff) >>> 0;
      const rtt = (now32 - pkt.timestampLow32) >>> 0;
      if (rtt < 5000) {
        this.pingMs = Math.round(this.pingMs * 0.7 + rtt * 0.3);
      }
      return;
    }

    if (pkt.kind === "checksum") {
      this.remoteChecksums60.set(pkt.frame, pkt.checksum);
      this.verifyChecksumAt(pkt.frame);
      return;
    }

    if (pkt.kind !== "input") return;

    // Input packet with up to 9 redundant frames (latestFrame down to latestFrame - 8)
    this.remotePlatform = pkt.platform;
    if (pkt.peerAckFrame > this.remotePeerAckFrame) {
      this.remotePeerAckFrame = pkt.peerAckFrame;
    }

    // Feed oldest-to-newest so at most 1 clean rollback re-simulates forward!
    for (let i = pkt.masks.length - 1; i >= 0; i--) {
      const targetFrame = pkt.latestFrame - i;
      if (targetFrame < 1) continue;
      if (this.receivedRemoteFrames.has(targetFrame)) continue;

      // Guard against packets older than rollback window
      if (this.driver.state.frame - targetFrame >= this.driver.maxRollbackFrames) {
        continue;
      }

      this.receivedRemoteFrames.add(targetFrame);
      if (targetFrame > this.highestRemoteFrame) {
        this.highestRemoteFrame = targetFrame;
      }
      this.driver.submitInput(this.remoteSlot, targetFrame, pkt.masks[i]);
    }
  }

  private verifyChecksumAt(frame: number): void {
    const localHash = this.localChecksums60.get(frame);
    const remoteHash = this.remoteChecksums60.get(frame);
    if (localHash !== undefined && remoteHash !== undefined && localHash !== remoteHash) {
      this.desync = {
        frame,
        localChecksum: localHash,
        remoteChecksum: remoteHash,
      };
    }
  }

  /**
   * Called once per 60Hz tick with the local player's raw bitmask.
   * Handles Input Delay scheduling, redundant packet transmission, Rift stall protection,
   * Time-Sync drift adjustment, and 60-frame checksum verification.
   */
  public tick60Hz(localMask: number): MatchState {
    const currentFrame = this.driver.state.frame;

    // 1. Rift Stall Guard: Never advance > 10 frames ahead of highest confirmed remote input
    //    so we never overflow the 12-frame SnapshotRingBuffer during a network spike!
    const leadOverRemote = currentFrame - this.highestRemoteFrame;
    if (leadOverRemote >= 10) {
      this.stallingForPeer = true;
      // Re-broadcast latest local input packet while waiting so peer catches up!
      this.broadcastRedundantInputs(currentFrame + this.inputDelayFrames);
      return this.driver.state;
    }
    this.stallingForPeer = false;

    // 2. Time-Sync Drift Correction: if local machine is > 3 frames ahead of remote, gently skip 1 tick every 8 frames
    const frameAdvantage = currentFrame - this.highestRemoteFrame;
    if (frameAdvantage > 3) {
      this.riftWaitTicks++;
      if (this.riftWaitTicks % 8 === 0) {
        return this.driver.state;
      }
    }

    // 3. Schedule local input at (nextFrame + inputDelayFrames)
    const nextFrame = currentFrame + 1;
    const targetInputFrame = nextFrame + this.inputDelayFrames;
    const cleanMask = localMask & 0xffff;

    this.localSentMasks.set(targetInputFrame, cleanMask);
    this.driver.submitInput(this.localSlot, targetInputFrame, cleanMask);

    // Prune old sent masks
    if (targetInputFrame > 64) {
      this.localSentMasks.delete(targetInputFrame - 64);
    }

    // 4. Broadcast 28-byte redundant input packet (targetInputFrame .. targetInputFrame - 8)
    this.broadcastRedundantInputs(targetInputFrame);

    // 5. Advance deterministic simulation by 1 frame
    const nextState = this.driver.advanceFrame();

    // 6. Optional P1 Spectator Stream every 2 frames
    if (
      this.enableSpectatorBroadcast &&
      this.localSlot === 0 &&
      nextState.frame <= this.highestRemoteFrame
    ) {
      const p1m = this.localSentMasks.get(nextState.frame) ?? 0;
      const p2m = nextState.fighters[1].prevInputMask;
      void this.sendSignal({
        type: "spectator_frame",
        frame: nextState.frame,
        p1Mask: p1m,
        p2Mask: p2m,
      });
    }

    // 7. Every 60 frames, once a multiple-of-60 frame is confirmed on both sides, exchange FNV-1a checksum!
    const checkCandidate = Math.floor(this.highestRemoteFrame / 60) * 60;
    if (checkCandidate >= 60 && !this.localChecksums60.has(checkCandidate)) {
      const confirmedHash = this.driver.getChecksum(checkCandidate);
      if (confirmedHash !== null) {
        this.localChecksums60.set(checkCandidate, confirmedHash);
        this.transmitPacket(encodeChecksumPacket(this.localSlot, checkCandidate, confirmedHash));
        this.verifyChecksumAt(checkCandidate);
      }
    }

    return nextState;
  }

  private broadcastRedundantInputs(latestTargetFrame: number): void {
    const masks: number[] = [];
    for (let i = 0; i < MAX_REDUNDANT_FRAMES; i++) {
      const f = latestTargetFrame - i;
      if (f < 1) break;
      masks.push(this.localSentMasks.get(f) ?? 0);
    }
    if (masks.length === 0) return;

    const bytes = encodeInputPacket({
      slot: this.localSlot,
      platform: this.localPlatform,
      latestFrame: latestTargetFrame,
      peerAckFrame: this.highestRemoteFrame,
      masks,
    });
    this.transmitPacket(bytes);
  }

  public getTelemetry(): NetcodeTelemetry {
    const transport: NetcodeTelemetry["transport"] =
      !this.netSim.forceRelay && this.p2pOpen
        ? "P2P"
        : this.relayFallbackForcedByTimeout || this.netSim.forceRelay
          ? "RELAY"
          : "CONNECTING";

    return {
      pingMs: this.pingMs + this.netSim.extraPingMs,
      rollbackFrames: this.driver.lastRollbackDepth,
      totalRollbacks: this.driver.totalRollbacks,
      inputDelay: this.inputDelayFrames,
      transport,
      remotePlatform: this.remotePlatform,
      frameAdvantage: this.driver.state.frame - this.highestRemoteFrame,
      stallingForPeer: this.stallingForPeer,
      desync: this.desync,
    };
  }

  public dispose(): void {
    this.disposed = true;
    if (this.fallbackTimer) clearTimeout(this.fallbackTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.dc) {
      try {
        this.dc.close();
      } catch {
        // Ignore
      }
      this.dc = null;
    }
    if (this.pc) {
      try {
        this.pc.close();
      } catch {
        // Ignore
      }
      this.pc = null;
    }
  }
}
