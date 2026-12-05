'use strict';

const { expect } = require('chai');
const { buildDatapoints, profileOf, WriteRefused } = require('../../lib/datapoints');
const { MODEL_SIGNATURES, detectModelSignature } = require('../../lib/syrconnect');
const parser = require('../../lib/syrconnect/xmlParser');
const { fixtureNames, readJson, readXml } = require('./helpers');
const datapointData = require('../../lib/data/datapoints.json');
const profileData = /** @type {any} */ (require('../../lib/data/profiles.json'));

/**
 * Return the keys a model may show as sensor or binary sensor: the allowlists of its profile, or the global ones.
 *
 * @param {import('../../lib/syrconnect/models').SyrConnectStatus} status - Status
 * @returns {Set<string>} The keys
 */
function readOnlyAllowlist(status) {
    const signature = detectModelSignature(status, MODEL_SIGNATURES);
    const profile = signature ? profileOf(signature.name) : null;
    const lists = profile ? profileData.profiles[profile] : {};
    return new Set([
        ...(lists.sensor ?? datapointData.allowlists.sensor),
        ...(lists.binarySensor ?? datapointData.allowlists.binarySensor),
    ]);
}

const LANGUAGES = ['en', 'de', 'ru', 'pt', 'nl', 'fr', 'it', 'es', 'pl', 'uk', 'zh-cn'];
const CHANNELS = ['status', 'settings', 'remote'];

/**
 * Build the datapoints of a status.
 *
 * @param {import('../../lib/syrconnect/models').SyrConnectStatus} status - Status
 * @param {boolean} local - True for the local API
 * @param {object} [options] - Further context
 * @returns {import('../../lib/datapoints').Datapoint[]} The datapoints
 */
function datapointsOf(status, local, options = {}) {
    const signature = detectModelSignature(status, MODEL_SIGNATURES);
    if (!signature) {
        throw new Error('Unknown model');
    }
    return buildDatapoints({
        signature,
        profile: profileOf(signature.name),
        status,
        local,
        clearValue: local ? 255 : 'FF',
        language: 'en',
        existing: new Set(),
        ...options,
    });
}

/**
 * Return a datapoint by id.
 *
 * @param {import('../../lib/datapoints').Datapoint[]} datapoints - Datapoints
 * @param {string} id - Id
 * @returns {import('../../lib/datapoints').Datapoint} The datapoint
 */
function find(datapoints, id) {
    const datapoint = datapoints.find(candidate => candidate.id === id);
    if (!datapoint) {
        throw new Error(`No datapoint ${id}`);
    }
    return datapoint;
}

/**
 * Return the value of a status fixture.
 *
 * @param {string} name - File name
 * @returns {import('../../lib/syrconnect/models').SyrConnectStatus} The status
 */
function cloudStatus(name) {
    const status = parser.parseDeviceStatusResponse(readXml(name));
    if (!status) {
        throw new Error(`${name} has no status`);
    }
    return status;
}

/** @type {Array<[string, import('../../lib/syrconnect/models').SyrConnectStatus, boolean]>} */
const FIXTURES = [
    ...fixtureNames('xml', /_GetDeviceCollectionStatus\.xml$/).map(
        name =>
            /** @type {[string, import('../../lib/syrconnect/models').SyrConnectStatus, boolean]} */ ([
                name,
                cloudStatus(name),
                false,
            ]),
    ),
    ...fixtureNames('json').map(
        name =>
            /** @type {[string, import('../../lib/syrconnect/models').SyrConnectStatus, boolean]} */ ([
                name,
                readJson(name),
                true,
            ]),
    ),
];

describe('buildDatapoints', () => {
    for (const [name, status, local] of FIXTURES) {
        describe(name, () => {
            const datapoints = datapointsOf(status, local);

            it('creates states', () => {
                expect(datapoints.length).to.be.greaterThan(5);
            });

            it('creates every state once, in a known channel', () => {
                const ids = datapoints.map(datapoint => datapoint.id);
                expect(new Set(ids).size).to.equal(ids.length);
                for (const id of ids) {
                    expect(CHANNELS).to.include(id.split('.')[0]);
                    expect(id).to.match(/^[a-z]+\.[A-Za-z0-9_]+$/);
                }
            });

            it('gives every state a role, a type and a name in all languages', () => {
                for (const { id, common } of datapoints) {
                    expect(common.role, id).to.be.a('string').and.not.empty;
                    expect(['number', 'string', 'boolean'], id).to.include(common.type);
                    expect(common.read, id).to.be.a('boolean');
                    expect(common.write, id).to.be.a('boolean');
                    expect(common.name, id).to.be.an('object');
                    for (const language of LANGUAGES.filter(code => code in common.name)) {
                        expect(common.name[language], `${id} ${language}`).to.be.a('string').and.not.empty;
                    }
                    expect(common.name.en, id).to.be.a('string').and.not.empty;
                    expect(common.name.de, id).to.be.a('string').and.not.empty;
                }
            });

            it('writes values of the declared type', () => {
                for (const { id, common, value } of datapoints) {
                    if (value !== undefined && value !== null) {
                        expect(typeof value, `${id} = ${JSON.stringify(value)}`).to.equal(common.type);
                    }
                    if (common.type === 'number' && typeof value === 'number') {
                        expect(Number.isFinite(value), id).to.be.true;
                    }
                }
            });

            it('creates only sensors that the allowlists of its profile name', () => {
                const allowed = readOnlyAllowlist(status);
                for (const { id } of datapoints.filter(datapoint => /^status\./.test(datapoint.id))) {
                    expect(allowed.has(id.split('.')[1]), id).to.be.true;
                }
            });

            it('makes exactly the states with a write function writable', () => {
                for (const datapoint of datapoints) {
                    expect(Boolean(datapoint.write), datapoint.id).to.equal(datapoint.common.write);
                }
            });

            it('offers only states that are labeled', () => {
                for (const { id, common, value } of datapoints) {
                    if (common.states && common.write && value !== undefined && value !== null) {
                        expect(Object.keys(common.states), id).to.include(String(value));
                    }
                }
            });
        });
    }

    describe('SafeTech+ in the cloud', () => {
        const status = cloudStatus('SyrSafeTechPlus_GetDeviceCollectionStatus.xml');
        const datapoints = datapointsOf(status, false);

        it('shows the valve as closed or open', () => {
            const valve = find(datapoints, 'remote.getAB');
            expect(valve.common.role).to.equal('switch');
            expect(valve.value).to.equal(false);
        });

        it('closes the valve in the format of getAB', () => {
            expect(find(datapoints, 'remote.getAB').write?.(true)).to.deep.equal([['setAB', 'true']]);
            expect(find(datapoints, 'remote.getAB').write?.(false)).to.deep.equal([['setAB', 'false']]);
        });

        it('switches the buzzer in the format of getBUZ', () => {
            expect(find(datapoints, 'settings.getBUZ').write?.(false)).to.deep.equal([['setBUZ', 'False']]);
        });

        it('selects a leak protection profile', () => {
            expect(find(datapoints, 'settings.getPRF').write?.(2)).to.deep.equal([['setPRF', 2]]);
        });

        it('refuses an option the select does not offer', () => {
            expect(() => find(datapoints, 'settings.getPRF').write?.(9)).to.throw(WriteRefused);
        });

        it('refuses to reset an alarm that is not active', () => {
            expect(() => find(datapoints, 'remote.setALA').write?.(true)).to.throw(WriteRefused);
        });

        it('acknowledges an active alarm with FF', () => {
            const alarm = datapointsOf({ ...status, getALA: 'A1' }, false);
            expect(find(alarm, 'remote.setALA').write?.(true)).to.deep.equal([['setALA', 'FF']]);
        });

        it('installs a firmware update with an empty setUPG', () => {
            expect(find(datapoints, 'remote.setUPG').write?.(true)).to.deep.equal([['setUPG', '']]);
        });

        it('names the inlet pressure and keeps the serial number as text', () => {
            expect(find(datapoints, 'status.getBAR').common.name.en).to.equal('Inlet pressure');
            const serial = datapoints.find(datapoint => datapoint.id.endsWith('.getSRN'));
            expect(serial?.value).to.equal('112AAA12345');
            expect(serial?.common.role).to.equal('info.serial');
        });
    });

    describe('allowlist of the device profile', () => {
        const status = readJson('SyrNeoSoft2500_get_all.json');
        const signature = detectModelSignature(status, MODEL_SIGNATURES);

        it('leaves out a reported key that the profile does not name', () => {
            expect(status).to.have.property('getALD');
            expect(profileOf('neosoft2500')).to.equal('neosoft_single');
            expect(profileData.profiles.neosoft_single.sensor).to.not.include('getALD');
            const ids = datapointsOf(status, true).map(datapoint => datapoint.id);
            expect(ids).to.not.include('status.getALD');
        });

        it('uses the global allowlist for a model without profile', () => {
            expect(datapointData.allowlists.sensor).to.include('getALD');
            const ids = buildDatapoints({
                signature: /** @type {import('../../lib/syrconnect/models').SyrConnectModelSignature} */ (signature),
                profile: null,
                status,
                local: true,
                clearValue: 255,
                language: 'en',
                existing: new Set(),
            }).map(datapoint => datapoint.id);
            expect(ids.some(id => id.endsWith('.getALD'))).to.be.true;
        });

        it('creates no select, switch, button or valve for a model without profile', () => {
            const ids = buildDatapoints({
                signature: /** @type {import('../../lib/syrconnect/models').SyrConnectModelSignature} */ (signature),
                profile: null,
                status,
                local: true,
                clearValue: 255,
                language: 'en',
                existing: new Set(),
            }).map(datapoint => datapoint.id);
            expect(ids.filter(id => id.startsWith('settings.'))).to.deep.equal([]);
            expect(
                ids.filter(id => id.startsWith('remote.') && !/^remote\.(updateAvailable|setUPG)$/.test(id)),
            ).to.deep.equal([]);
        });
    });

    describe('NeoSoft 2500 in the cloud', () => {
        const status = cloudStatus('SyrNeoSoft2500_GetDeviceCollectionStatus.xml');
        const datapoints = datapointsOf(status, false);

        it('sets the regeneration time as HH:MM', () => {
            expect(find(datapoints, 'settings.getRTM').value).to.equal('01:00');
            expect(find(datapoints, 'settings.getRTM').write?.('02:30')).to.deep.equal([['setRTM', '02:30']]);
            expect(find(datapoints, 'settings.getRTM').write?.('2:30')).to.deep.equal([['setRTM', '02:30']]);
        });

        it('refuses a regeneration time that is no option', () => {
            expect(() => find(datapoints, 'settings.getRTM').write?.('25:99')).to.throw(WriteRefused);
            expect(() => find(datapoints, 'settings.getRTM').write?.('02:07')).to.throw(WriteRefused);
        });

        it('starts a regeneration with the cloud command of the model', () => {
            expect(find(datapoints, 'remote.setSIR').write?.(true)).to.deep.equal([['dmSIR', 'true']]);
        });
    });

    it('keeps an existing state while its value is empty', () => {
        const status = cloudStatus('SyrSafeTechPlus_GetDeviceCollectionStatus.xml');
        const ids = datapointsOf(status, false).map(datapoint => datapoint.id);
        expect(ids).to.include('status.getWFC');
        const emptied = { ...status, getWFC: '' };
        const without = datapointsOf(emptied, false).map(datapoint => datapoint.id);
        const kept = datapointsOf(emptied, false, { existing: new Set(ids) }).map(datapoint => datapoint.id);
        expect(without).to.not.include('status.getWFC');
        expect(kept).to.include('status.getWFC');
    });

    it('shows the salt supply in days instead of weeks', () => {
        const status = cloudStatus('SyrLEXplus10S_GetDeviceCollectionStatus.xml');
        const supply = find(datapointsOf(status, false), 'status.getSS1');
        expect(status.getSS1).to.equal('5');
        expect(supply.value).to.equal(35);
        expect(supply.common.unit).to.equal('d');
    });

    it('labels the states in the system language', () => {
        const status = cloudStatus('SyrNeoSoft2500_GetDeviceCollectionStatus.xml');
        const english = find(datapointsOf(status, false), 'settings.getRMO').common.states;
        const german = find(datapointsOf(status, false, { language: 'de' }), 'settings.getRMO').common.states;
        expect(english['4']).to.equal('Automatic');
        expect(german['4']).to.equal('Automatik');
    });
});
