'use strict';

/**
 * Numbers in the status values.
 *
 * The devices report numbers as text in the cloud and as numbers or text locally. A text counts as number only in
 * the plain decimal format ("5", "-3.5", "1e3"); JavaScript's Number() also takes "0x10", "" and " ", which no device
 * means as a number.
 */

const DECIMAL = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

/**
 * Return a status value as number, or null if it is no number.
 *
 * Formats:
 * - Text or number: "5.5", 5.5 -> 5.5
 * - Boolean of the local API: true -> 1
 * - Missing or no number: null, "", "x", "0x10", [1] -> null
 *
 * @param {unknown} value - Status value
 * @returns {number | null} The number
 */
function parseFloatValue(value) {
    if (typeof value === 'boolean') {
        return value ? 1 : 0;
    }
    if (typeof value === 'number') {
        return Number.isNaN(value) ? null : value;
    }
    if (typeof value !== 'string') {
        return null;
    }
    const text = value.trim();
    return DECIMAL.test(text) ? Number(text) : null;
}

/**
 * Return a status value as integer, cut off like int(float()), or null if it is no finite number.
 *
 * Formats:
 * - Integer: "90", "90.0", 90 -> 90
 * - Fraction: "90.5" -> 90
 * - Missing or no number: null, "", "x", [1] -> null
 *
 * @param {unknown} value - Status value
 * @returns {number | null} The integer
 */
function parseIntValue(value) {
    const number = parseFloatValue(value);
    return number === null || !Number.isFinite(number) ? null : Math.trunc(number);
}

/**
 * Return a status value as boolean.
 *
 * The cloud reports flags as text ("1", "0", "True", "false"), the local API as boolean or number. Unknown values
 * count as false.
 *
 * @param {unknown} value - Status value
 * @returns {boolean} The flag
 */
function isValueTrue(value) {
    if (typeof value === 'boolean') {
        return value;
    }
    if (typeof value === 'number') {
        return Number.isFinite(value) && Math.trunc(value) !== 0;
    }
    if (typeof value === 'string') {
        const text = value.trim().toLowerCase();
        if (text === '1' || text === 'true') {
            return true;
        }
        if (text === '0' || text === 'false') {
            return false;
        }
        const number = parseIntValue(text);
        return number !== null && number !== 0;
    }
    return false;
}

module.exports = { parseFloatValue, parseIntValue, isValueTrue };
