import { Redis } from "@upstash/redis";
import {
  generateRoomCode,
  normalizeRoomCode,
  type ClientRoomAction,
  type ParticipantRole,
  type PlatformBadge,
  type RoomEnvelope,
  type RoomEventPayload,
  type RoomParticipant,
  type RoomState,
} from "./protocol";

const ROOM_TTL_SECONDS = 900; // 15 minutes active room TTL
const EVENT_RING_LIMIT = 180;

type RoomListener = (envelope: RoomEnvelope) => void;

interface GlobalDevHub {
  rooms: Map<string, RoomState>;
  events: Map<string, RoomEnvelope[]>;
  seqCounters: Map<string, number>;
  waitingPublicRoomCode: string | null;
  listeners: Map<string, Set<RoomListener>>;
}

declare global {
  var __PIXEL_CLASH_HUB__: GlobalDevHub | undefined;
}

function getLocalHub(): GlobalDevHub {
  if (!globalThis.__PIXEL_CLASH_HUB__) {
    globalThis.__PIXEL_CLASH_HUB__ = {
      rooms: new Map(),
      events: new Map(),
      seqCounters: new Map(),
      waitingPublicRoomCode: null,
      listeners: new Map(),
    };
  }
  return globalThis.__PIXEL_CLASH_HUB__;
}

let cachedRedis: Redis | null | undefined;

/**
 * Lazy, build-safe Upstash Redis initializer (never crashes `next build` if env vars aren't set yet).
 */
export function getUpstashRedis(): Redis | null {
  if (cachedRedis !== undefined) return cachedRedis;
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!url || !token) {
    cachedRedis = null;
    return null;
  }
  cachedRedis = new Redis({ url, token });
  return cachedRedis;
}

export function isRedisConfigured(): boolean {
  return getUpstashRedis() !== null;
}

function roomKey(code: string): string {
  return `pc:room:${code}:state`;
}

function roomSeqKey(code: string): string {
  return `pc:room:${code}:seq`;
}

function roomEventsKey(code: string): string {
  return `pc:room:${code}:events`;
}

const QUICKMATCH_KEY = "pc:quickmatch:waiting";

export async function getRoomState(rawCode: string): Promise<RoomState | null> {
  const code = normalizeRoomCode(rawCode);
  if (!code) return null;

  const redis = getUpstashRedis();
  if (redis) {
    const data = await redis.get<RoomState>(roomKey(code));
    return data ?? null;
  }

  const hub = getLocalHub();
  return hub.rooms.get(code) ?? null;
}

async function saveRoomState(room: RoomState): Promise<void> {
  room.updatedAtMs = Date.now();
  const redis = getUpstashRedis();
  if (redis) {
    room.backendMode = "upstash-redis";
    await redis.set(roomKey(room.roomCode), room, { ex: ROOM_TTL_SECONDS });
    return;
  }
  room.backendMode = "local-memory";
  getLocalHub().rooms.set(room.roomCode, structuredClone(room));
}

export async function publishRoomEvent(
  rawCode: string,
  senderId: string,
  payload: RoomEventPayload,
  targetId?: string,
): Promise<RoomEnvelope> {
  const code = normalizeRoomCode(rawCode);
  const hub = getLocalHub();
  const redis = getUpstashRedis();

  let seq: number;
  if (redis) {
    seq = await redis.incr(roomSeqKey(code));
  } else {
    seq = (hub.seqCounters.get(code) ?? 0) + 1;
    hub.seqCounters.set(code, seq);
  }

  const envelope: RoomEnvelope = {
    seq,
    timestampMs: Date.now(),
    senderId,
    targetId,
    payload,
  };

  if (redis) {
    const key = roomEventsKey(code);
    await redis.rpush(key, JSON.stringify(envelope));
    await redis.ltrim(key, -EVENT_RING_LIMIT, -1);
    await redis.expire(key, ROOM_TTL_SECONDS);
    await redis.expire(roomSeqKey(code), ROOM_TTL_SECONDS);
  } else {
    const arr = hub.events.get(code) ?? [];
    arr.push(envelope);
    if (arr.length > EVENT_RING_LIMIT) {
      arr.splice(0, arr.length - EVENT_RING_LIMIT);
    }
    hub.events.set(code, arr);
  }

  // Instant 0ms warm-instance fanout!
  const set = hub.listeners.get(code);
  if (set) {
    set.forEach((fn) => {
      try {
        fn(envelope);
      } catch {
        // Ignore broken listener
      }
    });
  }

  return envelope;
}

export async function getRoomEventsAfter(
  rawCode: string,
  afterSeq: number,
): Promise<RoomEnvelope[]> {
  const code = normalizeRoomCode(rawCode);
  const redis = getUpstashRedis();

  if (redis) {
    const rawItems = await redis.lrange<string | RoomEnvelope>(roomEventsKey(code), -80, -1);
    const out: RoomEnvelope[] = [];
    for (const item of rawItems) {
      const parsed: RoomEnvelope =
        typeof item === "string" ? (JSON.parse(item) as RoomEnvelope) : item;
      if (parsed.seq > afterSeq) {
        out.push(parsed);
      }
    }
    return out;
  }

  const arr = getLocalHub().events.get(code) ?? [];
  return arr.filter((e) => e.seq > afterSeq);
}

export function subscribeLocalRoomEvents(rawCode: string, listener: RoomListener): () => void {
  const code = normalizeRoomCode(rawCode);
  const hub = getLocalHub();
  let set = hub.listeners.get(code);
  if (!set) {
    set = new Set();
    hub.listeners.set(code, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
    if (set && set.size === 0) {
      hub.listeners.delete(code);
    }
  };
}

function randomMatchSeed(): number {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return arr[0] >>> 0;
}

export interface JoinOrCreateParams {
  clientId: string;
  displayName: string;
  platform: PlatformBadge;
  fighterId?: string;
  paletteIndex?: number;
  stageId?: string;
  isPublicQueue?: boolean;
  roomCode?: string;
  preferSpectator?: boolean;
}

export async function createRoom(params: JoinOrCreateParams): Promise<{
  room: RoomState;
  role: ParticipantRole;
}> {
  let code = generateRoomCode(6);
  for (let attempt = 0; attempt < 4; attempt++) {
    const existing = await getRoomState(code);
    if (!existing) break;
    code = generateRoomCode(6);
  }

  const now = Date.now();
  const participant: RoomParticipant = {
    clientId: params.clientId,
    displayName: params.displayName.slice(0, 18) || "PLAYER 1",
    role: "p1",
    platform: params.platform,
    fighterId: params.fighterId ?? "goku",
    paletteIndex: params.paletteIndex ?? 0,
    ready: false,
    joinedAtMs: now,
    lastSeenMs: now,
  };

  const room: RoomState = {
    roomCode: code,
    status: "staging",
    stageId: params.stageId ?? "shibuya_rooftop",
    seed: randomMatchSeed(),
    matchNumber: 1,
    isPublicQueue: Boolean(params.isPublicQueue),
    backendMode: isRedisConfigured() ? "upstash-redis" : "local-memory",
    createdAtMs: now,
    updatedAtMs: now,
    participants: [participant],
  };

  await saveRoomState(room);
  await publishRoomEvent(code, params.clientId, { type: "room_snapshot", room });

  return { room, role: "p1" };
}

export async function joinRoom(params: JoinOrCreateParams): Promise<{
  room: RoomState;
  role: ParticipantRole;
} | null> {
  const code = normalizeRoomCode(params.roomCode ?? "");
  const room = await getRoomState(code);
  if (!room) return null;

  const now = Date.now();
  // Prune stale participants disconnected for > 45s while staging
  if (room.status === "staging") {
    room.participants = room.participants.filter(
      (p) => p.clientId === params.clientId || now - p.lastSeenMs < 45_000,
    );
  }

  let existing = room.participants.find((p) => p.clientId === params.clientId);
  if (existing) {
    existing.lastSeenMs = now;
    existing.platform = params.platform;
    await saveRoomState(room);
    await publishRoomEvent(code, params.clientId, { type: "room_snapshot", room });
    return { room, role: existing.role };
  }

  const hasP1 = room.participants.some((p) => p.role === "p1");
  const hasP2 = room.participants.some((p) => p.role === "p2");

  let assignedRole: ParticipantRole = "spectator";
  if (!params.preferSpectator) {
    if (!hasP1) assignedRole = "p1";
    else if (!hasP2) assignedRole = "p2";
  }

  // Ensure mirror palette doesn't collide by default
  const p1 = room.participants.find((p) => p.role === "p1");
  const desiredFighter = params.fighterId ?? (assignedRole === "p2" ? "naruto" : "goku");
  let desiredPal = params.paletteIndex ?? 0;
  if (
    assignedRole === "p2" &&
    p1 &&
    p1.fighterId === desiredFighter &&
    p1.paletteIndex === desiredPal
  ) {
    desiredPal = (desiredPal + 1) % 6;
  }

  existing = {
    clientId: params.clientId,
    displayName:
      params.displayName.slice(0, 18) ||
      (assignedRole === "p1" ? "PLAYER 1" : assignedRole === "p2" ? "PLAYER 2" : "SPECTATOR"),
    role: assignedRole,
    platform: params.platform,
    fighterId: desiredFighter,
    paletteIndex: desiredPal,
    ready: false,
    joinedAtMs: now,
    lastSeenMs: now,
  };

  room.participants.push(existing);
  await saveRoomState(room);
  await publishRoomEvent(code, params.clientId, { type: "room_snapshot", room });

  return { room, role: assignedRole };
}

export async function quickMatchJoinOrCreate(params: JoinOrCreateParams): Promise<{
  room: RoomState;
  role: ParticipantRole;
}> {
  const redis = getUpstashRedis();
  const hub = getLocalHub();

  const waitingCode = redis ? await redis.get<string>(QUICKMATCH_KEY) : hub.waitingPublicRoomCode;

  if (waitingCode) {
    const candidate = await getRoomState(waitingCode);
    const now = Date.now();
    const p1Active = candidate?.participants.find(
      (p) => p.role === "p1" && now - p.lastSeenMs < 40_000,
    );
    const p2Taken = candidate?.participants.some((p) => p.role === "p2");

    if (
      candidate &&
      candidate.status === "staging" &&
      p1Active &&
      p1Active.clientId !== params.clientId &&
      !p2Taken
    ) {
      if (redis) await redis.del(QUICKMATCH_KEY);
      else hub.waitingPublicRoomCode = null;

      const joined = await joinRoom({ ...params, roomCode: waitingCode });
      if (joined) return joined;
    }
  }

  const created = await createRoom({ ...params, isPublicQueue: true });
  if (redis) {
    await redis.set(QUICKMATCH_KEY, created.room.roomCode, { ex: 60 });
  } else {
    hub.waitingPublicRoomCode = created.room.roomCode;
  }
  return created;
}

export async function applyClientRoomAction(
  rawCode: string,
  clientId: string,
  action: ClientRoomAction,
): Promise<RoomState | null> {
  const code = normalizeRoomCode(rawCode);

  // Fast-path pass-through packets (SDP, ICE, Relay Input, Spectator Frame) don't mutate RoomState!
  if (action.type === "webrtc_sdp") {
    await publishRoomEvent(
      code,
      clientId,
      { type: "webrtc_sdp", sdpType: action.sdpType, sdp: action.sdp },
      action.targetId,
    );
    return null;
  }
  if (action.type === "webrtc_ice") {
    await publishRoomEvent(
      code,
      clientId,
      { type: "webrtc_ice", candidate: action.candidate },
      action.targetId,
    );
    return null;
  }
  if (action.type === "relay_packet") {
    await publishRoomEvent(code, clientId, { type: "relay_packet", b64: action.b64 });
    return null;
  }
  if (action.type === "spectator_frame") {
    await publishRoomEvent(code, clientId, {
      type: "spectator_frame",
      frame: action.frame,
      p1Mask: action.p1Mask,
      p2Mask: action.p2Mask,
    });
    return null;
  }

  const room = await getRoomState(code);
  if (!room) return null;

  const participant = room.participants.find((p) => p.clientId === clientId);
  if (participant) {
    participant.lastSeenMs = Date.now();
  }

  if (action.type === "heartbeat") {
    await saveRoomState(room);
    return room;
  }

  if (action.type === "leave_room") {
    room.participants = room.participants.filter((p) => p.clientId !== clientId);
    if (room.status === "fighting" && participant && participant.role !== "spectator") {
      room.status = "staging";
      room.participants.forEach((p) => {
        p.ready = false;
      });
    }
    await saveRoomState(room);
    await publishRoomEvent(code, clientId, { type: "room_snapshot", room });
    return room;
  }

  if (action.type === "update_selection" && participant) {
    if (action.fighterId) participant.fighterId = action.fighterId;
    if (action.paletteIndex !== undefined) participant.paletteIndex = action.paletteIndex;
    if (action.platform) participant.platform = action.platform;
    if (action.stageId && participant.role === "p1") {
      room.stageId = action.stageId;
    }
    if (action.ready !== undefined && participant.role !== "spectator") {
      participant.ready = action.ready;
    }

    const p1 = room.participants.find((p) => p.role === "p1");
    const p2 = room.participants.find((p) => p.role === "p2");
    if (p1 && p2 && p1.ready && p2.ready && room.status === "staging") {
      // Auto-resolve identical mirror palette before starting!
      if (p1.fighterId === p2.fighterId && p1.paletteIndex === p2.paletteIndex) {
        p2.paletteIndex = (p2.paletteIndex + 1) % 6;
      }
      room.status = "fighting";
      room.seed = randomMatchSeed();
    }

    await saveRoomState(room);
    await publishRoomEvent(code, clientId, { type: "room_snapshot", room });
    return room;
  }

  if (action.type === "match_control") {
    if (action.action === "rematch") {
      room.status = "fighting";
      room.matchNumber++;
      room.seed = randomMatchSeed();
      await saveRoomState(room);
      await publishRoomEvent(code, clientId, { type: "room_snapshot", room });
    } else if (action.action === "return_staging") {
      room.status = "staging";
      room.participants.forEach((p) => {
        p.ready = false;
      });
      await saveRoomState(room);
      await publishRoomEvent(code, clientId, { type: "room_snapshot", room });
    }
    await publishRoomEvent(code, clientId, {
      type: "match_control",
      action: action.action,
    });
    return room;
  }

  return room;
}

export function resetLocalRoomHubForTests(): void {
  globalThis.__PIXEL_CLASH_HUB__ = undefined;
}
