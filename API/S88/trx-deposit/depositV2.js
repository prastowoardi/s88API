import readline from 'readline';
import logger from "../../logger.js";
import { randomInt } from "crypto";
import { encryptDecrypt, getRandomIP, getRandomName, registeredDate, generateEmail } from "../../helpers/utils.js";
import { randomPhoneNumber, randomMyanmarPhoneNumber, randomCardNumber } from "../../helpers/depositHelper.js";
import { getCurrencyConfig } from "../../helpers/depositConfigMap.js";
import { localCurrency } from "../../helpers/currencyConfigMap.js";
import { getSupportedCurrencies, validateCurrency as validateCurrencyHelper } from "../../helpers/currencyHelper.js";
import open from "open";
import { register } from 'module';

class DepositV2Service {
    constructor() {
        this.rl = readline.createInterface({
            input: process.stdin,
            output: process.stdout,
        });
    }

    ask(q) {
        return new Promise((resolve) => this.rl.question(q, (a) => resolve(a.trim())));
    }

    close() {
        this.rl.close();
    }

    validateCurrency(currency) {
        return validateCurrencyHelper(currency);
    }

    validateAmount(amount) {
        const n = Number(amount);
        if (isNaN(n) || n <= 0) throw new Error("Amount must be a positive number");
        return n;
    }

    validateBankCode(code) {
        if (!/^[a-zA-Z0-9]+$/.test(code)) throw new Error("Bank Code must contain only letters and numbers");
        return code;
    }

    async getBankCode(config, currency) {
        if (config.requiresBankCode) {
            return this.validateBankCode(await this.ask("Masukkan Bank Code: "));
        }
        return config.bankCodeOptions?.[Math.floor(Math.random() * config.bankCodeOptions.length)] || "";
    }

    getPhone(currency, bankCode) {
        switch (currency) {
            case "INR":
            case "BDT":
            case "MYR":
                return randomPhoneNumber(currency.toLowerCase());
            case "MMK":
                if (bankCode === "WAVEPAY") {
                    const phone = randomMyanmarPhoneNumber();
                    logger.info(`📱 WavePay Phone: ${phone}`);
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
            transaction_code: tx.code,
            transaction_timestamp: tx.timestamp,
            transaction_amount: tx.amount,
            user_id: tx.userID,
            currency_code: tx.currency,
            payment_code: config.depositMethod,
            ip_address: tx.ip,
            ...(tx.bankCode && { bank_code: tx.bankCode }),
            ...(tx.phone && { phone: tx.phone }),
            redirect_url: "https://kaskus.id",
            callback_url: config.callbackURL,
        };

        switch (tx.currency) {
            case "THB": {
                const depositorBank = await this.ask("Masukkan Depositor Bank: ");
                if (!/^[a-z0-9A-Z]+$/.test(depositorBank)) {
                    throw new Error("Depositor Bank must contain only letters");
                }

                Object.assign(payload, {
                    depositor_bank: depositorBank,
                    depositor_name: user.data.name,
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
            // Only for Erfolg provider
            // case "INR":
            //     Object.assign(payload, {
            //         product_name: "pillow",
            //         depositor_name: await getRandomName(),
            //         email: "pillow@mail.com",
            //         phone: "9876371231",
            //         depositor_city: "Mumbai",
            //         depositor_country: "India",
            //         depositor_zip_code: "21323",
            //         depositor_pan_number: "HWULX6881T",
            //         depositor_address: "mumbai",
            //         depositor_merchant_url: "https://aa.com"
            //     });
            //     break;
        }

        // return new URLSearchParams(payload).toString();
        return Object.entries(payload)
            .map(([k, v]) => {
                if (k === "depositor_name" || k === "callback_url" || k === "ip_address" || k === "redirect_url" || k === "depositor_merchant_url" || k === "email") return `${k}=${v}`; // biarkan plain (biar tidak double encode)
                return `${k}=${encodeURIComponent(v)}`;
            })
            .join("&");
    }

    async execute() {
        try {
            logger.info("======== DEPOSIT V2 REQUEST ========");

            const currencyEnv = process.env.CURRENCY;
            const currency = this.validateCurrency(currencyEnv || await this.ask("Masukkan Currency: "));
            const config = getCurrencyConfig(currency);

            const amount = this.validateAmount(await this.ask("Masukkan Amount: "));
            const timestamp = Math.floor(Date.now() / 1000).toString();
            const transactionCode = `TEST-DP-V2-${timestamp}`;

            const user = {
                id: crypto.randomUUID(),
                accountNumber: randomCardNumber(),
                data: await generateEmail(),
            };

            const tx = {
                code: transactionCode,
                timestamp,
                amount,
                userID: user.id,
                currency,
                ip: getRandomIP(),
            };

            tx.bankCode = await this.getBankCode(config);
            tx.phone = this.getPhone(currency, tx.bankCode);

            const payload = await this.buildPayload(config, tx, user);
            const encrypted = encryptDecrypt("encrypt", payload, config.merchantAPI, config.secretKey);

            const urls = Object.keys(process.env)
                .filter(key => key.startsWith('BASE_URL'))
                .map(key => process.env[key]?.trim())
                .filter(Boolean);

            if (!urls.length && config.BASE_URL) {
                urls.push(config.BASE_URL.trim());
            }

            logger.info(`Request Payload: ${payload}\n`);
            logger.info(`Encrypted Payload: ${encrypted}\n`);

            logger.info("--- Generated Payment URLs ---");

            for (let index = 0; index < urls.length; index++) {
                const base = urls[index];
                const paymentURL = `${base}/${config.merchantCode}/v2/dopayment?key=${encrypted}`;
                
                logger.info(`PayURL ${index + 1}: ${paymentURL}`);
                
                try {
                    const res = await fetch(paymentURL);
                    const contentType = res.headers.get("content-type") || "";
                    
                    if (res.ok && contentType.includes("text/html")) {
                        logger.info(`✅ Opening URL ${index + 1} in browser...`);
                        open(paymentURL);
                        break;
                    } else {
                        logger.warn(`⚠️ URL ${index + 1} skipped: status=${res.status}\n`);
                    }
                } catch (err) {
                    logger.warn(`⚠️ URL ${index + 1} failed: ${err.message}`);
                }
            }

            logger.info("======== REQUEST DONE ========\n");
        } catch (err) {
            logger.error(`❌ Error: ${err.message}`);
        } finally {
            this.close();
        }
    }
}

new DepositV2Service().execute();
