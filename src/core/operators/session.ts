// Signed operator session cookie. Edge-safe: uses only Web Crypto, so the same code verifies the
// cookie in middleware (Edge runtime) and in server components/actions (Node).
//   cookie value = base64url(JSON payload) "." base64url(HMAC-SHA256(key, base64url(JSON payload)))
// The key is derived from APP_SECRET with a purpose label, so it is not the raw secret and cannot be
// confused with other HMACs made from APP_SECRET (party links, demo links).
import { secret } from "../util/config";

export const SESSION_TTL_SECONDS = 12 * 60 * 60;
const enc = new TextEncoder();

export type SessionPayload = {
  /** user id */
  uid: string;
  role: string;
  /** expiry, epoch seconds */
  exp: number;
  /** password_set_at (epoch ms) when issued: changing the password signs every session out */
  pw: number;
};

export const sessionCookieName = (): string => (process.env.NODE_ENV === "production" ? "__Host-kautions_ops" : "kautions_ops");

export function sessionCookieOptions(maxAgeSeconds = SESSION_TTL_SECONDS) {
  return { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/", maxAge: maxAgeSeconds };
}

const b64url = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function fromB64url(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  try {
    const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "="));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

async function signingKey(appSecret: string, usage: KeyUsage): Promise<CryptoKey> {
  const master = await crypto.subtle.importKey("raw", enc.encode(appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const derived = await crypto.subtle.sign("HMAC", master, enc.encode("kautions/ops-session/v1"));
  return crypto.subtle.importKey("raw", derived, { name: "HMAC", hash: "SHA-256" }, false, [usage]);
}

export async function createSessionToken(p: Omit<SessionPayload, "exp">, nowMs = Date.now(), appSecret = secret("APP_SECRET")): Promise<string> {
  const payload: SessionPayload = { ...p, exp: Math.floor(nowMs / 1000) + SESSION_TTL_SECONDS };
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign("HMAC", await signingKey(appSecret, "sign"), enc.encode(body));
  return `${body}.${b64url(new Uint8Array(sig))}`;
}

/** Returns the payload only if the signature is valid and the session has not expired. */
export async function verifySessionToken(token: string | undefined | null, nowMs = Date.now(), appSecret?: string): Promise<SessionPayload | null> {
  if (!token || token.length > 2048) return null;
  const dot = token.indexOf(".");
  if (dot < 1 || token.indexOf(".", dot + 1) !== -1) return null;
  const body = token.slice(0, dot);
  const sig = fromB64url(token.slice(dot + 1));
  const raw = fromB64url(body);
  if (!sig || !raw) return null;
  try {
    const key = await signingKey(appSecret ?? secret("APP_SECRET"), "verify");
    if (!(await crypto.subtle.verify("HMAC", key, sig as BufferSource, enc.encode(body)))) return null; // constant-time
    const p = JSON.parse(new TextDecoder().decode(raw)) as Partial<SessionPayload>;
    if (typeof p.uid !== "string" || typeof p.role !== "string" || typeof p.exp !== "number" || typeof p.pw !== "number") return null;
    if (p.exp * 1000 <= nowMs) return null;
    return p as SessionPayload;
  } catch {
    return null;
  }
}
