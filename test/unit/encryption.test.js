'use strict';

const { expect } = require('chai');
const { SyrConnectInvalidResponseError } = require('../../lib/syrconnect/errors');
const { encrypt, encryptionOf } = require('./helpers');

const SYR_KEY = 'd805a5c409dc354b6ccf03a2c29a5825851cf31979abf526ede72570c52cf954';
const SYR_IV = '408a42beb8a1cefad990098584ed51a5';

describe('SyrEncryption', () => {
    for (const [bundleId, key, iv] of [
        ['de.consoft.syr.connect', SYR_KEY, SYR_IV],
        ['de.consoft.gc.conel.connect', SYR_KEY, SYR_IV],
        ['de.consoft.gsh.comfort.connect', SYR_KEY, SYR_IV],
        ['de.consoft.isg.concept.connect', SYR_KEY, SYR_IV],
        ['de.consoft.sanitaerunion.ditech.connect', SYR_KEY, SYR_IV],
        ['de.consoft.isg.optima.connect', SYR_KEY, SYR_IV],
        [
            'de.consoft.rwc.connect',
            'ecb1552e674668f493c8be1792cfc299ec335d34fe6a9289729a0daf7c210b17',
            '2482879480e5c67a09888a7526f33a70',
        ],
        [
            'de.consoft.polygonvatro.connect',
            'd86dace397d434ac7ae3a8fcf5ce32f8fa15d683dac02ebf7eebaf0a300be97c',
            '4d5ab24c4bc18e544c8804e921ca451a',
        ],
    ]) {
        it(`decrypts key and IV of ${bundleId}`, () => {
            const encryption = encryptionOf(bundleId);
            expect(encryption.key.toString('hex')).to.equal(key);
            expect(encryption.iv.toString('hex')).to.equal(iv);
        });
    }

    it('decrypts a zero-padded text', () => {
        const encryption = encryptionOf('de.consoft.syr.connect');
        expect(encryption.decrypt(encrypt(encryption, '<usr id="abc"/>'))).to.equal('<usr id="abc"/>');
    });

    it('rejects an empty payload', () => {
        expect(() => encryptionOf('de.consoft.syr.connect').decrypt('')).to.throw(SyrConnectInvalidResponseError);
    });

    it('rejects a payload that is no AES block', () => {
        expect(() => encryptionOf('de.consoft.syr.connect').decrypt('invalid_base64')).to.throw(
            SyrConnectInvalidResponseError,
        );
    });
});
