'use strict';

/**
 * Data models of the SYR devices: status values, cloud services, statistics series and model signatures.
 *
 * The signatures, code tables and setting values come from data/*.json. These files are generated and never edited
 * by hand (see .github/instructions/devices.instructions.md).
 *
 * @typedef {string | number | boolean | null | undefined | unknown[] | Record<string, unknown>} SyrConnectStatusValue
 *     A value of the device status. The cloud reports text only; the local API also numbers, booleans and null, and
 *     lists or objects for a few keys.
 * @typedef {Record<string, SyrConnectStatusValue>} SyrConnectStatus The status of a device: key (e.g. "getFLO") ->
 *     value
 * @typedef {{ key: string, method: string, rtyp: number, t: number, unit: string }} SyrConnectStatistic A measurement
 *     history series the cloud keeps for a device family
 * @typedef {{ api_app_name: string, api_base_url: string, cf_bundle_identifier: string, configuration_url: string,
 *     crypt_key: string, crypt_vector: string, display_name: string }} SyrConnectService A cloud service (app brand)
 */

const protocol = require('./data/protocol.json');
const signatureData = require('./data/signatures.json');
const { parseIntValue } = require('./numbers');

/**
 * Return the meaning of a code in a code table, compared after trim and upper case.
 *
 * @param {Record<string, string> | null} codes - Code table
 * @param {unknown} rawCode - Reported code
 * @returns {string | null} The key of the meaning
 */
function codeMeaning(codes, rawCode) {
    if (rawCode === null || rawCode === undefined || !codes) {
        return null;
    }
    return codes[String(rawCode).trim().toUpperCase()] ?? null;
}

/**
 * Return whether an alarm, notification or warning code is active.
 *
 * The devices report "no code" in several ways: "", 0, 00, FF, A0X0000 and, after a reset over the local API, 255.
 *
 * @param {unknown} value - Value of getALA, getALM, getNOT or getWRN
 * @returns {boolean} False for a missing value and the values that mean "no code"
 */
function isCodeActive(value) {
    return value !== null && value !== undefined && !protocol.noCodeValues.includes(String(value).trim().toUpperCase());
}

/**
 * Round a converted water hardness to a whole number, halves up.
 *
 * @param {number} value - Water hardness
 * @returns {number} The whole number
 */
function roundHardness(value) {
    return Math.floor(value + 0.5);
}

/**
 * Signature of a device model: how it is detected, addressed and named, and how it reports its values.
 *
 * `dk`, `dkv`, `sbt` and `dfm` identify the model; `cnaEquals`, `srn*` and `ver*` are its status checks.
 */
class SyrConnectModelSignature {
    /** @param {Record<string, any>} data - Fields of the signature (see data/signatures.json) */
    constructor(data) {
        /** @type {string} Stable machine-readable name of the model */
        this.name = data.name;
        /** @type {string} */
        this.displayName = data.displayName;
        /** @type {string} */
        this.manufacturer = data.manufacturer;
        /** @type {number | null} Device kind of the cloud */
        this.dk = data.dk ?? null;
        /** @type {number | null} Device kind version of the cloud */
        this.dkv = data.dkv ?? null;
        /** @type {number | null} Device subtype of the cloud; null matches every subtype */
        this.sbt = data.sbt ?? null;
        /** @type {number | null} MultiController role (getDFM); null matches every device */
        this.dfm = data.dfm ?? null;
        /** @type {string | null} Path of the local API, null without local API */
        this.basePath = data.basePath ?? null;
        /** @type {string | null} */
        this.cnaEquals = data.cnaEquals ?? null;
        /** @type {string | null} */
        this.srnPrefix = data.srnPrefix ?? null;
        /** @type {string} */
        this.srnInfix = data.srnInfix ?? 'AAA';
        /** @type {string | null} */
        this.verPrefix = data.verPrefix ?? null;
        /** @type {string | null} */
        this.verContains = data.verContains ?? null;
        /** @type {Record<string, string> | null} */
        this.alaCodes = data.alaCodes ? protocol.codeTables[data.alaCodes] : null;
        /** @type {Record<string, string> | null} */
        this.notCodes = data.notCodes ? protocol.codeTables[data.notCodes] : null;
        /** @type {Record<string, string> | null} */
        this.wrnCodes = data.wrnCodes ? protocol.codeTables[data.wrnCodes] : null;
        /** @type {Record<string, string> | null} Water hardness unit codes (getWHU): code -> unit */
        this.whuUnits = data.whuUnits ? protocol.whuUnits[data.whuUnits] : null;
        /** @type {boolean} The alarm is reset with a set command instead of a clr command */
        this.alarmClearViaSet = Boolean(data.alarmClearViaSet);
        /** @type {boolean} The alarm is in getALM instead of getALA */
        this.alarmStyleAlm = Boolean(data.alarmStyleAlm);
        /** @type {boolean} getBAR is the pressure of the heating system, the inlet pressure is getIBA */
        this.barIsSystemPressure = Boolean(data.barIsSystemPressure);
        /** @type {boolean} getBAT is reported in % instead of volts */
        this.batInPercent = Boolean(data.batInPercent);
        /** @type {Record<string, string>} Cartridge type (getCRT) -> key of that cartridge */
        this.cartridgeKeys = data.cartridgeKeys || {};
        /** @type {Record<string, string>} Cartridge size (getCRS) -> key of that size */
        this.cartridgeSizeKeys = data.cartridgeSizeKeys || {};
        /** @type {Record<string, number>} getWHU code -> divisor of getIWH and getOWH */
        this.hardnessDivisors = data.hardnessDivisors || {};
        /** @type {Record<string, Record<string, number[]>>} key -> getWHU code -> [lowest, highest, step] */
        this.hardnessRanges = data.hardnessRanges || {};
        /** @type {boolean} The device keeps the water hardness in °dH whatever getWHU says */
        this.hardnessInDh = Boolean(data.hardnessInDh);
        /** @type {string[]} Flags the device reports inverted */
        this.invertedFlags = data.invertedFlags || [];
        /** @type {boolean} getLAR is local wall time instead of UTC */
        this.localTimeTimestamps = Boolean(data.localTimeTimestamps);
        /** @type {number | null} */
        this.maximumRegenerationInterval = data.maximumRegenerationInterval ?? null;
        /** @type {number | null} */
        this.maximumSaltVolume = data.maximumSaltVolume ?? null;
        /** @type {string} Command of the manual regeneration with the cloud */
        this.regenerationCloudCommand = data.regenerationCloudCommand || 'setSIR';
        /** @type {string} Status key that tells the device has the manual regeneration */
        this.regenerationStatusKey = data.regenerationStatusKey || 'getSIR';
        /** @type {Record<string, [string, string]> | null} Cloud service -> [manufacturer, display name] */
        this.serviceBranding = data.serviceBranding ?? null;
        /** @type {Record<string, number>} */
        this.settingOffValues = data.settingOffValues || {};
        /** @type {Record<string, number[]>} */
        this.settingValues = data.settingValues || {};
        /** @type {SyrConnectStatistic[]} */
        this.statistics = data.statistics || [];
        /** @type {Record<string, number>} Keys in another scale: key -> divisor */
        this.valueDivisors = data.valueDivisors || {};
        /** @type {Record<string, number>} Keys in another scale: key -> factor */
        this.valueFactors = data.valueFactors || {};
    }

    /**
     * Return the manufacturer and the name of the model for a cloud service.
     *
     * @param {string | null} service - Bundle identifier of the cloud service, null for the local API
     * @returns {[string, string]} [manufacturer, display name]
     */
    branded(service) {
        const branding = service && this.serviceBranding ? this.serviceBranding[service] : null;
        return branding ? [branding[0], branding[1]] : [this.manufacturer, this.displayName];
    }

    /**
     * Return the raw values a setting of the model takes, in ascending order.
     *
     * @param {string} key - Status key of the setting
     * @returns {number[] | null} The values, null if they are unknown
     */
    allowedValues(key) {
        return this.settingValues[key] ?? protocol.settingValues[key] ?? null;
    }

    /**
     * Return the raw value that switches a setting off.
     *
     * @param {string} key - Status key of the setting
     * @returns {number | null} The value, null if the setting cannot be switched off with a value of its own
     */
    offValue(key) {
        return this.settingOffValues[key] ?? protocol.settingOffValues[key] ?? null;
    }

    /**
     * Return the raw values a setting takes with the current value of its limit.
     *
     * A setting with an upper limit stays below it, the upper key above it. A limit that is not reported or switched
     * off limits nothing.
     *
     * @param {string} key - Status key of the setting
     * @param {SyrConnectStatus} status - Status of the device
     * @returns {number[] | null} The values within the limits
     */
    limitedValues(key, status) {
        const values = this.allowedValues(key);
        if (!values) {
            return null;
        }
        let lowest = null;
        let highest = null;
        for (const [lowerKey, limit] of Object.entries(protocol.settingUpperLimits)) {
            const upperKey = String(limit[0]);
            const distance = Number(limit[1]);
            if (key === lowerKey) {
                const upper = this.limitValue(upperKey, status);
                if (upper !== null) {
                    highest = upper - distance;
                }
            } else if (key === upperKey) {
                const lower = this.limitValue(lowerKey, status);
                if (lower !== null) {
                    lowest = lower + distance;
                }
            }
        }
        return values.filter(value => (lowest === null || value >= lowest) && (highest === null || value <= highest));
    }

    /**
     * Return the reported value of a limit, null if it is missing or switched off.
     *
     * @param {string} key - Status key of the limit
     * @param {SyrConnectStatus} status - Status of the device
     * @returns {number | null} The value
     */
    limitValue(key, status) {
        const value = parseIntValue(status[key]);
        return value === null || value === this.offValue(key) ? null : value;
    }

    /**
     * @param {unknown} rawCode - Alarm code (getALA or getALM)
     * @returns {string | null} The key of its meaning
     */
    alarmMeaning(rawCode) {
        return codeMeaning(this.alaCodes, rawCode);
    }

    /**
     * @param {unknown} rawCode - Notification code (getNOT)
     * @returns {string | null} The key of its meaning
     */
    notificationMeaning(rawCode) {
        return codeMeaning(this.notCodes, rawCode);
    }

    /**
     * @param {unknown} rawCode - Warning code (getWRN)
     * @returns {string | null} The key of its meaning
     */
    warningMeaning(rawCode) {
        return codeMeaning(this.wrnCodes, rawCode);
    }

    /**
     * Water hardness unit (getWHU): raw code -> unit of the code family of the model.
     *
     * @param {unknown} rawCode - Reported getWHU
     * @returns {string | null} The unit
     */
    whuUnit(rawCode) {
        const code = parseIntValue(rawCode);
        if (code === null || !this.whuUnits) {
            return null;
        }
        return this.whuUnits[String(code)] ?? null;
    }

    /**
     * Divisor of the water hardness values (getIWH, getOWH) for a getWHU code, e.g. 10 for tenths of mmol/l.
     *
     * @param {unknown} rawCode - Reported getWHU
     * @returns {number} The divisor, 1 for unscaled values
     */
    hardnessDivisor(rawCode) {
        const code = parseIntValue(rawCode);
        return code === null ? 1 : (this.hardnessDivisors[String(code)] ?? 1);
    }

    /**
     * Return the range of a water hardness setting for the unit (getWHU).
     *
     * @param {string} key - Water hardness key
     * @param {unknown} rawCode - Reported getWHU
     * @returns {number[] | null} [lowest, highest, step] in the unit of the code
     */
    hardnessRange(key, rawCode) {
        const code = parseIntValue(rawCode);
        if (code === null) {
            return null;
        }
        return this.hardnessRanges[key]?.[String(code)] ?? null;
    }

    /**
     * Factor from the water hardness the device keeps to the unit of getWHU (only for devices that keep °dH).
     *
     * @param {unknown} rawCode - Reported getWHU
     * @returns {number} Units of getWHU per unit of the device value
     */
    hardnessFactor(rawCode) {
        if (!this.hardnessInDh) {
            return 1;
        }
        const unit = this.whuUnit(rawCode);
        return unit === null ? 1 : (protocol.whuFactorsFromDh[unit] ?? 1);
    }

    /** @returns {Set<string>} Keys that only apply to one cartridge type or size */
    get cartridgeDependentKeys() {
        return new Set([...Object.values(this.cartridgeKeys), ...Object.values(this.cartridgeSizeKeys)]);
    }

    /**
     * Return whether the water treatment (getWTR) is switched off; only a model with cartridge types has one.
     *
     * @param {SyrConnectStatus} status - Status of the device
     * @returns {boolean} True while it is off
     */
    isWaterTreatmentOff(status) {
        if (!Object.keys(this.cartridgeKeys).length) {
            return false;
        }
        const value = status.getWTR;
        if (typeof value === 'boolean') {
            return !value;
        }
        return value !== null && value !== undefined && ['0', 'false'].includes(String(value).trim().toLowerCase());
    }

    /**
     * Return the keys of the reported cartridge type (getCRT) and size (getCRS).
     *
     * @param {SyrConnectStatus} status - Status of the device
     * @returns {Set<string>} The keys
     */
    reportedCartridgeKeys(status) {
        const keys = new Set();
        /** @type {Array<[string, Record<string, string>]>} */
        const maps = [
            ['getCRT', this.cartridgeKeys],
            ['getCRS', this.cartridgeSizeKeys],
        ];
        for (const [statusKey, keyMap] of maps) {
            if (statusKey === 'getCRT' && this.isWaterTreatmentOff(status)) {
                continue;
            }
            const value = status[statusKey];
            if (value !== null && value !== undefined) {
                const key = keyMap[String(value).trim()];
                if (key !== undefined) {
                    keys.add(key);
                }
            }
        }
        return keys;
    }

    /** @returns {string} Status key of the current alarm (getALM or getALA) */
    get alarmStatusKey() {
        return this.alarmStyleAlm ? 'getALM' : 'getALA';
    }

    /**
     * Return the command and value that reset an active alarm.
     *
     * @param {string | number} clearValue - Clear value of the client ("FF" cloud, 255 local)
     * @returns {[string, string | number]} The command and its value
     */
    alarmResetCommand(clearValue) {
        const field = this.alarmStatusKey.slice(3);
        return this.alarmClearViaSet ? [`set${field}`, clearValue] : [`clr${field}`, ''];
    }
}

/** The known models, in the order of the status checks. */
const MODEL_SIGNATURES = signatureData.map(data => new SyrConnectModelSignature(data));

/** Signature of a model no signature matches: no device kind, no local API, generic names. */
const UNKNOWN_MODEL_SIGNATURE = new SyrConnectModelSignature({
    name: 'unknown',
    displayName: 'Unknown model',
    manufacturer: 'Unknown',
});

module.exports = {
    SyrConnectModelSignature,
    MODEL_SIGNATURES,
    UNKNOWN_MODEL_SIGNATURE,
    protocol,
    isCodeActive,
    roundHardness,
};
