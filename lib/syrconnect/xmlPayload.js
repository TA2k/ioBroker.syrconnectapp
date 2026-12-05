'use strict';

/**
 * Requests of the SYR Connect cloud.
 *
 * A request is built as a small element tree and serialized with escaped attribute values, so no value can break
 * out of its attribute. The checksum is computed over the attribute values of the tree.
 *
 * @typedef {{ tag: string, attributes: Array<[string, string]>, children: XmlElement[] }} XmlElement
 * @typedef {import('./models').SyrConnectStatistic} SyrConnectStatistic
 * @typedef {Array<[string, unknown]>} SyrConnectCommands
 */

const XML_DECLARATION = '<?xml version="1.0" encoding="utf-8"?>';

/**
 * Escape an attribute value like the XML serializer of the SYR app.
 *
 * @param {string} value - Attribute value
 * @returns {string} The escaped value
 */
function escapeAttribute(value) {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/\n/g, '&#10;')
        .replace(/\r/g, '&#13;')
        .replace(/\t/g, '&#09;');
}

/**
 * Create an element, optionally below a parent, with the attributes in the given order.
 *
 * @param {XmlElement | null} parent - Parent element, or null for a root
 * @param {string} tag - Tag of the element
 * @param {Record<string, unknown>} [attributes] - Attributes; values are converted to text
 * @returns {XmlElement} The new element
 */
function element(parent, tag, attributes = {}) {
    /** @type {XmlElement} */
    const created = { tag, attributes: [], children: [] };
    for (const [name, value] of Object.entries(attributes)) {
        // A missing session, device or project must fail here instead of being sent as the text "undefined"
        if (value === undefined || value === null) {
            throw new TypeError(`XML attribute <${tag} ${name}> must not be ${String(value)}`);
        }
        created.attributes.push([name, String(value)]);
    }
    if (parent) {
        parent.children.push(created);
    }
    return created;
}

/**
 * Serialize an element tree.
 *
 * @param {XmlElement} root - Root element
 * @returns {string} The XML text of the tree
 */
function serialize(root) {
    const attributes = root.attributes.map(([name, value]) => ` ${name}="${escapeAttribute(value)}"`).join('');
    if (!root.children.length) {
        return `<${root.tag}${attributes} />`;
    }
    return `<${root.tag}${attributes}>${root.children.map(serialize).join('')}</${root.tag}>`;
}

/** Build the XML payloads of the cloud requests. */
class PayloadBuilder {
    /**
     * @param {object} options - Options
     * @param {string} options.appVersion - App version string of the <si> element
     * @param {string} options.appName - App name of the login (<nfo v>)
     * @param {string} options.language - Locale like "de-DE"
     * @param {{ osName: string, osVersion: string, osModel: string, bundleVersion: string }} options.client - Client
     *     identity of the app
     * @param {import('./checksum').SyrChecksum} options.checksum - Checksum calculator
     * @param {() => Date} [options.now] - Current time, for tests
     */
    constructor({ appVersion, appName, language, client, checksum, now }) {
        this.appVersion = appVersion;
        this.appName = appName;
        this.language = language;
        this.client = client;
        this.checksum = checksum;
        this.now = now || (() => new Date());
    }

    /**
     * Return the UTC offset of the local time zone as HH:MM:SS, like the app sends it.
     *
     * Positive offsets have no sign, negative ones a "-", daylight saving time is included.
     *
     * @returns {string} The offset, e.g. "02:00:00" in Germany in summer
     */
    localTzo() {
        const offsetMinutes = -this.now().getTimezoneOffset();
        const sign = offsetMinutes < 0 ? '-' : '';
        const absolute = Math.abs(offsetMinutes);
        const pad = (/** @type {number} */ number) => String(number).padStart(2, '0');
        return `${sign}${pad(Math.floor(absolute / 60))}:${pad(absolute % 60)}:00`;
    }

    /**
     * Return language and region of the locale; a language without region gets "US".
     *
     * @returns {[string, string]} E.g. ["de", "DE"] for "de-DE"
     */
    languageRegion() {
        const parts = this.language.replace('_', '-').split('-');
        return [parts[0].toLowerCase(), parts.length > 1 ? parts[1].toUpperCase() : 'US'];
    }

    /**
     * Create the <sc> root with the <si> and <us> elements of all requests after the login.
     *
     * @param {string} sessionId - Session token of the login
     * @returns {XmlElement} The root element
     */
    newRequest(sessionId) {
        const root = element(null, 'sc');
        element(root, 'si', { v: this.appVersion });
        element(root, 'us', { ug: sessionId });
        return root;
    }

    /**
     * Build the login request; it is the only request without checksum.
     *
     * @param {string} username - Username of the account
     * @param {string} password - Password of the account
     * @returns {string} The XML payload
     */
    buildLoginPayload(username, password) {
        const [lng, reg] = this.languageRegion();
        const root = element(null, 'sc');
        const api = element(root, 'api', { version: '1.0' });
        element(api, 'nfo', {
            v: this.appName,
            version: this.client.bundleVersion,
            osv: this.client.osVersion,
            os: this.client.osName,
            dn: this.client.osModel,
            ts: this.now().toISOString().slice(0, 19).replace('T', ' '),
            tzo: this.localTzo(),
            lng,
            reg,
        });
        element(api, 'usr', { n: username, v: password });
        return XML_DECLARATION + serialize(root);
    }

    /**
     * Build the request of the device list of a project.
     *
     * @param {string} sessionId - Session token
     * @param {string} projectId - Project (pg)
     * @returns {string} The XML payload
     */
    buildDeviceListPayload(sessionId, projectId) {
        const root = this.newRequest(sessionId);
        element(element(root, 'prs'), 'pr', { pg: projectId });
        return this.withChecksum(root);
    }

    /**
     * Build the status request of a device.
     *
     * @param {string} sessionId - Session token
     * @param {string} dclg - Device collection of the device
     * @returns {string} The XML payload
     */
    buildDeviceStatusPayload(sessionId, dclg) {
        const root = this.newRequest(sessionId);
        element(element(root, 'col'), 'dcl', { dclg, fref: '1' });
        return this.withChecksum(root);
    }

    /**
     * Build the request that sends commands to a device, executed in order.
     *
     * @param {string} sessionId - Session token
     * @param {string} dclg - Device collection of the device
     * @param {SyrConnectCommands} commands - (command, value) pairs
     * @returns {string} The XML payload
     */
    buildSetStatusPayload(sessionId, dclg, commands) {
        const root = this.newRequest(sessionId);
        const dcl = element(element(root, 'col'), 'dcl', { dclg, fref: '1' });
        for (const [command, value] of commands) {
            element(dcl, 'c', { n: command, v: value });
        }
        return this.withChecksum(root);
    }

    /**
     * Build the request of the measurement history of one series.
     *
     * @param {string} sessionId - Session token
     * @param {string} dclg - Device collection of the device
     * @param {SyrConnectStatistic} statistic - The series
     * @returns {string} The XML payload
     */
    buildStatisticsPayload(sessionId, dclg, statistic) {
        const [lg, rg] = this.languageRegion();
        const root = this.newRequest(sessionId);
        const dcl = element(element(root, 'col'), 'dcl', { dclg });
        element(dcl, 'sh', { t: statistic.t, rtyp: statistic.rtyp, lg, rg, unit: statistic.unit });
        return this.withChecksum(root);
    }

    /**
     * Serialize a request with its checksum as last element of <sc>.
     *
     * @param {XmlElement} root - The <sc> element without <cs>
     * @returns {string} The XML payload
     */
    withChecksum(root) {
        element(root, 'cs', { v: this.checksum.computeElementChecksum(root) });
        return XML_DECLARATION + serialize(root);
    }
}

module.exports = { PayloadBuilder, element, serialize };
