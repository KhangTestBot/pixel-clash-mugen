import type { ClientRoomAction, RoomEnvelope, RoomState } from "./protocol";

export type SignalingTransportKind = "connecting" | "websocket" | "sse" | "polling";

export interface RoomSignalingCallbacks {
  onEnvelope: (envelope: RoomEnvelope) => void;
  onTransportChange?: (kind: SignalingTransportKind) => void;
}

/**
 * Resilient 3-Tier Room Signaling & Relay Client for Vercel Fluid Compute + 4G Mobile:
 *  Tier 1: Native bidirectional WebSocket (`/api/ws` via `upgradeWebSocket`)
 *  Tier 2: Server-Sent Events (`/api/room/stream`) + HTTP POST (`/api/room`)
 *  Tier 3: Adaptive HTTP Polling (`GET /api/room?roomCode=...&afterSeq=...`) when SSE is blocked/dropped
 *
 * Includes:
 * - Sequence deduplication (`lastSeq`) across all 3 tiers
 * - 1-slot HTTP relay coalescing (prevents 4G/Vercel POST pile-up while never dropping control signals)
 * - Fast 8s heartbeat + `sendBeacon` leave notification
 */
export class RoomSignalingClient {
  private readonly roomCode: string;
  private readonly clientId: string;
  private readonly callbacks: RoomSignalingCallbacks;

  private ws: WebSocket | null = null;
  private sse: EventSource | null = null;
  private transport: SignalingTransportKind = "connecting";
  private lastSeq = 0;
  private disposed = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private sseOpenTimer: ReturnType<typeof setTimeout> | null = null;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private backoffMs = 600;
  private sseFailures = 0;
  private pollingActive = false;
  private pollFastMode = false;

  // HTTP POST backpressure coalescer for `relay_packet`
  private relayPostInFlight = false;
  private pendingRelayAction: ClientRoomAction | null = null;

  constructor(roomCode: string, clientId: string, callbacks: RoomSignalingCallbacks) {
    this.roomCode = roomCode;
    this.clientId = clientId;
    this.callbacks = callbacks;
  }

  public getTransport(): SignalingTransportKind {
    return this.transport;
  }

  /** Switch HTTP Polling cadence between brisk combat mode (110ms) and staging idle mode (420ms) */
  public setFastMode(fast: boolean): void {
    this.pollFastMode = fast;
  }

  public connect(): void {
    if (this.disposed || typeof window === "undefined") return;
    this.tryWebSocketFirst();

    this.heartbeatTimer = setInterval(() => {
      if (!this.disposed) {
        void this.send({ type: "heartbeat" });
      }
    }, 8_000);
  }

  private setTransport(kind: SignalingTransportKind): void {
    if (this.transport === kind) return;
    this.transport = kind;
    this.callbacks.onTransportChange?.(kind);
  }

  private deliverEnvelope(env: RoomEnvelope): void {
    if (this.disposed) return;
    if (env.seq > 0 && env.seq <= this.lastSeq) return;
    if (env.seq > this.lastSeq) {
      this.lastSeq = env.seq;
    }
    this.callbacks.onEnvelope(env);
  }

  private handleIncomingRaw(raw: string): void {
    try {
      const env = JSON.parse(raw) as RoomEnvelope;
      this.deliverEnvelope(env);
    } catch {
      // Ignore malformed frame
    }
  }

  // ==================== TIER 1: WEBSOCKET ====================
  private tryWebSocketFirst(): void {
    if (this.disposed) return;
    if (typeof WebSocket === "undefined") {
      this.connectSseFallback();
      return;
    }

    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${proto}//${window.location.host}/api/ws?roomCode=${encodeURIComponent(
      this.roomCode,
    )}&clientId=${encodeURIComponent(this.clientId)}&afterSeq=${this.lastSeq}`;

    let opened = false;
    let socket: WebSocket;
    try {
      socket = new WebSocket(wsUrl);
    } catch {
      this.connectSseFallback();
      return;
    }
    this.ws = socket;

    const fallbackTimeout = setTimeout(() => {
      if (!opened && !this.disposed) {
        try {
          socket.close();
        } catch {
          // Ignore
        }
        this.ws = null;
        this.connectSseFallback();
      }
    }, 1200);

    socket.addEventListener("open", () => {
      opened = true;
      clearTimeout(fallbackTimeout);
      this.backoffMs = 600;
      this.stopPolling();
      this.setTransport("websocket");
    });

    socket.addEventListener("message", (ev) => {
      if (typeof ev.data === "string") {
        this.handleIncomingRaw(ev.data);
      }
    });

    socket.addEventListener("error", () => {
      if (!opened && !this.disposed) {
        clearTimeout(fallbackTimeout);
        this.ws = null;
        this.connectSseFallback();
      }
    });

    socket.addEventListener("close", () => {
      clearTimeout(fallbackTimeout);
      if (this.disposed) return;
      this.ws = null;
      if (opened) {
        // Reconnect with exponential backoff (e.g. after Vercel 300s function maxDuration)
        this.scheduleReconnect(() => this.tryWebSocketFirst());
      } else {
        this.connectSseFallback();
      }
    });
  }

  // ==================== TIER 2: SERVER-SENT EVENTS ====================
  private connectSseFallback(): void {
    if (this.disposed || this.sse) return;
    if (typeof EventSource === "undefined") {
      this.startHttpPollingFallback();
      return;
    }

    const sseUrl = `/api/room/stream?roomCode=${encodeURIComponent(
      this.roomCode,
    )}&clientId=${encodeURIComponent(this.clientId)}&afterSeq=${this.lastSeq}`;

    let opened = false;
    const es = new EventSource(sseUrl);
    this.sse = es;

    this.sseOpenTimer = setTimeout(() => {
      if (!opened && !this.disposed && this.sse === es) {
        es.close();
        this.sse = null;
        this.sseFailures++;
        this.startHttpPollingFallback();
      }
    }, 2500);

    es.onopen = () => {
      opened = true;
      if (this.sseOpenTimer) {
        clearTimeout(this.sseOpenTimer);
        this.sseOpenTimer = null;
      }
      this.backoffMs = 600;
      this.sseFailures = 0;
      this.stopPolling();
      this.setTransport("sse");
    };

    es.onmessage = (ev) => {
      this.handleIncomingRaw(ev.data);
    };

    es.onerror = () => {
      if (this.sseOpenTimer) {
        clearTimeout(this.sseOpenTimer);
        this.sseOpenTimer = null;
      }
      if (this.disposed) return;
      es.close();
      this.sse = null;
      this.sseFailures++;

      if (!opened || this.sseFailures >= 2) {
        // Escalate immediately to Tier 3 HTTP Polling so match never stalls!
        this.startHttpPollingFallback();
      } else {
        this.scheduleReconnect(() => this.connectSseFallback());
      }
    };
  }

  // ==================== TIER 3: ADAPTIVE HTTP POLLING ====================
  private startHttpPollingFallback(): void {
    if (this.disposed || this.pollingActive) return;
    this.pollingActive = true;
    this.setTransport("polling");
    void this.runHttpPollStep();
  }

  private stopPolling(): void {
    this.pollingActive = false;
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private async runHttpPollStep(): Promise<void> {
    if (this.disposed || !this.pollingActive) return;

    let receivedAny = false;
    try {
      const url = `/api/room?roomCode=${encodeURIComponent(
        this.roomCode,
      )}&clientId=${encodeURIComponent(this.clientId)}&afterSeq=${this.lastSeq}`;
      const res = await fetch(url, { cache: "no-store" });
      if (res.ok && !this.disposed) {
        const data = (await res.json()) as { room?: RoomState; events?: RoomEnvelope[] };
        if (Array.isArray(data.events) && data.events.length > 0) {
          receivedAny = true;
          for (const env of data.events) {
            this.deliverEnvelope(env);
          }
        } else if (data.room && this.lastSeq === 0) {
          this.deliverEnvelope({
            seq: 0,
            timestampMs: Date.now(),
            senderId: "server",
            payload: { type: "room_snapshot", room: data.room },
          });
        }
      }
    } catch {
      // Transient fetch hiccup; next poll cycle recovers using `lastSeq`
    }

    if (this.disposed || !this.pollingActive) return;
    const nextDelayMs = this.pollFastMode ? (receivedAny ? 90 : 130) : receivedAny ? 180 : 420;
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      void this.runHttpPollStep();
    }, nextDelayMs);
  }

  private scheduleReconnect(fn: () => void): void {
    if (this.disposed || this.reconnectTimer) return;
    const delay = this.backoffMs;
    this.backoffMs = Math.min(6000, Math.round(this.backoffMs * 1.6));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.disposed) fn();
    }, delay);
  }

  private async postActionHttp(action: ClientRoomAction): Promise<void> {
    try {
      await fetch("/api/room", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "action",
          roomCode: this.roomCode,
          clientId: this.clientId,
          action,
        }),
      });
    } catch {
      // Transient network hiccup; redundant frames or retries heal state
    }
  }

  private async flushRelayPostQueue(): Promise<void> {
    if (this.relayPostInFlight || this.disposed) return;
    const next = this.pendingRelayAction;
    if (!next) return;
    this.pendingRelayAction = null;
    this.relayPostInFlight = true;
    try {
      await this.postActionHttp(next);
    } finally {
      this.relayPostInFlight = false;
      if (this.pendingRelayAction && !this.disposed) {
        void this.flushRelayPostQueue();
      }
    }
  }

  public async send(action: ClientRoomAction): Promise<void> {
    if (this.disposed) return;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify(action));
        return;
      } catch {
        // Fall through to HTTP POST
      }
    }

    // Coalesce high-frequency `relay_packet` over HTTP so 4G/Vercel uplinks never pile up!
    if (action.type === "relay_packet") {
      this.pendingRelayAction = action;
      void this.flushRelayPostQueue();
      return;
    }

    await this.postActionHttp(action);
  }

  /** Reliable best-effort tab-close leave notification using sendBeacon / keepalive fetch */
  public sendLeaveBeacon(): void {
    if (typeof window === "undefined") return;
    const payload = JSON.stringify({
      op: "action",
      roomCode: this.roomCode,
      clientId: this.clientId,
      action: { type: "leave_room" },
    });
    try {
      if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
        const blob = new Blob([payload], { type: "application/json" });
        navigator.sendBeacon("/api/room", blob);
        return;
      }
    } catch {
      // Fall back to keepalive fetch
    }
    try {
      void fetch("/api/room", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
        keepalive: true,
      });
    } catch {
      // Ignore during unload
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.pendingRelayAction = null;
    this.stopPolling();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.sseOpenTimer) clearTimeout(this.sseOpenTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // Ignore
      }
      this.ws = null;
    }
    if (this.sse) {
      this.sse.close();
      this.sse = null;
    }
  }
}
