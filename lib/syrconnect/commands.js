'use strict';

/**
 * Commands of the SYR devices: which command writes a key and which value it takes.
 *
 * @typedef {import('./models').SyrConnectStatus} SyrConnectStatus
 * @typedef {import('./models').SyrConnectModelSignature} SyrConnectModelSignature
 * @typedef {[string, unknown]} SyrConnectCommand
 */

const { protocol } = require('./models');
const { isValueTrue } = require('./numbers');

/** @type {Record<string, string>} Commands without a status key of their own -> key that shows the function */
const COMMAND_STATUS_KEYS = protocol.commandStatusKeys;
/** @type {string[]} Commands only the local API takes */
const JSON_ONLY_COMMANDS = protocol.jsonOnlyCommands;

/**
 * Return the command that writes a status key ("getRMN" -> "setRMN").
 *
 * @param {string} key - Status key
 * @returns {string} The command
 */
function setCommand(key) {
    return `set${key.slice(3)}`;
}

/**
 * Return the status key that tells the device has the function of a command.
 *
 * @param {SyrConnectModelSignature} signature - Signature of the model
 * @param {string} command - Command, e.g. "setNOT"
 * @returns {string} The status key
 */
function commandStatusKey(signature, command) {
    if (command === 'setALA') {
        return signature.alarmStatusKey;
    }
    if (command === 'setSIR') {
        return signature.regenerationStatusKey;
    }
    return COMMAND_STATUS_KEYS[command] ?? `get${command.slice(3)}`;
}

/**
 * Return the command that resets an alarm (setALA), a notification (setNOT) or a warning (setWRN).
 *
 * @param {SyrConnectModelSignature} signature - Signature of the model
 * @param {string} command - The reset command
 * @param {string | number} clearValue - Value of the client that acknowledges a code
 * @returns {SyrConnectCommand} The command
 */
function buildResetCommand(signature, command, clearValue) {
    if (command === 'setALA') {
        return signature.alarmResetCommand(clearValue);
    }
    return [command, clearValue];
}

/**
 * Return the command that starts a manual regeneration.
 *
 * In the cloud the NeoSoft takes "dmSIR" with "true". setSIR takes a value in the format of getSIR.
 *
 * @param {SyrConnectModelSignature} signature - Signature of the model
 * @param {SyrConnectStatus} status - Status
 * @param {boolean} cloud - True for the cloud, false for the local API
 * @returns {SyrConnectCommand} The command
 */
function buildSirCommand(signature, status, cloud) {
    if (cloud && signature.regenerationCloudCommand !== 'setSIR') {
        return [signature.regenerationCloudCommand, 'true'];
    }
    const sir = status.getSIR;
    if (sir === false || String(sir).trim().toLowerCase() === 'false') {
        return ['setSIR', 'true'];
    }
    return ['setSIR', 0];
}

/**
 * Return true while a regeneration runs: getSIR 0, or getRG1-getRG3 reported active.
 *
 * @param {SyrConnectStatus} status - Status
 * @returns {boolean} True while it runs
 */
function isRegenerationRunning(status) {
    const sir = status.getSIR;
    if (sir !== null && sir !== undefined && String(sir).trim() === '0') {
        return true;
    }
    return ['getRG1', 'getRG2', 'getRG3'].some(key => {
        const value = status[key];
        return (
            value !== null && value !== undefined && !['', '0', 'false'].includes(String(value).trim().toLowerCase())
        );
    });
}

/**
 * Return true while a microleakage test runs (getDSV 1).
 *
 * @param {SyrConnectStatus} status - Status
 * @returns {boolean} True while it runs
 */
function isMicroleakageTestRunning(status) {
    return String(status.getDSV).trim() === '1';
}

/**
 * Return the command that starts the microleakage test: 1 below getTYP 100, otherwise "true".
 *
 * @param {SyrConnectStatus} status - Status
 * @returns {SyrConnectCommand} The command
 */
function buildDexCommand(status) {
    const typ = String(status.getTYP ?? '').trim();
    return ['setDEX', /^[+-]?\d+$/.test(typ) && Number(typ) < 100 ? 1 : 'true'];
}

/**
 * Return true if a flag reports its function as enabled; a flag of invertedFlags reports the opposite.
 *
 * @param {SyrConnectModelSignature} signature - Signature of the model
 * @param {string} key - Status key of the flag
 * @param {unknown} value - Reported value
 * @returns {boolean} True if enabled
 */
function isFlagEnabled(signature, key, value) {
    const enabled = isValueTrue(value);
    return signature.invertedFlags.includes(key) ? !enabled : enabled;
}

/**
 * Return the command that enables or disables the function of a flag, in the format of the reported value.
 *
 * Formats: boolean -> true/false, number -> 1/0, "0"/"1" -> "1"/"0", anything else -> "True"/"False".
 *
 * @param {SyrConnectModelSignature} signature - Signature of the model
 * @param {SyrConnectStatus} status - Status
 * @param {string} key - Status key of the flag
 * @param {boolean} enabled - True to enable
 * @returns {SyrConnectCommand} The command
 */
function buildFlagCommand(signature, status, key, enabled) {
    const state = signature.invertedFlags.includes(key) ? !enabled : enabled;
    const current = status[key];
    let value;
    if (typeof current === 'boolean') {
        value = state;
    } else if (typeof current === 'number' && Number.isInteger(current)) {
        value = state ? 1 : 0;
    } else if (typeof current === 'string' && ['0', '1'].includes(current.trim())) {
        value = state ? '1' : '0';
    } else {
        value = state ? 'True' : 'False';
    }
    return [setCommand(key), value];
}

/**
 * Return the commands that select the cartridge type (getCRT); no cartridge switches the water treatment off.
 *
 * @param {SyrConnectModelSignature} signature - Signature of the model
 * @param {SyrConnectStatus} status - Status
 * @param {number | null} cartridgeType - Raw type, null for no cartridge
 * @returns {SyrConnectCommand[]} The commands; empty if the selection cannot be written
 */
function buildCartridgeTypeCommands(signature, status, cartridgeType) {
    const hasWaterTreatment =
        Object.keys(signature.cartridgeKeys).length > 0 &&
        status.getWTR !== null &&
        status.getWTR !== undefined &&
        status.getWTR !== '';
    if (cartridgeType === null) {
        return hasWaterTreatment ? [buildFlagCommand(signature, status, 'getWTR', false)] : [];
    }
    /** @type {SyrConnectCommand[]} */
    const commands = [['setCRT', cartridgeType]];
    if (signature.isWaterTreatmentOff(status)) {
        commands.push(buildFlagCommand(signature, status, 'getWTR', true));
    }
    return commands;
}

/**
 * Return why the device refuses to start a filling (getIFL, getMFL) now, or null.
 *
 * @param {SyrConnectModelSignature} signature - Signature of the model
 * @param {SyrConnectStatus} status - Status
 * @param {string} key - "getIFL" or "getMFL"
 * @returns {'filling_mode' | 'not_standby' | null} The reason
 */
function fillingRefusal(signature, status, key) {
    const dfi = status.getDFI;
    if (dfi !== null && dfi !== undefined && isFlagEnabled(signature, 'getDFI', dfi)) {
        return 'filling_mode';
    }
    const sta = status.getSTA;
    if (key === 'getIFL' && sta !== null && sta !== undefined && String(sta) !== '0') {
        return 'not_standby';
    }
    return null;
}

module.exports = {
    JSON_ONLY_COMMANDS,
    setCommand,
    commandStatusKey,
    buildResetCommand,
    buildSirCommand,
    isRegenerationRunning,
    isMicroleakageTestRunning,
    buildDexCommand,
    isFlagEnabled,
    buildFlagCommand,
    buildCartridgeTypeCommands,
    fillingRefusal,
};
