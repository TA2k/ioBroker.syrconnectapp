'use strict';

const { expect } = require('chai');
const lib = require('../../lib/syrconnect/values');

describe('values', () => {
    /** @type {Array<[string, number]>} */
    const voltages = [
        ['ADC:950 6,16V', 6.16],
        ['11,86', 11.86],
        ['363', 3.63],
    ];
    for (const [raw, expected] of voltages) {
        it(`reads the mains voltage ${raw}`, () => {
            expect(lib.parseNetValue(raw)).to.be.closeTo(expected, 1e-9);
        });
    }

    it('strips the prefix of getVOL', () => {
        expect(lib.parseVolValue('Vol[L]6530')).to.equal('6530');
    });

    it('reads a combined regeneration time', () => {
        expect(lib.getRtmValue({ getRTM: '02:30' })).to.equal('02:30');
        expect(lib.buildRtmCommands({ getRTM: '02:30' }, '03:15')).to.deep.equal([['setRTM', '03:15']]);
    });

    it('reads a regeneration time split into hours and minutes', () => {
        expect(lib.getRtmValue({ getRTH: 2, getRTM: 5 })).to.equal('02:05');
        expect(lib.buildRtmCommands({ getRTH: 2, getRTM: 5 }, '03:15')).to.deep.equal([
            ['setRTH', 3],
            ['setRTM', 15],
        ]);
    });

    it('rejects a regeneration time out of range', () => {
        expect(lib.getRtmValue({ getRTH: 24, getRTM: 0 })).to.be.null;
    });

    it('reads the valve in every format', () => {
        expect(lib.getAbValue({ getAB: true })).to.be.true;
        expect(lib.getAbValue({ getAB: 'False' })).to.be.false;
        expect(lib.getAbValue({ getAB: 2 })).to.be.true;
        expect(lib.getAbValue({ getAB: '1' })).to.be.false;
        expect(lib.getAbValue({ getAB: 'x' })).to.be.null;
    });

    it('sets the valve in the format of getAB', () => {
        expect(lib.buildSetAbCommand({ getAB: 'False' }, true)).to.deep.equal(['setAB', 'true']);
        expect(lib.buildSetAbCommand({ getAB: 1 }, true)).to.deep.equal(['setAB', 2]);
        expect(lib.buildSetAbCommand({ getAB: '2' }, false)).to.deep.equal(['setAB', 1]);
        expect(lib.buildSetAbCommand({}, false)).to.be.null;
    });

    it('reads the serial number as text and an empty one as missing', () => {
        expect(lib.getSerialNumber({ getSRN: '112AAA12345' })).to.equal('112AAA12345');
        expect(lib.getSerialNumber({ getSRN: 123456789 })).to.equal('123456789');
        expect(lib.getSerialNumber({ getSRN: ' ' })).to.be.null;
        expect(lib.getSerialNumber({})).to.be.null;
    });
});
