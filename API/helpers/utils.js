import { API_NINJAS_KEY } from "../Config/config.js";
import { localNames, japaneseSurnamesKana, japaneseGivenNamesKana } from "./local-names.js";
import { v4 as uuidv4 } from 'uuid';
import { fakerJA as faker } from '@faker-js/faker';
import fetch from "node-fetch";
import CryptoJS from 'crypto-js';
import logger from "../logger.js";
import CoinKey from 'coinkey';
import axios from 'axios';
import fs from 'fs';
import FormData from 'form-data';
import { randomInt } from 'crypto';

export const encryptDecrypt = (action, data, apikey, secretkey, isJson = false) => {
    const key = CryptoJS.SHA256(apikey);
    const iv = CryptoJS.enc.Utf8.parse(
        CryptoJS.SHA256(secretkey).toString(CryptoJS.enc.Hex).substring(0, 16)
    );

    if (!['encrypt', 'decrypt'].includes(action)) {
        console.error("Invalid action. Use 'encrypt' or 'decrypt'.");
        return null;
    }

    if (action === "encrypt") {
        const dataString = isJson ? JSON.stringify(data) : data;
        return encodeURIComponent(
            CryptoJS.AES.encrypt(dataString, key, {
                iv,
                mode: CryptoJS.mode.CBC,
                padding: CryptoJS.pad.Pkcs7
            }).toString()
        );
    }

    if (action === "decrypt") {
        const decryptedData = CryptoJS.AES.decrypt(decodeURIComponent(data), key, {
            iv,
            mode: CryptoJS.mode.CBC,
            padding: CryptoJS.pad.Pkcs7
        }).toString(CryptoJS.enc.Utf8);

        if (!isJson) return decryptedData;

        try {
            return JSON.parse(decryptedData);
        } catch (e) {
            console.error("Error parsing decrypted data:", e);
            return null;
        }
    }
};

export function signVerify(action, data, secretkey) {
    if (!['sign', 'verify'].includes(action)) {
        console.error("Invalid action. Use 'sign' or 'verify'.");
        return null;
    }

    const decodeKey = decodeURIComponent(secretkey);
    let dataString = typeof data === 'string' ? data : stableStringify(data);
        
    dataString = dataString.replace(/[\u007F-\uFFFF]/g, function (c) {
        return '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4);
    });

    const key = CryptoJS.enc.Utf8.parse(decodeKey);
    const hmacHex = CryptoJS.HmacSHA256(dataString, key).toString(CryptoJS.enc.Hex);
    const signature = Buffer.from(hmacHex, 'utf8').toString('base64');

    if (action === "sign") {
        // logger.info(`Generated Signature (Base64): ${signature}`);
        return signature;
    }

    if (action === "verify") {
        let { payload, signature: sig } = data;

        let payloadString = typeof payload === 'string' ? payload : stableStringify(payload);
    
        payloadString = payloadString.replace(/[\u007F-\uFFFF]/g, function (c) {
            return '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4);
        });

        const expectedHmacHex = CryptoJS.HmacSHA256(payloadString, key).toString(CryptoJS.enc.Hex);
        const expectedSignature = Buffer.from(expectedHmacHex, 'utf8').toString('base64');

        return sig === expectedSignature;
    }

    return null;
}

export function stableStringify(obj) {
    if (typeof obj !== 'object' || obj === null) return JSON.stringify(obj);
    const keys = Object.keys(obj).sort();
    let result = '{';
    keys.forEach((key, i) => {
        if (i) result += ',';
        result += JSON.stringify(key) + ':' + stableStringify(obj[key]);
    });
    result += '}';
    return result;
}

export function verifySign(bizContent, sign, secretKey) {
    const isValid = signVerify("verify", { payload: bizContent, signature: sign }, secretKey);

    if (isValid) {
        logger.info("VALID SIGN");
    } else {
        logger.error("INVALID SIGN");
    }

    return isValid;
}

export function getRandomIP(version) { 
    const normalized = typeof version === 'string' ? version.trim().toLowerCase() : version;

    let isIPv6; 
    if (!normalized) { 
        // Kosong / tidak diisi -> random IPv4 atau IPv6
        isIPv6 = randomInt(0, 2) === 1;
    } else if (normalized === 'v6' || normalized === 'ipv6' || normalized === 6) { 
        isIPv6 = true;
    } else if (normalized === 'v4' || normalized === 'ipv4' || normalized === 4) { 
        isIPv6 = false;
    } else { 
        throw new Error(`Unsupported IP version: ${version}`);
    }

    if (isIPv6) {
        // IPv6: 8 blok angka heksadesimal (0x0000 – 0xFFFF)
        return Array.from({ length: 8 }, () =>
            randomInt(0, 0x10000).toString(16)
        ).join(':');
    } else {
        // IPv4: 4 blok angka desimal (0–255)
        return Array.from({ length: 4 }, () =>
            randomInt(0, 256)
        ).join('.');
    }
}

export async function getRandomName(locale = "en", forceLocal = false) {
    const normalizedLocale = locale.toLowerCase();
    const hasLocalData = !!localNames[normalizedLocale];

    if ((!hasLocalData || !forceLocal) && API_NINJAS_KEY) {
        try {
            const response = await fetch("https://api.api-ninjas.com/v1/randomuser", {
                headers: { "X-Api-Key": API_NINJAS_KEY }
            });

            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            
            const data = await response.json();
            if (data && data.name) return data.name;

        } catch (error) {
            console.warn("⚠️ Gagal ambil nama dari API Ninjas:", error.message);
        }
    }

    const selectedLocale = localNames[normalizedLocale] || localNames["en"];
    const randomIndex = randomInt(0, selectedLocale.length);
    return selectedLocale[randomIndex];
}

export function getAccountNumber(length = 8) {
    if (!Number.isInteger(length) || length <= 0) return '';
    let s = '';
    for (let i = 0; i < length; i++) {
        s += randomInt(0, 10); // 0..9 (cryptographically secure)
    }
    return s;
}

export async function generateEmail({
    domain = "yopmail.com"
} = {}) {
    const name = await getRandomName();

    const emailBase = name
        .toLowerCase()
        .replace(/[^a-z0-9 ]/g, "")
        .split(" ")
        .filter(Boolean)
        .join(".");

    const randomNum = randomInt(0, 1000);
    const email = `${emailBase}${randomNum}@${domain}`;

    return {
        name,
        email
};
}

export async function getCryptoRate(amount, fromCurrency, config, toCurrency = "USDT", type = "withdraw") {
    const wallet = CoinKey.createRandom();
    // console.log("SAVE BUT DO NOT SHARE THIS:", wallet.privateKey.toString('hex'));
    // console.log("Address:", wallet.publicAddress);

    try {
        const encryptedMerchant = encryptDecrypt("encrypt", config.merchantCode, config.merchantAPI, config.secretKey);
        const url = `${config.BASE_URL}/api/${config.merchantCode}/v4/crypto-rate`;
        
        const requestBody = {
            amount: amount.toString(),
            type: type,
            from: fromCurrency,
            to: toCurrency,
            // address: wallet.publicAddress
        };

        logger.info(`Requesting Rate: ${fromCurrency} -> ${toCurrency} (${type})`);

        const response = await fetch(url, {
            method: 'POST',
            headers: {
                'X-Encrypted-MerchantCode': encryptedMerchant,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(requestBody)
        });

        const result = await response.json();

        if (result.success && result.data) {
            // console.log(`Result Data: ${JSON.stringify(result.data, null, 2)}`);
            return {
                ...result.data,
                usedAddress: wallet.publicAddress 
            };
        }
        
        logger.error(`❌ API Error: ${result.message || 'Unknown Error'}`);
        return null;

    } catch (error) {
        logger.error(`❌ System Error: ${error.message}`);
        return null;
    }
}

export const generateRandomJPYData = async (customerID) => {
    const lastNameKana = japaneseSurnamesKana[randomInt(0, japaneseSurnamesKana.length)];
    const firstNameKana = japaneseGivenNamesKana[randomInt(0, japaneseGivenNamesKana.length)];

    return {
        customer_id: customerID || `CUST-JP-${faker.string.numeric(5)}`,
        username_katakana: `${lastNameKana}${firstNameKana}`,
    };
};

export async function registerCustomerJPY(config, customerId) {
    const { merchantCode, BASE_URL, secretKey, merchantAPI } = config;
    const url = `${BASE_URL}/api/kyc/register/${merchantCode}`;

    const checkRes = await pollKYCStatus(customerId, config);
    const resDataCheck = checkRes?.data;
    const statusRaw = Array.isArray(resDataCheck) ? resDataCheck[0]?.status : resDataCheck?.status;
    const currentStatus = statusRaw?.toUpperCase();

    const STATUS_SKIP = ["APPROVED", "PENDING", "PROCESSING"];
    if (currentStatus && STATUS_SKIP.includes(currentStatus)) {
        logger.warn(`⏭️ Skipping ${customerId}: Already in state ${currentStatus}`);
        return { success: true, status: currentStatus, data: resDataCheck };
    }

    const payload = await generateRandomJPYData(customerId);
    const encryptedId = encryptDecrypt("encrypt", payload.customer_id, merchantAPI, secretKey);
    const idempotencyKey = uuidv4();

    const form = new FormData();
    form.append('currency', 'JPY');
    form.append('username_katakana', payload.username_katakana);

    const curlCommand = `curl --location '${url}' \\\n` +
        `--header 'X-Encrypted-Customer-Id: ${encryptedId}' \\\n` +
        `--header 'Idempotency-Key: ${idempotencyKey}' \\\n` +
        `--form 'currency="JPY"' \\\n` +
        `--form 'username_katakana="${payload.username_katakana}"'`;

    try {
        logger.info(`📤 Sending KYC for: ${payload.customer_id}`);
        logger.info(`📋 cURL Register KYC:\n${curlCommand}`);

        const response = await fetch(url, {
            method: 'POST',
            body: form,
            headers: {
                ...form.getHeaders(),
                'X-Encrypted-Customer-Id': encryptedId,
                'Idempotency-Key': idempotencyKey
            }
        });

        const resText = await response.text();
        let resData;

        try {
            resData = JSON.parse(resText);
        } catch (e) {
            resData = { message: "Invalid JSON response", raw: resText };
        }

        if (!response.ok) {
            // console.log("⚠️ DEBUG RAW RESPONSE:", resText);
            logger.error(`❌ KYC Failed for ${payload.username_katakana} (${response.status})`);
            logger.error(`❌ Response (${response.status}): ${typeof resData === 'object' ? JSON.stringify(resData, null, 2) : resText}`);
            
            return resData; 
        }

        return resData;
    } catch (error) {
        logger.error(`❌ Registration Error for ${customerId}: ${error.message}`);
        throw error;
    }
}

export async function pollKYCStatus(customerId, config) {
    const { merchantCode, BASE_URL, secretKey, merchantAPI } = config;
    const url = `${BASE_URL}/api/kyc/poll-status/${merchantCode}`;
    const encryptedCustomerId = encryptDecrypt("encrypt", customerId, merchantAPI, secretKey);

    try {
        const response = await fetch(url, {
            method: 'POST',
            headers: {
                'X-Encrypted-Customer-Id': encryptedCustomerId,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ currency: "JPY" })
        });
        return await response.json(); 
    } catch (err) {
        return { status: "ERROR", message: err.message };
    }
}

export function registeredDate() {
    const randomDaysAgo = Math.floor(Math.random() * (30 - 2 + 1)) + 2; 
    
    const date = new Date();
    date.setDate(date.getDate() - randomDaysAgo);
    
    const opsiLokal = { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Jakarta' };
    return date.toLocaleDateString('fr-CA', opsiLokal);
}

export async function jpyBankList(config) {
    const { merchantCode, BASE_URL, secretKey, merchantAPI, } = config;
    const url = `${BASE_URL}/api/${merchantCode}/v4/bank-list`;
    
    try {
        const encryptedMerchantCode = encryptDecrypt("encrypt", merchantCode, merchantAPI, secretKey);

        const response = await fetch(url, {
            method: 'POST',
            headers: {
                'X-Encrypted-MerchantCode': encryptedMerchantCode,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ currency_code: "JPY" }) 
        });

        if (!response.ok) {
            const errText = await response.text();
            return { status: "ERROR", message: `HTTP Error ${response.status}: ${errText}` };
        }

        return await response.json(); 
    } catch (err) {
        return { status: "ERROR", message: err.message };
    }
}

export async function submitProofMMK(config, transactionCode, receiptPath, version = 'v4') {
    const { merchantCode, BASE_URL, secretKey, merchantAPI } = config;
    const url = `${BASE_URL}/api/${merchantCode}/${version}/upload-proof`;

    if (!fs.existsSync(receiptPath)) {
        logger.error(`❌ File receipt tidak ditemukan di path: ${receiptPath}`);
        throw new Error(`File receipt tidak ditemukan: ${receiptPath}`);
    }
    const { size } = fs.statSync(receiptPath);
    const maxSizeBytes = 3 * 1024 * 1024; // 3 MB

    if (size > maxSizeBytes) {
        logger.error(`❌ File receipt terlalu besar: ${(size / 1024 / 1024).toFixed(2)} MB (max 3MB)`);
        throw new Error('Ukuran file receipt melebihi batas maksimum 3 MB');
    }
    const allowedExt = ['.jpeg', '.jpg', '.png'];
    const ext = receiptPath.slice(receiptPath.lastIndexOf('.')).toLowerCase();
    if (!allowedExt.includes(ext)) {
        logger.error(`❌ Ekstensi file tidak didukung: ${ext}`);
        throw new Error('Format file receipt harus jpeg, jpg, atau png');
    }

    const rawString = `transaction_code=${transactionCode}`;

    const key = encryptDecrypt('encrypt', rawString, merchantAPI, secretKey);

    const form = new FormData();
    form.append('key', key);
    form.append('receipt', fs.createReadStream(receiptPath));

    try {
        logger.info(`Submitting proof (${version}) for transaction: ${transactionCode}`);

        const response = await fetch(url, {
            method: 'POST',
            body: form,
            headers: {
                ...form.getHeaders(),
            },
        });

        const resText = await response.text();

        let resData;
        try {
            resData = JSON.parse(resText);
        } catch (e) {
            resData = { message: "Invalid JSON response", raw: resText };
        }

        if (!response.ok) {
            logger.error(`❌ Submit Proof Failed for ${transactionCode} (${response.status})`);

            return resData;
        }

        logger.info(`✅ Submit Proof Success for ${transactionCode}`);

        return resData;
    } catch (error) {
        logger.error(`❌ Submit Proof Error for ${transactionCode}: ${error.message}`);
        throw error;
    }
}