// Password hashing for operator accounts: scrypt with a per-password random salt and the cost
// parameters stored in the hash string, so parameters can be raised later without breaking old hashes.
//   format:  scrypt$<N>$<r>$<p>$<salt base64url>$<hash base64url>
import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";

const N = 32_768; // 2^15: ~32 MiB and ~80 ms per hash
const R = 8;
const P = 1;
const KEY_LEN = 64;
const SALT_LEN = 16;
const MAX_N = 1 << 20; // refuse absurd stored parameters (a corrupted row must not exhaust memory)
export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 200;

function derive(password: string, salt: Buffer, n: number, r: number, p: number, len: number): Promise<Buffer> {
  const opts: ScryptOptions = { N: n, r, p, maxmem: 256 * n * r + 1024 * 1024 };
  return new Promise((resolve, reject) => scrypt(password.normalize("NFKC"), salt, len, opts, (err, key) => (err ? reject(err) : resolve(key))));
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_LEN);
  const key = await derive(password, salt, N, R, P, KEY_LEN);
  return `scrypt$${N}$${R}$${P}$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

/** Constant-time check against a stored hash. Malformed or unknown formats simply do not match. */
export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  if (!stored) return false;
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [n, r, p] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
  if (![n, r, p].every(Number.isSafeInteger) || n < 2 || n > MAX_N || (n & (n - 1)) !== 0 || r < 1 || r > 32 || p < 1 || p > 16) return false;
  const salt = Buffer.from(parts[4]!, "base64url");
  const expected = Buffer.from(parts[5]!, "base64url");
  if (salt.length < 8 || expected.length < 16 || expected.length > 128) return false;
  try {
    const actual = await derive(password, salt, n, r, p, expected.length);
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

let dummy: Promise<string> | undefined;
/** Burns the same time as a real check so an unknown email is indistinguishable from a wrong password. */
export async function verifyDummyPassword(password: string): Promise<void> {
  dummy ??= hashPassword("dummy-password-for-timing-equalisation");
  await verifyPassword(password, await dummy);
}

const COMMON = new Set([
  "password", "password1", "password12", "password123", "password1234", "passw0rd1234", "qwertyuiop", "qwertyuiop12", "qwerty123456", "1234567890", "123456789012",
  "letmein12345", "iloveyou1234", "welcome12345", "admin1234567", "administrator", "changeme1234", "kautions1234", "kautionsadmin", "abcdefghijkl", "123456abcdef",
]);

/** Returns a human-readable reason when the password is unacceptable, otherwise null. */
export function validatePasswordStrength(password: string, context: { email?: string; fullName?: string } = {}): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password.length > MAX_PASSWORD_LENGTH) return `Use at most ${MAX_PASSWORD_LENGTH} characters.`;
  if (password.trim() !== password) return "Remove spaces from the start and end of the password.";
  const lower = password.toLowerCase();
  if (COMMON.has(lower) || /^(password|kautions|qwerty|letmein|welcome|admin)[\d!@#$%^&*._-]*$/.test(lower)) return "That password is too common.";
  if (new Set(lower).size < 5) return "Use a password with more variety.";
  const local = context.email?.split("@")[0]?.toLowerCase();
  if (local && local.length >= 4 && lower.includes(local)) return "The password must not contain your email name.";
  for (const part of (context.fullName ?? "").toLowerCase().split(/\s+/)) {
    if (part.length >= 4 && lower.includes(part)) return "The password must not contain your name.";
  }
  const run = (s: string) => /(.)\1{5,}/.test(s) || /(0123|1234|2345|3456|4567|5678|6789|abcd|bcde|cdef|qwer|wert|erty)/.test(s);
  if (run(lower) && new Set(lower).size < 8) return "Avoid repeated characters and simple sequences.";
  return null;
}
