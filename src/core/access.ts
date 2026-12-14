// Capability links for the two parties (opened from SMS) and short-lived signed media URLs.
import { appBaseUrl, secret } from "./util/config";
import { hmacSha256Hex, safeEqual } from "./util/crypto";

const sig = (msg: string) => hmacSha256Hex(secret("APP_SECRET"), msg).slice(0, 40);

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
