import { metric, upgradeWebSocket } from "@vercel/functions";
import { normalizeRoomCode, type ClientRoomAction, type RoomEnvelope } from "@/netcode/protocol";
import {
  applyClientRoomAction,
  getRoomEventsAfter,
  getRoomState,
  isRedisConfigured,
  subscribeLocalRoomEvents,
} from "@/netcode/roomStore";

export const maxDuration = 300;

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const roomCode = normalizeRoomCode(url.searchParams.get("roomCode") ?? "");
  const clientId = (url.searchParams.get("clientId") ?? "").trim();
  const initialAfterSeq = Number(url.searchParams.get("afterSeq") ?? "0") || 0;

  if (!roomCode || !clientId) {
    return Response.json({ error: "roomCode and clientId are required." }, { status: 400 });
  }

  try {
    return await upgradeWebSocket(async (ws) => {
      metric("netcode.ws_upgrade", 1, { outcome: "connected" });
      let lastDeliveredSeq = initialAfterSeq;
      let closed = false;

      const sendEnvelope = (env: RoomEnvelope) => {
        if (closed || ws.readyState !== ws.OPEN) return;
        if (env.seq <= lastDeliveredSeq) return;
        lastDeliveredSeq = env.seq;
        if (env.senderId === clientId && env.payload.type !== "room_snapshot") return;
        if (env.targetId && env.targetId !== clientId) return;
        ws.send(JSON.stringify(env));
      };

      // Send current room snapshot immediately on connect
      const currentRoom = await getRoomState(roomCode);
      if (currentRoom && ws.readyState === ws.OPEN) {
        ws.send(
          JSON.stringify({
            seq: lastDeliveredSeq,
            timestampMs: Date.now(),
            senderId: "server",
            payload: { type: "room_snapshot", room: currentRoom },
          } satisfies RoomEnvelope),
        );
      }

      // Replay any missed SDP/ICE/peer_ready events that arrived before WS finished opening
      const initialMissed = await getRoomEventsAfter(roomCode, lastDeliveredSeq);
      for (const env of initialMissed) {
        sendEnvelope(env);
      }

      // 0ms local warm-instance listener
      const unsubscribeLocal = subscribeLocalRoomEvents(roomCode, sendEnvelope);

      // Cross-instance Upstash Redis event ring sync (when distributed across Fluid Compute instances)
      const redisPollTimer = isRedisConfigured()
        ? setInterval(async () => {
            if (closed) return;
            try {
              const missed = await getRoomEventsAfter(roomCode, lastDeliveredSeq);
              for (const env of missed) {
                sendEnvelope(env);
              }
            } catch (err) {
              console.error("[api/ws] Redis poll error:", err);
            }
          }, 90)
        : null;

      ws.on("message", async (rawData) => {
        try {
          const text = typeof rawData === "string" ? rawData : rawData.toString("utf8");
          const action = JSON.parse(text) as ClientRoomAction;
          await applyClientRoomAction(roomCode, clientId, action);
        } catch (err) {
          console.error("[api/ws] invalid client action:", err);
        }
      });

      ws.on("close", () => {
        closed = true;
        unsubscribeLocal();
        if (redisPollTimer) clearInterval(redisPollTimer);
      });

      ws.on("error", (err) => {
        console.error("[api/ws] socket error:", err);
        closed = true;
        unsubscribeLocal();
        if (redisPollTimer) clearInterval(redisPollTimer);
      });
    });
  } catch (err) {
    // Expected in local `next dev` outside Vercel's Fluid Compute runtime; client auto-switches to SSE `/api/room/stream`
    const message = err instanceof Error ? err.message : String(err);
    if (!message.includes("not available in the current runtime")) {
      console.error("[api/ws] upgrade error:", err);
    }
    return Response.json({ error: "ws_upgrade_unavailable", detail: message }, { status: 501 });
  }
}
