import { metric } from "@vercel/functions";
import {
  applyClientRoomAction,
  createRoom,
  getRoomState,
  joinRoom,
  quickMatchJoinOrCreate,
  type JoinOrCreateParams,
} from "@/netcode/roomStore";
import type { ClientRoomAction } from "@/netcode/protocol";

interface RoomPostBody extends Partial<JoinOrCreateParams> {
  op: "create" | "join" | "quick_match" | "action";
  roomCode?: string;
  action?: ClientRoomAction;
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const code = url.searchParams.get("roomCode") ?? "";
  if (!code) {
    return Response.json({ error: "Missing roomCode query parameter." }, { status: 400 });
  }

  try {
    const room = await getRoomState(code);
    if (!room) {
      return Response.json({ error: "Room not found." }, { status: 404 });
    }
    return Response.json({ room });
  } catch (err) {
    console.error("[api/room GET] failed:", err);
    return Response.json({ error: "Failed to load room." }, { status: 500 });
  }
}

export async function POST(request: Request): Promise<Response> {
  const startedAt = performance.now();

  try {
    const body = (await request.json()) as RoomPostBody;
    const clientId = String(body.clientId ?? "").trim();
    if (!clientId) {
      return Response.json({ error: "Missing clientId." }, { status: 400 });
    }

    const baseParams: JoinOrCreateParams = {
      clientId,
      displayName: String(body.displayName ?? "FIGHTER"),
      platform: body.platform ?? "PC",
      fighterId: body.fighterId,
      paletteIndex: body.paletteIndex,
      stageId: body.stageId,
      roomCode: body.roomCode,
      preferSpectator: body.preferSpectator,
    };

    if (body.op === "create") {
      const created = await createRoom(baseParams);
      metric("matchmaking.room_created", 1, {
        outcome: "success",
        backend: created.room.backendMode,
      });
      return Response.json(created);
    }

    if (body.op === "join") {
      const joined = await joinRoom(baseParams);
      if (!joined) {
        metric("matchmaking.room_joined", 1, { outcome: "not_found" });
        return Response.json({ error: "Room code not found or expired." }, { status: 404 });
      }
      metric("matchmaking.room_joined", 1, {
        outcome: "success",
        role: joined.role,
      });
      return Response.json(joined);
    }

    if (body.op === "quick_match") {
      const matched = await quickMatchJoinOrCreate(baseParams);
      metric("matchmaking.quick_match", 1, {
        outcome: "success",
        role: matched.role,
      });
      return Response.json(matched);
    }

    if (body.op === "action" && body.roomCode && body.action) {
      const room = await applyClientRoomAction(body.roomCode, clientId, body.action);
      return Response.json({ ok: true, room });
    }

    return Response.json({ error: "Unsupported room operation." }, { status: 400 });
  } catch (err) {
    console.error("[api/room POST] error:", err);
    metric("matchmaking.error", 1, { route: "api_room" });
    return Response.json({ error: "Internal room error." }, { status: 500 });
  } finally {
    metric("matchmaking.duration_ms", Math.round(performance.now() - startedAt), {
      route: "api_room",
    });
  }
}
