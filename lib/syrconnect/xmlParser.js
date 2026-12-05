'use strict';

/**
 * Answers of the SYR Connect cloud.
 *
 * @typedef {Record<string, any>} ParsedXml
 * @typedef {{ id: string, dclg: string, serialNumber: string, name: string, dk: number, dkv: number, sbt: number }}
 *     SyrConnectApiDevice
 * @typedef {import('./models').SyrConnectStatus} SyrConnectStatus
 * @typedef {{ id: string, name: string }} SyrConnectProject
 */

const { XMLParser, XMLValidator } = require('fast-xml-parser');
const {
    SyrConnectAuthError,
    SyrConnectInvalidResponseError,
    SyrConnectLoginFailedError,
    SyrConnectSessionExpiredError,
} = require('./errors');
const { parseFloatValue, parseIntValue } = require('./numbers');

// Text of a rejected login for a wrong password; the cloud always answers in German
const WRONG_PASSWORD_TEXT = 'Benutzername und das Passwort stimmen nicht überein';

// Attributes of a <c> element that are kept next to its value, as "<name>_<attribute>"
const C_EXTRAS = ['dt', 'm', 'acd', 'ih'];

// Names a Trio DFR/LS often answers with alone, while it is online; such an answer is no status
const BROKEN_NAMES = new Set(['getSRN', 'getALA', 'getNOT', 'getWRN']);

const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@',
    textNodeName: '#text',
    parseAttributeValue: false,
    parseTagValue: false,
    trimValues: true,
    ignoreDeclaration: true,
    ignorePiTags: true,
    // Decodes numeric character references (&#10;) as well
    htmlEntities: true,
});

/**
 * Return true for a parsed element with children or attributes.
 *
 * @param {unknown} value - Parsed value
 * @returns {value is ParsedXml} True for an object
 */
function isObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Return a parsed element list; a single element is parsed as object.
 *
 * @param {unknown} value - Parsed element or list
 * @returns {any[]} The list
 */
function asList(value) {
    return Array.isArray(value) ? value : [value];
}

/**
 * Return true if the cloud device state means offline.
 *
 * dst="0" never online, dst="1" offline (2 = online, 3 = standby).
 *
 * @param {unknown} dst - The dst value of a status answer
 * @returns {boolean} True if the device is not reachable through the cloud
 */
function isDeviceOffline(dst) {
    const text = String(dst ?? '').trim();
    return text === '0' || text === '1';
}

/**
 * Parse an XML text to an object: attributes with "@", text as "#text", repeated tags as list.
 *
 * Documents with a DOCTYPE are refused, so no entity of the server is expanded.
 *
 * @param {string} xml - XML text
 * @returns {ParsedXml} The parsed document, keyed by its root tag
 * @throws {SyrConnectInvalidResponseError} If the text is no valid XML
 */
function parseXml(xml) {
    if (typeof xml !== 'string' || !xml.trim()) {
        throw new SyrConnectInvalidResponseError('Invalid XML response: empty');
    }
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) {
        throw new SyrConnectInvalidResponseError('Invalid XML response: DOCTYPE is not allowed');
    }
    const validation = XMLValidator.validate(xml);
    if (validation !== true) {
        throw new SyrConnectInvalidResponseError(`Invalid XML response: ${validation.err.msg}`);
    }
    const parsed = parser.parse(xml);
    if (!isObject(parsed) || !Object.keys(parsed).length) {
        throw new SyrConnectInvalidResponseError('Invalid XML response: no root element');
    }
    return parsed;
}

/**
 * Return the value at a path of nested objects, or undefined.
 *
 * @param {unknown} data - Parsed XML
 * @param {string[]} path - Keys
 * @returns {any} The value
 */
function getPath(data, path) {
    let current = data;
    for (const key of path) {
        if (!isObject(current) || !(key in current)) {
            return undefined;
        }
        current = current[key];
    }
    return current;
}

/**
 * Throw if the cloud rejected the session token.
 *
 * An invalid or expired token is answered with HTTP 200 and <sc><msg mtid="1" v="..."/></sc> instead of data. The
 * mtid identifies it, the texts are localized.
 *
 * @param {ParsedXml} parsed - Parsed answer
 * @throws {SyrConnectSessionExpiredError} If the token was rejected
 */
function raiseIfSessionExpired(parsed) {
    const msg = getPath(parsed, ['sc', 'msg']);
    if (isObject(msg) && String(msg['@mtid'] ?? '').trim() === '1') {
        throw new SyrConnectSessionExpiredError(`Session token rejected: ${msg['@v'] ?? ''}`);
    }
}

/**
 * Throw if an otherwise unparsed answer (set commands) rejects the session token; no XML is left to the caller.
 *
 * @param {string} xml - Answer
 */
function checkSessionExpired(xml) {
    let parsed;
    try {
        parsed = parseXml(xml);
    } catch {
        return;
    }
    raiseIfSessionExpired(parsed);
}

/**
 * Return the encrypted part (<api>) of the login answer and the parsed answer.
 *
 * @param {string} xml - Answer
 * @returns {[string, ParsedXml]} Encrypted text and parsed answer
 */
function parseLoginResponse(xml) {
    const parsed = parseXml(xml);
    const api = getPath(parsed, ['sc', 'api']);
    if (api === undefined) {
        throw new SyrConnectInvalidResponseError('Invalid login response structure');
    }
    const encrypted = isObject(api) ? (api['#text'] ?? '') : api;
    return [String(encrypted), parsed];
}

/**
 * Return true if a parsed login answer reports success (<suc v="true"/>).
 *
 * The flag is not encrypted and is "false" for every rejected login, whatever the cause.
 *
 * @param {ParsedXml} parsed - Parsed login answer
 * @returns {boolean} True for a successful login
 */
function isLoginSuccessful(parsed) {
    const suc = getPath(parsed, ['sc', 'suc']);
    return isObject(suc) && String(suc['@v'] ?? '').toLowerCase() === 'true';
}

/**
 * Throw the error of a rejected login.
 *
 * A wrong password is the only cause the cloud names. An unknown username and outages get the same generic text, so
 * they must not be taken as wrong credentials.
 *
 * @param {string} decrypted - Decrypted <api> content
 * @returns {never} Always throws
 * @throws {SyrConnectAuthError} If the password was rejected
 * @throws {SyrConnectLoginFailedError} For every other cause
 */
function raiseLoginRejected(decrypted) {
    let message;
    try {
        message = getPath(parseXml(`<xml>${decrypted}</xml>`), ['xml', 'msg', '@v']);
    } catch {
        message = undefined;
    }
    const detail = message ? ` Message: ${message}` : '';
    if (typeof message === 'string' && message.includes(WRONG_PASSWORD_TEXT)) {
        throw new SyrConnectAuthError(`Invalid credentials.${detail}`);
    }
    throw new SyrConnectLoginFailedError(`Login rejected.${detail}`);
}

/**
 * Return the session token and the projects of a successful login.
 *
 * @param {string} decrypted - Decrypted <api> content
 * @returns {[string, SyrConnectProject[]]} Session token and projects
 */
function parseDecryptedLogin(decrypted) {
    const parsed = parseXml(`<xml>${decrypted}</xml>`);
    const sessionId = getPath(parsed, ['xml', 'usr', '@id']);
    if (sessionId === undefined) {
        throw new SyrConnectInvalidResponseError('Login succeeded but the response has no session');
    }
    const projects = getPath(parsed, ['xml', 'prs', 'pre']);
    if (projects === undefined) {
        throw new SyrConnectInvalidResponseError('Login succeeded but no projects found in account');
    }
    return [
        String(sessionId),
        asList(projects)
            .filter(isObject)
            .map(project => ({ id: String(project['@id']), name: String(project['@n'] ?? '') })),
    ];
}

/**
 * Decode an alias like Python's unquote_plus: "+" is a space, %XX a UTF-8 byte.
 *
 * @param {string} text - Encoded alias
 * @returns {string} The alias
 */
function unquotePlus(text) {
    const spaced = text.replace(/\+/g, ' ');
    try {
        return decodeURIComponent(spaced);
    } catch {
        // A single broken sequence keeps the text as it is
        return spaced;
    }
}

/**
 * Return the devices of a project.
 *
 * A valid answer always contains the project, even without devices. Anything else (error answer, maintenance page)
 * must not be taken for an empty project, because the caller removes the devices missing in the list.
 *
 * @param {string} xml - Answer
 * @returns {SyrConnectApiDevice[]} The devices; empty if the project has none
 */
function parseDeviceListResponse(xml) {
    const parsed = parseXml(xml);
    raiseIfSessionExpired(parsed);
    if (getPath(parsed, ['sc', 'prs', 'pr']) === undefined) {
        throw new SyrConnectInvalidResponseError('Device list response contains no project');
    }

    // Alias and device kind version are reported on the device collection, not on the device
    /** @type {Map<string, string>} */
    const aliases = new Map();
    /** @type {Map<string, number>} */
    const kindVersions = new Map();
    const dcls = getPath(parsed, ['sc', 'col', 'dcl']);
    for (const dcl of dcls === undefined ? [] : asList(dcls)) {
        if (!isObject(dcl) || dcl['@dclg'] === undefined) {
            continue;
        }
        if (dcl['@ali'] !== undefined) {
            const alias = unquotePlus(String(dcl['@ali']));
            // A device without a name keeps its serial number as name
            if (alias.trim()) {
                aliases.set(dcl['@dclg'], alias);
            }
        }
        kindVersions.set(dcl['@dclg'], parseIntValue(dcl['@dkv']) ?? 0);
    }

    const dvs = getPath(parsed, ['sc', 'dvs']);
    let deviceList;
    if (isObject(dvs) && 'd' in dvs) {
        deviceList = asList(dvs.d);
    } else if (isObject(dvs) && '@dclg' in dvs) {
        deviceList = [dvs];
    } else {
        return [];
    }

    return deviceList
        .filter(device => isObject(device) && device['@dclg'] !== undefined)
        .map(device => {
            const dclg = String(device['@dclg']);
            const serialNumber = String(device['@sn'] ?? 'Unknown');
            return {
                id: serialNumber,
                dclg,
                serialNumber,
                name: aliases.get(dclg) ?? serialNumber,
                dk: parseIntValue(device['@dk']) ?? 0,
                dkv: kindVersions.get(dclg) ?? 0,
                sbt: parseIntValue(device['@sbt']) ?? 0,
            };
        });
}

/**
 * Return true for a broken status answer, which must be ignored.
 *
 * This is a heuristic: whenever the cloud returns nonsense, the answer is dropped and the previous values are kept.
 * A Trio DFR/LS very often answers with getSRN, getALA, getNOT and getWRN only, which would make the values flap.
 * Devices the cloud reports offline (dst 0/1) answer the same way; their answer is genuine and passed on, so the
 * caller can mark them offline. An online device in the same answer is still checked.
 *
 * @param {any[]} deviceList - The <d> entries
 * @returns {boolean} True if the answer is broken
 */
function isBrokenResponse(deviceList) {
    const online = deviceList.filter(device => !(isObject(device) && isDeviceOffline(device['@dst'])));
    if (!online.length) {
        return false;
    }
    return online.every(device => {
        if (!isObject(device) || !device.c) {
            return false;
        }
        const names = asList(device.c)
            .filter(item => isObject(item) && item['@n'] !== undefined)
            .map(item => String(item['@n']));
        return names.length > 0 && names.every(name => BROKEN_NAMES.has(name));
    });
}

/**
 * Add the values of <c n v> elements to a flattened status.
 *
 * An element without v is a malformed fragment and is skipped. A pending value (s) is a setting the device has
 * received but not applied yet; it is shown until it disappears and v holds the new value.
 *
 * @param {SyrConnectStatus} result - Flattened status
 * @param {unknown} value - A <c> element or a list of them
 */
function addCValues(result, value) {
    for (const item of asList(value)) {
        if (!isObject(item) || item['@n'] === undefined || item['@v'] === undefined) {
            continue;
        }
        const name = String(item['@n']);
        result[name] = item['@s'] !== undefined ? item['@s'] : item['@v'];
        for (const extra of C_EXTRAS) {
            if (item[`@${extra}`] !== undefined) {
                result[`${name}_${extra}`] = item[`@${extra}`];
            }
        }
    }
}

/**
 * Flatten a parsed answer to one level: attributes lose their "@", <c> values are added by name, <cs> is dropped.
 *
 * A later key overwrites an earlier one of the same name.
 *
 * @param {unknown} data - Parsed XML
 * @param {SyrConnectStatus} [result] - Status to add to
 * @returns {SyrConnectStatus} The flattened status
 */
function flatten(data, result = {}) {
    if (Array.isArray(data)) {
        for (const item of data) {
            flatten(item, result);
        }
    } else if (isObject(data)) {
        for (const [key, value] of Object.entries(data)) {
            if (key === 'cs') {
                continue;
            }
            if (key.startsWith('@')) {
                result[key.slice(1)] = value;
            } else if (key === '#text') {
                result._text = value;
            } else if (key === 'c') {
                addCValues(result, value);
            } else if (typeof value === 'object' && value !== null) {
                flatten(value, result);
            } else {
                result[key] = value;
            }
        }
    }
    return result;
}

/**
 * Return the flattened status of a device, or null for an incomplete or broken answer.
 *
 * @param {string} xml - Answer
 * @returns {SyrConnectStatus | null} The status
 */
function parseDeviceStatusResponse(xml) {
    const parsed = parseXml(xml);
    raiseIfSessionExpired(parsed);
    const sc = parsed.sc;
    // An answer without <dvs><d><c .../></d></dvs> (only <col><dcl/>) is incomplete
    if (!isObject(sc) || !('dvs' in sc)) {
        return null;
    }
    const dvs = sc.dvs;
    let deviceList;
    if (isObject(dvs) && 'd' in dvs) {
        deviceList = asList(dvs.d);
    } else if (Array.isArray(dvs)) {
        deviceList = dvs;
    } else if (isObject(dvs) && '@dclg' in dvs) {
        deviceList = [dvs];
    }
    if (!deviceList || !deviceList.length || isBrokenResponse(deviceList)) {
        return null;
    }
    if (!deviceList.some(device => isObject(device) && 'c' in device)) {
        return null;
    }
    return flatten(sc);
}

/**
 * Return every element with this tag below a parsed structure, in document order.
 *
 * @param {unknown} data - Parsed XML
 * @param {string} tag - Tag
 * @returns {ParsedXml[]} The elements
 */
function findElements(data, tag) {
    /** @type {ParsedXml[]} */
    const found = [];
    if (Array.isArray(data)) {
        for (const item of data) {
            found.push(...findElements(item, tag));
        }
    } else if (isObject(data)) {
        for (const [key, value] of Object.entries(data)) {
            if (key === tag) {
                found.push(...asList(value).filter(isObject));
            } else {
                found.push(...findElements(value, tag));
            }
        }
    }
    return found;
}

/**
 * Return the measurements (<sth dt v>) of a statistics answer, sorted by time.
 *
 * The timestamps are UTC. Measurements without a valid timestamp or value are skipped; an error message gives an
 * empty list.
 *
 * @param {string} xml - Answer
 * @returns {Array<[Date, number]>} The measurements
 */
function parseStatisticsResponse(xml) {
    const parsed = parseXml(xml);
    raiseIfSessionExpired(parsed);
    if (!isObject(parsed.sc) || getPath(parsed, ['sc', 'msg']) !== undefined) {
        return [];
    }
    /** @type {Array<[Date, number]>} */
    const measurements = [];
    for (const sth of findElements(parsed.sc, 'sth')) {
        const match = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(String(sth['@dt'] ?? ''));
        const value = parseFloatValue(String(sth['@v'] ?? '').replace(',', '.'));
        if (!match || value === null || !Number.isFinite(value)) {
            continue;
        }
        const [, year, month, day, hour, minute, second] = match.map(Number);
        const timestamp = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
        if (timestamp.getUTCDate() !== day || timestamp.getUTCMonth() !== month - 1) {
            continue;
        }
        measurements.push([timestamp, value]);
    }
    return measurements.sort((a, b) => a[0].getTime() - b[0].getTime() || a[1] - b[1]);
}

module.exports = {
    parseXml,
    isDeviceOffline,
    checkSessionExpired,
    parseLoginResponse,
    isLoginSuccessful,
    raiseLoginRejected,
    parseDecryptedLogin,
    parseDeviceListResponse,
    parseDeviceStatusResponse,
    parseStatisticsResponse,
};
