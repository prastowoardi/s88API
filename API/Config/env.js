import fs from "fs";
import dotenv from "dotenv";

/**
 * Environment Variable Validation & Shared Environment Definitions
 * Ensures all required env vars are present and valid
 */

export const DEFAULT_CALLBACK_URL = "https://webhook.supermen.workers.dev/webhook";

export const ENV_CONFIGS = {
  staging:             { file: ".env_staging",       label: "Seapay Staging"       },
  production:          { file: ".env_production",    label: "Seapay Production"    },
  singhapay_staging:   { file: ".env_singhaStag",    label: "Singhapay Staging"    },
  singhapay:           { file: ".env_singhapay",     label: "Singhapay Production" },
  apexpay_staging:     { file: ".apexpay_staging",   label: "Apexpay Staging"      },
  apexpay_production:  { file: ".apexpay_prod",      label: "Apexpay Production"   },
  PayBO_staging:       { file: ".paybo_staging",     label: "PayBO Staging"        },
  gempita_staging:     { file: ".staging_gempita",   label: "Gempita Staging",     actions: ["payboApiEx"] },
  staging_swftx:       { file: ".staging_swftx",     label: "Swftx Staging"        },
  PayBO_production:    { file: ".paybo_production",  label: "PayBO Production"     },
  PayBO_wandpay:       { file: ".paybo_wandpay",     label: "Wandpay"              },
  PayBO_swftx:         { file: ".paybo_swftx",       label: "Swftx"                },
  PayBO_rangoon:       { file: ".paybo_rangoon",     label: "Rangoon"              },
  PayBO_erfolgpay:     { file: ".paybo_erfolgpay",   label: "Erfolgpay"            },
  PayBO_commspay:      { file: ".paybo_commspay",    label: "Commspay"             },
  PayBO_paykassma:     { file: ".paybo_paykassma",   label: "Paykassma"            },
  PayBO_demo:          { file: ".paybo_demo",        label: "PayBO Demo"           },
  PayBO_next8:         { file: ".paybo_next8",       label: "Next8"                },
  PayBO_snappay:       { file: ".paybo_snappay",     label: "Gempita Production",  actions: ["payboApiEx"] },
  PayBO_mcpay:         { file: ".paybo_mcpay",       label: "MCPay"                },
  PayBO_myanpay:       { file: ".paybo_myanpay",     label: "Myanpay"              },
  PayBO_payu:          { file: ".paybo_payu",        label: "PayU"                 },
  PayBO_flexipay:      { file: ".paybo_flexipay",    label: "Flexipay"             },
  shadow:              { file: ".env_shadow",        label: "Shadow"               },
};

export const ENV_FILES = Object.fromEntries(
  Object.entries(ENV_CONFIGS).map(([key, cfg]) => [key, cfg.file])
);

export function loadEnvFile(envPath, environment) {
  // Bersihkan semua variabel lingkungan dari env sebelumnya agar tidak merembet antar environment
  for (const key of Object.keys(process.env)) {
    if (
      key.startsWith("BASE_URL") ||
      key.startsWith("MERCHANT_CODE") ||
      key.startsWith("SECRET_KEY") ||
      key.startsWith("MERCHANT_API_KEY") ||
      key.startsWith("DEPOSIT_METHOD") ||
      key.startsWith("PAYOUT_METHOD") ||
      key.startsWith("SECRET_TOKEN") ||
      key.startsWith("PMI_") ||
      key === "CURRENT_MERCHANT" ||
      key === "CURRENCY"
    ) {
      delete process.env[key];
    }
  }

  const vars = dotenv.parse(fs.readFileSync(envPath));
  for (const [k, v] of Object.entries(vars)) process.env[k] = v;
  process.env.NODE_ENV = environment;
}

export function injectMerchantVars(vars) {
  for (const [k, v] of Object.entries(vars)) process.env[k] = v;
}

const REQUIRED_VARS = {
  production: ["BASE_URL", "NODE_ENV"],
  staging: ["BASE_URL", "NODE_ENV"],
  development: ["NODE_ENV"],
};

const CURRENCY_VARS = ["MERCHANT_CODE", "MERCHANT_API_KEY"];

export function validateEnvironment(strict = false) {
  const nodeEnv = process.env.NODE_ENV || "development";
  const required = REQUIRED_VARS[nodeEnv] || REQUIRED_VARS.development;

  const missing = required.filter((key) => !process.env[key]);

  if (missing.length > 0) {
    const msg = `Missing required environment variables: ${missing.join(", ")}`;
    if (strict) {
      throw new Error(msg);
    } else {
      console.warn(`⚠️ [Config Warning] ${msg}`);
    }
  }

  // SECRET_TOKEN hanya untuk environment Gempita atau GPTPay (API-Ex)
  const isGempitaOrGptPay =
    nodeEnv === "gempita_staging" ||
    nodeEnv === "PayBO_snappay" ||
    process.env.IS_GEMPITA === "true" ||
    process.env.IS_GPTPAY === "true";

  if (isGempitaOrGptPay && !process.env.SECRET_TOKEN) {
    console.warn("⚠️ [Config Warning] SECRET_TOKEN diperlukan untuk environment Gempita / GPTPay.");
  }

  // Validate currency-specific variables if currency is set
  if (process.env.CURRENCY) {
    const currency = process.env.CURRENCY.toUpperCase();
    const currencyMissing = [];

    const hasMerchantCode = process.env[`MERCHANT_CODE_${currency}`] || process.env.MERCHANT_CODE;
    if (!hasMerchantCode) {
      currencyMissing.push(`MERCHANT_CODE_${currency}`);
    }

    if (!isGempitaOrGptPay) {
      const hasSecretKey = process.env[`SECRET_KEY_${currency}`] || process.env.SECRET_KEY;
      if (!hasSecretKey) {
        currencyMissing.push(`SECRET_KEY_${currency}`);
      }
    }

    if (currencyMissing.length > 0) {
      console.warn(`⚠️ [Config Warning] Missing currency-specific variables: ${currencyMissing.join(", ")}`);
    }
  }

  return true;
}

/**
 * Get environment configuration object
 */
export function getEnvConfig() {
  return {
    nodeEnv: process.env.NODE_ENV || "development",
    baseUrl: process.env.BASE_URL,
    currency: process.env.CURRENCY || "IDR",
    currentMerchant: process.env.CURRENT_MERCHANT,
    isProduction: process.env.NODE_ENV === "production",
    isStaging: process.env.NODE_ENV?.includes("staging"),
  };
}

/**
 * Safe env getter with fallback
 */
export function getEnvVar(key, defaultValue = null) {
  return process.env[key] ?? defaultValue;
}

export default {
  DEFAULT_CALLBACK_URL,
  ENV_CONFIGS,
  ENV_FILES,
  loadEnvFile,
  injectMerchantVars,
  validateEnvironment,
  getEnvConfig,
  getEnvVar,
};
