import crypto from "crypto";

export const DEFAULT_MAX_AGE_SECONDS = 300;
const TIMESTAMP_REGEX = /^\d{10}$/;

function normalizeSecretKeys(secretKeys) {
  const list = Array.isArray(secretKeys) ? secretKeys : [secretKeys];
  return list.filter((key) => typeof key === "string" && key.length > 0);
}

function toRawBuffer(rawBody) {
  if (Buffer.isBuffer(rawBody)) return rawBody;
  if (rawBody instanceof Uint8Array) return Buffer.from(rawBody);
  if (typeof rawBody === "string") return Buffer.from(rawBody, "utf8");
  return null;
}

/**
 * Ambil nilai header secara case-insensitive dari plain object, Fetch Headers, atau Node HTTP headers.
 */
export function getHeaderCaseInsensitive(headers, name) {
  if (!headers || !name) return "";
  const target = name.toLowerCase();

  if (typeof headers.get === "function") {
    const val = headers.get(name) ?? headers.get(target);
    return typeof val === "string" ? val : "";
  }

  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) {
      if (Array.isArray(value)) return value[0] ?? "";
      return typeof value === "string" ? value : "";
    }
  }

  return "";
}

/**
 * Generate HMAC-SHA256 signature (64 karakter hex lowercase).
 * Formula: HMAC-SHA256(`${X-Timestamp}.${rawBody}`, secretKey)
 * secretKey digunakan plain text apa adanya (tanpa URL-decode, hex/base64 decode, atau hash).
 */
export function generateSignature(rawBody, timestamp, secretKey) {
  const bodyBuf = toRawBuffer(rawBody);
  if (!bodyBuf) {
    throw new TypeError("rawBody harus berupa Buffer, Uint8Array, atau string.");
  }
  if (typeof timestamp !== "string" || !TIMESTAMP_REGEX.test(timestamp)) {
    throw new TypeError("timestamp harus berupa string Unix seconds 10 digit.");
  }
  if (typeof secretKey !== "string" || secretKey.length === 0) {
    throw new TypeError("secretKey wajib berupa string tidak kosong.");
  }

  return crypto
    .createHmac("sha256", secretKey)
    .update(`${timestamp}.`, "utf8")
    .update(bodyBuf)
    .digest("hex");
}

/**
 * Verifikasi detail signature dan timestamp callback/status reply v1.0.
 */
export function verifySignatureDetail(
  rawBody,
  timestamp,
  signature,
  secretKeys,
  {
    maxAgeSeconds = DEFAULT_MAX_AGE_SECONDS,
    skipTimestampCheck = false,
    nowSeconds = Date.now() / 1000,
  } = {}
) {
  const bodyBuf = toRawBuffer(rawBody);
  if (!bodyBuf) {
    return {
      valid: false,
      reason: "invalid_raw_body",
      timestampValid: false,
      signatureValid: false,
      ageSeconds: null,
      matchedKeyIndex: -1,
    };
  }

  if (typeof timestamp !== "string" || !TIMESTAMP_REGEX.test(timestamp)) {
    return {
      valid: false,
      reason: "invalid_timestamp_format",
      timestampValid: false,
      signatureValid: false,
      ageSeconds: null,
      matchedKeyIndex: -1,
    };
  }

  const ageSeconds = Math.abs(nowSeconds - Number(timestamp));
  const timestampValid = skipTimestampCheck ? true : ageSeconds <= maxAgeSeconds;

  if (typeof signature !== "string" || signature.length === 0) {
    return {
      valid: false,
      reason: timestampValid ? "missing_signature" : "timestamp_out_of_range",
      timestampValid,
      signatureValid: false,
      ageSeconds,
      matchedKeyIndex: -1,
    };
  }

  const keys = normalizeSecretKeys(secretKeys);
  if (keys.length === 0) {
    return {
      valid: false,
      reason: "missing_secret_key",
      timestampValid,
      signatureValid: false,
      ageSeconds,
      matchedKeyIndex: -1,
    };
  }

  const received = Buffer.from(signature, "utf8");
  let matchedKeyIndex = -1;

  for (let i = 0; i < keys.length; i++) {
    const expectedHex = generateSignature(bodyBuf, timestamp, keys[i]);
    const expected = Buffer.from(expectedHex, "utf8");
    if (expected.length === received.length && crypto.timingSafeEqual(expected, received)) {
      matchedKeyIndex = i;
      break;
    }
  }

  const signatureValid = matchedKeyIndex !== -1;

  if (!timestampValid) {
    return {
      valid: false,
      reason: "timestamp_out_of_range",
      timestampValid: false,
      signatureValid,
      ageSeconds,
      matchedKeyIndex,
    };
  }

  if (!signatureValid) {
    return {
      valid: false,
      reason: "signature_mismatch",
      timestampValid: true,
      signatureValid: false,
      ageSeconds,
      matchedKeyIndex: -1,
    };
  }

  return {
    valid: true,
    reason: "ok",
    timestampValid: true,
    signatureValid: true,
    ageSeconds,
    matchedKeyIndex,
  };
}

/**
 * Verifikasi callback atau status reply sesuai Signature Guide v1.0.
 *
 * @param {Buffer|Uint8Array|string} rawBody - Raw body persis seperti diterima (sebelum JSON.parse).
 * @param {string} timestamp - Nilai header X-Timestamp (Unix seconds, 10 digit).
 * @param {string} signature - Nilai header X-Signature (64 hex lowercase).
 * @param {string|string[]} secretKeys - Secret key (atau array [newKey, oldKey] saat rotasi).
 * @param {Object} [options]
 * @param {number} [options.maxAgeSeconds=300] - Batas selisih waktu maksimal (default 5 menit).
 * @param {boolean} [options.skipTimestampCheck=false] - Lewati cek selisih waktu (untuk test vector/debug).
 * @param {number} [options.nowSeconds] - Override waktu server (detik Unix) untuk unit test.
 * @returns {boolean}
 */
export function verifySignature(rawBody, timestamp, signature, secretKeys, options = {}) {
  return verifySignatureDetail(rawBody, timestamp, signature, secretKeys, options).valid;
}
