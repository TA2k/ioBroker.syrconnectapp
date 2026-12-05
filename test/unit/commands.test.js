'use strict';

/** Tests of lib/syrconnect/commands.js: the commands that write a key and the values they take. */

const { expect } = require('chai');
const commands = require('../../lib/syrconnect/commands');
const { MODEL_SIGNATURES } = require('../../lib/syrconnect/models');

/**
 * Return a signature by name.
 *
 * @param {string} name - Name of the signature
 * @returns {import('../../lib/syrconnect/models').SyrConnectModelSignature} The signature
 */
function signatureOf(name) {
    const signature = MODEL_SIGNATURES.find(candidate => candidate.name === name);
    if (!signature) {
        throw new Error(`No signature ${name}`);
    }
    return signature;
}

describe('commands', () => {
    const safeTechPlus = signatureOf('safetechplus');

    it('names the set command of a status key', () => {
        expect(commands.setCommand('getRMN')).to.equal('setRMN');
    });

    it('returns the status key that shows the function of a command', () => {
        expect(commands.commandStatusKey(safeTechPlus, 'setBUZ')).to.equal('getBUZ');
        expect(commands.commandStatusKey(safeTechPlus, 'setDEX')).to.equal('getDSV');
        expect(commands.commandStatusKey(signatureOf('l20'), 'setALA')).to.equal('getALM');
        expect(commands.commandStatusKey(signatureOf('neosoft2500'), 'setSIR')).to.equal('getRG1');
    });

    it('resets an alarm with the command of the model and a code with the clear value', () => {
        expect(commands.buildResetCommand(signatureOf('l20'), 'setALA', 'FF')).to.deep.equal(['clrALM', '']);
        expect(commands.buildResetCommand(safeTechPlus, 'setALA', 'FF')).to.deep.equal(['setALA', 'FF']);
        expect(commands.buildResetCommand(safeTechPlus, 'setNOT', 255)).to.deep.equal(['setNOT', 255]);
    });

    it('writes a flag in the format of its value', () => {
        expect(commands.buildFlagCommand(safeTechPlus, { getBUZ: true }, 'getBUZ', false)).to.deep.equal([
            'setBUZ',
            false,
        ]);
        expect(commands.buildFlagCommand(safeTechPlus, { getBUZ: 1 }, 'getBUZ', false)).to.deep.equal(['setBUZ', 0]);
        expect(commands.buildFlagCommand(safeTechPlus, { getBUZ: '1' }, 'getBUZ', false)).to.deep.equal([
            'setBUZ',
            '0',
        ]);
        expect(commands.buildFlagCommand(safeTechPlus, { getBUZ: 'True' }, 'getBUZ', false)).to.deep.equal([
            'setBUZ',
            'False',
        ]);
    });

    it('reads and writes an inverted flag the other way round', () => {
        const allInOnePlus = signatureOf('allinoneplus');
        expect(commands.isFlagEnabled(allInOnePlus, 'getDFI', '1')).to.be.false;
        expect(commands.isFlagEnabled(safeTechPlus, 'getDFI', '1')).to.be.true;
        expect(commands.buildFlagCommand(allInOnePlus, { getDFI: '0' }, 'getDFI', true)).to.deep.equal(['setDFI', '0']);
    });

    it('starts the microleakage test in the format of the firmware', () => {
        expect(commands.buildDexCommand({ getTYP: '80' })).to.deep.equal(['setDEX', 1]);
        expect(commands.buildDexCommand({ getTYP: 140 })).to.deep.equal(['setDEX', 'true']);
        expect(commands.buildDexCommand({})).to.deep.equal(['setDEX', 'true']);
    });

    it('detects a running microleakage test', () => {
        expect(commands.isMicroleakageTestRunning({ getDSV: '1' })).to.be.true;
        expect(commands.isMicroleakageTestRunning({ getDSV: 1 })).to.be.true;
        expect(commands.isMicroleakageTestRunning({ getDSV: '0' })).to.be.false;
        expect(commands.isMicroleakageTestRunning({})).to.be.false;
    });

    it('detects a running regeneration', () => {
        expect(commands.isRegenerationRunning({ getSIR: '0' })).to.be.true;
        expect(commands.isRegenerationRunning({ getRG2: '1' })).to.be.true;
        expect(commands.isRegenerationRunning({ getSIR: '1', getRG1: '0' })).to.be.false;
        expect(commands.isRegenerationRunning({ getRG1: 'false', getRG3: '' })).to.be.false;
    });

    it('starts a regeneration locally with setSIR', () => {
        expect(commands.buildSirCommand(safeTechPlus, { getSIR: 'false' }, false)).to.deep.equal(['setSIR', 'true']);
        expect(commands.buildSirCommand(safeTechPlus, { getSIR: '1' }, false)).to.deep.equal(['setSIR', 0]);
    });

    it('starts a regeneration in the cloud with the command of the model', () => {
        const neoSoft = signatureOf('neosoft2500');
        expect(commands.buildSirCommand(neoSoft, {}, true)).to.deep.equal(['dmSIR', 'true']);
        expect(commands.buildSirCommand(neoSoft, { getSIR: '1' }, false)).to.deep.equal(['setSIR', 0]);
    });

    it('selects a cartridge type and switches the water treatment on or off with it', () => {
        const fill = signatureOf('conelclearprofill');
        expect(commands.buildCartridgeTypeCommands(fill, { getWTR: '1', getCRT: '0' }, null)).to.deep.equal([
            ['setWTR', '0'],
        ]);
        expect(commands.buildCartridgeTypeCommands(fill, { getWTR: '0', getCRT: '0' }, 1)).to.deep.equal([
            ['setCRT', 1],
            ['setWTR', '1'],
        ]);
        expect(commands.buildCartridgeTypeCommands(fill, { getWTR: '1', getCRT: '0' }, 1)).to.deep.equal([
            ['setCRT', 1],
        ]);
    });

    it('cannot switch off the water treatment of a model without cartridge types', () => {
        expect(commands.buildCartridgeTypeCommands(safeTechPlus, { getWTR: '1' }, null)).to.deep.equal([]);
    });

    it('refuses a filling while the filling mode is on or the device is busy', () => {
        expect(commands.fillingRefusal(safeTechPlus, { getDFI: '1' }, 'getMFL')).to.equal('filling_mode');
        expect(commands.fillingRefusal(safeTechPlus, { getDFI: '0', getSTA: '1' }, 'getIFL')).to.equal('not_standby');
        expect(commands.fillingRefusal(safeTechPlus, { getDFI: '0', getSTA: '1' }, 'getMFL')).to.be.null;
        expect(commands.fillingRefusal(safeTechPlus, { getDFI: '0', getSTA: '0' }, 'getIFL')).to.be.null;
    });
});
