'use strict';

/**
 * Client of the SYR Connect cloud (XML API).
 *
 * 1. The login returns the session token and the projects, AES-encrypted.
 * 2. The device list of a project returns the devices with their device collection (dclg).
 * 3. Status, set commands and statistics address a device by its dclg.
 *
 * Every request after the login carries a checksum. There is no client-side expiry of the session: a token the cloud
 * rejects triggers one new login, and the request is sent again.
 *
 * @typedef {import('./httpClient').SyrConnectLogger} SyrConnectLogger
 * @typedef {import('./models').SyrConnectService} SyrConnectService
 * @typedef {import('./models').SyrConnectStatistic} SyrConnectStatistic
 * @typedef {import('./xmlParser').SyrConnectApiDevice} SyrConnectApiDevice
 * @typedef {import('./xmlParser').SyrConnectStatus} SyrConnectStatus
 * @typedef {import('./xmlParser').SyrConnectProject} SyrConnectProject
 * @typedef {import('./xmlPayload').SyrConnectCommands} SyrConnectCommands
 */

const { SyrChecksum } = require('./checksum');
const { SyrEncryption } = require('./encryption');
const { SyrConnectDeviceNotFoundError, SyrConnectSessionExpiredError } = require('./errors');
const { HttpClient, SILENT_LOGGER, maskSessionToken } = require('./httpClient');
const { protocol } = require('./models');
const parser = require('./xmlParser');
const { PayloadBuilder } = require('./xmlPayload');

const TIMEOUT_SECONDS = 30;
/** Content type of the login request; every other request is sent as a form */
const CONTENT_TYPE = 'text/xml';

/** Client of the SYR Connect cloud. */
class SyrConnectXmlApi {
    /**
     * @param {object} options - Options
     * @param {string} options.username - Username of the app account
     * @param {string} options.password - Password of the app account
     * @param {SyrConnectService} options.service - Cloud service of the account (app brand)
     * @param {string} options.userAgent - User-Agent that names the caller
     * @param {string} [options.language] - Locale like "de-DE"
     * @param {SyrConnectLogger} [options.log] - Logger
     * @param {() => Date} [options.now] - Current time, for tests
     * @param {import('./httpClient').SyrConnectFetch} [options.fetch] - fetch function, for tests
     */
    constructor({ username, password, service, userAgent, language = 'en-US', log, now, fetch }) {
        this.username = username;
        this.password = password;
        this.log = log || SILENT_LOGGER;
        /** Session token of the last login */
        this.sessionId = '';
        /** @type {SyrConnectProject[]} */
        this.projects = [];
        /** @type {Map<string, string>} Device collection (dclg) by serial number */
        this.dclgBySerial = new Map();
        /** @type {Promise<void> | null} Running login, shared by parallel requests */
        this.loginPromise = null;

        const base = service.api_base_url;
        const { xml } = protocol;
        this.loginUrl = base + xml.loginUrl;
        this.deviceListUrl = base + xml.deviceListUrl;
        this.deviceStatusUrl = base + xml.deviceStatusUrl;
        this.deviceSetStatusUrl = base + xml.deviceSetStatusUrl;
        this.deviceServiceUrl = base + xml.deviceServicePath;

        const { client } = xml;
        // e.g. "App-3.9.7-de-DE-iOS-iPhone-27.0.0-de.consoft.syr.connect"; the app sends the phone's language here
        const appVersion = [
            'App',
            client.bundleVersion,
            language,
            client.osName,
            client.osModel,
            client.osVersion,
            service.cf_bundle_identifier,
        ].join('-');
        this.encryption = new SyrEncryption(service.crypt_key, service.crypt_vector, xml.secureKey, xml.secureVector);
        this.payloads = new PayloadBuilder({
            appVersion,
            appName: service.api_app_name,
            language,
            client,
            checksum: new SyrChecksum(xml.checksumKey1, xml.checksumKey2),
            now,
        });
        this.http = new HttpClient({ userAgent, timeoutSeconds: TIMEOUT_SECONDS, language, log, fetch });
    }

    /**
     * Value of setALA, setNOT and setWRN that clears the current code; the cloud takes it as hexadecimal text.
     *
     * @returns {string} "FF"
     */
    get clearValue() {
        return 'FF';
    }

    /**
     * Log in and remember the session token and the projects.
     *
     * @returns {Promise<void>}
     * @throws {import('./errors').SyrConnectAuthError} If the password was rejected
     * @throws {import('./errors').SyrConnectConnectionError} For network errors and other rejected logins
     * @throws {import('./errors').SyrConnectInvalidResponseError} For an answer that cannot be used
     */
    async login() {
        this.log.debug(`Logging in as ${this.username}`);
        // The login is the only request without checksum and the only one sent as text/xml
        const answer = await this.http.post(
            this.loginUrl,
            this.payloads.buildLoginPayload(this.username, this.password),
            CONTENT_TYPE,
        );
        const [encrypted, parsed] = parser.parseLoginResponse(answer);
        const decrypted = this.encryption.decrypt(encrypted);
        // Success is only reported by <suc v="true"/>, as in the SYR app
        if (!parser.isLoginSuccessful(parsed)) {
            parser.raiseLoginRejected(decrypted);
        }
        [this.sessionId, this.projects] = parser.parseDecryptedLogin(decrypted);
        this.log.debug(`Login successful, ${this.projects.length} project(s)`);
    }

    /**
     * Log in once for all parallel requests.
     *
     * A request that waits for a running login shares its result, also its error: during a cloud outage every login
     * is rejected, and after a password change each attempt would send the wrong password again.
     *
     * @param {string} [rejectedToken] - Token the cloud rejected; no login if another request has replaced it already
     * @returns {Promise<void>}
     */
    async ensureSession(rejectedToken) {
        if (this.loginPromise) {
            return this.loginPromise;
        }
        if (this.sessionId && this.sessionId !== rejectedToken) {
            return;
        }
        this.loginPromise = this.login().finally(() => {
            this.loginPromise = null;
        });
        return this.loginPromise;
    }

    /**
     * Post a request with the current token; log in again once if the cloud rejects it.
     *
     * @template T
     * @param {string} url - URL
     * @param {(token: string) => string} buildPayload - Builds the payload for a token
     * @param {(answer: string) => T} parse - Parses the answer; throws SyrConnectSessionExpiredError for a rejected
     *     token
     * @param {string} name - Name of the request for the log
     * @returns {Promise<T>} The parsed answer
     */
    async postWithSession(url, buildPayload, parse, name) {
        await this.ensureSession();
        const token = this.sessionId;
        try {
            return parse(await this.postPayload(url, buildPayload(token), name));
        } catch (err) {
            if (!(err instanceof SyrConnectSessionExpiredError)) {
                throw err;
            }
            this.log.debug(`${name}: ${err.message}; logging in again`);
        }
        await this.ensureSession(token);
        return parse(await this.postPayload(url, buildPayload(this.sessionId), name));
    }

    /**
     * Post a payload as form field "xml".
     *
     * @param {string} url - URL
     * @param {string} payload - XML payload
     * @param {string} name - Name of the request for the log
     * @returns {Promise<string>} The answer
     */
    async postPayload(url, payload, name) {
        this.log.debug(`${name} payload: ${maskSessionToken(payload)}`);
        const answer = await this.http.post(url, { xml: payload });
        this.log.debug(`${name} answer: ${maskSessionToken(answer)}`);
        return answer;
    }

    /**
     * Return the devices of a project and remember their device collections.
     *
     * @param {string} projectId - Project
     * @returns {Promise<SyrConnectApiDevice[]>} The devices; empty if the project has none
     */
    async getDevices(projectId) {
        const devices = await this.postWithSession(
            this.deviceListUrl,
            token => this.payloads.buildDeviceListPayload(token, projectId),
            parser.parseDeviceListResponse,
            'Device list',
        );
        for (const device of devices) {
            this.dclgBySerial.set(device.id, device.dclg);
        }
        return devices;
    }

    /**
     * Return the device collection the cloud addresses a device by.
     *
     * @param {string} serialNumber - Serial number
     * @returns {string} The dclg
     * @throws {SyrConnectDeviceNotFoundError} If no device list fetched so far has the device
     */
    dclg(serialNumber) {
        const dclg = this.dclgBySerial.get(serialNumber);
        if (dclg === undefined) {
            throw new SyrConnectDeviceNotFoundError(`Device ${serialNumber} is in no device list fetched so far`);
        }
        return dclg;
    }

    /**
     * Return the status of a device, or null for an incomplete answer, so the caller keeps the previous values.
     *
     * @param {string} serialNumber - Serial number
     * @returns {Promise<SyrConnectStatus | null>} The status
     */
    async getDeviceStatus(serialNumber) {
        const dclg = this.dclg(serialNumber);
        return this.postWithSession(
            this.deviceStatusUrl,
            token => this.payloads.buildDeviceStatusPayload(token, dclg),
            parser.parseDeviceStatusResponse,
            'Status',
        );
    }

    /**
     * Send commands to a device in one request, executed in order. The cloud sends no confirmation.
     *
     * @param {string} serialNumber - Serial number
     * @param {SyrConnectCommands} commands - (command, value) pairs; booleans are sent as 1 and 0
     * @returns {Promise<void>}
     */
    async setDeviceStatus(serialNumber, commands) {
        const dclg = this.dclg(serialNumber);
        /** @type {SyrConnectCommands} */
        const normalized = commands.map(([command, value]) => [
            command,
            value === true ? 1 : value === false ? 0 : value,
        ]);
        await this.postWithSession(
            this.deviceSetStatusUrl,
            token => this.payloads.buildSetStatusPayload(token, dclg, normalized),
            parser.checkSessionExpired,
            'Set status',
        );
        this.log.debug(`Sent ${normalized.length} command(s) to device ${serialNumber}`);
    }

    /**
     * Return the measurement history of one series of a device, sorted by time (UTC).
     *
     * @param {string} serialNumber - Serial number
     * @param {SyrConnectStatistic} statistic - Series
     * @returns {Promise<Array<[Date, number]>>} The measurements
     */
    async getStatistics(serialNumber, statistic) {
        const dclg = this.dclg(serialNumber);
        return this.postWithSession(
            this.deviceServiceUrl + statistic.method,
            token => this.payloads.buildStatisticsPayload(token, dclg, statistic),
            parser.parseStatisticsResponse,
            `Statistics ${statistic.key}`,
        );
    }
}

module.exports = { SyrConnectXmlApi };
