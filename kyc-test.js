import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import logger from "./API/logger.js";
import { ask, select } from "./API/helpers/cli.js";
import {
  ENV_CONFIGS,
  loadEnvFile,
  injectMerchantVars,
} from "./API/Config/env.js";
import {
  getCurrenciesFromEnvFile,
  parseMerchantsFromEnv,
} from "./API/helpers/currencyHelper.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const TARGET_CURRENCY = "JPY";

function getJpyEnvironments() {
  return Object.entries(ENV_CONFIGS)
    .map(([key, cfg]) => {
      const envPath = path.join(__dirname, cfg.file);
      if (!fs.existsSync(envPath)) return null;
      const currencies = getCurrenciesFromEnvFile(envPath);
      if (!currencies.includes(TARGET_CURRENCY)) return null;
      const merchants = parseMerchantsFromEnv(envPath, TARGET_CURRENCY);
      if (Object.keys(merchants).length === 0) return null;
      return { key, label: cfg.label, file: cfg.file, envPath, merchants };
    })
    .filter(Boolean);
}

async function resolveJpyContext() {
  const jpyEnvs = getJpyEnvironments();
  if (jpyEnvs.length === 0) {
    throw new Error("Tidak ada file environment yang memiliki konfigurasi currency JPY.");
  }

  let selectedEnv = null;
  if (process.env.NODE_ENV) {
    selectedEnv = jpyEnvs.find((env) => env.key === process.env.NODE_ENV) || null;
  }

  if (!selectedEnv) {
    const envKey = await select(
      "Pilih Environment (khusus JPY):",
      jpyEnvs.map((env, idx) => ({
        name: `${idx + 1}. ${env.label} (${env.file})`,
        value: env.key,
      }))
    );
    selectedEnv = jpyEnvs.find((env) => env.key === envKey);
  }

  loadEnvFile(selectedEnv.envPath, selectedEnv.key);

  const merchantNames = Object.keys(selectedEnv.merchants);
  let selectedMerchant = process.env.CURRENT_MERCHANT;
  if (!selectedMerchant || !selectedEnv.merchants[selectedMerchant]) {
    selectedMerchant =
      merchantNames.length === 1
        ? merchantNames[0]
        : await select(
            `Pilih Merchant JPY (${selectedEnv.label}):`,
            merchantNames.map((name, idx) => ({
              name: `${idx + 1}. ${name}`,
              value: name,
            }))
          );
  }

  injectMerchantVars(selectedEnv.merchants[selectedMerchant]);
  process.env.CURRENCY = TARGET_CURRENCY;
  process.env.CURRENT_MERCHANT = selectedMerchant;

  return {
    envLabel: selectedEnv.label,
    merchantName: selectedMerchant,
  };
}

async function manualKYC() {
  console.clear();
  logger.info("========================================");
  logger.info("   🇯🇵 MANUAL KYC JPY DEBUGGER TOOL    ");
  logger.info("========================================");

  const { envLabel, merchantName } = await resolveJpyContext();

  // Import dinamis setelah environment & merchant JPY dimuat ke process.env
  const { getCurrencyConfig } = await import("./API/helpers/depositConfigMap.js");
  const { registerCustomerJPY, pollKYCStatus } = await import("./API/helpers/utils.js");

  const config = getCurrencyConfig(TARGET_CURRENCY);

  logger.info(`Environment   : ${envLabel}`);
  logger.info(`Merchant      : ${merchantName}`);
  logger.info(`Merchant Code : ${config.merchantCode}`);
  logger.info(`Base URL      : ${config.BASE_URL}`);

  const choice = await select("Pilih Menu:", [
    { name: "1. Register New Customer", value: "1" },
    { name: "2. Poll Existing Status", value: "2" },
    { name: "3. Full Flow (Register + Poll)", value: "3" },
  ]);

  const userID = (await ask("Masukkan User ID:", "TEST_USER")) || "TEST_USER";

  try {
    if (choice === "1" || choice === "3") {
      logger.info(`🚀 [STEP 1] Registering User: ${userID}...`);
      await registerCustomerJPY(config, userID);
    }

    if (choice === "2" || choice === "3") {
      console.log("\n----------------------------------------");
      logger.info(`🔍 [STEP 2] Polling status for: ${userID}...`);

      let attempts = 0;
      const maxAttempts = 5;
      let isApproved = false;

      while (attempts < maxAttempts) {
        attempts++;
        const pollRes = await pollKYCStatus(userID, config);

        const resData = pollRes?.data;
        const status = Array.isArray(resData) ? resData[0]?.status : resData?.status;
        logger.info(`Raw Response:\n${JSON.stringify(pollRes, null, 2)}`);

        if (status?.toUpperCase() === "APPROVED") {
          logger.info("🎉 SUCCESS: KYC has been APPROVED!");
          isApproved = true;
          break;
        } else if (status?.toUpperCase() === "REJECTED") {
          logger.error("🚫 REJECTED: KYC was turned down by server.");
          break;
        }

        if (attempts < maxAttempts) {
          logger.info("Waiting 5 seconds for next check...");
          await new Promise((r) => setTimeout(r, 5000));
        }
      }

      if (!isApproved && attempts >= maxAttempts) {
        logger.warn("⚠️  Polling finished without Approval (Still Pending).");
      }
    }
  } catch (err) {
    logger.error(`‼️  CRITICAL ERROR: ${err.message}`);
  }

  logger.info("================ DONE =================\n");
  process.exit(0);
}

manualKYC().catch((err) => {
  logger.error(`‼️  CRITICAL ERROR: ${err.message}`);
  process.exit(1);
});
