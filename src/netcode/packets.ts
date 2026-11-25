import type { PlayerSlot } from "@/engine/types";
import type { PlatformBadge } from "./protocol";

export const PACKET_MAGIC_INPUT = 0xa1;
export const PACKET_MAGIC_PING = 0xa2;
export const PACKET_MAGIC_PONG = 0xa3;
export const PACKET_MAGIC_CHECKSUM = 0xa4;

/** Current frame + 8 redundant historical frames = 9 uint16 masks (heals up to 8 consecutive dropped packets!) */
export const MAX_REDUNDANT_FRAMES = 9;

export interface InputPacketData {
  readonly kind: "input";
  readonly slot: PlayerSlot;
  readonly platform: PlatformBadge;
  readonly latestFrame: number;
  readonly peerAckFrame: number;
  /** Ordered newest-to-oldest: masks[0] is for latestFrame, masks[k] is for latestFrame - k */
  readonly masks: readonly number[];
}

export interface PingPongPacketData {
  readonly kind: "ping" | "pong";
  readonly slot: PlayerSlot;
  readonly timestampLow32: number;
}

export interface ChecksumPacketData {
  readonly kind: "checksum";
  readonly slot: PlayerSlot;
  readonly frame: number;
  readonly checksum: number;
}

export type DecodedNetPacket = InputPacketData | PingPongPacketData | ChecksumPacketData;

function platformToCode(p: PlatformBadge): number {
  if (p === "PAD") return 1;
  if (p === "MOBILE") return 2;
  return 0;
}

function codeToPlatform(c: number): PlatformBadge {
  if (c === 1) return "PAD";
  if (c === 2) return "MOBILE";
  return "PC";
}

export function encodeInputPacket(data: Omit<InputPacketData, "kind">): Uint8Array {
  const count = Math.min(MAX_REDUNDANT_FRAMES, data.masks.length);
  const buf = new ArrayBuffer(10 + count * 2);
  const view = new DataView(buf);

  view.setUint8(0, PACKET_MAGIC_INPUT);
  const headerByte =
    (data.slot & 1) | ((platformToCode(data.platform) & 3) << 1) | ((count & 0x0f) << 3);
  view.setUint8(1, headerByte);
  view.setUint32(2, data.latestFrame >>> 0, true);
  view.setUint32(6, data.peerAckFrame >>> 0, true);

  for (let i = 0; i < count; i++) {
    view.setUint16(10 + i * 2, data.masks[i] & 0xffff, true);
  }
  return new Uint8Array(buf);
}

export function encodePingPongPacket(
  kind: "ping" | "pong",
  slot: PlayerSlot,
  timestampLow32: number,
): Uint8Array {
  const buf = new ArrayBuffer(6);
  const view = new DataView(buf);
  view.setUint8(0, kind === "ping" ? PACKET_MAGIC_PING : PACKET_MAGIC_PONG);
  view.setUint8(1, slot & 1);
  view.setUint32(2, timestampLow32 >>> 0, true);
  return new Uint8Array(buf);
}

export function encodeChecksumPacket(
  slot: PlayerSlot,
  frame: number,
  checksum: number,
): Uint8Array {
  const buf = new ArrayBuffer(10);
  const view = new DataView(buf);
  view.setUint8(0, PACKET_MAGIC_CHECKSUM);
  view.setUint8(1, slot & 1);
  view.setUint32(2, frame >>> 0, true);
  view.setUint32(6, checksum >>> 0, true);
  return new Uint8Array(buf);
}

export function decodeNetPacket(bytes: Uint8Array): DecodedNetPacket | null {
  if (bytes.byteLength < 6) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint8(0);

  if (magic === PACKET_MAGIC_INPUT) {
    if (bytes.byteLength < 10) return null;
    const hdr = view.getUint8(1);
    const slot: PlayerSlot = (hdr & 1) === 0 ? 0 : 1;
    const platform = codeToPlatform((hdr >>> 1) & 3);
    const count = Math.min(MAX_REDUNDANT_FRAMES, (hdr >>> 3) & 0x0f);
    if (bytes.byteLength < 10 + count * 2) return null;

    const latestFrame = view.getUint32(2, true);
    const peerAckFrame = view.getUint32(6, true);
    const masks: number[] = [];
    for (let i = 0; i < count; i++) {
      masks.push(view.getUint16(10 + i * 2, true));
    }
    return { kind: "input", slot, platform, latestFrame, peerAckFrame, masks };
  }

  if (magic === PACKET_MAGIC_PING || magic === PACKET_MAGIC_PONG) {
    const slot: PlayerSlot = (view.getUint8(1) & 1) === 0 ? 0 : 1;
    const timestampLow32 = view.getUint32(2, true);
    return {
      kind: magic === PACKET_MAGIC_PING ? "ping" : "pong",
      slot,
      timestampLow32,
    };
  }

  if (magic === PACKET_MAGIC_CHECKSUM) {
    if (bytes.byteLength < 10) return null;
    const slot: PlayerSlot = (view.getUint8(1) & 1) === 0 ? 0 : 1;
    const frame = view.getUint32(2, true);
    const checksum = view.getUint32(6, true);
    return { kind: "checksum", slot, frame, checksum };
  }

  return null;
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    const buf = Buffer.from(b64, "base64");
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}
