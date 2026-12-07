import fetch from "node-fetch";
import readline from "readline";
import logger from "../../logger.js";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { randomInt } from "crypto";
import { encryptDecrypt, getRandomIP,  getRandomName, registeredDate, submitProofMMK, generateEmail } from "../../helpers/utils.js";
import { generateUTR, randomPhoneNumber, randomMyanmarPhoneNumber, randomCardNumber } from "../../helpers/depositHelper.js";
import { getCurrencyConfig } from "../../helpers/depositConfigMap.js";
import { localCurrency } from "../../helpers/currencyConfigMap.js";
import { getSupportedCurrencies, validateCurrency as validateCurrencyHelper } from "../../helpers/currencyHelper.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RECEIPT_DIR = path.join(__dirname, "../../resources/public");

const UTR_CURRENCIES = ["INR", "BDT", "MMK"];

class DepositService {
    constructor() {
        this.rl = readline.createInterface({ 
            input: process.stdin, 
            output: process.stdout,
        });
    }

    ask(question) {
        return new Promise((resolve) => 
            this.rl.question(question, (a) => resolve(a.trim())));
    }

    async askYesNo(question) {
        const answer = (await this.ask(`${question} (YES/NO): `)).trim().toUpperCase();
        return answer === "YES";
    }

    close() {
        this.rl.close();
    }

    validateCurrency(currency) {
        return validateCurrencyHelper(currency);
    }

    validateAmount(amount) {
        const numAmount = Number(amount);
        if (isNaN(numAmount) || numAmount <= 0) {
            throw new Error("Amount must be a positive number");
        }
        return numAmount;
    }

    validateBankCode(bankCode, currency) {
        // if (!/^[a-zA-Z0-9]+$/.test(bankCode))
        // throw new Error("Bank Code must contain only letters and numbers");
        return bankCode;
    }

    generateTransactionCode() {
        return `TEST-DP-V3-${Math.floor(Date.now() / 1000)}`;
    }

    async getBankCode(config, currency) {
        if (config.requiresBankCode) {
            const input = await this.ask("Masukkan Bank Code: ");
            return this.validateBankCode(input.trim(), currency);
        }
        return config.bankCodeOptions?.[Math.floor(Math.random() * config.bankCodeOptions.length)] || "";
    }

    getPhoneNumber(currency, bankCode) {
        switch (currency) {
            case "INR":
            case "BDT":
            case "MYR":
            case "NPR":
            case "PKR":
                return randomPhoneNumber(currency.toLowerCase());
            case "MMK":
                if (bankCode === "WAVEPAY") {
                    const phone = randomMyanmarPhoneNumber();
                    logger.info(`Phone Number WavePay: ${phone}`);
                    return phone;
                }
                return "";
            default:
                return "";
        }
    }

    async buildPayload(config, tx, user) {
        const payload = {
            merchant_api_key: config.merchantAPI,
            merchant_code: config.merchantCode,
            transaction_code: tx.transactionCode,
            transaction_timestamp: tx.timestamp,
            transaction_amount: tx.amount,
            user_id: tx.userID,
            currency_code: tx.currency,
            payment_code: config.depositMethod,
            ip_user: tx.ip,
            ip_address: tx.ip,
            ...(tx.bankCode && { bank_code: tx.bankCode }),
            ...(tx.phone && { phone: tx.phone }),
            callback_url: config.callbackURL,
        };

        switch (tx.currency) {
            case "THB": {
                const depositorBank = await this.ask("Masukkan Depositor Bank: ");
                if (!/^[a-z0-9A-Z]+$/.test(depositorBank))
                    throw new Error("Depositor Bank must contain only letters");

                Object.assign(payload, {
                    depositor_name: user.data.name,
                    depositor_bank: depositorBank,
                    depositor_account_number: user.accountNumber,
                    // last_deposit_date: new Date().toISOString().slice(0, 10),
                    // last_register_date: registeredDate(),
                    // total_deposit_amount: Math.max(tx.amount * 100, 100000),
                    // total_turnover_amount: Math.max(tx.amount * 100, 300000),
                });
                break;
            }
            case "MYR":
                payload.email = user.data.email;
                break;
            case "IDR":
                payload.depositor_name = user.data.name;
                payload.phone = await randomPhoneNumber('idr');
                payload.email = user.data.email;
                break;
            case "KRW":
                payload.depositor_name = user.data.name;
                payload.depositor_account_number = user.accountNumber;
                break;
            case "JPY":
                payload.depositor_name = await getRandomName('jp', true);
                break;
            case "NPR": {
                const depositorBank = await this.ask("Masukkan Depositor Bank: ");
                if (!/^[a-z0-9A-Z]+$/.test(depositorBank))
                    throw new Error("Depositor Bank must contain only letters");

                payload.bank_code = "FONEPAY";
                payload.depositor_bank_code = depositorBank;
                payload.depositor_name = await getRandomName();
                payload.depositor_account_number = user.accountNumber;
                break;
            }
            // Only for Erfolg provider
            // case "INR":
            //     Object.assign(payload, {
            //         product_name: "tofu",
            //         depositor_name: await getRandomName(),
            //         // email: "tofu@mail.com",
            //         phone: "9876373331",
            //         depositor_city: "Mumbai",
            //         depositor_country: "India",
            //         depositor_zip_code: "81818",
            //         depositor_pan_number: "HWULX6881T",
            //         depositor_address: "mumbai",
            //         depositor_merchant_url: "https://x.com"
            //     });
            //     break;
        }

        // return new URLSearchParams(payload).toString();
        return Object.entries(payload)
            .map(([k, v]) => {
                if (k === "depositor_name" || k === "callback_url" || k === "ip_address" || k === "email" || k === "depositor_merchant_url" || k === "ip_user") return `${k}=${v}`; // biarkan plain (biar tidak double encode)
                return `${k}=${encodeURIComponent(v)}`;
            })
            .join("&");
    }

    async tryParseJSON(text, url) {
        try {
            return JSON.parse(text);
        } catch (err) {
            console.log(`Response Text from ${url}:\n${text}\n`);
            logger.error(`❌ Failed to parse JSON from ${url}: ${err.message}`);
            return null;
        }
    }

    async makeDepositRequest(config, payload) {
        const encrypted = encryptDecrypt("encrypt", payload, config.merchantAPI, config.secretKey);

        const urls = Object.keys(process.env)
            .filter(key => key.startsWith('BASE_URL'))
            .map(key => process.env[key]?.trim())
            .filter(Boolean);

        if (!urls.length && config.BASE_URL) {
            urls.push(config.BASE_URL.trim());
        }

        logger.info(`Payload: ${payload}\n`);
        logger.info(`Encrypted: ${encrypted}\n`);

        for (const base of urls) {
            const endpoint =
                String(config.currency).toUpperCase() === "KRW"
                    ? `/api/${config.merchantCode}/v3/krw-payment`
                    : `/api/${config.merchantCode}/v3/dopayment`;

            const url = `${base}${endpoint}`;
            logger.info(`Trying: ${url}`);

            try {
                const response = await fetch(url, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ key: encrypted }),
                });

                const text = await response.text();
                const json = await this.tryParseJSON(text, url);

                if (!json) continue;

                if (!response.ok) {
                    if (json.message === "[DP] Unauthorize" || response.status === 401) {
                        logger.warn(`⚠️ Unauthorized at ${base}, trying next...\n`);
                        continue;
                    }

                    throw new Error(`HTTP ${response.status}: ${text}`);
                }

                return { result: json, url: base };
            } catch (err) {
                if (err.message.includes("HTTP")) throw err; 
                // logger.error(`🚫 Network error on ${base}: ${err.message}`);
                continue;
            }
        }

        throw new Error("All API URLs failed (Unauthorized or Connection Issue)");
    }

    async submitUTR(currency, transactionCode, baseURL) {
        if (!UTR_CURRENCIES.includes(currency))
        return logger.warn("🚫 Submit UTR hanya untuk INR, BDT, MMK.");

        const utr = currency === "MMK"
        ? String(randomInt(10000, 99999))
        : generateUTR(currency);

        logger.info(`✅ UTR: ${utr}`);

        const config = getCurrencyConfig(currency);
        const payload = `transaction_code=${transactionCode}&utr=${utr}`;
        const encrypted = encryptDecrypt("encrypt", payload, config.merchantAPI, config.secretKey);
        const endpoint =
        currency === "MMK"
            ? `${baseURL}/api/${config.merchantCode}/v3/submit-refno`
            : `${baseURL}/api/${config.merchantCode}/v3/submit-utr`;

        try {
            const response = await fetch(endpoint, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ key: encrypted }),
            });

            const responseText = await response.text();

            let result;
            try {
                result = JSON.parse(responseText);
            } catch {
                result = responseText;
            }

            if (!response.ok) {
                throw new Error(`HTTP ${response.status}: ${JSON.stringify(result)}`);
            }

            logger.info(
                `Submit UTR Response:\n${JSON.stringify(result, null, 2)}`
            );

        } catch (err) {
            logger.error(`❌ Submit UTR Error: ${err.message}`);
        }

    }

    getRandomReceiptPath() {
        const allowedExt = [".jpeg", ".jpg", ".png"];
        const files = fs.readdirSync(RECEIPT_DIR).filter((file) =>
            allowedExt.includes(path.extname(file).toLowerCase())
        );

        if (files.length === 0) {
            throw new Error(`Tidak ada file gambar (jpeg/jpg/png) di folder: ${RECEIPT_DIR}`);
        }

        const randomFile = files[Math.floor(Math.random() * files.length)];
        return path.join(RECEIPT_DIR, randomFile);
    }

    async submitProof(transactionCode, config, baseURL) {
        const receiptPath = this.getRandomReceiptPath();
        logger.info(`🖼️  Using receipt: ${receiptPath}`);

        try {
            const result = await submitProofMMK(
                { ...config, BASE_URL: baseURL },
                transactionCode,
                receiptPath,
                'v3'
            );

            logger.info(`Submit Proof Response:\n${JSON.stringify(result, null, 2)}`);
        } catch (err) {
            logger.error(`❌ Submit Proof Error: ${err.message}`);
        }
    }

    async processStandardDeposit(currency, amount, config, transactionCode) {
        const userInfo = {
            accountNumber: randomCardNumber(),
            data: await generateEmail(),
        };

        const transactionData = {
            transactionCode,
            timestamp: Math.floor(Date.now() / 1000),
            amount,
            userID: crypto.randomUUID(),
            currency,
            ip: getRandomIP(),
            bankCode: await this.getBankCode(config, currency),
        };
        transactionData.phone = this.getPhoneNumber(currency, transactionData.bankCode);

        const payload = await this.buildPayload(config, transactionData, userInfo);
        const { result, url } = await this.makeDepositRequest(config, payload);

        logger.info(`Deposit Response:\n${JSON.stringify(result, null, 2)}`);

        switch (currency) {
            case "INR":
            case "BDT": {
                const wantUTR = await this.askYesNo("Input UTR?");
                if (wantUTR) await this.submitUTR(currency, transactionCode, url);
                else logger.info("Skip Submit UTR");
                break;
            }
            case "MMK": {
                const wantProof = await this.askYesNo("Submit Proof?");
                if (wantProof) await this.submitProof(transactionCode, config, url);
                else logger.info("Skip Submit Proof");
                break;
            }
        }

        return result;
    }

    async getUserInput() {
        const envCurrency = process.env.CURRENCY;
        const supported = getSupportedCurrencies();
        const currency = envCurrency
            ? this.validateCurrency(envCurrency)
            : this.validateCurrency(await this.ask(`Masukkan Currency (${supported.join(", ")}): `));

        const amount = this.validateAmount(await this.ask("Masukkan Amount: "));
        return { currency, amount };
    }

    async sendDeposit() {
        try {
            logger.info("======== DEPOSIT V3 REQUEST ========");
            const { currency, amount } = await this.getUserInput();
            const config = getCurrencyConfig(currency);
            const transactionCode = this.generateTransactionCode();
            logger.info(`Transaction Code: ${transactionCode}`);

            await this.processStandardDeposit(currency, amount, config, transactionCode);

            logger.info("======== REQUEST DONE ========\n");
        } catch (err) {
            logger.error(`❌ Error: ${err.message}`);
        } finally {
            this.close();
        }
    }
}

new DepositService().sendDeposit();
