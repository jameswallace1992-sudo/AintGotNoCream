import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

export const sessionSeconds = 60 * 60 * 24 * 30;
export const newCode = () => randomBytes(5).toString("hex").toUpperCase();
export const newPassword = () => randomBytes(15).toString("base64url");
export const cookieName = (code: string) => `meal_${code}`;

export function hashPassword(password: string, salt = randomBytes(16).toString("hex")) {
  return `${salt}:${scryptSync(password, salt, 64, { N: 32768, maxmem: 64 * 1024 * 1024 }).toString("hex")}`;
}

export function safeEqual(a: string, b: string) {
  const first = Buffer.from(a);
  const second = Buffer.from(b);
  return first.length === second.length && timingSafeEqual(first, second);
}

export function checkPassword(password: string, encoded?: string) {
  const hash = encoded ?? "00000000000000000000000000000000:" + "0".repeat(128);
  const result = safeEqual(hashPassword(password, hash.split(":")[0]), hash);
  return Boolean(encoded) && result;
}

export function sessionToken(code: string, passwordHash: string, secret: string, now = Date.now()) {
  const until = Math.floor(now / 1000) + sessionSeconds;
  const signature = createHmac("sha256", secret).update(`${code}:${until}:${passwordHash}`).digest("base64url");
  return `${until}.${signature}`;
}

export function validSession(token: string, code: string, passwordHash: string, secret: string, now = Date.now()) {
  const [until, signature] = token.split(".");
  if (!signature || !/^\d{1,12}$/.test(until) || Number(until) <= Math.floor(now / 1000)) return false;
  const expected = createHmac("sha256", secret).update(`${code}:${until}:${passwordHash}`).digest("base64url");
  return safeEqual(signature, expected);
}
