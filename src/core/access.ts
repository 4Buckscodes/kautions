// Capability links for the two parties (opened from SMS) and short-lived signed media URLs.
import { appBaseUrl, secret } from "./util/config";
import { hmacSha256Hex, safeEqual } from "./util/crypto";

const sig = (msg: string) => hmacSha256Hex(secret("APP_SECRET"), msg).slice(0, 40);

// Excludes 0/O/1/I and L, which is easily confused with 1 in small SMS type.
export const LINK_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/** Six deterministic, unambiguous characters, grouped for people (the separator is not part of the alphabet). */
export function linkCode(escrowId: string, userId: string): string {
  let n = BigInt(`0x${hmacSha256Hex(secret("APP_SECRET"), `linkcode:${escrowId}:${userId}`)}`);
  const base = BigInt(LINK_CODE_ALPHABET.length);
  let raw = "";
  for (let i = 0; i < 6; i++) {
    raw = LINK_CODE_ALPHABET[Number(n % base)]! + raw;
    n /= base;
  }
  return `${raw.slice(0, 3)}·${raw.slice(3)}`;
}

export function partyToken(escrowId: string, userId: string): string {
  return `${userId}.${sig(`party:${escrowId}:${userId}`)}`;
}

/** Returns the user id the token was issued to, or null. Caller still checks the user is a party. */
export function verifyPartyToken(escrowId: string, token: string | null | undefined): string | null {
  if (!token) return null;
  const dot = token.indexOf(".");
  if (dot < 1) return null;
  const userId = token.slice(0, dot);
  return safeEqual(token.slice(dot + 1), sig(`party:${escrowId}:${userId}`)) ? userId : null;
}

export function partyLink(escrowId: string, userId: string, path = "", origin?: string): string {
  return `${appBaseUrl(origin)}/e/${escrowId}${path}?t=${encodeURIComponent(partyToken(escrowId, userId))}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const compactSignature = (escrowId: string) => Buffer.from(hmacSha256Hex(secret("APP_SECRET"), `smsclaim:${escrowId}:payer`), "hex").subarray(0, 16).toString("base64url");

/** Compact payer-only claim capability: 22 UUID + 22 signature characters (128 bits), no stored state. */
export function smsClaimLink(escrowId: string, origin?: string): string {
  if (!UUID.test(escrowId)) throw new Error("Invalid escrow id");
  const id = Buffer.from(escrowId.replace(/-/g, ""), "hex").toString("base64url");
  return `${appBaseUrl(origin)}/s/${id}${compactSignature(escrowId)}`;
}

export function verifySmsClaimToken(token: string): string | null {
  if (!/^[A-Za-z0-9_-]{44}$/.test(token)) return null;
  const bytes = Buffer.from(token.slice(0, 22), "base64url");
  if (bytes.length !== 16 || bytes.toString("base64url") !== token.slice(0, 22)) return null;
  const hex = bytes.toString("hex");
  const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  return safeEqual(token.slice(22), compactSignature(id)) ? id : null;
}

/** Relative, expiring URL for one evidence object (the "pre-signed GET"). */
export function signedMediaPath(evidenceId: string, ttlSeconds = 15 * 60): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  return `/media/${evidenceId}?exp=${exp}&sig=${sig(`media:${evidenceId}:${exp}`)}`;
}

export function verifyMediaSignature(evidenceId: string, exp: string | null, signature: string | null): boolean {
  if (!exp || !signature || !/^\d+$/.test(exp)) return false;
  if (Number(exp) < Date.now() / 1000) return false;
  return safeEqual(signature, sig(`media:${evidenceId}:${exp}`));
}

/** Capability for one visitor's demo escrow (hub + mediator view). */
export const demoToken = (escrowId: string): string => sig(`demo:${escrowId}`);

export function verifyDemoToken(escrowId: string, token: string | null | undefined): boolean {
  return !!token && safeEqual(token, demoToken(escrowId));
}
