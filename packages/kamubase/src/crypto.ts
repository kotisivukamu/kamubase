// Web Crypto only, which Node 26 and browsers both have, so app code that
// uses these runs unchanged in either.

const encoder = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function bytesOf(data: string | Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  return typeof data === "string" ? encoder.encode(data) : data;
}

/** `bytes` random bytes from the system CSPRNG, as base64url (default) or lowercase hex. */
export function randomToken(bytes = 24, encoding: "base64url" | "hex" = "base64url"): string {
  const buf = crypto.getRandomValues(new Uint8Array(bytes));
  return encoding === "hex" ? toHex(buf) : toBase64Url(buf);
}

/** Lowercase hex SHA-256 of the UTF-8 text or the bytes. */
export async function sha256Hex(data: string | Uint8Array<ArrayBuffer>): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytesOf(data))));
}

/**
 * Whether `signature` is the lowercase hex HMAC-SHA256 of `data` under
 * `secret`, the way webhook senders such as kamucommerce sign a raw body.
 * `subtle.verify` compares in constant time.
 */
export async function verifyHmacSha256Hex(
  secret: string,
  data: string | Uint8Array<ArrayBuffer>,
  signature: string | undefined,
): Promise<boolean> {
  // Only the exact form a sender produces; uppercase or short hex never matches.
  if (typeof signature !== "string" || !/^[0-9a-f]{64}$/.test(signature)) return false;
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "verify",
  ]);
  return crypto.subtle.verify("HMAC", key, fromHex(signature), bytesOf(data));
}

/** SHA-256 as unpadded base64url: how the agent tokens (oauth-provider's "hashed") are kept. */
export async function sha256Base64Url(data: string): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", bytesOf(data))));
}
