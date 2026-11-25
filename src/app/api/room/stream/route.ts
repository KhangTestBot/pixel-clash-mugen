import { normalizeRoomCode, type RoomEnvelope } from "@/netcode/protocol";
import {
  getRoomEventsAfter,
  getRoomState,
  isRedisConfigured,
  subscribeLocalRoomEvents,
} from "@/netcode/roomStore";

export const maxDuration = 300;

/**
 * Node.js Fluid Compute SSE Stream (`/api/room/stream`)
 * Zero-config realtime fallback when running in local `next dev` or behind WS-blocking proxies.
 */
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const roomCode = normalizeRoomCode(url.searchParams.get("roomCode") ?? "");
  const clientId = (url.searchParams.get("clientId") ?? "").trim();
  const initialAfterSeq = Number(url.searchParams.get("afterSeq") ?? "0") || 0;

  if (!roomCode || !clientId) {
    return Response.json({ error: "roomCode and clientId are required." }, { status: 400 });
  }

  const encoder = new TextEncoder();
  let cleanupFn: (() => void) | null = null;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let lastDeliveredSeq = initialAfterSeq;
      let closed = false;

      const emitEnvelope = (env: RoomEnvelope) => {
        if (closed) return;
        if (env.seq > 0 && env.seq <= lastDeliveredSeq) return;
        if (env.seq > 0) lastDeliveredSeq = env.seq;
        if (env.senderId === clientId && env.payload.type !== "room_snapshot") return;
        if (env.targetId && env.targetId !== clientId) return;

        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(env)}\n\n`));
        } catch {
          closed = true;
        }
      };

      try {
        const snapshot = await getRoomState(roomCode);
        if (snapshot) {
          emitEnvelope({
            seq: 0,
            timestampMs: Date.now(),
            senderId: "server",
            payload: { type: "room_snapshot", room: snapshot },
          });
        }

        const missed = await getRoomEventsAfter(roomCode, lastDeliveredSeq);
        for (const env of missed) {
          emitEnvelope(env);
        }
      } catch (err) {
        console.error("[api/room/stream] init error:", err);
      }

      const unsubscribe = subscribeLocalRoomEvents(roomCode, emitEnvelope);

      const redisTimer = isRedisConfigured()
        ? setInterval(async () => {
            if (closed) return;
            try {
              const events = await getRoomEventsAfter(roomCode, lastDeliveredSeq);
              for (const env of events) emitEnvelope(env);
            } catch (err) {
              console.error("[api/room/stream] Redis poll error:", err);
            }
          }, 90)
        : null;

      // HTTP/1.1 & Proxy keep-alive ping frame every 15s
      const heartbeatTimer = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`: ping ${Date.now()}\n\n`));
        } catch {
          closed = true;
        }
      }, 15_000);

      cleanupFn = () => {
        if (closed) return;
        closed = true;
        unsubscribe();
        if (redisTimer) clearInterval(redisTimer);
        clearInterval(heartbeatTimer);
        try {
          controller.close();
        } catch {
          // Already closed
        }
      };

      request.signal.addEventListener("abort", () => {
        cleanupFn?.();
      });
    },
    cancel() {
      cleanupFn?.();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
