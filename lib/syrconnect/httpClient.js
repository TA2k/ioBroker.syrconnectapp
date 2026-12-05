'use strict';

/**
 * HTTP requests of both APIs, with the fetch of Node.js and a size limit for the answers.
 *
 * @typedef {{ debug: (message: string) => void, info: (message: string) => void }} SyrConnectLogger
 * @typedef {typeof globalThis.fetch} SyrConnectFetch
 * @typedef {object} SyrConnectRequest
 * @property {'GET' | 'POST'} method - Method
 * @property {string} url - URL
 * @property {string} [body] - Body of a POST
 * @property {Record<string, string>} [headers] - Further headers
 */

const { SyrConnectConnectionError, SyrConnectHttpError } = require('./errors');
const { protocol } = require('./models');

/** Logger that drops every message, used when the caller passes none. */
const SILENT_LOGGER = { debug: () => {}, info: () => {} };

/**
 * Redact the session token (ug="...") in a payload or an answer, so it never reaches a log.
 *
 * @param {string} payload - XML text
 * @returns {string} The text with ug="***"
 */
function maskSessionToken(payload) {
    return payload.replace(/(?<![\w:.-])(ug\s*=\s*")[^"]*/gi, '$1***');
}

/**
 * Return the User-Agent of the caller, which must name the caller.
 *
 * @param {string} userAgent - User-Agent
 * @returns {string} The User-Agent
 * @throws {TypeError} If it is empty, has surrounding whitespace or control characters
 */
function checkUserAgent(userAgent) {
    if (
        typeof userAgent !== 'string' ||
        !userAgent.trim() ||
        userAgent !== userAgent.trim() ||
        [...userAgent].some(char => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f)
    ) {
        throw new TypeError(`Invalid User-Agent: ${JSON.stringify(userAgent)}`);
    }
    return userAgent;
}

/**
 * Read the body of an answer as UTF-8 text, at most RESPONSE_SIZE_MAXIMUM bytes.
 *
 * A maintenance page or a broken server must not fill the memory, so the body is read in chunks and the request is
 * aborted as soon as it is too large.
 *
 * @param {Response} response - Answer
 * @param {string} url - URL, for the error
 * @returns {Promise<string>} The text
 * @throws {SyrConnectConnectionError} If the answer is too large
 */
async function readLimited(response, url) {
    const limit = protocol.responseSizeMaximum;
    if (Number(response.headers.get('content-length')) > limit) {
        await response.body?.cancel();
        throw new SyrConnectConnectionError(`Answer of ${url} is larger than ${limit} bytes`);
    }
    if (!response.body) {
        return '';
    }
    /** @type {Uint8Array[]} */
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
        size += chunk.byteLength;
        if (size > limit) {
            // Leaving the loop with the error cancels the stream; the body itself is locked by the loop
            throw new SyrConnectConnectionError(`Answer of ${url} is larger than ${limit} bytes`);
        }
        chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
}

/** HTTP client of one API. */
class HttpClient {
    /**
     * @param {object} options - Options
     * @param {string} options.userAgent - User-Agent that names the caller
     * @param {number} options.timeoutSeconds - Timeout of a request
     * @param {string} [options.language] - Locale like "de-DE" for Accept-Language
     * @param {SyrConnectLogger} [options.log] - Logger
     * @param {SyrConnectFetch} [options.fetch] - fetch function, for tests
     */
    constructor({ userAgent, timeoutSeconds, language, log, fetch }) {
        this.userAgent = checkUserAgent(userAgent);
        this.timeoutMs = timeoutSeconds * 1000;
        this.log = log || SILENT_LOGGER;
        this.fetch = fetch || globalThis.fetch;
        /** @type {Record<string, string>} */
        this.headers = { 'User-Agent': this.userAgent, Accept: '*/*' };
        if (language) {
            const tag = language.replace('_', '-');
            this.headers['Accept-Language'] = `${tag},${tag.split('-')[0]};q=0.9`;
        }
    }

    /**
     * Send a request and return the answer as text.
     *
     * One attempt only: the caller decides whether to try again, and a repeated set command could run twice.
     *
     * @param {SyrConnectRequest} request - Request
     * @returns {Promise<string>} The answer
     * @throws {SyrConnectHttpError} For an HTTP error status, also a redirect
     * @throws {SyrConnectConnectionError} For every other failure
     */
    async request({ method, url, body, headers }) {
        let response;
        try {
            response = await this.fetch(url, {
                method,
                body,
                headers: { ...this.headers, ...headers },
                // The requests carry the password or the session token, which must not go to another address
                redirect: 'manual',
                signal: AbortSignal.timeout(this.timeoutMs),
            });
        } catch (err) {
            const reason = err?.cause?.code || err?.name || err?.message;
            this.log.debug(`Request to ${url} failed: ${reason}`);
            throw new SyrConnectConnectionError(`Request to ${url} failed: ${reason}`, { cause: err });
        }
        if (response.status < 200 || response.status >= 300) {
            await response.body?.cancel().catch(() => {});
            throw new SyrConnectHttpError(`Request to ${url} failed with HTTP ${response.status}`, response.status);
        }
        try {
            return await readLimited(response, url);
        } catch (err) {
            if (err instanceof SyrConnectConnectionError) {
                throw err;
            }
            this.log.debug(`Answer of ${url} could not be read: ${err?.name || err?.message}`);
            throw new SyrConnectConnectionError(`Answer of ${url} could not be read: ${err?.name || err?.message}`, {
                cause: err,
            });
        }
    }

    /**
     * POST a form or a text.
     *
     * @param {string} url - URL
     * @param {Record<string, string> | string} data - Form fields or text
     * @param {string} [contentType] - Content type
     * @returns {Promise<string>} The answer
     */
    post(url, data, contentType = 'application/x-www-form-urlencoded') {
        return this.request({
            method: 'POST',
            url,
            body: typeof data === 'string' ? data : new URLSearchParams(data).toString(),
            headers: { 'Content-Type': contentType },
        });
    }

    /**
     * GET a URL.
     *
     * @param {string} url - URL
     * @returns {Promise<string>} The answer
     */
    get(url) {
        return this.request({ method: 'GET', url });
    }
}

module.exports = { HttpClient, maskSessionToken, SILENT_LOGGER };
