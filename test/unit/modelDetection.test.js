'use strict';

const { expect } = require('chai');
const { MODEL_SIGNATURES } = require('../../lib/syrconnect/models');
const { detectModelSignature } = require('../../lib/syrconnect/modelDetection');
const parser = require('../../lib/syrconnect/xmlParser');
const { readJson, readXml } = require('./helpers');

describe('detectModelSignature', () => {
    for (const [name, expected] of [
        ['ConelClearProFill_GetDeviceCollectionStatus.xml', 'conelclearprofill'],
        ['ConelClearProLeakProtection_GetDeviceCollectionStatus.xml', 'conelclearproleakprotection'],
        ['SanibelLeakProtectionModuleA25_GetDeviceCollectionStatus.xml', 'sanibelleakprotect'],
        ['SanibelSoftwaterUNOA25_GetDeviceCollectionStatus.xml', 'sanibelsoftwateruno'],
        ['SyrAllInOnePlus_GetDeviceCollectionStatus.xml', 'allinoneplus'],
        ['SyrL20_GetDeviceCollectionStatus.xml', 'l20'],
        ['SyrLEX30_GetDeviceCollectionStatus.xml', 'lex30'],
        ['SyrLEXplus10SL_GetDeviceCollectionStatus.xml', 'lexplus10sl'],
        ['SyrLEXplus10S_GetDeviceCollectionStatus.xml', 'lexplus10s'],
        ['SyrNeoSoft2500_GetDeviceCollectionStatus.xml', 'neosoft2500'],
        ['SyrNeoSoft5000_GetDeviceCollectionStatus.xml', 'neosoft5000'],
        ['SyrSafeFloor_GetDeviceCollectionStatus.xml', 'safefloor'],
        ['SyrSafeTPlus_GetDeviceCollectionStatus.xml', 'safetplus'],
        ['SyrSafeTechPlus_GetDeviceCollectionStatus.xml', 'safetechplus'],
        ['SyrSafeTechV4_GetDeviceCollectionStatus.xml', 'safetechv4'],
        ['SyrTrioDFRLS_GetDeviceCollectionStatus.xml', 'trio'],
        ['SyrTrioLock_GetDeviceCollectionStatus.xml', 'syrtriolockconnect'],
    ]) {
        it(`detects ${expected} from the cloud status ${name}`, () => {
            const status = parser.parseDeviceStatusResponse(readXml(name));
            expect(detectModelSignature(status || {}, MODEL_SIGNATURES)?.name).to.equal(expected);
        });

        const list = name.replace('_GetDeviceCollectionStatus.xml', '_GetProjectDeviceCollections.xml');
        let devices = [];
        try {
            devices = parser.parseDeviceListResponse(readXml(list));
        } catch {
            continue;
        }
        it(`detects ${expected} from the device kind and the status of ${list}`, () => {
            const status = parser.parseDeviceStatusResponse(readXml(name)) || {};
            const [device] = devices;
            const kind = { dk: device.dk, dkv: device.dkv, sbt: device.sbt };
            expect(detectModelSignature(status, MODEL_SIGNATURES, kind)?.name).to.equal(expected);
        });
    }

    for (const [name, expected] of [
        ['ConelClearProFill_get_all.json', 'conelclearprofill'],
        ['ConelClearProLeakProtection.json', 'conelclearproleakprotection'],
        ['ConelClearProSoft_get_all.json', 'conelclearprosoft'],
        ['HansgrohePontosBase_get_all.json', 'pontosbase'],
        ['SanibelLeakProtectionModuleA25_get_all.json', 'sanibelleakprotect'],
        ['SanibelSoftwaterUNOA25_get_all.json', 'sanibelsoftwateruno'],
        ['SyrAllInOnePlus_get_all.json', 'allinoneplus'],
        ['SyrNeoSoft2500_get_all.json', 'neosoft2500'],
        ['SyrNeoSoft5000_get_all.json', 'neosoft5000'],
        ['SyrSafeTechPlus_get_all.json', 'safetechplus'],
        ['SyrSafeTechV3_get_all.json', 'safetechv3'],
        ['SyrSafeTechV4_get_all.json', 'safetechv4'],
        ['SyrSafeTechV4_old_get_all.json', 'safetechv4'],
        ['SyrSafeTech_get_all.json', 'safetech'],
        ['SyrTrioDFRLS_get_all.json', 'trio'],
        ['SyrTrioLock_get_all.json', 'syrtriolockconnect'],
    ]) {
        it(`detects ${expected} from the local status ${name}`, () => {
            expect(detectModelSignature(readJson(name), MODEL_SIGNATURES)?.name).to.equal(expected);
        });
    }

    it('detects no model for an unknown status', () => {
        expect(detectModelSignature({ getSRN: 'X' }, MODEL_SIGNATURES)).to.be.null;
    });

    it('gives every signature a unique name', () => {
        const names = MODEL_SIGNATURES.map(signature => signature.name);
        expect(new Set(names).size).to.equal(names.length);
    });
});
