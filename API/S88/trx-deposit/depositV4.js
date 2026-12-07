import fetch from "node-fetch";
import logger from "../../logger.js";
import open from "open";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { ask, askYesNo } from "../../helpers/cli.js";
import { encryptDecrypt, getRandomIP, getRandomName, registeredDate, submitProofMMK, generateEmail } from "../../helpers/utils.js";
import { generateUTR, randomPhoneNumber, randomMyanmarPhoneNumber, randomCardNumber } from "../../helpers/depositHelper.js";
import { getCurrencyConfig } from "../../helpers/depositConfigMap.js";
import { getSupportedCurrencies, validateCurrency as validateCurrencyHelper } from "../../helpers/currencyHelper.js";

const UTR_CURRENCIES = ["INR", "BDT"];


const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RECEIPT_DIR = path.join(__dirname, "../../resources/public");

class DepositService {
    constructor() {}

    ask(question) {
        return ask(question);
    }

    async askYesNo(question) {
        return askYesNo(question);
    }

    close() {}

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
        return `TEST-DP-V4-${Math.floor(Date.now() / 1000)}`;
    }

    async getBankCode(config, currency) {
        if (config.requiresBankCode) {
            const input = await this.ask("Masukkan Bank Code: ");
            return this.validateBankCode(input.trim(), currency);
        }
        return (
            config.bankCodeOptions?.[
                Math.floor(Math.random() * config.bankCodeOptions.length)
            ] || ""
        );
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

    async buildPayload(config, tx, userInfo) {
        const basePayload = {
            merchant_api_key: config.merchantAPI,
            merchant_code: config.merchantCode,
            transaction_code: tx.code,
            transaction_timestamp: tx.timestamp,
            transaction_amount: tx.amount,
            user_id: tx.userID,
            currency_code: tx.currency,
            payment_code: config.depositMethod,
            redirect_url: "https://x.com",  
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

                basePayload.depositor_name = await getRandomName('th', true);
                basePayload.depositor_account_number = userInfo.accountNumber;
                basePayload.depositor_bank = depositorBank;

                // basePayload.last_deposit_date = new Date().toISOString().slice(0, 10);
                // basePayload.last_register_date = registeredDate();
                // basePayload.total_deposit_amount = Math.max(tx.amount * 100, 100000);
                // basePayload.total_turnover_amount = Math.max(tx.amount * 100, 300000);
                break;
            }
            case "JPY":
                basePayload.depositor_name = await getRandomName('jp', true);
                break;
            case "VND":
                basePayload.random_bank_code = "OBT";
                break;
            case "NPR": {
                const depositorBank = await this.ask("Masukkan Depositor Bank: ");
                if (!/^[a-z0-9A-Z]+$/.test(depositorBank))
                    throw new Error("Depositor Bank must contain only letters");

                basePayload.bank_code = "FONEPAY";
                basePayload.depositor_bank_code = depositorBank;
                basePayload.depositor_name = await getRandomName();
                basePayload.depositor_account_number = userInfo.accountNumber;
                break;
            }
            case "KRW":
                basePayload.depositor_name = await getRandomName('kr', true);
                basePayload.depositor_account_number = userInfo.accountNumber;
                break;
            case "IDR":
                basePayload.depositor_name = userInfo.data.name;
                basePayload.phone = await randomPhoneNumber('idr');
                basePayload.email = userInfo.data.email;
                break;
            case "MYR":
                basePayload.email = userInfo.data.email;
                break;
            // Only for Erfolg provider
            // case "INR": {
            //     const email = `${userInfo.name.toLowerCase().replace(/\s/g, "")}@tank.com`;
            //     Object.assign(basePayload, {
            //         product_name: "tofu",
            //         depositor_name: await getRandomName(),
            //         email,
            //         phone: "9876373331",
            //         depositor_city: "Mumbai",
            //         depositor_country: "India",
            //         depositor_zip_code: "81818",
            //         depositor_pan_number: "HWULX6881T",
            //         depositor_address: "mumbai",
            //         depositor_merchant_url: "https://x.com"
            //     });
            //     break;
            // }
        }

        return Object.entries(basePayload)
            .map(([k, v]) => {
                if (k === "depositor_name" || k === "callback_url" || k === "redirect_url" || k === "ip_address" || k === "email" || k === "depositor_merchant_url" || k === "ip_user") return `${k}=${v}`; // biarkan plain (biar tidak double encode)
                return `${k}=${encodeURIComponent(v)}`;
            })
            .join("&");
    }

    async sendEncryptedRequest(url, key) {
        const res = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ key }),
        });

        const text = await res.text();
        if (!res.ok) throw new Error(`HTTP ${res.status}: ${text}`);

        try {
            return JSON.parse(text);
        } catch {
            throw new Error(`Invalid JSON response: ${text}`);
        }
    }

    async tryParseJSON(text, url) {
        try {
            return JSON.parse(text);
        } catch (err) {
            console.log(`Response Text from ${url}:\n${text}\n`);
            logger.error(`Failed to parse JSON from ${url}: ${err.message}`);
            return null;
        }
    }

    async makeDepositRequest(config, payload) {
        const encrypted = encryptDecrypt(
            "encrypt",
            payload,
            config.merchantAPI,
            config.secretKey
        );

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
            const url = `${base}/api/${config.merchantCode}/v4/dopayment`;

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
                continue;
            }
        }

        throw new Error("All API URLs failed (Unauthorized or Connection Issue)");
    }

    async submitUTR(currency, transactionCode, baseURL) {
        if (!UTR_CURRENCIES.includes(currency)) {
            logger.warn("Submit UTR hanya tersedia untuk INR & BDT.");
            return;
        }

        const config = getCurrencyConfig(currency);
        const utr = generateUTR(currency);
        logger.info(`✅ UTR: ${utr}`);

        const payload = `transaction_code=${transactionCode}&utr=${utr}`;
        const encrypted = encryptDecrypt(
            "encrypt",
            payload,
            config.merchantAPI,
            config.secretKey
        );

        let url;

        const useV3 = ["singhapay", "xyz", "apex"].some(keyword =>
            baseURL.includes(keyword)
        );

        if (useV3) {
            url = `${baseURL}/api/${config.merchantCode}/v3/submit-utr`;
            console.log("Endpoint: ", url);
        } else {
            url = `${baseURL}/api/${config.merchantCode}/v4/submit-utr`;
            console.log("Endpoint: ", url);
        }

        try {
            const result = await this.sendEncryptedRequest(url, encrypted);
            logger.info(`Submit UTR Response: ${JSON.stringify(result, null, 2)}`);
        } catch (err) {
            logger.error(`❌ Submit UTR Error: `, err);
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
                receiptPath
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

        const tx = {
            code: transactionCode,
            timestamp: Math.floor(Date.now() / 1000).toString(),
            amount,
            userID: crypto.randomUUID(),
            currency,
            ip: getRandomIP('v6'),
            bankCode: await this.getBankCode(config, currency),
        };

        tx.phone = this.getPhoneNumber(currency, tx.bankCode);

        const payload = await this.buildPayload(config, tx, userInfo);
        const { result, url } = await this.makeDepositRequest(config, payload);

        logger.info(`Deposit Response:\n${JSON.stringify(result, null, 2)}`);

        const data = Array.isArray(result) ? result[0] : result;
        const payUrl = data?.pay_url;

        if (payUrl) {
            logger.info(`Opening Payment URL: ${payUrl}`);
            await open(payUrl);
        } else {
            logger.warn("Pay URL tetap tidak ditemukan dalam response.");
        }

        switch (currency) {
            case "INR":
            case "BDT": {
                const wantUTR = await this.askYesNo("Input UTR?");
                if (wantUTR) await this.submitUTR(currency, transactionCode, url);
                else logger.info("Skip Submit UTR.");
                break;
            }
            case "MMK": {
                const wantProof = await this.askYesNo("Submit Proof?");
                if (wantProof) await this.submitProof(transactionCode, config, url);
                else logger.info("Skip Submit Proof.");
                break;
            }
        }

        return result;
    }

    async getUserInput() {
        const envCurrency = process.env.CURRENCY?.trim().toUpperCase();
        const supported = getSupportedCurrencies();

        let currency = envCurrency
            ? this.validateCurrency(envCurrency)
            : null;

        if (!currency) {
            const input = await this.ask(`Masukkan Currency (${supported.join(", ")}): `);
            currency = this.validateCurrency(input.trim().toUpperCase());
        }

        const amountInput = await this.ask("Masukkan Amount: ");
        const amount = this.validateAmount(amountInput.trim());

        // logger.info(`Currency: ${currency}`);
        // logger.info(`Amount: ${amount}`);

        return { currency, amount };
    }


    async sendDeposit() {
        try {
            logger.info("======== DEPOSIT V4 REQUEST ========");
            const { currency, amount } = await this.getUserInput();
            const config = getCurrencyConfig(currency);
            const transactionCode = this.generateTransactionCode();

            logger.info(`Transaction Code: ${transactionCode}`);
            if (!config) {
                logger.error(`❌ Config untuk ${currency} tidak ditemukan.`);
                return;
            }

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
