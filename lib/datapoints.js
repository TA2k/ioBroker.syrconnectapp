'use strict';

/**
 * The states of a device: which ones it gets, their object definitions, their values and the commands a write sends.
 *
 * The allowlists of the device profiles, the descriptions of the values and the texts come from lib/data/*.json, which
 * are generated and never edited by hand. A key that is in no allowlist never becomes a state.
 *
 * Channels of a device:
 * - status: measured values, states and technical values (firmware, network, counters)
 * - settings: settings the device takes (writable)
 * - remote: commands (buttons), the shut-off valve and the firmware update
 *
 * @typedef {import('./syrconnect/models').SyrConnectStatus} SyrConnectStatus
 * @typedef {import('./syrconnect/models').SyrConnectModelSignature} SyrConnectModelSignature
 * @typedef {[string, unknown]} SyrConnectCommand
 * @typedef {{ [lang: string]: string }} Translated
 * @typedef {object} DeviceContext
 * @property {SyrConnectModelSignature} signature - Signature of the model
 * @property {string | null} profile - Name of the device profile, null without one
 * @property {SyrConnectStatus} status - Status of the device
 * @property {boolean} local - True for the local API
 * @property {string | number} clearValue - Value that acknowledges a code ("FF" cloud, 255 local)
 * @property {string} language - Language of the labels of the states
 * @property {Set<string>} existing - Ids of the states that exist already, relative to the device
 * @typedef {object} Datapoint
 * @property {string} id - Id relative to the device, e.g. "status.getFLO"
 * @property {Record<string, any>} common - Common part of the state object
 * @property {unknown} value - Value; undefined keeps the last value
 * @property {((value: unknown) => SyrConnectCommand[]) | undefined} [write] - Commands of a write; throws WriteRefused
 */

const datapointData = require('./data/datapoints.json');
const i18n = require('./data/i18n.json');
const profileData = require('./data/profiles.json');
const lib = require('./syrconnect');

const { isValueTrue, parseFloatValue, parseIntValue, isEmpty } = lib;

/** Error of a write the device would not take now; its message is shown in the log. */
class WriteRefused extends Error {}

const SENSORS = /** @type {Record<string, any>} */ (datapointData.sensor);
const BINARY_SENSORS = /** @type {Record<string, any>} */ (datapointData.binarySensor);
const BINARY_KEYS = new Set(datapointData.allowlists.binarySensor);
const PA_GROUP_PREFIXES = ['getPA', 'getPV', 'getPT', 'getPF', 'getPN', 'getPM', 'getPW', 'getPB', 'getPR'];
const PA_GROUP_PATTERN = /^get(PV|PT|PF|PN|PM|PW|PB|PR)([1-8])$/;
const NON_NUMERIC_DEVICE_CLASSES = new Set(['enum', 'timestamp', 'date']);
const DAYS_PER_WEEK = 7;
/** Sensors without unit whose values are text: lists, names, addresses and dates */
const TEXT_SENSOR_KEYS = new Set([
    'getALN',
    'getALW',
    'getEGW',
    'getEIP',
    'getMAC1',
    'getMAC2',
    'getMTF',
    'getPN1',
    'getPN2',
    'getPN3',
    'getPN4',
    'getPN5',
    'getPN6',
    'getPN7',
    'getPN8',
    'getSRH',
    'getSRV',
    'getWGW',
    'getWIP',
]);

/** Roles of the device classes of the values */
const ROLES = /** @type {Record<string, string>} */ ({
    battery: 'value.battery',
    humidity: 'value.humidity',
    pressure: 'value.pressure',
    temperature: 'value.temperature',
    voltage: 'value.voltage',
    volume_flow_rate: 'value.flow',
    water: 'value.volume',
    timestamp: 'value.time',
});

/**
 * Return a text of lib/data/i18n.json in all languages.
 *
 * @param {string} platform - Platform, e.g. "sensor"
 * @param {string} key - Key, e.g. "getFLO"
 * @returns {Translated | string} The name
 */
function translatedName(platform, key) {
    return /** @type {any} */ (i18n)[platform]?.[key.toLowerCase()]?.name ?? key;
}

/**
 * Return the labels of the states of a key in a language.
 *
 * @param {string} platform - Platform, e.g. "sensor"
 * @param {string} key - Key
 * @param {string} language - Language
 * @returns {Record<string, string>} State -> label
 */
function stateLabels(platform, key, language) {
    const states = /** @type {any} */ (i18n)[platform]?.[key.toLowerCase()]?.states ?? {};
    /** @type {Record<string, string>} */
    const labels = {};
    for (const [state, texts] of Object.entries(states)) {
        labels[state] = /** @type {Record<string, string>} */ (texts)[language] ?? /** @type {any} */ (texts).en;
    }
    return labels;
}

/**
 * Return the allowlist of a platform for the device profile; null in the profile means the global allowlist.
 *
 * @param {string | null} profile - Device profile
 * @param {string} platform - Platform, e.g. "select"
 * @param {Iterable<string>} globalKeys - Global allowlist
 * @returns {Set<string>} The allowlist
 */
function allowlist(profile, platform, globalKeys) {
    const keys = profile ? /** @type {any} */ (profileData.profiles)[profile]?.[platform] : null;
    return new Set(keys ?? globalKeys);
}

/**
 * Return the device profile of a model.
 *
 * @param {string} modelName - Name of the signature
 * @returns {string | null} The profile
 */
function profileOf(modelName) {
    return /** @type {Record<string, string | null>} */ (profileData.models)[modelName] ?? null;
}

// --- Sensors ---------------------------------------------------------------------------------------------------

/**
 * Return true if a status value is shown as sensor, see hiddenWhen.
 *
 * @param {SyrConnectStatus} status - Status
 * @param {string} key - Key
 * @param {unknown} value - Value
 * @returns {boolean} True if visible
 */
function isSensorVisible(status, key, value) {
    const group = PA_GROUP_PATTERN.exec(key);
    if (group && !isValueTrue(status[`getPA${group[2]}`])) {
        return false;
    }
    if (key === 'getBAP' && lib.isSpuriousBap(status, value)) {
        return false;
    }
    const hiddenWhen = SENSORS[key]?.hiddenWhen;
    if (hiddenWhen === 'always') {
        return false;
    }
    if (hiddenWhen === 'empty') {
        return !isEmpty(value);
    }
    if (hiddenWhen === 'empty_ip') {
        return !lib.isEmptyIp(value);
    }
    return true;
}

/**
 * Return true for a value a state can show: text, number or boolean.
 *
 * @param {unknown} value - Value
 * @returns {boolean} True if it can be shown
 */
function isScalar(value) {
    return ['string', 'number', 'boolean'].includes(typeof value);
}

/**
 * Return the sensor keys of a device, in the order of the status.
 *
 * A state that exists already stays while its value is empty, so its history and settings are kept.
 *
 * @param {DeviceContext} ctx - Device
 * @returns {string[]} The keys
 */
function sensorKeys(ctx) {
    const { signature, profile, status, existing } = ctx;
    const supported = allowlist(profile, 'sensor', datapointData.allowlists.sensor);
    const handled = new Set(signature.cartridgeDependentKeys);
    /** @type {string[]} */
    const keys = [];
    if (status.dst !== null && status.dst !== undefined) {
        keys.push('dst');
    }
    for (const number of lib.LEAK_PROTECTION_PROFILES) {
        const group = PA_GROUP_PREFIXES.map(prefix => `${prefix}${number}`);
        group.forEach(key => handled.add(key));
        if (isValueTrue(status[`getPA${number}`])) {
            keys.push(...group.filter(key => supported.has(key) && key in status));
        }
    }
    for (const [key, value] of Object.entries(status)) {
        if (!supported.has(key) || BINARY_KEYS.has(key) || key === 'dst' || handled.has(key)) {
            continue;
        }
        if (existing.has(sensorId(key))) {
            if (SENSORS[key]?.hiddenWhen !== 'always' && (value === null || isScalar(value))) {
                keys.push(key);
            }
            continue;
        }
        if (!isSensorVisible(status, key, value)) {
            continue;
        }
        const number = parseFloatValue(value);
        if (key === 'getSRO' && (number === null || !Number.isInteger(number))) {
            continue;
        }
        if (key === 'getFFM' && (number === null || number < 1)) {
            continue;
        }
        if (isScalar(value)) {
            keys.push(key);
        }
    }
    for (const key of [...signature.reportedCartridgeKeys(status)].sort()) {
        if (supported.has(key) && !isEmpty(status[key])) {
            keys.push(key);
        }
    }
    if (
        !('getBAP' in status) &&
        supported.has('getBAP') &&
        ['getBAT', 'getBMA', 'getBMI'].every(key => status[key] !== null && status[key] !== undefined)
    ) {
        keys.push('getBAP');
    }
    if (supported.has('getCND_class') && parseFloatValue(status.getCND) !== null) {
        keys.push('getCND_class');
    }
    return keys;
}

/**
 * Return the id of a sensor state.
 *
 * @param {string} key - Key
 * @returns {string} The id
 */
function sensorId(key) {
    return `status.${key}`;
}

/**
 * Return the unit, scale and name of a sensor for the model and the status.
 *
 * @param {DeviceContext} ctx - Device
 * @param {string} key - Key
 * @returns {{ unit: string | null, divideBy: number, multiplyBy: number, hardnessFactor: number, nameKey: string,
 *     deviceClass: string | null }} The presentation
 */
function sensorPresentation(ctx, key) {
    const { signature, status } = ctx;
    const description = SENSORS[key];
    let unit = description.unit;
    let deviceClass = description.deviceClass;
    let nameKey = key;
    let hardnessFactor = 1;
    if (key === 'getIWH' || key === 'getOWH') {
        unit = signature.whuUnit(status.getWHU);
    }
    if (key === 'getIWH' || key === 'getOHW') {
        hardnessFactor = signature.hardnessFactor(status.getWHU);
        if (hardnessFactor !== 1) {
            unit = signature.whuUnit(status.getWHU);
        }
    }
    if (key === 'getBAT' && signature.batInPercent) {
        unit = '%';
        deviceClass = 'battery';
        nameKey = 'getBAP';
    }
    if (key === 'getBAR' && signature.barIsSystemPressure) {
        nameKey = 'getbar_system';
    }
    const hardnessDivisor = key === 'getIWH' || key === 'getOWH' ? signature.hardnessDivisor(status.getWHU) : 1;
    let multiplyBy = signature.valueFactors[key] ?? description.multiplyBy;
    // ioBroker names no unit for weeks, and "w" reads as watts; the salt supply (getSS1-getSS3) is shown in days
    if (unit === 'w') {
        unit = 'd';
        multiplyBy *= DAYS_PER_WEEK;
    }
    return {
        unit,
        deviceClass,
        nameKey,
        hardnessFactor,
        divideBy: (signature.valueDivisors[key] ?? description.divideBy) * hardnessDivisor,
        multiplyBy,
    };
}

/**
 * Return true if a sensor needs a number (unit, state class, precision or a numeric device class).
 *
 * @param {Record<string, any>} description - Sensor description
 * @param {string | null} unit - Unit
 * @param {string | null} deviceClass - Device class
 * @returns {boolean} True if numeric
 */
function expectsNumber(description, unit, deviceClass) {
    if (deviceClass && NON_NUMERIC_DEVICE_CLASSES.has(deviceClass)) {
        return false;
    }
    return Boolean(description.stateClass || unit || description.precision !== null || deviceClass);
}

/**
 * Value functions of the sensors with a special format: (context, value, presentation) -> value.
 *
 * @type {Record<string, (ctx: DeviceContext, value: any, numeric: (value: unknown) => unknown) => unknown>}
 */
const VALUE_FUNCTIONS = {
    ab: ctx => lib.getAbValue(ctx.status),
    ala: (ctx, value) => mapCode(value, ctx.signature.alarmMeaning(value), 'no_alarm'),
    not: (ctx, value) => mapCode(value, ctx.signature.notificationMeaning(value), 'no_notification'),
    wrn: (ctx, value) => mapCode(value, ctx.signature.warningMeaning(value), 'no_warning'),
    alm: (ctx, value) => {
        const meaning = ctx.signature.alarmMeaning(value);
        if (meaning !== null) {
            return meaning;
        }
        return isEmpty(value) ? 'no_alarm' : lib.parseAlarmMemory(value);
    },
    avo: (_ctx, value) => lib.parseAvoValue(value),
    bap: (ctx, value, numeric) => (isEmpty(value) ? lib.getBatteryLevel(ctx.status) : numeric(value)),
    bar: (_ctx, value) => lib.parseMbarValue(value),
    bat: (ctx, value) => (ctx.signature.batInPercent ? parseIntValue(value) : lib.parseBatValue(value)),
    net: (_ctx, value) => lib.parseNetValue(value),
    cnd_class: ctx => lib.getHardnessClass(ctx.status),
    iwh: (ctx, _value, numeric) => numeric(lib.getIwhValue(ctx.status)),
    whu: (ctx, value) => ctx.signature.whuUnit(value),
    vol: (_ctx, value, numeric) => numeric(lib.parseVolValue(value)),
    sta: (_ctx, value) => lib.parseStaValue(value),
    cyt: (_ctx, value) => lib.parseCytValue(value),
    lar: (ctx, value) => lib.parseLarValue(ctx.signature, value)?.getTime() ?? null,
    rpw: (ctx, value) => lib.parseWeekdayNames(value, ctx.language),
    rtm: ctx => lib.getRtmValue(ctx.status),
    dbd: (_ctx, value) => lib.parseDbdValue(value),
    dom: (_ctx, value, numeric) => numeric(lib.parseDomValue(value)),
    dtt: (_ctx, value) => lib.parseUtcTimeToLocal(value),
    le: (ctx, value) => lib.parseLeValue(ctx.status, value),
    t: (_ctx, value) => lib.parseCodeValue(lib.T1_VALUE_MAP, value),
    ul: (_ctx, value) => lib.parseCodeValue(lib.UL_VALUE_MAP, value),
    cas: (_ctx, value) => lib.parseCodeValue(lib.CAS_VALUE_MAP, value),
    leak_protection_flag: (_ctx, value) => (isEmpty(value) ? null : isValueTrue(value)),
    hygiene_module: (_ctx, value, numeric) => {
        const number = lib.parseHygieneModuleValue(value);
        return number === null ? null : numeric(number);
    },
    lng: (_ctx, value) => {
        const language = parseIntValue(lib.parseLngValue(value));
        return language === null ? null : String(language);
    },
    tmz: (_ctx, value) => lib.parseTmzValue(value),
    crs: ctx => lib.getCrsValue(ctx.status),
    crt: (ctx, value) => (isEmpty(value) || ctx.signature.isWaterTreatmentOff(ctx.status) ? 'none' : String(value)),
    rcd: (_ctx, value) => (value === null || value === undefined || value === '' ? 'undefined' : String(value)),
};

/** Value functions whose result is text */
const TEXT_VALUE_FUNCTIONS = new Set([
    'ala',
    'not',
    'wrn',
    'alm',
    'cnd_class',
    'whu',
    'sta',
    'rpw',
    'rtm',
    'dtt',
    'lng',
    'tmz',
    'crt',
    'rcd',
]);
/** Value functions whose result is a boolean */
const BOOLEAN_VALUE_FUNCTIONS = new Set(['ab', 'leak_protection_flag']);

/**
 * Map an alarm, notification or warning code to the key of its meaning; an unknown code stays as it is.
 *
 * @param {unknown} raw - Code
 * @param {string | null} meaning - Meaning for the model
 * @param {string} noCode - Key of "no code"
 * @returns {string | null} The key
 */
function mapCode(raw, meaning, noCode) {
    if (raw === null || raw === undefined) {
        return null;
    }
    if (meaning) {
        return meaning;
    }
    const text = String(raw);
    if (text.trim() !== '' && !lib.isCodeActive(raw)) {
        return noCode;
    }
    return text.trim() !== '' ? text : null;
}

/**
 * Return the state of a sensor.
 *
 * @param {DeviceContext} ctx - Device
 * @param {string} key - Key
 * @returns {Datapoint} The state
 */
function sensorDatapoint(ctx, key) {
    const description = SENSORS[key];
    const presentation = sensorPresentation(ctx, key);
    const numericSensor = expectsNumber(description, presentation.unit, presentation.deviceClass);
    /** @param {unknown} value - Raw value */
    const numeric = value => {
        const number = typeof value === 'boolean' ? null : parseFloatValue(value);
        if (number === null) {
            if (typeof value === 'string' && value.trim() !== '' && !numericSensor) {
                return value;
            }
            return null;
        }
        const scaled = (number / presentation.divideBy) * presentation.multiplyBy;
        return presentation.hardnessFactor !== 1 ? lib.roundHardness(scaled * presentation.hardnessFactor) : scaled;
    };
    const raw = ctx.status[key];
    let value;
    let type;
    if (key === 'dst') {
        value = raw === null || raw === undefined ? null : String(parseIntValue(raw) ?? raw);
        type = 'string';
    } else if (description.valueFn) {
        value = VALUE_FUNCTIONS[description.valueFn](ctx, raw, numeric);
        type = TEXT_VALUE_FUNCTIONS.has(description.valueFn)
            ? 'string'
            : BOOLEAN_VALUE_FUNCTIONS.has(description.valueFn)
              ? 'boolean'
              : 'number';
        if (type === 'number' && typeof value === 'string') {
            value = numericSensor ? null : value;
        }
    } else if (description.keepAsString || (!numericSensor && TEXT_SENSOR_KEYS.has(key))) {
        value = raw === null || raw === undefined ? null : String(raw);
        type = 'string';
    } else {
        const number = numeric(raw);
        value = typeof number === 'number' ? number : null;
        type = 'number';
    }
    const states = stateLabels('sensor', presentation.nameKey, ctx.language);
    /** @type {Record<string, any>} */
    const common = {
        name: translatedName('sensor', presentation.nameKey),
        type,
        role: sensorRole(description, presentation.deviceClass, type, key),
        read: true,
        write: false,
    };
    if (presentation.unit) {
        common.unit = presentation.unit;
    }
    if (Object.keys(states).length) {
        common.states = states;
    }
    return { id: sensorId(key), common, value: value ?? undefined };
}

/**
 * Return the role of a sensor.
 *
 * @param {Record<string, any>} description - Description
 * @param {string | null} deviceClass - Device class
 * @param {string} type - Type of the state
 * @param {string} key - Key
 * @returns {string} The role
 */
function sensorRole(description, deviceClass, type, key) {
    if (key === 'dst') {
        return 'info.status';
    }
    if (key === 'getVER') {
        return 'info.firmware';
    }
    if (key === 'getSRN') {
        return 'info.serial';
    }
    if (['getMAC', 'getMAC1', 'getMAC2'].includes(key)) {
        return 'info.mac';
    }
    if (['getIPA', 'getWIP', 'getEIP'].includes(key)) {
        return 'info.ip';
    }
    if (['getALA', 'getALM'].includes(key)) {
        return 'text';
    }
    if (deviceClass && ROLES[deviceClass]) {
        return ROLES[deviceClass];
    }
    if (type === 'boolean') {
        return 'indicator';
    }
    return type === 'number' ? 'value' : 'text';
}

// --- Binary sensors --------------------------------------------------------------------------------------------

/**
 * Return the binary sensors of a device.
 *
 * @param {DeviceContext} ctx - Device
 * @returns {Datapoint[]} The states
 */
function binarySensorDatapoints(ctx) {
    const { signature, profile, status } = ctx;
    const supported = allowlist(profile, 'binarySensor', datapointData.allowlists.binarySensor);
    /** @type {Datapoint[]} */
    const datapoints = [];
    for (const [key, description] of Object.entries(BINARY_SENSORS)) {
        if (!supported.has(key) || !(key in status)) {
            continue;
        }
        if (description.hiddenWhen === 'empty' && isEmpty(status[key]) && !ctx.existing.has(`status.${key}`)) {
            continue;
        }
        const value =
            description.isOnFn === 'is_measuring_sensor_active'
                ? lib.isMeasuringSensorActive(signature, status[key])
                : isValueTrue(status[key]);
        datapoints.push({
            id: `status.${key}`,
            common: {
                name: translatedName('binarySensor', key),
                type: 'boolean',
                role: description.deviceClass === 'running' ? 'indicator.working' : 'indicator',
                read: true,
                write: false,
            },
            value: value ?? undefined,
        });
    }
    return datapoints;
}

// --- Selects ---------------------------------------------------------------------------------------------------

/**
 * Return the unit of a key for the labels of select options.
 *
 * @param {string} key - Key
 * @returns {string} The unit
 */
function optionUnit(key) {
    return SENSORS[key]?.unit ?? '';
}

/**
 * Format a number for a label: whole numbers without decimals.
 *
 * @param {number} value - Number
 * @returns {string} The text
 */
function formatNumber(value) {
    return Number.isInteger(value) ? String(value) : String(Math.round(value * 1000) / 1000);
}

/**
 * Return a label with unit.
 *
 * @param {number} value - Value
 * @param {string} unit - Unit
 * @returns {string} The label
 */
function withUnit(value, unit) {
    return unit ? `${formatNumber(value)} ${unit}` : formatNumber(value);
}

/**
 * Return the option keys of a select whose options are the raw values: "off" for the value that switches it off,
 * "minus_<n>" for a negative value, otherwise the value as text. The labels come from the translations.
 *
 * @param {SyrConnectModelSignature} signature - Signature
 * @param {string} key - Key
 * @param {number[] | null} [values] - Raw values, default all values of the setting
 * @returns {Array<[string, number]>} (option key, raw value), ascending
 */
function codeOptions(signature, key, values) {
    const raw = new Set(values ?? signature.allowedValues(key) ?? []);
    const off = signature.offValue(key);
    if (off !== null) {
        raw.add(off);
    }
    return [...raw]
        .sort((a, b) => a - b)
        .map(value => [value === off ? 'off' : value < 0 ? `minus_${-value}` : String(value), value]);
}

/**
 * Build a select state with number values.
 *
 * @param {string} key - Key
 * @param {Array<[number, string]>} options - (raw value, label)
 * @param {number | null} current - Current raw value
 * @param {(raw: number) => SyrConnectCommand[]} [commands] - Commands of a raw value, default set<KEY>
 * @returns {Datapoint} The state
 */
function numberSelect(key, options, current, commands) {
    /** @type {Record<string, string>} */
    const states = {};
    for (const [raw, label] of options) {
        if (!(String(raw) in states)) {
            states[String(raw)] = label;
        }
    }
    return {
        id: `settings.${key}`,
        common: {
            name: translatedName('select', key),
            type: 'number',
            role: 'level.mode',
            read: true,
            write: true,
            states,
        },
        value: current ?? undefined,
        write: value => {
            const raw = parseIntValue(value);
            if (raw === null || !(String(raw) in states)) {
                throw new WriteRefused(`${String(value)} is no option of ${key}`);
            }
            return commands ? commands(raw) : [[lib.setCommand(key), raw]];
        },
    };
}

/**
 * Build a select whose options are code options with translated labels.
 *
 * @param {DeviceContext} ctx - Device
 * @param {string} key - Key
 * @param {Array<[string, number]>} options - (option key, raw value)
 * @param {number | null} [current] - Current raw value, default the status value
 * @returns {Datapoint} The state
 */
function codeSelect(ctx, key, options, current) {
    const labels = stateLabels('select', key, ctx.language);
    return numberSelect(
        key,
        options.map(([option, raw]) => [raw, labels[option] ?? option]),
        current === undefined ? parseIntValue(ctx.status[key]) : current,
    );
}

/**
 * Build a select of numbers with unit (raw value * factor / scale).
 *
 * @param {DeviceContext} ctx - Device
 * @param {string} key - Key
 * @param {number[]} values - Raw values
 * @param {{ scale?: number, factor?: number, unit?: string }} [options] - Display of the values
 * @returns {Datapoint} The state
 */
function unitSelect(ctx, key, values, { scale = 1, factor = 1, unit = optionUnit(key) } = {}) {
    return numberSelect(
        key,
        values.map(raw => [raw, withUnit((raw * factor) / scale, unit)]),
        parseIntValue(ctx.status[key]),
    );
}

/**
 * Return the values lowest..highest in steps.
 *
 * @param {number} lowest - Lowest
 * @param {number} highest - Highest
 * @param {number} [step] - Step
 * @returns {number[]} The values
 */
function range(lowest, highest, step = 1) {
    const values = [];
    for (let value = lowest; value <= highest; value += step) {
        values.push(value);
    }
    return values;
}

/**
 * Build the select of a water hardness, in the unit of getWHU.
 *
 * @param {DeviceContext} ctx - Device
 * @param {string} key - getIWH, getOWH or getOHW
 * @returns {Datapoint | null} The state
 */
function hardnessSelect(ctx, key) {
    const { signature, status } = ctx;
    const unit = signature.whuUnit(status.getWHU) ?? '';
    if (!(key in signature.hardnessRanges)) {
        const values = signature.allowedValues(key);
        return values ? unitSelect(ctx, key, range(values[0], values[values.length - 1]), { unit }) : null;
    }
    const hardnessRange = signature.hardnessRange(key, status.getWHU);
    if (!hardnessRange) {
        return null;
    }
    const factor = signature.hardnessFactor(status.getWHU);
    const [lowest, highestOfUnit, step] = hardnessRange;
    let highest = highestOfUnit;
    const rawWater = parseIntValue(status.getIWH);
    if (key !== 'getIWH' && rawWater !== null) {
        highest = Math.min(highest, lib.roundHardness(rawWater * factor));
    }
    /** @type {Array<[number, string]>} */
    const options = range(lowest, highest, step).map(value => [
        lib.roundHardness(value / factor),
        withUnit(value, unit),
    ]);
    return numberSelect(key, options, parseIntValue(status[key]), raw => {
        /** @type {SyrConnectCommand[]} */
        const commands = [[lib.setCommand(key), raw]];
        // A raw water hardness below the soft water hardness lowers the soft water hardness with it
        if (key === 'getIWH') {
            for (const softKey of ['getOHW', 'getOWH']) {
                const soft = parseIntValue(status[softKey]);
                if (signature.hardnessRange(softKey, status.getWHU) && soft !== null && soft > raw) {
                    commands.push([lib.setCommand(softKey), raw]);
                }
            }
        }
        return commands;
    });
}

/**
 * Build the select of the start or stop temperature of the temperature flushing (getTTT, getF2W, HygBox).
 *
 * The range follows the water type (getWTY); start and stop keep a distance.
 *
 * @param {DeviceContext} ctx - Device
 * @param {string} key - getTTT or getF2W
 * @returns {Datapoint | null} The state
 */
function flushingTemperatureSelect(ctx, key) {
    const { status } = ctx;
    const waterType = parseIntValue(status.getWTY);
    const temperatureRange = waterType === null ? null : lib.protocol.flushingTemperatureRanges[String(waterType)];
    if (!temperatureRange) {
        return null;
    }
    let [low, high] = temperatureRange;
    const isStart = key === 'getTTT';
    const other = parseIntValue(status[isStart ? 'getF2W' : 'getTTT']);
    if (other !== null) {
        if (isStart === (waterType === 1)) {
            low = Math.max(low, other + lib.protocol.flushingTemperatureGap);
        } else {
            high = Math.min(high, other - lib.protocol.flushingTemperatureGap);
        }
    }
    return low <= high ? unitSelect(ctx, key, range(low, high)) : null;
}

/**
 * Return the selects of a device.
 *
 * A select is only created when the device profile lists its key and the device reports a valid value for it.
 *
 * @param {DeviceContext} ctx - Device
 * @returns {Datapoint[]} The states
 */
function selectDatapoints(ctx) {
    const { signature, profile, status } = ctx;
    const supported = allowlist(profile, 'select', []);
    /** @type {Datapoint[]} */
    const datapoints = [];
    /** @param {Datapoint | null} datapoint - State to add */
    const add = datapoint => {
        if (datapoint) {
            datapoints.push(datapoint);
        }
    };
    /**
     * @param {string} key - Key
     * @param {(value: unknown) => boolean} [isValid] - Check of the value, default a number
     * @returns {boolean} True if the profile lists the key and its value is valid
     */
    const allowed = (key, isValid = value => parseFloatValue(value) !== null) =>
        supported.has(key) && isValid(status[key]);
    /** @param {unknown} value - Value */
    const isInteger = value => parseIntValue(value) !== null;
    /** @param {string} key - Key */
    const values = key => signature.allowedValues(key) ?? [];
    /** @param {string} key - Key */
    const steps = key => {
        if (allowed(key) && values(key).length) {
            add(unitSelect(ctx, key, values(key)));
        }
    };
    /**
     * @param {string} key - Key
     * @param {number} [scale] - Scale of the display
     */
    const fullRange = (key, scale = 1) => {
        const keyValues = values(key);
        if (allowed(key) && keyValues.length) {
            add(unitSelect(ctx, key, range(keyValues[0], keyValues[keyValues.length - 1]), { scale }));
        }
    };
    /**
     * @param {string} key - Key
     * @param {(value: unknown) => boolean} [isValid] - Check of the value
     */
    const codes = (key, isValid) => {
        if (allowed(key, isValid)) {
            add(codeSelect(ctx, key, codeOptions(signature, key)));
        }
    };
    /** @param {string} key - Key */
    const limitedCodes = key => {
        if (allowed(key)) {
            const options = codeOptions(signature, key, signature.limitedValues(key, status));
            const off = signature.offValue(key);
            // The off option can always be selected
            if (off !== null && !options.some(([, raw]) => raw === off)) {
                options.unshift(['off', off]);
            }
            add(codeSelect(ctx, key, options));
        }
    };

    // Active leak protection profile (getPRF)
    const profiles = lib.getActiveLeakProtectionProfiles(status);
    if (supported.has('getPRF') && profiles.size) {
        add(numberSelect('getPRF', [...profiles], parseIntValue(status.getPRF)));
    }
    // Display rotation (getSRO)
    if (allowed('getSRO', isInteger)) {
        const labels = stateLabels('select', 'getSRO', ctx.language);
        add(
            numberSelect(
                'getSRO',
                [0, 90, 180, 270].map(raw => [raw, labels[String(raw)] ?? String(raw)]),
                parseIntValue(status.getSRO),
            ),
        );
    }
    // Language of the device (getLNG), also with the languages appended ("0 (0=Deutsch 1=English)")
    if (allowed('getLNG', value => isInteger(lib.parseLngValue(value)))) {
        add(
            codeSelect(
                ctx,
                'getLNG',
                codeOptions(signature, 'getLNG'),
                parseIntValue(lib.parseLngValue(status.getLNG)),
            ),
        );
    }

    // Regeneration time (getRTM), interval (getRPD) and mode (getRMO)
    if (supported.has('getRTM') && !isEmpty(status.getRTM)) {
        add(regenerationTimeSelect(ctx));
    }
    if (signature.maximumRegenerationInterval !== null && allowed('getRPD') && parseFloatValue(status.getRPD) !== 0) {
        add(unitSelect(ctx, 'getRPD', range(1, signature.maximumRegenerationInterval)));
    }
    if (allowed('getRMO', isInteger) && (parseIntValue(status.getRMO) ?? 0) >= 1) {
        add(codeSelect(ctx, 'getRMO', codeOptions(signature, 'getRMO')));
    }

    // Salt amounts (getSV1-3)
    if (signature.maximumSaltVolume !== null) {
        for (const key of ['getSV1', 'getSV2', 'getSV3']) {
            if (allowed(key)) {
                add(unitSelect(ctx, key, range(0, signature.maximumSaltVolume)));
            }
        }
    }

    // Water hardness (getIWH, getOWH); the soft water hardness of a cartridge comes with the cartridge keys
    for (const key of ['getIWH', 'getOWH']) {
        if (allowed(key) && !signature.cartridgeDependentKeys.has(key)) {
            add(hardnessSelect(ctx, key));
        }
    }

    // Cartridges and filling (MuCo filling, All-in-One+)
    if (allowed('getCRS', isInteger)) {
        /** @type {Array<[number, string]>} */
        const options = Object.entries(lib.CRS_VALUE_MAP).map(([raw, liters]) => [
            Number(raw),
            withUnit(liters, optionUnit('getCRS')),
        ]);
        if (supported.has('getFCS')) {
            options.push([0, stateLabels('select', 'getCRS', ctx.language).custom ?? 'custom']);
        }
        add(numberSelect('getCRS', options, parseIntValue(status.getCRS)));
    }
    if (supported.has('getCRT') && 'getCRT' in status) {
        add(cartridgeTypeSelect(ctx));
    }
    if (supported.has('getRCD') && 'getRCD' in status) {
        add(fillingPeriodSelect(ctx));
    }
    steps('getCWL');
    fullRange('getRMN');
    steps('getRMT');
    steps('getRVT');
    steps('getFVT');
    steps('getFMT');
    fullRange('getTPR', 10);
    for (const key of [...signature.reportedCartridgeKeys(status)].sort()) {
        if (!supported.has(key) || isEmpty(status[key])) {
            continue;
        }
        if (key === 'getLOT') {
            add(unitSelect(ctx, 'getLOT', values('getLOT'), { factor: 10 }));
        } else if (key === 'getFCS') {
            add(unitSelect(ctx, 'getFCS', values('getFCS')));
        } else {
            add(hardnessSelect(ctx, key));
        }
    }

    // SafeFloor: thresholds, alarm duration, measurement and synchronization interval
    for (const key of ['getMIH', 'getMXH', 'getMIT', 'getMXT']) {
        limitedCodes(key);
    }
    steps('getALD');
    limitedCodes('getWMP');
    limitedCodes('getRCP');

    // HygBox: water type, stagnation, temperature and periodic flushing
    codes('getWTY', isInteger);
    steps('getSTP');
    steps('getSTV');
    for (const key of ['getTTT', 'getF2W']) {
        if (allowed(key)) {
            add(flushingTemperatureSelect(ctx, key));
        }
    }
    steps('getF2T');
    fullRange('getMTF');
    steps('getF3P');
    steps('getF3V');

    // Hygiene module: the settings of the cold and the hot water line
    for (const key of [
        'getSCF',
        'getSWF',
        'getCCF',
        'getCWF',
        'getCCL',
        'getWCL',
        'getCSS',
        'getWSS',
        'getCSL',
        'getWSL',
    ]) {
        const keyValues = signature.allowedValues(key);
        if (!keyValues || !allowed(key, value => lib.parseHygieneModuleValue(value) !== null)) {
            continue;
        }
        const factor = SENSORS[key]?.multiplyBy ?? 1;
        /** @type {Array<[number, string]>} */
        const options = keyValues.map(raw => [raw, withUnit(raw * factor, optionUnit(key))]);
        const off = signature.offValue(key);
        if (off !== null) {
            options.unshift([off, stateLabels('select', key, ctx.language).off ?? 'off']);
        }
        add(numberSelect(key, options, lib.parseHygieneModuleValue(status[key])));
    }

    // Backwash (RSA)
    steps('getRSA');
    steps('getRSE');

    // Leak protection (Safe-T+): volume limit while present (getLE) and absent (getUL), leakage time, deactivation
    if (allowed('getLE', isInteger)) {
        const step = lib.getLeStep(status);
        add(
            numberSelect(
                'getLE',
                lib.getLeRawValues(status).map(raw => [raw, withUnit(raw * step, optionUnit('getLE'))]),
                parseIntValue(status.getLE),
            ),
        );
    }
    codes('getUL', isInteger);
    codes('getT1', isInteger);
    codes('getTMP', isInteger);

    // Dosing pump: canister size, dosing liquid, operating mode
    if (allowed('getCAS', isInteger)) {
        add(
            numberSelect(
                'getCAS',
                Object.entries(lib.CAS_VALUE_MAP).map(([raw, liters]) => [
                    Number(raw),
                    withUnit(liters, optionUnit('getCAS')),
                ]),
                parseIntValue(status.getCAS),
            ),
        );
    }
    codes('getDSL', isInteger);
    codes('getDMO', isInteger);
    return datapoints;
}

/**
 * Build the select of the regeneration time ("HH:MM" in steps of 15 minutes).
 *
 * @param {DeviceContext} ctx - Device
 * @returns {Datapoint} The state
 */
function regenerationTimeSelect(ctx) {
    /** @type {Record<string, string>} */
    const states = {};
    for (const hour of range(0, 23)) {
        for (const minute of [0, 15, 30, 45]) {
            const option = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
            states[option] = option;
        }
    }
    return {
        id: 'settings.getRTM',
        common: {
            name: translatedName('select', 'getRTM'),
            type: 'string',
            role: 'level.mode',
            read: true,
            write: true,
            states,
        },
        value: lib.getRtmValue(ctx.status) ?? undefined,
        write: value => {
            // "2:30" is taken as "02:30"
            const match = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(String(value));
            const option = match ? `${match[1].padStart(2, '0')}:${match[2]}` : null;
            if (option === null || !(option in states)) {
                throw new WriteRefused(`${String(value)} is no option of getRTM (HH:MM in steps of 15 minutes)`);
            }
            return lib.buildRtmCommands(ctx.status, option);
        },
    };
}

/**
 * Build the select of the cartridge type (getCRT); "none" switches the water treatment off.
 *
 * @param {DeviceContext} ctx - Device
 * @returns {Datapoint} The state
 */
function cartridgeTypeSelect(ctx) {
    const { signature, status } = ctx;
    const labels = stateLabels('select', 'getCRT', ctx.language);
    /** @type {Record<string, string>} */
    const states = { none: labels.none ?? 'none' };
    for (const [option] of codeOptions(signature, 'getCRT')) {
        states[option] = labels[option] ?? option;
    }
    const current =
        isEmpty(status.getCRT) || signature.isWaterTreatmentOff(status) ? 'none' : String(parseIntValue(status.getCRT));
    return {
        id: 'settings.getCRT',
        common: {
            name: translatedName('select', 'getCRT'),
            type: 'string',
            role: 'level.mode',
            read: true,
            write: true,
            states,
        },
        value: current,
        write: value => {
            const option = String(value);
            if (!(option in states)) {
                throw new WriteRefused(`${option} is no option of getCRT`);
            }
            const commands = lib.buildCartridgeTypeCommands(
                signature,
                status,
                option === 'none' ? null : Number(option),
            );
            if (!commands.length) {
                throw new WriteRefused('The device has no water treatment to switch off');
            }
            return commands;
        },
    };
}

/**
 * Build the select of the filling period (getRCD); its empty value "undefined" cannot be selected.
 *
 * @param {DeviceContext} ctx - Device
 * @returns {Datapoint} The state
 */
function fillingPeriodSelect(ctx) {
    const { signature, status } = ctx;
    const labels = stateLabels('select', 'getRCD', ctx.language);
    /** @type {Record<string, string>} */
    const states = { undefined: labels.undefined ?? 'undefined' };
    for (const [option] of codeOptions(signature, 'getRCD')) {
        states[option] = labels[option] ?? option;
    }
    return {
        id: 'settings.getRCD',
        common: {
            name: translatedName('select', 'getRCD'),
            type: 'string',
            role: 'level.mode',
            read: true,
            write: true,
            states,
        },
        value: isEmpty(status.getRCD) ? 'undefined' : String(parseIntValue(status.getRCD) ?? status.getRCD),
        write: value => {
            const raw = parseIntValue(value);
            if (raw === null || !(String(raw) in states)) {
                throw new WriteRefused(`${String(value)} is no option of getRCD`);
            }
            return [['setRCD', raw]];
        },
    };
}

// --- Switches, buttons, valve, update ---------------------------------------------------------------------------

/**
 * Return the switches of a device.
 *
 * @param {DeviceContext} ctx - Device
 * @returns {Datapoint[]} The states
 */
function switchDatapoints(ctx) {
    const { signature, profile, status } = ctx;
    return [...allowlist(profile, 'switch', [])]
        .sort()
        .filter(key => key in status)
        .map(key => ({
            id: `settings.${key}`,
            common: {
                name: translatedName('switch', key),
                type: 'boolean',
                role: 'switch.enable',
                read: true,
                write: true,
            },
            value:
                status[key] === null || status[key] === undefined
                    ? undefined
                    : lib.isFlagEnabled(signature, key, status[key]),
            write: value => {
                const enabled = isValueTrue(value);
                if (enabled && (key === 'getIFL' || key === 'getMFL')) {
                    const refusal = lib.fillingRefusal(signature, status, key);
                    if (refusal === 'filling_mode') {
                        throw new WriteRefused('The filling cannot be started while the automatic filling mode is on');
                    }
                    if (refusal === 'not_standby') {
                        throw new WriteRefused('The initial filling can only be started while the device is idle');
                    }
                }
                return [lib.buildFlagCommand(signature, status, key, enabled)];
            },
        }));
}

/**
 * Return the buttons of a device.
 *
 * @param {DeviceContext} ctx - Device
 * @returns {Datapoint[]} The states
 */
function buttonDatapoints(ctx) {
    const { signature, profile, status, local } = ctx;
    const supported = allowlist(profile, 'button', []);
    /** @type {Datapoint[]} */
    const datapoints = [];
    for (const command of datapointData.button) {
        if (!supported.has(command) || (lib.JSON_ONLY_COMMANDS.includes(command) && !local)) {
            continue;
        }
        const statusKey = lib.commandStatusKey(signature, command);
        if (!(statusKey in status)) {
            continue;
        }
        datapoints.push({
            id: `remote.${command}`,
            common: {
                name: translatedName('button', command),
                type: 'boolean',
                role: 'button',
                read: false,
                write: true,
            },
            value: undefined,
            write: () => buttonCommands(ctx, command, statusKey),
        });
    }
    return datapoints;
}

/**
 * Return the commands of a button, or throw if the device state does not allow it.
 *
 * @param {DeviceContext} ctx - Device
 * @param {string} command - Command of the button
 * @param {string} statusKey - Key that shows the function
 * @returns {SyrConnectCommand[]} The commands
 */
function buttonCommands(ctx, command, statusKey) {
    const { signature, status, local, clearValue } = ctx;
    switch (command) {
        case 'setSIR':
            if (lib.isRegenerationRunning(status)) {
                throw new WriteRefused('A regeneration is running already');
            }
            return [lib.buildSirCommand(signature, status, !local)];
        case 'setDEX':
            if (lib.isMicroleakageTestRunning(status)) {
                throw new WriteRefused('A microleakage test is running already');
            }
            return [lib.buildDexCommand(status)];
        case 'setALA':
        case 'setNOT':
        case 'setWRN':
            if (!lib.isCodeActive(status[statusKey])) {
                throw new WriteRefused(`Nothing to reset (${statusKey} reports no active code)`);
            }
            return [lib.buildResetCommand(signature, command, clearValue)];
        default:
            // Manual flushing of a hygiene module line: the command has no value
            return [[command, '']];
    }
}

/**
 * Return the shut-off valve: true closes it, false opens it.
 *
 * @param {DeviceContext} ctx - Device
 * @returns {Datapoint[]} The state
 */
function valveDatapoints(ctx) {
    const { profile, status } = ctx;
    const closed = lib.getAbValue(status);
    if (!allowlist(profile, 'valve', []).has('getAB') || closed === null) {
        return [];
    }
    return [
        {
            id: 'remote.getAB',
            common: {
                name: translatedName('valve', 'getAB'),
                type: 'boolean',
                role: 'switch',
                read: true,
                write: true,
                states: stateLabels('valve', 'getAB', ctx.language),
            },
            value: closed,
            write: value => {
                const command = lib.buildSetAbCommand(status, isValueTrue(value));
                if (!command) {
                    throw new WriteRefused(`Unknown format of getAB (${String(status.getAB)}); please report it`);
                }
                return [command];
            },
        },
    ];
}

/**
 * Return the firmware update: an indicator of a new firmware and a button that installs it (setUPG).
 *
 * @param {DeviceContext} ctx - Device
 * @returns {Datapoint[]} The states
 */
function updateDatapoints(ctx) {
    const { signature, profile, status } = ctx;
    if (!allowlist(profile, 'update', datapointData.allowlists.update).has('getNOT') || !('getNOT' in status)) {
        return [];
    }
    return [
        {
            id: 'remote.updateAvailable',
            common: {
                name: { en: 'New firmware available', de: 'Neue Firmware verfügbar' },
                type: 'boolean',
                role: 'indicator',
                read: true,
                write: false,
            },
            value: signature.notificationMeaning(status.getNOT) === 'new_software_available',
        },
        {
            id: 'remote.setUPG',
            common: {
                name: translatedName('update', 'getNOT_update'),
                type: 'boolean',
                role: 'button',
                read: false,
                write: true,
            },
            value: undefined,
            write: () => [['setUPG', '']],
        },
    ];
}

/**
 * Return all states of a device.
 *
 * @param {DeviceContext} ctx - Device
 * @returns {Datapoint[]} The states
 */
function buildDatapoints(ctx) {
    return [
        ...sensorKeys(ctx).map(key => sensorDatapoint(ctx, key)),
        ...binarySensorDatapoints(ctx),
        ...selectDatapoints(ctx),
        ...switchDatapoints(ctx),
        ...valveDatapoints(ctx),
        ...buttonDatapoints(ctx),
        ...updateDatapoints(ctx),
    ];
}

module.exports = { buildDatapoints, profileOf, WriteRefused };
