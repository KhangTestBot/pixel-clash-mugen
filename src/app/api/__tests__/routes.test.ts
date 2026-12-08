import { beforeEach, describe, expect, it } from "vitest";
import manifest from "@/app/manifest";
import { GET as getRoom, POST as postRoom } from "@/app/api/room/route";
import { GET as getRoomStream } from "@/app/api/room/stream/route";
import { GET as getWsUpgrade } from "@/app/api/ws/route";
import { resetLocalRoomHubForTests } from "@/netcode/roomStore";
import type { RoomEnvelope, RoomState } from "@/netcode/protocol";

describe("Phase 5 — End-to-End Route Handlers, SSE Stream & PWA Manifest", () => {
  beforeEach(() => {
    resetLocalRoomHubForTests();
  });

  it("generates a fullscreen landscape PWA manifest with valid pixel icons", () => {
    const m = manifest();
    expect(m.display).toBe("fullscreen");
    expect(m.orientation).toBe("landscape");
    expect(m.start_url).toBe("/");
    expect(m.icons?.length).toBeGreaterThanOrEqual(2);
  });

  it("handles Create Room -> GET Room -> Join Mobile P2 -> Ready Fighting via /api/room", async () => {
    // 1. Create room (PC P1)
    const createRes = await postRoom(
      new Request("http://localhost:3000/api/room", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "create",
          clientId: "p1_pc",
          displayName: "KAIRO_PC",
          platform: "PC",
        }),
      }),
    );
    expect(createRes.status).toBe(200);
    const created = (await createRes.json()) as { room: RoomState; role: string };
    expect(created.role).toBe("p1");
    const code = created.room.roomCode;
    expect(code).toHaveLength(6);

    // 2. GET room snapshot
    const getRes = await getRoom(new Request(`http://localhost:3000/api/room?roomCode=${code}`));
    expect(getRes.status).toBe(200);

    // 3. Join room (MOBILE P2)
    const joinRes = await postRoom(
      new Request("http://localhost:3000/api/room", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "join",
          roomCode: code,
          clientId: "p2_phone",
          displayName: "PHONE_PLAYER",
          platform: "MOBILE",
        }),
      }),
    );
    expect(joinRes.status).toBe(200);
    const joined = (await joinRes.json()) as { room: RoomState; role: string };
    expect(joined.role).toBe("p2");

    // 4. Ready both players -> room enters fighting status
    await postRoom(
      new Request("http://localhost:3000/api/room", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "action",
          roomCode: code,
          clientId: "p1_pc",
          action: { type: "update_selection", ready: true },
        }),
      }),
    );
    const startRes = await postRoom(
      new Request("http://localhost:3000/api/room", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "action",
          roomCode: code,
          clientId: "p2_phone",
          action: { type: "update_selection", ready: true },
        }),
      }),
    );
    const started = (await startRes.json()) as { room: RoomState };
    expect(started.room.status).toBe("fighting");
  });

  it("returns clean 501 status on /api/ws outside Vercel Fluid Compute and streams live SSE events on /api/room/stream", async () => {
    const createRes = await postRoom(
      new Request("http://localhost:3000/api/room", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "create",
          clientId: "host_1",
          displayName: "HOST",
          platform: "PC",
        }),
      }),
    );
    const { room } = (await createRes.json()) as { room: RoomState };

    // /api/ws gracefully signals client to use SSE when outside Vercel runtime
    const wsRes = await getWsUpgrade(
      new Request(`http://localhost:3000/api/ws?roomCode=${room.roomCode}&clientId=host_1`),
    );
    expect(wsRes.status).toBe(501);

    // Open SSE stream with afterSeq=1 so historical seq=1 room_snapshot isn't replayed twice
    const abortCtrl = new AbortController();
    const sseRes = await getRoomStream(
      new Request(
        `http://localhost:3000/api/room/stream?roomCode=${room.roomCode}&clientId=peer_2&afterSeq=1`,
        { signal: abortCtrl.signal },
      ),
    );
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get("Content-Type")).toBe("text/event-stream");

    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();

    // First chunk contains room_snapshot
    const firstChunk = await reader.read();
    const firstText = decoder.decode(firstChunk.value);
    expect(firstText).toContain("room_snapshot");

    // Host sends a relay_packet -> verify SSE listener receives it immediately!
    await postRoom(
      new Request("http://localhost:3000/api/room", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "action",
          roomCode: room.roomCode,
          clientId: "host_1",
          action: { type: "relay_packet", b64: "oQAAAQ==" },
        }),
      }),
    );

    const relayChunk = await reader.read();
    const relayText = decoder.decode(relayChunk.value);
    const jsonLine = relayText
      .split("\n")
      .find((line) => line.startsWith("data: "))
      ?.slice(6);
    expect(jsonLine).toBeDefined();
    const env = JSON.parse(jsonLine!) as RoomEnvelope;
    expect(env.payload.type).toBe("relay_packet");

    abortCtrl.abort();
  });

  it("serves Live Rooms Browser (?list=1) and Tier-3 HTTP Polling events (?roomCode=...&afterSeq=...)", async () => {
    const pubCreate = await postRoom(
      new Request("http://localhost:3000/api/room", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "create",
          clientId: "p1_host",
          displayName: "GOKU_HOST",
          platform: "PC",
          isPublic: true,
        }),
      }),
    );
    const { room } = (await pubCreate.json()) as { room: RoomState };

    const listRes = await getRoom(new Request("http://localhost:3000/api/room?list=1"));
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()) as { rooms: Array<{ roomCode: string }> };
    expect(listData.rooms.some((r) => r.roomCode === room.roomCode)).toBe(true);

    // P2 sends peer_ready -> P1 polls via Tier-3 HTTP Polling and receives it!
    await postRoom(
      new Request("http://localhost:3000/api/room", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "action",
          roomCode: room.roomCode,
          clientId: "p2_guest",
          action: { type: "peer_ready", targetId: "p1_host", seed: 777 },
        }),
      }),
    );

    const pollRes = await getRoom(
      new Request(
        `http://localhost:3000/api/room?roomCode=${room.roomCode}&clientId=p1_host&afterSeq=0`,
      ),
    );
    expect(pollRes.status).toBe(200);
    const pollData = (await pollRes.json()) as { room: RoomState; events: RoomEnvelope[] };
    expect(
      pollData.events.some((e) => e.payload.type === "peer_ready" && e.payload.seed === 777),
    ).toBe(true);
  });
});
