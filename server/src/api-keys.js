import { createHash, randomBytes } from "node:crypto";

/** Makes keys recognisable, for people and for secret scanners. */
const PREFIX = "hvp_";

/** The key has 256 random bits, so a plain hash is enough to store it safely. */
export const hashApiKey = (key) => createHash("sha256").update(key).digest("base64url");

/** A new key. Only the hash and the hint are stored; the key itself is shown once. */
export function generateApiKey() {
  const key = PREFIX + randomBytes(32).toString("base64url");
  return { key, hash: hashApiKey(key), hint: `${key.slice(0, 8)}…` };
}
