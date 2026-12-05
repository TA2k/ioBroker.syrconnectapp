'use strict';

/** Tests of lib/syrconnect/models.js: the model signatures, their settings, codes and units. */

const { expect } = require('chai');
const {
    MODEL_SIGNATURES,
    UNKNOWN_MODEL_SIGNATURE,
    isCodeActive,
    roundHardness,
} = require('../../lib/syrconnect/models');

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

describe('models', () => {
    describe('isCodeActive', () => {
        for (const value of ['', ' ', '0', '00', 'FF', 'ff', 'A0X0000', '255', 255, 0, null, undefined]) {
            it(`takes ${String(JSON.stringify(value))} as no code`, () => {
                expect(isCodeActive(value)).to.be.false;
            });
        }

        for (const value of ['A1', '15', 15, '01']) {
            it(`takes ${JSON.stringify(value)} as active code`, () => {
                expect(isCodeActive(value)).to.be.true;
            });
        }
    });

    it('rounds a converted water hardness halves up', () => {
        expect(roundHardness(12.5)).to.equal(13);
        expect(roundHardness(12.49)).to.equal(12);
        expect(roundHardness(0)).to.equal(0);
    });

    describe('SyrConnectModelSignature', () => {
        const safeTechPlus = signatureOf('safetechplus');
        const safeFloor = signatureOf('safefloor');

        it('names the model with the branding of the app', () => {
            expect(safeFloor.branded(null)).to.deep.equal(['SYR', 'SafeFloor Connect']);
            expect(safeFloor.branded('de.consoft.syr.connect')).to.deep.equal(['SYR', 'SafeFloor Connect']);
            expect(safeFloor.branded('de.consoft.gc.conel.connect')).to.deep.equal(['CONEL', 'CLEAR PRO Floor Sensor']);
        });

        it('looks up alarm, notification and warning codes after trim and upper case', () => {
            expect(safeTechPlus.alarmMeaning(' 15 ')).to.equal('alarm_heating_fill_volume_leak');
            expect(safeTechPlus.notificationMeaning('01')).to.equal('new_software_available');
            expect(safeTechPlus.warningMeaning('10')).to.equal('cartridge_almost_exhausted');
            expect(safeTechPlus.alarmMeaning('ZZ')).to.be.null;
            expect(safeTechPlus.alarmMeaning(null)).to.be.null;
            expect(UNKNOWN_MODEL_SIGNATURE.alarmMeaning('15')).to.be.null;
        });

        it('resets the alarm with the command of the model', () => {
            const l20 = signatureOf('l20');
            expect(l20.alarmStatusKey).to.equal('getALM');
            expect(l20.alarmResetCommand('FF')).to.deep.equal(['clrALM', '']);
            expect(safeTechPlus.alarmStatusKey).to.equal('getALA');
            expect(safeTechPlus.alarmResetCommand(255)).to.deep.equal(['setALA', 255]);
        });

        it('returns the values and the off value of a setting', () => {
            expect(safeFloor.allowedValues('getMIH')).to.include.members([0, 5, 95]);
            expect(safeFloor.allowedValues('getXYZ')).to.be.null;
            expect(safeFloor.offValue('getMXT')).to.equal(700);
            expect(safeFloor.offValue('getMIH')).to.be.null;
        });

        it('keeps a lower setting below its upper limit and the upper one above it', () => {
            expect(safeFloor.limitedValues('getMIH', { getMXH: '60' })).to.have.members([
                0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55,
            ]);
            expect(Math.min(...(safeFloor.limitedValues('getMXH', { getMIH: '40' }) ?? []))).to.equal(45);
        });

        it('limits nothing with a limit that is missing or switched off', () => {
            const all = safeFloor.allowedValues('getMIT');
            expect(safeFloor.limitedValues('getMIT', {})).to.deep.equal(all);
            expect(safeFloor.limitedValues('getMIT', { getMXT: '700' })).to.deep.equal(all);
            expect(safeFloor.limitedValues('getXYZ', {})).to.be.null;
        });

        it('reads the water hardness unit and the scale of the values', () => {
            const neoSoft = signatureOf('neosoft2500');
            expect(neoSoft.whuUnit('1')).to.equal('mmol/l');
            expect(neoSoft.whuUnit('1.0')).to.equal('mmol/l');
            expect(neoSoft.whuUnit('9')).to.be.null;
            expect(neoSoft.hardnessDivisor('1')).to.equal(10);
            expect(neoSoft.hardnessDivisor('0')).to.equal(1);
            expect(neoSoft.hardnessDivisor(null)).to.equal(1);
            expect(safeTechPlus.whuUnit('0')).to.be.null;
        });

        it('converts the water hardness of a device that keeps °dH', () => {
            const fill = signatureOf('conelclearprofill');
            expect(fill.hardnessFactor('0')).to.equal(1);
            expect(fill.hardnessFactor('1')).to.be.closeTo(1.25216338, 1e-9);
            expect(fill.hardnessFactor(null)).to.equal(1);
            expect(signatureOf('allinoneplus').hardnessFactor('1')).to.equal(1);
            expect(fill.hardnessRange('getIWH', '3')).to.deep.equal([10, 900, 10]);
            expect(fill.hardnessRange('getIWH', null)).to.be.null;
        });

        it('returns the keys of the reported cartridge while the water treatment is on', () => {
            const fill = signatureOf('conelclearprofill');
            expect([...fill.reportedCartridgeKeys({ getCRT: '1', getWTR: '1' })]).to.deep.equal(['getLOT']);
            expect([...fill.reportedCartridgeKeys({ getCRT: '1', getWTR: '0' })]).to.deep.equal([]);
            expect([...signatureOf('allinoneplus').cartridgeDependentKeys]).to.have.members(['getOWH', 'getFCS']);
        });

        it('knows a water treatment that is off only for a model with cartridge types', () => {
            const fill = signatureOf('conelclearprofill');
            expect(fill.isWaterTreatmentOff({ getWTR: false })).to.be.true;
            expect(fill.isWaterTreatmentOff({ getWTR: 'False' })).to.be.true;
            expect(fill.isWaterTreatmentOff({ getWTR: '1' })).to.be.false;
            expect(fill.isWaterTreatmentOff({})).to.be.false;
            expect(signatureOf('neosoft2500').isWaterTreatmentOff({ getWTR: '0' })).to.be.false;
        });

        it('gives the unknown model generic names and no settings', () => {
            expect(UNKNOWN_MODEL_SIGNATURE.branded('de.consoft.syr.connect')).to.deep.equal([
                'Unknown',
                'Unknown model',
            ]);
            expect(UNKNOWN_MODEL_SIGNATURE.basePath).to.be.null;
            expect(UNKNOWN_MODEL_SIGNATURE.whuUnit('0')).to.be.null;
            expect([...UNKNOWN_MODEL_SIGNATURE.cartridgeDependentKeys]).to.deep.equal([]);
        });
    });
});
