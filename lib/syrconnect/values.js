'use strict';

/**
 * Status values of the SYR devices: parsing, value tables and set commands.
 *
 * The devices report many values in formats of their own, which differ per model and API (comma decimals, unit
 * prefixes, codes for liters or hours). The functions here turn them into numbers and build the set commands in the
 * format the device expects.
 *
 * @typedef {import('./models').SyrConnectStatus} SyrConnectStatus
 * @typedef {import('./models').SyrConnectModelSignature} SyrConnectModelSignature
 */

const net = require('node:net');
const { protocol } = require('./models');
const { isValueTrue, parseFloatValue, parseIntValue } = require('./numbers');

/** @type {Record<string, number>} Canister size of the dosing pump (getCAS): code -> liters */
const CAS_VALUE_MAP = protocol.casValueMap;
/** @type {Record<string, number>} Cartridge size (getCRS): code -> liters */
const CRS_VALUE_MAP = protocol.crsValueMap;
/** @type {Record<string, number>} Leakage time (getT1): code -> hours */
const T1_VALUE_MAP = protocol.t1ValueMap;
/** @type {Record<string, number>} Leak protection level while absent (getUL): code -> liters */
const UL_VALUE_MAP = protocol.ulValueMap;
/** @type {Record<string, string>} Status of the regeneration (getSTA): text or code -> key of the meaning */
const STA_VALUE_MAP = protocol.staValueMap;
/** Conductivity (getCND) in µS/cm per °dH, the factor SYR estimates the hardness with */
const CND_PER_DH = protocol.cndPerDh;
/** Numbers of the leak protection profiles (getPA1-getPA8, ...) */
const LEAK_PROTECTION_PROFILES = [1, 2, 3, 4, 5, 6, 7, 8];

/**
 * Return true for a missing value or a text of whitespace only.
 *
 * @param {unknown} value - Status value
 * @returns {boolean} True if empty
 */
function isEmpty(value) {
    return value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
}

/**
 * Return true if an IP address value is missing, blank or the unspecified address ("0.0.0.0", "::").
 *
 * @param {unknown} value - IP address
 * @returns {boolean} True if empty
 */
function isEmptyIp(value) {
    if (value === null || value === undefined) {
        return true;
    }
    if (typeof value !== 'string') {
        return false;
    }
    const text = value.trim();
    if (!text) {
        return true;
    }
    if (net.isIPv4(text)) {
        return text === '0.0.0.0';
    }
    if (net.isIPv6(text)) {
        return /^[0:]+$/.test(text);
    }
    return false;
}

/**
 * Return the value of a raw code in a value table.
 *
 * Formats:
 * - Known code: "2", "2.0", 2 -> value of code 2
 * - Unknown code or no integer: "0", "1.5", "", null -> null
 *
 * @template V
 * @param {Record<string, V>} valueMap - Value table
 * @param {unknown} value - Raw code
 * @returns {V | null} The value
 */
function parseCodeValue(valueMap, value) {
    const number = parseFloatValue(value);
    if (number === null || !Number.isInteger(number)) {
        return null;
    }
    return valueMap[String(number)] ?? null;
}

/**
 * Round to two decimals like Python's round(): float(text) for a comma decimal.
 *
 * @param {number} value - Number
 * @returns {number} The rounded number
 */
function round2(value) {
    return Math.round(value * 100) / 100;
}

/**
 * Parse a number with a comma as decimal separator ("6,16" -> 6.16), rounded to two decimals.
 *
 * @param {string} text - Text
 * @returns {number | null} The number
 */
function parseCommaDecimal(text) {
    const number = parseFloatValue(text.replace(',', '.'));
    return number === null ? null : round2(number);
}

/**
 * Flow of the last tap (getAVO): milliliters -> liters.
 *
 * Formats:
 * - "1655mL" -> 1.655
 * - 1655 -> 1.655
 *
 * @param {unknown} value - Raw value
 * @returns {number | null} Liters
 */
function parseAvoValue(value) {
    if (typeof value === 'number') {
        return value / 1000;
    }
    if (typeof value !== 'string') {
        return null;
    }
    const match = /^(\d+)/.exec(value);
    return match ? Number(match[1]) / 1000 : null;
}

/**
 * Mains voltage (getNET).
 *
 * Formats:
 * - Safe-T+: "ADC:950 6,16V" -> 6.16
 * - Safe-Tech+: "11,86" -> 11.86
 * - Trio DFR/LS: "363" -> 3.63
 *
 * @param {unknown} value - Raw value
 * @returns {number | null} Volts
 */
function parseNetValue(value) {
    if (typeof value === 'number') {
        return round2(value / 100);
    }
    if (typeof value !== 'string') {
        return null;
    }
    const text = value.trim();
    if (text.includes('ADC:')) {
        const token = text.split(/\s+/).find(part => part.toUpperCase().endsWith('V'));
        return token ? parseCommaDecimal(token.slice(0, -1)) : null;
    }
    if (text.includes(',')) {
        return parseCommaDecimal(text);
    }
    return /^\d+$/.test(text) ? round2(Number(text) / 100) : null;
}

/**
 * Battery voltage (getBAT, getBMA, getBMI).
 *
 * Formats:
 * - Safe-T+: "6,11 4,38 3,90" -> 6.11
 * - Safe-Tech+: "9,36" -> 9.36
 * - Trio DFR/LS: "363" -> 3.63
 *
 * @param {unknown} value - Raw value
 * @returns {number | null} Volts
 */
function parseBatValue(value) {
    if (typeof value === 'number') {
        return round2(value / 100);
    }
    if (typeof value !== 'string') {
        return null;
    }
    const text = value.trim();
    if (text.includes(' ')) {
        return parseCommaDecimal(text.split(/\s+/)[0]);
    }
    if (text.includes(',')) {
        return parseCommaDecimal(text);
    }
    return /^\d+$/.test(text) ? round2(Number(text) / 100) : null;
}

/**
 * Battery level in % from the voltage (getBAT) between getBMI (0 %) and getBMA (100 %).
 *
 * @param {SyrConnectStatus} status - Status
 * @returns {number | null} The level, null without the voltages
 */
function getBatteryLevel(status) {
    const bat = parseBatValue(status.getBAT);
    const bma = parseBatValue(status.getBMA);
    const bmi = parseBatValue(status.getBMI);
    if (bat === null || bat <= 0 || bma === null || bmi === null || bmi > bma) {
        return null;
    }
    if (bat >= bma) {
        return 100;
    }
    return bat > bmi ? Math.round(((bat - bmi) / (bma - bmi)) * 100) : 0;
}

/**
 * Return true if the battery level (getBAP) is a spurious 0 or empty value next to a real battery voltage.
 *
 * Workaround of a firmware bug: some devices report getBAP 0 or empty next to getBAT > 0.
 *
 * @param {SyrConnectStatus} status - Status
 * @param {unknown} value - Value of getBAP
 * @returns {boolean} True if getBAP is no battery level
 */
function isSpuriousBap(status, value) {
    const number = parseFloatValue(value);
    const zero = number !== null ? number === 0 : isEmpty(value);
    if (!zero || status.getBAT === null || status.getBAT === undefined) {
        return false;
    }
    const voltage = parseBatValue(status.getBAT);
    return voltage !== null && voltage > 0;
}

/**
 * Hygiene module setting (getSCF, getCCF, ...): the number before a space or "[".
 *
 * @param {unknown} value - Raw value
 * @returns {number | null} The setting
 */
function parseHygieneModuleValue(value) {
    if (value === null || value === undefined || typeof value === 'boolean') {
        return null;
    }
    const token = String(value).trim().split(/\s+/)[0];
    return token ? parseIntValue(token.split('[')[0]) : null;
}

/**
 * Status of the regeneration (getSTA): reported text or code -> key of the meaning; an unknown text is kept.
 *
 * @param {unknown} value - Raw value
 * @returns {string} The key
 */
function parseStaValue(value) {
    const raw = value === null || value === undefined ? '' : String(value);
    if (/^Płukanie regenerantem \(.*?\)/.test(raw)) {
        return STA_VALUE_MAP['Płukanie regenerantem'];
    }
    if (/^Płukanie szybkie\s*\d+/.test(raw)) {
        return STA_VALUE_MAP['Płukanie szybkie'];
    }
    return STA_VALUE_MAP[raw] ?? raw;
}

/**
 * Remove a prefix like "Vol[L]6530" -> "6530" (getVOL).
 *
 * @param {unknown} value - Raw value
 * @returns {unknown} The cleaned value; null for an empty text
 */
function parseVolValue(value) {
    if (typeof value !== 'string') {
        return value;
    }
    if (!value.trim()) {
        return null;
    }
    const match = /^[A-Za-z]+\[[^\]]+\](.+)$/.exec(value);
    return match ? match[1].trim() : value;
}

/**
 * Language (getLNG): strip an annotation, "0 (0=Deutsch 1=English)" -> "0".
 *
 * @param {unknown} value - Raw value
 * @returns {unknown} The language code
 */
function parseLngValue(value) {
    if (typeof value !== 'string') {
        return value;
    }
    if (!value.trim()) {
        return null;
    }
    const token = value.trim().split(/\s+/)[0];
    return /^[+-]?\d+$/.test(token) ? token : value;
}

/**
 * Pressure (getBAR, getBAR2, getIBA): "4077 mbar" -> 4.077 bar.
 *
 * @param {unknown} value - Raw value
 * @returns {number | null} Bar
 */
function parseMbarValue(value) {
    if (isEmpty(value)) {
        return null;
    }
    const match = /\d+/.exec(String(value));
    return match ? Number(match[0]) / 1000 : null;
}

/**
 * Microleakage pressure drop (getDBD): tenths of a bar -> bar ("10" -> 1.0, "-3" -> -0.3).
 *
 * @param {unknown} value - Raw value
 * @returns {number | null} Bar
 */
function parseDbdValue(value) {
    if (isEmpty(value)) {
        return null;
    }
    const match = /-?\d+/.exec(String(value));
    return match ? Number(match[0]) / 10 : null;
}

/**
 * Remaining regeneration cycle time (getCYT) in minutes: 45 -> 45, "12:30" (minutes:seconds) -> 12.5.
 *
 * @param {unknown} value - Raw value
 * @returns {number | null} Minutes
 */
function parseCytValue(value) {
    if (typeof value === 'string' && value.includes(':')) {
        const match = /^\s*(-?\d+):(-?\d+)\s*$/.exec(value);
        return match ? Number(match[1]) + Number(match[2]) / 60 : null;
    }
    return parseIntValue(value);
}

/**
 * Microleakage test valve open time (getDOM): "1 min" -> 60 seconds; a number stays.
 *
 * @param {unknown} value - Raw value
 * @returns {unknown} Seconds
 */
function parseDomValue(value) {
    if (typeof value === 'string' && value.trim().toLowerCase().endsWith('min')) {
        const number = parseFloatValue(value.trim().slice(0, -3));
        return number === null ? null : number * 60;
    }
    return value;
}

/**
 * Time of the microleakage test (getDTT), stored in UTC: "04:00" -> local "HH:MM" of today.
 *
 * @param {unknown} value - Raw value
 * @param {Date} [now] - Current time, for tests
 * @returns {string | null} Local time
 */
function parseUtcTimeToLocal(value, now = new Date()) {
    const match = /^\s*(\d+):(\d+)\s*$/.exec(String(value ?? ''));
    if (!match) {
        return null;
    }
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (hour > 23 || minute > 59) {
        return null;
    }
    const time = new Date(now.getTime());
    time.setUTCHours(hour, minute, 0, 0);
    return `${String(time.getHours()).padStart(2, '0')}:${String(time.getMinutes()).padStart(2, '0')}`;
}

/**
 * Last regeneration (getLAR): UNIX timestamp -> Date.
 *
 * Most devices send UTC. The models with localTimeTimestamps (LEX Plus) encode their local wall time; it is read in
 * the time zone of the process.
 *
 * @param {SyrConnectModelSignature} signature - Signature of the model
 * @param {unknown} value - Raw value
 * @returns {Date | null} The time, null without a regeneration
 */
function parseLarValue(signature, value) {
    const timestamp = parseIntValue(value);
    if (timestamp === null || timestamp === 0) {
        return null;
    }
    const utc = new Date(timestamp * 1000);
    if (Number.isNaN(utc.getTime())) {
        return null;
    }
    if (!signature.localTimeTimestamps) {
        return utc;
    }
    return new Date(
        utc.getUTCFullYear(),
        utc.getUTCMonth(),
        utc.getUTCDate(),
        utc.getUTCHours(),
        utc.getUTCMinutes(),
        utc.getUTCSeconds(),
    );
}

/**
 * Time zone (getTMZ): quarter hours -> "UTC+hh:mm" ("4" -> "UTC+01:00", "-14" -> "UTC-03:30").
 *
 * @param {unknown} value - Raw value
 * @returns {string | null} The offset
 */
function parseTmzValue(value) {
    const text = String(value ?? '').trim();
    if (!/^[+-]?\d+$/.test(text)) {
        return null;
    }
    const quarters = Number(text);
    if (quarters < -44 || quarters > 48) {
        return null;
    }
    const minutes = Math.abs(quarters * 15);
    const sign = quarters < 0 ? '-' : '+';
    return `UTC${sign}${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/**
 * Permitted weekdays of the regeneration (getRPW): bitmask (bit 1 = Monday) -> short weekday names.
 *
 * @param {unknown} value - Raw value
 * @param {string} [language] - Language of the names
 * @returns {string | null} "0" for no weekday, otherwise e.g. "Mo,Fr"
 */
function parseWeekdayNames(value, language = 'en') {
    const mask = parseIntValue(value);
    if (mask === null) {
        return null;
    }
    if (mask === 0) {
        return '0';
    }
    const format = new Intl.DateTimeFormat(language, { weekday: 'short', timeZone: 'UTC' });
    const names = [];
    for (let day = 0; day < 7; day++) {
        if (mask & (1 << day)) {
            // 2024-01-01 is a Monday
            names.push(format.format(new Date(Date.UTC(2024, 0, 1 + day))));
        }
    }
    return names.join(',');
}

/**
 * Regeneration time as "HH:MM", from getRTH and getRTM or from a combined getRTM.
 *
 * @param {SyrConnectStatus} status - Status
 * @returns {string | null} The time
 */
function getRtmValue(status) {
    const rth = status.getRTH;
    const rtm = status.getRTM;
    if (rtm === null || rtm === undefined || rtm === '') {
        return null;
    }
    /**
     * @param {number} hours - Hours
     * @param {number} minutes - Minutes
     * @returns {string | null} "HH:MM"
     */
    const format = (hours, minutes) =>
        hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59
            ? `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
            : null;
    if (rth === null || rth === undefined || rth === '') {
        if (typeof rtm !== 'string') {
            return null;
        }
        const match = /^\s*(\d{2}):(\d{2})\s*$/.exec(rtm);
        return match ? format(Number(match[1]), Number(match[2])) : null;
    }
    const hours = parseIntValue(rth);
    const minutes = parseIntValue(rtm);
    return hours === null || minutes === null ? null : format(hours, minutes);
}

/**
 * Return the commands that set the regeneration time ("HH:MM").
 *
 * A device with a combined getRTM ("02:30") takes one setRTM, the others setRTH and setRTM as numbers.
 *
 * @param {SyrConnectStatus} status - Status
 * @param {string} option - "HH:MM"
 * @returns {Array<[string, unknown]>} The commands
 */
function buildRtmCommands(status, option) {
    if (!option || typeof option !== 'string') {
        return [];
    }
    const rth = status.getRTH;
    if (
        (rth === null || rth === undefined || rth === '') &&
        typeof status.getRTM === 'string' &&
        status.getRTM.includes(':')
    ) {
        return [['setRTM', option]];
    }
    const match = /^\s*(\d+):(\d+)/.exec(option);
    if (!match) {
        return [];
    }
    return [
        ['setRTH', Number(match[1])],
        ['setRTM', Number(match[2])],
    ];
}

/**
 * Incoming water hardness (getIWH): getIWH if its unit getWHU is reported, otherwise getCND / 35 in °dH.
 *
 * @param {SyrConnectStatus} status - Status
 * @returns {number | null} The hardness in the unit the device reports
 */
function getIwhValue(status) {
    const whu = status.getWHU;
    if (!isEmpty(status.getIWH) && whu !== null && whu !== undefined && whu !== '') {
        const iwh = parseFloatValue(status.getIWH);
        if (iwh !== null) {
            return iwh;
        }
    }
    const cnd = parseFloatValue(status.getCND);
    return cnd === null ? null : cnd / CND_PER_DH;
}

/**
 * Valve shut-off (getAB): true if closed, false if open, null if unknown.
 *
 * Formats:
 * - Older Safe-T: 1 (open), 2 (closed)
 * - Trio and local API: "true"/true (closed), "false"/false (open)
 *
 * @param {SyrConnectStatus} status - Status
 * @returns {boolean | null} Closed
 */
function getAbValue(status) {
    const value = status.getAB;
    if (typeof value === 'boolean') {
        return value;
    }
    if (typeof value === 'number') {
        const code = Math.trunc(value);
        return code === 1 ? false : code === 2 ? true : null;
    }
    if (typeof value === 'string') {
        const text = value.trim().toLowerCase();
        if (text === 'true' || text === 'false') {
            return text === 'true';
        }
        return text === '1' ? false : text === '2' ? true : null;
    }
    return null;
}

/**
 * Return the command that opens or closes the valve, in the format the device reports getAB in.
 *
 * @param {SyrConnectStatus} status - Status
 * @param {boolean} closed - True to close
 * @returns {[string, unknown] | null} The command, null for an unknown format
 */
function buildSetAbCommand(status, closed) {
    const raw = status.getAB;
    const text = typeof raw === 'string' ? raw.trim().toLowerCase() : null;
    if (typeof raw === 'boolean' || text === 'true' || text === 'false') {
        return ['setAB', closed ? 'true' : 'false'];
    }
    if (typeof raw === 'number' || (text !== null && /^\d+$/.test(text))) {
        return ['setAB', closed ? 2 : 1];
    }
    return null;
}

/**
 * Alarm memory (getALM): strip the "Alarms:" prefix ("Alarms:->A4 A4" -> "->A4 A4").
 *
 * @param {unknown} value - Raw value
 * @returns {unknown} The alarm memory
 */
function parseAlarmMemory(value) {
    if (typeof value === 'string' && value.startsWith('Alarms:')) {
        return value.slice('Alarms:'.length).trimStart();
    }
    return value;
}

/**
 * Water hardness range from the conductivity (getCND): "soft" up to 8 °dH, "medium" up to 14 °dH, else "hard".
 *
 * @param {SyrConnectStatus} status - Status
 * @returns {string | null} The range
 */
function getHardnessClass(status) {
    const cnd = parseFloatValue(status.getCND);
    if (cnd === null) {
        return null;
    }
    const hardness = cnd / CND_PER_DH;
    return hardness <= 8 ? 'soft' : hardness <= 14 ? 'medium' : 'hard';
}

/**
 * Firmware version (getVER) as list of numbers: "Safe-T+ V2.00e" -> [2, 0].
 *
 * @param {SyrConnectStatus} status - Status
 * @returns {number[] | null} The version
 */
function getFirmwareVersion(status) {
    const match = /[Vv]([0-9]+(?:\.[0-9]+){0,3})/.exec(String(status.getVER ?? ''));
    return match ? match[1].split('.').map(Number) : null;
}

/**
 * Compare two versions.
 *
 * @param {number[]} version - Version
 * @param {number[]} minimum - Minimum
 * @returns {boolean} True if version >= minimum
 */
function versionAtLeast(version, minimum) {
    for (let index = 0; index < Math.max(version.length, minimum.length); index++) {
        const a = version[index];
        const b = minimum[index];
        if (a === undefined) {
            return false;
        }
        if (b === undefined || a > b) {
            return true;
        }
        if (a < b) {
            return false;
        }
    }
    return true;
}

/**
 * Liters per step of the leak protection level while present (getLE, Safe-T+): 50 from firmware 1.29, else 100.
 *
 * @param {SyrConnectStatus} status - Status
 * @returns {number} Liters per step
 */
function getLeStep(status) {
    const version = getFirmwareVersion(status);
    return version !== null && versionAtLeast(version, [1, 29]) ? 50 : 100;
}

/**
 * Raw values of the leak protection level while present (getLE, Safe-T+).
 *
 * @param {SyrConnectStatus} status - Status
 * @returns {number[]} The raw steps
 */
function getLeRawValues(status) {
    const version = getFirmwareVersion(status);
    const lowest = version !== null && versionAtLeast(version, [1, 39]) ? 2 : 1;
    let highest = getLeStep(status) === 100 ? 15 : 30;
    const leMax = parseIntValue(status.getLE_max);
    if (leMax !== null && leMax > 0) {
        highest = leMax - 1;
    }
    const values = [];
    for (let step = lowest; step <= highest; step++) {
        values.push(step);
    }
    return values;
}

/**
 * Leak protection level while present (getLE): raw step -> liters.
 *
 * @param {SyrConnectStatus} status - Status
 * @param {unknown} value - Raw step
 * @returns {number | null} Liters
 */
function parseLeValue(status, value) {
    const number = parseFloatValue(value);
    if (number === null || !Number.isInteger(number) || number < 1) {
        return null;
    }
    return number * getLeStep(status);
}

/**
 * Cartridge size (getCRS): code -> liters; code 0 (custom, All-in-One+) uses getFCS.
 *
 * @param {SyrConnectStatus} status - Status
 * @returns {number | null} Liters
 */
function getCrsValue(status) {
    if (parseFloatValue(status.getCRS) === 0) {
        return parseFloatValue(status.getFCS);
    }
    return parseCodeValue(CRS_VALUE_MAP, status.getCRS);
}

/**
 * Serial number (getSRN) of a device.
 *
 * @param {SyrConnectStatus} status - Status
 * @returns {string | null} The serial number
 */
function getSerialNumber(status) {
    const serial = status.getSRN;
    return isEmpty(serial) ? null : String(serial);
}

/**
 * Active leak protection profiles (getPAx) with their names (getPNx).
 *
 * @param {SyrConnectStatus} status - Status
 * @returns {Map<number, string>} Profile number -> name
 */
function getActiveLeakProtectionProfiles(status) {
    const profiles = new Map();
    for (const number of LEAK_PROTECTION_PROFILES) {
        if (isValueTrue(status[`getPA${number}`])) {
            profiles.set(number, String(status[`getPN${number}`] || number));
        }
    }
    return profiles;
}

/**
 * Return whether a measuring sensor is active (getTSD, getPSD, getCSD).
 *
 * Before dk 1100 the devices report "0" for active; from dk 1100 on "True" for active.
 *
 * @param {SyrConnectModelSignature} signature - Signature of the model
 * @param {unknown} value - Raw value
 * @returns {boolean | null} Active, null for an empty value
 */
function isMeasuringSensorActive(signature, value) {
    if (isEmpty(value)) {
        return null;
    }
    return signature.dk !== null && signature.dk >= 1100 ? isValueTrue(value) : !isValueTrue(value);
}

module.exports = {
    CAS_VALUE_MAP,
    CRS_VALUE_MAP,
    T1_VALUE_MAP,
    UL_VALUE_MAP,
    LEAK_PROTECTION_PROFILES,
    isEmpty,
    isEmptyIp,
    parseCodeValue,
    parseAvoValue,
    parseNetValue,
    parseBatValue,
    getBatteryLevel,
    isSpuriousBap,
    parseHygieneModuleValue,
    parseStaValue,
    parseVolValue,
    parseLngValue,
    parseMbarValue,
    parseDbdValue,
    parseCytValue,
    parseDomValue,
    parseUtcTimeToLocal,
    parseLarValue,
    parseTmzValue,
    parseWeekdayNames,
    getRtmValue,
    buildRtmCommands,
    getIwhValue,
    getAbValue,
    buildSetAbCommand,
    parseAlarmMemory,
    getHardnessClass,
    getLeStep,
    getLeRawValues,
    parseLeValue,
    getCrsValue,
    getSerialNumber,
    getActiveLeakProtectionProfiles,
    isMeasuringSensorActive,
};
