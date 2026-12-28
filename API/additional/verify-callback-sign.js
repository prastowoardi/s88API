import readline from "readline";
import logger from "../logger.js";
import { ask, askPassword } from "../helpers/cli.js";
import {
  generateSignature,
  verifySignatureDetail,
} from "../helpers/signatureHelper.js";

const REASON_MESSAGES = {
  ok: "Signature cocok.",
  invalid_raw_body: "Raw body tidak valid.",
  invalid_timestamp_format: "Header X-Timestamp kosong atau bukan Unix timestamp 10 digit (detik).",
  missing_signature: "Header X-Signature kosong.",
  missing_secret_key: "Secret key kosong.",
  signature_mismatch:
    "Signature tidak cocok. Cek raw body (exact), secret key (bukan API key), dan merchant/env.",
};

function printGuide(hasEnvSecretKey) {
  console.log("\nPanduan input (copy dari header & body webhook / log callback):");
  console.log("  1. X-Timestamp -> angka 10 digit (contoh: 1798433267)");
  console.log("  2. X-Signature -> 64 karakter hex lowercase");
  console.log("  3. Raw Body    -> paste JSON (1 baris / multi-baris), otomatis langsung dicek");
  if (!hasEnvSecretKey) {
    console.log("  4. Secret Key  -> plain text (BUKAN API key)\n");
  } else {
    console.log("");
  }
}

function isCompleteJson(text) {
  const trimmed = text.trim();
  const looksLikeContainer =
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"));
  if (!looksLikeContainer) return false;

  try {
    JSON.parse(trimmed);
    return true;
  } catch {
    return false;
  }
}

function readRawBody() {
  return new Promise((resolve) => {
    console.log("? 3. Raw Body [WAJIB] (paste JSON, otomatis langsung cek saat selesai):");
    const lines = [];
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });

    rl.on("SIGINT", () => {
      rl.close();
      process.exit(0);
    });

    rl.on("line", (line) => {
      if (line === "" && lines.length > 0) {
        rl.close();
        return;
      }
      if (line === "" && lines.length === 0) {
        return;
      }
      lines.push(line);
      if (isCompleteJson(lines.join("\n"))) {
        rl.close();
      }
    });

    rl.on("close", () => {
      resolve(lines.join("\n"));
    });
  });
}

function getEnvSecretKey() {
  const currency = process.env.CURRENCY?.trim().toUpperCase();
  if (!currency) return "";

  const exactKey = process.env[`SECRET_KEY_${currency}`] || process.env.SECRET_KEY || "";
  if (exactKey) return exactKey;

  return (
    Object.entries(process.env).find(([k, v]) => k.toUpperCase().startsWith(`SECRET_KEY_${currency}`) && v)?.[1] ||
    ""
  );
}

async function collectSecretKeys(envSecretKey) {
  let primaryKey = envSecretKey;

  if (primaryKey) {
    const currency = process.env.CURRENCY?.trim().toUpperCase() || "";
    const merchant = process.env.CURRENT_MERCHANT || "Default";
    logger.info(`   Secret Key dari .env: SECRET_KEY_${currency} (${merchant})`);
  } else {
    primaryKey = await askPassword("Masukkan Secret Key [WAJIB] (plain text, bukan API key): ");
  }

  if (primaryKey && primaryKey !== primaryKey.trim()) {
    logger.warn("⚠️ Secret Key mengandung spasi/newline di awal atau akhir!");
  }

  return primaryKey ? [primaryKey] : [];
}

function tryCompactJson(rawBody) {
  if (!rawBody.includes("\n")) return null;
  try {
    return JSON.stringify(JSON.parse(rawBody));
  } catch {
    return null;
  }
}

function findDiagnosticHints(rawBody, timestamp, signature, secretKeys) {
  const hints = [];
  const candidates = [];

  if (rawBody.includes("\n")) {
    candidates.push({ label: "versi dengan CRLF (\\r\\n)", body: rawBody.replace(/\n/g, "\r\n") });
  }

  candidates.push({ label: "versi dengan tambahan newline di akhir (\\n)", body: `${rawBody}\n` });

  for (const candidate of candidates) {
    const matched = secretKeys.some((key) => {
      try {
        return generateSignature(candidate.body, timestamp, key) === signature;
      } catch {
        return false;
      }
    });
    if (matched) {
      hints.push(
        `Cocok dengan ${candidate.label}. Pastikan gunakan raw body persis seperti dikirim server.`
      );
    }
  }

  return hints;
}

async function main() {
  const envSecretKey = getEnvSecretKey();
  logger.info("======== VERIFY CALLBACK SIGNATURE ========");
  printGuide(Boolean(envSecretKey));

  const timestamp = await ask("1. X-Timestamp [WAJIB] (10 digit Unix seconds):");
  const signature = await ask("2. X-Signature [WAJIB] (64 hex lowercase):");
  const rawBody = await readRawBody();

  const lineCount = rawBody ? rawBody.split("\n").length : 0;
  logger.info(`   Raw body terbaca: ${Buffer.byteLength(rawBody, "utf8")} byte (${lineCount} baris)`);

  const secretKeys = await collectSecretKeys(envSecretKey);

  let result = verifySignatureDetail(rawBody, timestamp, signature, secretKeys, {
    skipTimestampCheck: true,
  });
  let matchedCompact = false;
  let compactBody = null;

  if (!result.signatureValid) {
    compactBody = tryCompactJson(rawBody);
    if (compactBody) {
      const compactResult = verifySignatureDetail(compactBody, timestamp, signature, secretKeys, {
        skipTimestampCheck: true,
      });
      if (compactResult.signatureValid) {
        result = compactResult;
        matchedCompact = true;
      }
    }
  }

  console.log("\n------------------ HASIL ------------------");
  if (result.valid) {
    logger.info("Status         : VALID");
  } else {
    logger.error("Status         : INVALID");
  }

  const description =
    matchedCompact && result.valid
      ? "Signature cocok (via JSON compact 1 baris)."
      : result.valid
        ? "Signature cocok."
        : REASON_MESSAGES[result.reason] || result.reason;

  console.log(`Keterangan     : ${description}`);
  console.log(
    `Signature Check: ${
      result.signatureValid
        ? matchedCompact
          ? "OK (via JSON compact 1 baris)"
          : "OK"
        : "GAGAL"
    }`
  );

  if (/^\d{10}$/.test(timestamp) && secretKeys.length > 0) {
    const bodyUsed = matchedCompact && compactBody ? compactBody : rawBody;
    console.log(`Received       : ${signature || "(kosong)"}`);
    console.log(`Generated      : ${generateSignature(bodyUsed, timestamp, secretKeys[0])}`);
    console.log(
      `Compare        : ${
        result.signatureValid
          ? "SAMA (OK)"
          : "BEDA (ada yang salah: raw body / X-Timestamp / secret key / X-Signature)"
      }`
    );
  }

  if (matchedCompact) {
    console.log(
      "Catatan        : Body yang di-paste ter-format multi-baris oleh viewer. Di server asli tetap wajib pakai raw body mentah sebelum JSON.parse."
    );
  }

  if (!result.signatureValid && /^\d{10}$/.test(timestamp) && secretKeys.length > 0) {
    const hints = findDiagnosticHints(rawBody, timestamp, signature, secretKeys);
    hints.forEach((hint) => console.log(`💡 Hint        : ${hint}`));
  }
  console.log("-------------------------------------------\n");

  logger.info("======== VERIFY DONE ========\n");
  process.exit(0);
}

main().catch((err) => {
  logger.error(`❌ Fatal Error: ${err.message}`);
  process.exit(1);
});
