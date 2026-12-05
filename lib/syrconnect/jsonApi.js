'use strict';

/**
 * Client of the local JSON API of a SYR device (http://<host>:5333/<base path>).
 *
 * - GET /set/ADM/(2)f: ADM mode, which some older firmwares need to report all fields
 * - GET /get/all: flat object with the getXXX keys
 * - GET /set/<command>/<value>: set command, answered with {"set<COMMAND><value>": "OK"}
 * - GET /clr/<field>: clears an alarm
 *
 * ADM is no login with credentials. A device that answers it with 404 or NSC does not need it; it is never sent to
 * that device again. A device that needs it gets it again every 30 minutes.
 *
 * Status codes of the answers: OK and FACTORY (accepted), MIMA (value out of range), NSC (no such command).
 *
 * @typedef {import('./httpClient').SyrConnectLogger} SyrConnectLogger
 * @typedef {import('./xmlParser').SyrConnectStatus} SyrConnectStatus
 * @typedef {import('./xmlPayload').SyrConnectCommands} SyrConnectCommands
 */

const net = require('node:net');
const {
    SyrConnectAuthError,
    SyrConnectConnectionError,
    SyrConnectHttpError,
    SyrConnectInvalidResponseError,
} = require('./errors');
const { HttpClient, SILENT_LOGGER } = require('./httpClient');
const { protocol } = require('./models');

const PORT = 5333;
const TIMEOUT_SECONDS = 10;

/**
 * Return the status code of a set command in an answer.
 *
 * NeoSoft firmwares spell the command in lowercase ({"setsv15": "OK"}), some devices leave out "set" ({"ADM(2)f":
 * "FACTORY"}), so the key is compared case-insensitively, also without "set".
 *
 * @param {Record<string, unknown>} answer - Answer
 * @param {string} command - Command without "set"
 * @param {unknown} value - Value
 * @returns {unknown} The status code, or undefined
 */
function findSetStatus(answer, command, value) {
    const wanted = [`set${command}${value}`.toLowerCase(), `${command}${value}`.toLowerCase()];
    for (const key of wanted) {
        const found = Object.keys(answer).find(name => name.toLowerCase() === key);
        if (found !== undefined) {
            return answer[found];
        }
    }
    return undefined;
}

/** Client of the local JSON API of one device. */
class SyrConnectJsonApi {
    /**
     * @param {object} options - Options
     * @param {string} options.host - IP address or host name of the device
     * @param {string} options.basePath - Path of the device family, e.g. "/neosoft"
     * @param {string} options.userAgent - User-Agent that names the caller
     * @param {SyrConnectLogger} [options.log] - Logger
     * @param {import('./httpClient').SyrConnectFetch} [options.fetch] - fetch function, for tests
     */
    constructor({ host, basePath, userAgent, log, fetch }) {
        if (!host || !basePath) {
            throw new TypeError('Host and base path of the local API are required');
        }
        const authority = net.isIPv6(host) ? `[${host}]` : host;
        this.baseUrl = `http://${authority}:${PORT}${basePath.replace(/\/$/, '')}`;
        /** @type {boolean | null} Whether ADM is needed; null until the device has answered it */
        this.admRequired = null;
        /** @type {number | null} Time of the last ADM, in ms */
        this.lastAdm = null;
        this.log = log || SILENT_LOGGER;
        this.http = new HttpClient({ userAgent, timeoutSeconds: TIMEOUT_SECONDS, log, fetch });
    }

    /**
     * Value of setALA, setNOT and setWRN that clears the current code; the device takes it as decimal number.
     *
     * @returns {number} 255
     */
    get clearValue() {
        return 255;
    }

    /**
     * GET a path and return the answer object.
     *
     * The path is sent as it is: the firmware does not decode percent-encoded characters, and the colon of a time
     * ("02:30") or the parentheses of ADM must arrive literally.
     *
     * @param {string} path - Path below the base URL, without leading slash
     * @returns {Promise<import('./models').SyrConnectStatus>} The answer
     * @throws {SyrConnectAuthError} For HTTP 401 and 403
     * @throws {SyrConnectHttpError} For other HTTP errors
     * @throws {SyrConnectConnectionError} For network errors and an answer that is no JSON
     * @throws {SyrConnectInvalidResponseError} For JSON that is no object
     */
    async request(path) {
        const url = `${this.baseUrl}/${path}`;
        let text;
        try {
            text = await this.http.get(url);
        } catch (err) {
            if (err instanceof SyrConnectHttpError && (err.status === 401 || err.status === 403)) {
                throw new SyrConnectAuthError(`Access denied by the device (HTTP ${err.status})`, { cause: err });
            }
            throw err;
        }
        this.log.debug(`Local API ${path}: ${text}`);
        let data;
        try {
            // The devices send JSON without the content type application/json
            data = text.trim() ? JSON.parse(text) : null;
        } catch (err) {
            throw new SyrConnectConnectionError(`Answer of ${url} is no JSON`, { cause: err });
        }
        if (typeof data !== 'object' || data === null || Array.isArray(data)) {
            throw new SyrConnectInvalidResponseError(`Answer of ${url} is no JSON object`);
        }
        return data;
    }

    /**
     * Send ADM if the device needs it or it is not known yet, at most every 30 minutes.
     *
     * @returns {Promise<void>}
     */
    async ensureAdm() {
        if (this.admRequired === false) {
            return;
        }
        if (this.lastAdm !== null && Date.now() - this.lastAdm < protocol.jsonSessionTimeoutSeconds * 1000) {
            return;
        }
        let answer;
        try {
            answer = await this.request('set/ADM/(2)f');
        } catch (err) {
            // Newer firmwares do not know ADM and answer 404
            if (err instanceof SyrConnectHttpError && err.status === 404) {
                this.skipAdm();
                return;
            }
            throw err;
        }
        const status = findSetStatus(answer, 'ADM', '(2)f');
        // Some firmwares answer HTTP 200 with {"setADM(2)f": "ERROR: NSC"}: ADM is not needed either
        if (status === 'NSC' || status === 'ERROR: NSC') {
            this.skipAdm();
            return;
        }
        if (status !== 'OK' && status !== 'FACTORY') {
            throw new SyrConnectAuthError(`ADM was refused by the device: ${JSON.stringify(status ?? answer)}`);
        }
        this.admRequired = true;
        this.lastAdm = Date.now();
    }

    /** Remember that the device does not need ADM. */
    skipAdm() {
        this.log.debug('Local API: the device does not need ADM');
        this.admRequired = false;
        this.lastAdm = Date.now();
    }

    /**
     * Return the status of the device (/get/all).
     *
     * @returns {Promise<SyrConnectStatus>} The status
     */
    async getDeviceStatus() {
        await this.ensureAdm();
        return this.request('get/all');
    }

    /**
     * Send commands to the device, one request each, in order.
     *
     * A clr command (clrALA) goes to /clr/<field> without value. Booleans are sent in lowercase ("true").
     *
     * @param {SyrConnectCommands} commands - (command, value) pairs; a command with or without "set"
     * @returns {Promise<void>}
     * @throws {SyrConnectInvalidResponseError} If the device refuses a value (MIMA) or a command (NSC)
     */
    async setDeviceStatus(commands) {
        await this.ensureAdm();
        for (const [command, rawValue] of commands) {
            if (command.toLowerCase().startsWith('clr')) {
                await this.request(`clr/${command.slice(3).toLowerCase()}`);
                continue;
            }
            const base = command.toLowerCase().startsWith('set') ? command.slice(3) : command;
            let value = rawValue;
            if (typeof value === 'boolean') {
                value = value ? 'true' : 'false';
            } else if (typeof value === 'string' && ['true', 'false'].includes(value.toLowerCase())) {
                value = value.toLowerCase();
            }
            const answer = await this.request(`set/${base.toLowerCase()}/${String(value)}`);
            const status = findSetStatus(answer, base.toUpperCase(), value);
            if (status === 'MIMA') {
                throw new SyrConnectInvalidResponseError(`Value ${String(value)} is out of range for ${base}`);
            }
            if (status === 'NSC' || status === 'ERROR: NSC') {
                throw new SyrConnectInvalidResponseError(`The device does not know the command ${base}`);
            }
            // A missing or unknown status is no error: not every firmware answers alike
        }
    }
}

module.exports = { SyrConnectJsonApi };
