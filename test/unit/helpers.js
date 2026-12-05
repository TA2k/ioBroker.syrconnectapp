'use strict';

/**
 * Helpers of the unit tests: fixtures, a fake fetch and the encryption of the login answer.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { XMLParser } = require('fast-xml-parser');
const { SyrEncryption } = require('../../lib/syrconnect/encryption');
const { protocol } = require('../../lib/syrconnect/models');

const FIXTURES = path.join(__dirname, '..', 'fixtures');

/**
 * Read an XML fixture.
 *
 * @param {string} name - File name below test/fixtures/xml
 * @returns {string} The XML text
 */
function readXml(name) {
    return fs.readFileSync(path.join(FIXTURES, 'xml', name), 'utf8');
}

/**
 * Read a JSON fixture.
 *
 * @param {string} name - File name below test/fixtures/json
 * @returns {import('../../lib/syrconnect/models').SyrConnectStatus} The status
 */
function readJson(name) {
    return JSON.parse(fs.readFileSync(path.join(FIXTURES, 'json', name), 'utf8'));
}

/**
 * Return the file names of the fixtures of a kind.
 *
 * @param {'xml' | 'json' | 'xml/requests'} kind - Directory
 * @param {RegExp} [pattern] - File name filter
 * @returns {string[]} The names
 */
function fixtureNames(kind, pattern = /./) {
    return fs
        .readdirSync(path.join(FIXTURES, kind))
        .filter(name => /\.(xml|json)$/.test(name) && pattern.test(name))
        .sort();
}

/**
 * Convert an XML text to the element tree of the payload builder, with the attributes in document order.
 *
 * @param {string} xml - XML text
 * @returns {import('../../lib/syrconnect/xmlPayload').XmlElement} The root element
 */
function toElementTree(xml) {
    const parser = new XMLParser({
        preserveOrder: true,
        ignoreAttributes: false,
        attributeNamePrefix: '',
        ignoreDeclaration: true,
        commentPropName: '#comment',
        parseAttributeValue: false,
        htmlEntities: true,
    });
    /**
     * @param {Record<string, any>} node - Node of fast-xml-parser
     * @returns {import('../../lib/syrconnect/xmlPayload').XmlElement | null} The element, or null for text
     */
    const convert = node => {
        const tag = Object.keys(node).find(key => key !== ':@');
        if (!tag || tag === '#text' || tag === '#comment') {
            return null;
        }
        const attributes = /** @type {Array<[string, string]>} */ (Object.entries(node[':@'] || {}));
        const children = /** @type {any[]} */ (node[tag]).map(convert).filter(child => child !== null);
        return { tag, attributes, children };
    };
    const roots = parser.parse(xml).map(convert).filter(Boolean);
    return roots[0];
}

/**
 * @typedef {object} RecordedRequest
 * @property {string} url - URL
 * @property {string} method - Method
 * @property {string | undefined} data - Body
 * @property {Record<string, string>} headers - Headers
 */

/**
 * Create a fake fetch that answers from a handler.
 *
 * The handler returns the text of an answer with HTTP 200, a Response for another status, or throws like fetch.
 *
 * @param {(request: RecordedRequest) => unknown} handler - Returns the answer
 * @returns {{ fetch: typeof globalThis.fetch, requests: RecordedRequest[] }} The fetch and the sent requests
 */
function fakeFetch(handler) {
    /** @type {RecordedRequest[]} */
    const requests = [];
    /** @type {any} */
    const fetch = async (/** @type {string} */ url, /** @type {RequestInit} */ init = {}) => {
        const request = {
            url: String(url),
            method: String(init.method ?? 'GET'),
            data: typeof init.body === 'string' ? init.body : undefined,
            headers: /** @type {Record<string, string>} */ (init.headers ?? {}),
        };
        requests.push(request);
        let answer;
        try {
            answer = await handler(request);
        } catch (err) {
            if (err instanceof Response) {
                return err;
            }
            throw err;
        }
        return answer instanceof Response ? answer : new Response(String(answer ?? ''));
    };
    return { fetch, requests };
}

/**
 * Create an answer with an HTTP error status; a handler throws or returns it.
 *
 * @param {number} status - HTTP status
 * @returns {Response} The answer
 */
function httpError(status) {
    return new Response('error', { status });
}

/**
 * Create an error like fetch throws it for a network error.
 *
 * @param {string} code - Error code of the system, e.g. "ECONNREFUSED"
 * @returns {Error} The error
 */
function networkError(code) {
    return new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code }) });
}

/**
 * Create an error like fetch throws it when the timeout of the request expired.
 *
 * @returns {Error} The error
 */
function timeoutError() {
    return new DOMException('The operation was aborted due to timeout', 'TimeoutError');
}

/**
 * Create the encryption of a service.
 *
 * @param {string} bundleId - Service
 * @returns {SyrEncryption} The encryption
 */
function encryptionOf(bundleId) {
    const service = protocol.services[bundleId];
    return new SyrEncryption(
        service.crypt_key,
        service.crypt_vector,
        protocol.xml.secureKey,
        protocol.xml.secureVector,
    );
}

/**
 * Encrypt a text like the cloud: AES-256-CBC with zero padding, Base64.
 *
 * @param {SyrEncryption} encryption - Encryption with key and IV
 * @param {string} text - Plain text
 * @returns {string} The encrypted text
 */
function encrypt(encryption, text) {
    const bytes = Buffer.from(text, 'utf8');
    const padded = Buffer.concat([bytes, Buffer.alloc((16 - (bytes.length % 16)) % 16)]);
    const cipher = crypto.createCipheriv('aes-256-cbc', encryption.key, encryption.iv).setAutoPadding(false);
    return Buffer.concat([cipher.update(padded), cipher.final()]).toString('base64');
}

module.exports = {
    encrypt,
    encryptionOf,
    readXml,
    readJson,
    fixtureNames,
    toElementTree,
    fakeFetch,
    httpError,
    networkError,
    timeoutError,
};
