import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import axios from "axios";
import logger from "../API/logger.js";
import { getTransactionList } from "../API/helpers/s88Helper.js";
import { encryptDecrypt } from "../API/helpers/utils.js";

describe("getTransactionList transaction_type parameter", () => {
  const originalAdapter = axios.defaults.adapter;
  const mockConfig = {
    merchantCode: "MERC_TEST",
    merchantAPI: "TEST_API_KEY_12345",
    secretKey: "TEST_SECRET_KEY_67890",
    BASE_URL: "https://example.test",
  };

  afterEach(() => {
    axios.defaults.adapter = originalAdapter;
  });

  it("defaults transaction_type to 'all' when omitted or blank", async () => {
    const capturedPayloads = [];
    axios.defaults.adapter = async (reqConfig) => {
      const body = typeof reqConfig.data === "string" ? JSON.parse(reqConfig.data) : reqConfig.data;
      capturedPayloads.push(
        encryptDecrypt("decrypt", body.key, mockConfig.merchantAPI, mockConfig.secretKey, true)
      );
      return {
        status: 200,
        statusText: "OK",
        data: { success: true, data: [] },
        headers: {},
        config: reqConfig,
      };
    };

    const resDefault = await getTransactionList({
      startDate: "12/17/2026 00:00",
      endDate: "12/17/2026 23:59",
      currency: "INR",
      config: mockConfig,
    });

    assert.equal(resDefault.status, 200);
    assert.equal(capturedPayloads[0].transaction_type, "all");
    assert.match(resDefault.curl, /^curl --location 'https:\/\/example\.test\/api\/v1\/transaction\/MERC_TEST\?key=/);

    const resBlank = await getTransactionList({
      startDate: "12/17/2026 00:00",
      endDate: "12/17/2026 23:59",
      transaction_type: "   ",
      currency: "INR",
      config: mockConfig,
    });

    assert.equal(resBlank.status, 200);
    assert.equal(capturedPayloads[1].transaction_type, "all");
  });

  it("uses provided transaction_type input in payload", async () => {
    let decryptedPayload = null;
    axios.defaults.adapter = async (reqConfig) => {
      const body = typeof reqConfig.data === "string" ? JSON.parse(reqConfig.data) : reqConfig.data;
      decryptedPayload = encryptDecrypt(
        "decrypt",
        body.key,
        mockConfig.merchantAPI,
        mockConfig.secretKey,
        true
      );
      return {
        status: 200,
        statusText: "OK",
        data: { success: true, data: [] },
        headers: {},
        config: reqConfig,
      };
    };

    const res = await getTransactionList({
      startDate: "12/17/2026 00:00",
      endDate: "12/17/2026 23:59",
      transaction_type: " deposit ",
      currency: "INR",
      config: mockConfig,
    });

    assert.equal(res.status, 200);
    assert.equal(decryptedPayload.transaction_type, "deposit");
  });

  it("checks all baseUrls for /transactions/ and only reports working ones, while /transaction/ stops on first match", async () => {
    const savedBaseUrlEnv = {};
    for (const k of Object.keys(process.env)) {
      if (k.startsWith("BASE_URL")) {
        savedBaseUrlEnv[k] = process.env[k];
        delete process.env[k];
      }
    }
    const originalWarn = logger.warn;
    process.env.BASE_URL_2 = "https://mirror2.test";
    process.env.BASE_URL_3 = "https://mirror3.test";

    const warnLogs = [];
    logger.warn = (msg) => warnLogs.push(msg);

    try {
      // Case 1: /transaction/ works on first baseUrl -> stops immediately
      const calledUrlsPhase1 = [];
      axios.defaults.adapter = async (reqConfig) => {
        calledUrlsPhase1.push(reqConfig.url);
        return {
          status: 200,
          statusText: "OK",
          data: { success: true, data: [] },
          headers: {},
          config: reqConfig,
        };
      };

      const resSingular = await getTransactionList({
        startDate: "12/17/2026 00:00",
        endDate: "12/17/2026 23:59",
        currency: "INR",
        config: mockConfig,
      });

      assert.equal(resSingular.baseUrl, "https://example.test");
      assert.equal(calledUrlsPhase1.length, 1);

      // Case 2: /transaction/ fails on all baseUrls -> /transactions/ checks ALL baseUrls, only logs working ones
      const calledUrlsPhase2 = [];
      let clearedAfterPhase1 = false;
      axios.defaults.adapter = async (reqConfig) => {
        calledUrlsPhase2.push(reqConfig.url);
        if (reqConfig.url.includes("/api/v1/transaction/")) {
          return {
            status: 404,
            statusText: "Not Found",
            data: { success: false, message: "Not Found" },
            headers: {},
            config: reqConfig,
          };
        }
        if (!clearedAfterPhase1) {
          warnLogs.length = 0;
          clearedAfterPhase1 = true;
        }
        // For /transactions/: mirror2 fails with 404, example.test and mirror3 succeed
        if (reqConfig.url.startsWith("https://mirror2.test")) {
          return {
            status: 404,
            statusText: "Not Found",
            data: { success: false, message: "Not Found" },
            headers: {},
            config: reqConfig,
          };
        }
        return {
          status: 200,
          statusText: "OK",
          data: { success: true, data: [{ transaction_code: "TX1" }] },
          headers: {},
          config: reqConfig,
        };
      };

      const resPlural = await getTransactionList({
        startDate: "12/17/2026 00:00",
        endDate: "12/17/2026 23:59",
        currency: "INR",
        config: mockConfig,
      });

      assert.equal(resPlural.status, 200);
      assert.equal(resPlural.workingEndpoints.length, 2);
      assert.deepEqual(
        resPlural.workingEndpoints.map((e) => e.baseUrl),
        ["https://example.test", "https://mirror3.test"]
      );
      // Verify all 3 baseUrls were probed for /transactions/
      assert.ok(calledUrlsPhase2.some((u) => u.startsWith("https://example.test/api/v1/transactions/")));
      assert.ok(calledUrlsPhase2.some((u) => u.startsWith("https://mirror2.test/api/v1/transactions/")));
      assert.ok(calledUrlsPhase2.some((u) => u.startsWith("https://mirror3.test/api/v1/transactions/")));
      // Verify failed /transactions/ baseUrls did NOT emit any warn logs
      assert.equal(warnLogs.length, 0);

      // Case 3: When all fail, prefer non-unauthorized API error over "Unauthorized domain" from last mirror
      axios.defaults.adapter = async (reqConfig) => {
        if (reqConfig.url.startsWith("https://example.test")) {
          return {
            status: 401,
            statusText: "Unauthorized",
            data: { success: false, message: "Format Key parameter invalid!, error code 118" },
            headers: {},
            config: reqConfig,
          };
        }
        return {
          status: 401,
          statusText: "Unauthorized",
          data: { success: false, message: "Unauthorized domain" },
          headers: {},
          config: reqConfig,
        };
      };

      const resError = await getTransactionList({
        startDate: "12/17/2026 00:00",
        endDate: "12/17/2026 23:59",
        transaction_type: "wd",
        currency: "INR",
        config: mockConfig,
      });

      assert.equal(resError.baseUrl, "https://example.test");
      assert.equal(resError.data.message, "Format Key parameter invalid!, error code 118");
    } finally {
      logger.warn = originalWarn;
      for (const k of Object.keys(process.env)) {
        if (k.startsWith("BASE_URL")) {
          delete process.env[k];
        }
      }
      for (const [k, v] of Object.entries(savedBaseUrlEnv)) {
        process.env[k] = v;
      }
    }
  });
});
