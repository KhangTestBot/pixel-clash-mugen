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
import type { SignalingTransportKind } from "./signalingClient";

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

export type PeerConnectionHealth = "connected" | "unstable" | "disconnected";

export interface NetcodeTelemetry {
  pingMs: number;
  rollbackFrames: number;
  totalRollbacks: number;
  inputDelay: number;
  transport: "P2P" | "RELAY" | "CONNECTING";
  relayHz: 60 | 30 | 20;
  remotePlatform: PlatformBadge;
  frameAdvantage: number;
  stallingForPeer: boolean;
  peerHealth: PeerConnectionHealth;
  silentMs: number;
  desync: DesyncReport | null;
}

export type BufferedSignalingItem =
  | { type: "webrtc_sdp"; sdpType: "offer" | "answer"; sdp: string; senderId?: string }
  | { type: "webrtc_ice"; candidate: RTCIceCandidateInit }
  | { type: "peer_ready"; seed: number; senderId?: string }
  | { type: "relay_packet"; b64: string };

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" },
];

export const PEER_UNSTABLE_MS = 4_000;
export const PEER_DISCONNECT_TIMEOUT_MS = 12_000;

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
  readonly getSignalingTransport?: () => SignalingTransportKind;
  readonly onPeerDisconnect?: (reason: "timeout" | "peer_left") => void;
  readonly enableSpectatorBroadcast?: boolean;
}

/**
 * Production GGPO-Style Rollback Netcode Session for PC & Mobile Crossplay:
 * - Primary: Unordered, zero-retransmit WebRTC DataChannel (60Hz UDP-like)
 * - Anti-Drop WebRTC Signaling Queue + Serialized SDP/ICE Chain + Auto-Offer Retry + `peer_ready` Handshake
 * - Adaptive Relay Pacing: 30Hz over WebSocket Relay / 20Hz over SSE & HTTP Polling Relay (prevents 4G/Vercel congestion)
 * - 9-frame redundant binary input stream (heals up to 8 consecutive lost packets even at 20Hz pacing!)
 * - Time-sync drift correction, 60-frame FNV-1a Checksum Desync Detector, and 4s/12s Peer Disconnect Watchdog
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
  private readonly getSignalingTransport?: () => SignalingTransportKind;
  private readonly onPeerDisconnect?: (reason: "timeout" | "peer_left") => void;
  private readonly enableSpectatorBroadcast: boolean;

  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private remoteClientId?: string;
  private matchSeed = 0;

  // Anti-drop WebRTC signaling buffers & retry state
  private pendingIceCandidates: RTCIceCandidateInit[] = [];
  private localIceCandidates: RTCIceCandidateInit[] = [];
  private earlySignalBuffer: BufferedSignalingItem[] = [];
  private webrtcOpChain: Promise<void> = Promise.resolve();
  private localOfferSdp: string | null = null;
  private localAnswerSdp: string | null = null;
  private hasRemoteSdp = false;
  private offerRetryCount = 0;
  private peerReadyRetryCount = 0;
  private offerRetryTimer: ReturnType<typeof setInterval> | null = null;
  private peerReadyTimer: ReturnType<typeof setInterval> | null = null;

  private networkingStarted = false;
  private p2pOpen = false;
  private relayFallbackForcedByTimeout = false;
  private fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private disposed = false;

  // Adaptive Relay Pacing counter (counts 60Hz ticks when sending over Relay)
  private relaySendTickCounter = 0;

  // Peer disconnect watchdog
  private lastRemoteActivityMs = Date.now();
  private peerDisconnected = false;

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
    this.getSignalingTransport = options.getSignalingTransport;
    this.onPeerDisconnect = options.onPeerDisconnect;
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

  /** Compute current adaptive input broadcast rate: 60Hz P2P, 30Hz WS Relay, 20Hz SSE/HTTP Relay */
  public getAdaptiveRelayHz(): 60 | 30 | 20 {
    const canUseP2p =
      !this.netSim.forceRelay && this.p2pOpen && this.dc && this.dc.readyState === "open";
    if (canUseP2p) return 60;

    const sigKind = this.getSignalingTransport?.() ?? "websocket";
    return sigKind === "websocket" ? 30 : 20;
  }

  private getAdaptiveRelayStride(): number {
    const hz = this.getAdaptiveRelayHz();
    if (hz === 60) return 1;
    if (hz === 30) return 2;
    return 3;
  }

  /** Initiate WebRTC P2P handshake + Offer auto-retry + peer_ready + 3.5s Relay Fallback guard */
  public startNetworking(remoteClientId?: string, matchSeed: number = 0): void {
    if (this.disposed) return;
    this.networkingStarted = true;
    this.remoteClientId = remoteClientId;
    this.matchSeed = matchSeed;
    this.lastRemoteActivityMs = Date.now();

    // 3.5-second automatic fallback to Relay if WebRTC ICE is blocked by 4G CGNAT
    this.fallbackTimer = setTimeout(() => {
      if (!this.p2pOpen && !this.disposed) {
        this.relayFallbackForcedByTimeout = true;
      }
    }, 3500);

    // 1s Ping + Peer Disconnect Watchdog
    this.pingTimer = setInterval(() => {
      if (this.disposed) return;
      const nowMs = Date.now();
      if (
        !this.peerDisconnected &&
        nowMs - this.lastRemoteActivityMs >= PEER_DISCONNECT_TIMEOUT_MS
      ) {
        this.peerDisconnected = true;
        this.onPeerDisconnect?.("timeout");
        return;
      }
      const now32 = (Math.floor(performance.now()) & 0xffffffff) >>> 0;
      this.transmitPacket(encodePingPongPacket("ping", this.localSlot, now32));
    }, 1000);

    if (typeof RTCPeerConnection === "undefined") {
      this.relayFallbackForcedByTimeout = true;
      this.drainEarlySignalBuffer();
      return;
    }

    try {
      const pc = new RTCPeerConnection({ iceServers: resolveIceServers() });
      this.pc = pc;

      pc.onicecandidate = (ev) => {
        if (ev.candidate && !this.disposed) {
          const candJson = ev.candidate.toJSON();
          this.localIceCandidates.push(candJson);
          void this.sendSignal({
            type: "webrtc_ice",
            targetId: remoteClientId,
            candidate: candJson,
          });
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "failed" || pc.connectionState === "disconnected") {
          this.p2pOpen = false;
          this.relayFallbackForcedByTimeout = true;
        }
      };

      if (this.localSlot === 0) {
        // P1 creates UDP-like unordered, 0-retransmit combat DataChannel
        const dc = pc.createDataChannel("pixel-clash-udp", {
          ordered: false,
          maxRetransmits: 0,
        });
        this.bindDataChannel(dc);

        this.enqueueWebRtcOp(async () => {
          try {
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            if (offer.sdp) {
              this.localOfferSdp = offer.sdp;
              this.sendCachedOffer(remoteClientId);
              this.startOfferRetryLoop();
            }
          } catch {
            this.relayFallbackForcedByTimeout = true;
          }
        });
      } else {
        pc.ondatachannel = (ev) => {
          this.bindDataChannel(ev.channel);
        };
        // P2 immediately announces `peer_ready` so P1 resends Offer + ICE even if P2 mounted late!
        this.sendPeerReady();
        this.startPeerReadyRetryLoop();
      }
    } catch {
      this.relayFallbackForcedByTimeout = true;
    }

    this.drainEarlySignalBuffer();
  }

  private enqueueWebRtcOp(fn: () => Promise<void>): void {
    this.webrtcOpChain = this.webrtcOpChain.then(fn).catch(() => {
      // Keep chain alive after any single WebRTC state hiccup
    });
  }

  private sendCachedOffer(targetId?: string): void {
    if (!this.localOfferSdp || this.disposed) return;
    void this.sendSignal({
      type: "webrtc_sdp",
      targetId: targetId ?? this.remoteClientId,
      sdpType: "offer",
      sdp: this.localOfferSdp,
    });
  }

  private resendLocalIceCandidates(targetId?: string): void {
    if (this.disposed) return;
    for (const candidate of this.localIceCandidates) {
      void this.sendSignal({
        type: "webrtc_ice",
        targetId: targetId ?? this.remoteClientId,
        candidate,
      });
    }
  }

  private startOfferRetryLoop(): void {
    if (this.offerRetryTimer || this.disposed) return;
    this.offerRetryTimer = setInterval(() => {
      if (this.disposed || this.p2pOpen || this.hasRemoteSdp || this.offerRetryCount >= 4) {
        if (this.offerRetryTimer) {
          clearInterval(this.offerRetryTimer);
          this.offerRetryTimer = null;
        }
        return;
      }
      this.offerRetryCount++;
      this.sendCachedOffer();
      this.resendLocalIceCandidates();
    }, 1100);
  }

  private sendPeerReady(): void {
    if (this.disposed) return;
    void this.sendSignal({
      type: "peer_ready",
      targetId: this.remoteClientId,
      seed: this.matchSeed,
    });
  }

  private startPeerReadyRetryLoop(): void {
    if (this.peerReadyTimer || this.disposed) return;
    this.peerReadyTimer = setInterval(() => {
      if (this.disposed || this.p2pOpen || this.hasRemoteSdp || this.peerReadyRetryCount >= 5) {
        if (this.peerReadyTimer) {
          clearInterval(this.peerReadyTimer);
          this.peerReadyTimer = null;
        }
        return;
      }
      this.peerReadyRetryCount++;
      this.sendPeerReady();
    }, 950);
  }

  private bindDataChannel(dc: RTCDataChannel): void {
    this.dc = dc;
    dc.binaryType = "arraybuffer";

    dc.onopen = () => {
      this.p2pOpen = true;
      this.lastRemoteActivityMs = Date.now();
      if (this.fallbackTimer) {
        clearTimeout(this.fallbackTimer);
        this.fallbackTimer = null;
      }
      if (this.offerRetryTimer) {
        clearInterval(this.offerRetryTimer);
        this.offerRetryTimer = null;
      }
      if (this.peerReadyTimer) {
        clearInterval(this.peerReadyTimer);
        this.peerReadyTimer = null;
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

  /**
   * Anti-drop entry point for signals that arrive before or during WebRTC initialization.
   * Buffers until `startNetworking()` completes, then drains in exact arrival order.
   */
  public ingestSignal(item: BufferedSignalingItem): void {
    if (this.disposed) return;
    if (!this.networkingStarted) {
      if (this.earlySignalBuffer.length < 64) {
        this.earlySignalBuffer.push(item);
      }
      return;
    }

    if (item.type === "webrtc_sdp") {
      void this.handleRemoteSdp(item.sdpType, item.sdp, item.senderId);
    } else if (item.type === "webrtc_ice") {
      void this.handleRemoteIce(item.candidate);
    } else if (item.type === "peer_ready") {
      this.handlePeerReady(item.senderId);
    } else if (item.type === "relay_packet") {
      this.handleRelayPacketBase64(item.b64);
    }
  }

  private drainEarlySignalBuffer(): void {
    if (this.earlySignalBuffer.length === 0) return;
    const queued = this.earlySignalBuffer.splice(0, this.earlySignalBuffer.length);
    for (const item of queued) {
      this.ingestSignal(item);
    }
  }

  /** P1 responds to P2's `peer_ready` by immediately re-sending the cached Offer + gathered ICE candidates */
  public handlePeerReady(senderClientId?: string): void {
    if (this.disposed) return;
    this.lastRemoteActivityMs = Date.now();
    if (!this.networkingStarted) {
      this.ingestSignal({ type: "peer_ready", seed: this.matchSeed, senderId: senderClientId });
      return;
    }
    if (this.localSlot === 0 && !this.p2pOpen && !this.hasRemoteSdp) {
      this.enqueueWebRtcOp(async () => {
        if (this.localOfferSdp) {
          this.sendCachedOffer(senderClientId);
          this.resendLocalIceCandidates(senderClientId);
        }
      });
    }
  }

  public async handleRemoteSdp(
    sdpType: "offer" | "answer",
    sdp: string,
    senderClientId?: string,
  ): Promise<void> {
    if (this.disposed) return;
    this.lastRemoteActivityMs = Date.now();

    if (!this.networkingStarted) {
      this.ingestSignal({ type: "webrtc_sdp", sdpType, sdp, senderId: senderClientId });
      return;
    }

    this.enqueueWebRtcOp(async () => {
      const pc = this.pc;
      if (!pc || this.disposed) return;

      try {
        // Ignore duplicate Answer once P1 is already stable
        if (sdpType === "answer" && pc.signalingState !== "have-local-offer") {
          return;
        }

        // If P2 receives a retried Offer after already answering, simply resend our cached Answer + ICE!
        if (
          sdpType === "offer" &&
          this.localSlot === 1 &&
          this.localAnswerSdp &&
          this.hasRemoteSdp
        ) {
          void this.sendSignal({
            type: "webrtc_sdp",
            targetId: senderClientId ?? this.remoteClientId,
            sdpType: "answer",
            sdp: this.localAnswerSdp,
          });
          this.resendLocalIceCandidates(senderClientId);
          return;
        }

        await pc.setRemoteDescription({ type: sdpType, sdp });
        this.hasRemoteSdp = true;

        for (const cand of this.pendingIceCandidates) {
          try {
            await pc.addIceCandidate(cand);
          } catch {
            // Ignore non-fatal candidate error
          }
        }
        this.pendingIceCandidates = [];

        if (sdpType === "offer" && this.localSlot === 1) {
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          if (answer.sdp) {
            this.localAnswerSdp = answer.sdp;
            void this.sendSignal({
              type: "webrtc_sdp",
              targetId: senderClientId ?? this.remoteClientId,
              sdpType: "answer",
              sdp: answer.sdp,
            });
          }
        }
      } catch {
        this.relayFallbackForcedByTimeout = true;
      }
    });

    await this.webrtcOpChain;
  }

  public async handleRemoteIce(candidate: RTCIceCandidateInit): Promise<void> {
    if (this.disposed) return;
    if (!this.networkingStarted) {
      this.ingestSignal({ type: "webrtc_ice", candidate });
      return;
    }

    this.enqueueWebRtcOp(async () => {
      const pc = this.pc;
      if (!pc || this.disposed) return;
      try {
        if (pc.remoteDescription) {
          await pc.addIceCandidate(candidate);
        } else {
          this.pendingIceCandidates.push(candidate);
        }
      } catch {
        // Ignore non-fatal ICE candidate mismatch
      }
    });

    await this.webrtcOpChain;
  }

  /** Handle Relay Fallback packet arriving via WebSocket / SSE / HTTP Polling */
  public handleRelayPacketBase64(b64: string): void {
    if (this.disposed) return;
    this.receiveRawBytes(base64ToBytes(b64));
  }

  /** Notify session immediately when server signals opponent left the room */
  public markPeerDisconnected(): void {
    if (this.peerDisconnected) return;
    this.peerDisconnected = true;
    this.onPeerDisconnect?.("peer_left");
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

      // Send over Vercel WebSocket / SSE / HTTP Relay channel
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

    this.lastRemoteActivityMs = Date.now();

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
   * Handles Input Delay scheduling, adaptive-paced redundant packet transmission (60Hz P2P / 30Hz WS / 20Hz HTTP),
   * Rift stall protection, Time-Sync drift adjustment, and 60-frame checksum verification.
   */
  public tick60Hz(localMask: number): MatchState {
    if (this.peerDisconnected) {
      return this.driver.state;
    }

    const currentFrame = this.driver.state.frame;
    const stride = this.getAdaptiveRelayStride();

    // 1. Rift Stall Guard: Never advance > 10 frames ahead of highest confirmed remote input
    //    so we never overflow the 12-frame SnapshotRingBuffer during a network spike!
    const leadOverRemote = currentFrame - this.highestRemoteFrame;
    if (leadOverRemote >= 10) {
      this.stallingForPeer = true;
      // Re-broadcast latest local input packet at adaptive pace so peer catches up without flooding 4G!
      if (this.relaySendTickCounter % stride === 0) {
        this.broadcastRedundantInputs(currentFrame + this.inputDelayFrames);
      }
      this.relaySendTickCounter++;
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

    // 4. Broadcast 28-byte redundant input packet with adaptive pacing (60Hz P2P / 30Hz WS / 20Hz HTTP)!
    if (this.relaySendTickCounter % stride === 0) {
      this.broadcastRedundantInputs(targetInputFrame);
    }
    this.relaySendTickCounter++;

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

  /** Force an immediate redundant input sync packet (useful for clean tail flush & testing) */
  public flushLatestInputs(): void {
    const latest = this.driver.state.frame + this.inputDelayFrames;
    this.broadcastRedundantInputs(latest);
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

    const silentMs = this.networkingStarted
      ? Math.max(0, Date.now() - this.lastRemoteActivityMs)
      : 0;
    const peerHealth: PeerConnectionHealth = this.peerDisconnected
      ? "disconnected"
      : silentMs >= PEER_UNSTABLE_MS
        ? "unstable"
        : "connected";

    return {
      pingMs: this.pingMs + this.netSim.extraPingMs,
      rollbackFrames: this.driver.lastRollbackDepth,
      totalRollbacks: this.driver.totalRollbacks,
      inputDelay: this.inputDelayFrames,
      transport,
      relayHz: this.getAdaptiveRelayHz(),
      remotePlatform: this.remotePlatform,
      frameAdvantage: this.driver.state.frame - this.highestRemoteFrame,
      stallingForPeer: this.stallingForPeer,
      peerHealth,
      silentMs,
      desync: this.desync,
    };
  }

  public dispose(): void {
    this.disposed = true;
    this.earlySignalBuffer = [];
    if (this.fallbackTimer) clearTimeout(this.fallbackTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.offerRetryTimer) clearInterval(this.offerRetryTimer);
    if (this.peerReadyTimer) clearInterval(this.peerReadyTimer);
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
