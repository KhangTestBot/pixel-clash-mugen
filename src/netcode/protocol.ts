export type ParticipantRole = "p1" | "p2" | "spectator";
export type PlatformBadge = "PC" | "PAD" | "MOBILE";

export interface RoomParticipant {
  clientId: string;
  displayName: string;
  role: ParticipantRole;
  platform: PlatformBadge;
  fighterId: string;
  paletteIndex: number;
  ready: boolean;
  joinedAtMs: number;
  lastSeenMs: number;
}

export interface RoomState {
  roomCode: string;
  status: "staging" | "fighting";
  stageId: string;
  seed: number;
  matchNumber: number;
  isPublicQueue: boolean;
  /** Whether this room appears in the Live Rooms Browser */
  isPublic?: boolean;
  backendMode: "upstash-redis" | "local-memory";
  createdAtMs: number;
  updatedAtMs: number;
  participants: RoomParticipant[];
}

export interface RoomListingItem {
  roomCode: string;
  hostName: string;
  hostPlatform: PlatformBadge;
  hostFighterId: string;
  stageId: string;
  status: "staging" | "fighting";
  playerCount: number;
  spectatorCount: number;
  isPublic: boolean;
  updatedAtMs: number;
}

export type RoomEventPayload =
  | { type: "room_snapshot"; room: RoomState }
  | { type: "webrtc_sdp"; sdpType: "offer" | "answer"; sdp: string }
  | { type: "webrtc_ice"; candidate: RTCIceCandidateInit }
  | { type: "peer_ready"; seed: number }
  | { type: "relay_packet"; b64: string }
  | { type: "spectator_frame"; frame: number; p1Mask: number; p2Mask: number }
  | {
      type: "match_control";
      action:
        "rematch" | "return_staging" | "presence_away" | "presence_back" | "peer_disconnected";
    };

export interface RoomEnvelope {
  seq: number;
  timestampMs: number;
  senderId: string;
  targetId?: string;
  payload: RoomEventPayload;
}

export type ClientRoomAction =
  | {
      type: "update_selection";
      fighterId?: string;
      paletteIndex?: number;
      stageId?: string;
      ready?: boolean;
      platform?: PlatformBadge;
    }
  | { type: "webrtc_sdp"; targetId?: string; sdpType: "offer" | "answer"; sdp: string }
  | { type: "webrtc_ice"; targetId?: string; candidate: RTCIceCandidateInit }
  | { type: "peer_ready"; targetId?: string; seed: number }
  | { type: "relay_packet"; b64: string }
  | { type: "spectator_frame"; frame: number; p1Mask: number; p2Mask: number }
  | {
      type: "match_control";
      action:
        "rematch" | "return_staging" | "presence_away" | "presence_back" | "peer_disconnected";
    }
  | { type: "heartbeat" }
  | { type: "leave_room" };

const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function generateRoomCode(length: number = 6): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
  }
  return out;
}

export function normalizeRoomCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 8);
}
