import type { ClientRoomAction, RoomEnvelope } from "./protocol";

export type SignalingTransportKind = "connecting" | "websocket" | "sse";

export interface RoomSignalingCallbacks {
  onEnvelope: (envelope: RoomEnvelope) => void;
  onTransportChange?: (kind: SignalingTransportKind) => void;
}

/**
 * Resilient Room Signaling & Relay Client for Vercel Fluid Compute + Local Dev:
 * 1) Tries native bidirectional WebSocket (`/api/ws` via `upgradeWebSocket`).
 * 2) Automatically falls back to SSE (`/api/room/stream`) + HTTP POST (`/api/room`)
 *    when running in local `next dev` or behind WS-blocking mobile proxies,
 *    with exponential backoff reconnect preserving `lastSeq`.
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
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private backoffMs = 600;

  constructor(roomCode: string, clientId: string, callbacks: RoomSignalingCallbacks) {
    this.roomCode = roomCode;
    this.clientId = clientId;
    this.callbacks = callbacks;
  }

  public connect(): void {
    if (this.disposed || typeof window === "undefined") return;
    this.tryWebSocketFirst();

    this.heartbeatTimer = setInterval(() => {
      if (!this.disposed) {
        void this.send({ type: "heartbeat" });
      }
    }, 15_000);
  }

  private setTransport(kind: SignalingTransportKind): void {
    this.transport = kind;
    this.callbacks.onTransportChange?.(kind);
  }

  private handleIncomingRaw(raw: string): void {
    try {
      const env = JSON.parse(raw) as RoomEnvelope;
      if (env.seq > this.lastSeq) {
        this.lastSeq = env.seq;
      }
      this.callbacks.onEnvelope(env);
    } catch {
      // Ignore malformed frame
    }
  }

  private tryWebSocketFirst(): void {
    if (this.disposed) return;
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${proto}//${window.location.host}/api/ws?roomCode=${encodeURIComponent(
      this.roomCode,
    )}&clientId=${encodeURIComponent(this.clientId)}&afterSeq=${this.lastSeq}`;

    let opened = false;
    const socket = new WebSocket(wsUrl);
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

  private connectSseFallback(): void {
    if (this.disposed || this.sse) return;
    const sseUrl = `/api/room/stream?roomCode=${encodeURIComponent(
      this.roomCode,
    )}&clientId=${encodeURIComponent(this.clientId)}&afterSeq=${this.lastSeq}`;

    const es = new EventSource(sseUrl);
    this.sse = es;

    es.onopen = () => {
      this.backoffMs = 600;
      this.setTransport("sse");
    };

    es.onmessage = (ev) => {
      this.handleIncomingRaw(ev.data);
    };

    es.onerror = () => {
      if (this.disposed) return;
      es.close();
      this.sse = null;
      this.scheduleReconnect(() => this.connectSseFallback());
    };
  }

  private scheduleReconnect(fn: () => void): void {
    if (this.disposed || this.reconnectTimer) return;
    const delay = this.backoffMs;
    this.backoffMs = Math.min(8000, Math.round(this.backoffMs * 1.7));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.disposed) fn();
    }, delay);
  }

  public async send(action: ClientRoomAction): Promise<void> {
    if (this.disposed) return;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(action));
      return;
    }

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
      // Transient network hiccup; redundant input frames heal combat state
    }
  }

  public dispose(): void {
    this.disposed = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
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
