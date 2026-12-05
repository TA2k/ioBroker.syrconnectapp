'use strict';

/** Tests of lib/syrconnect/numbers.js: numbers and flags in the status values. */

const { expect } = require('chai');
const { isValueTrue, parseFloatValue, parseIntValue } = require('../../lib/syrconnect/numbers');

describe('numbers', () => {
    describe('parseFloatValue', () => {
        /** @type {Array<[unknown, number]>} */
        const numbers = [
            ['1.5', 1.5],
            [' 5 ', 5],
            ['-3.5', -3.5],
            ['+2', 2],
            ['.5', 0.5],
            ['1e3', 1000],
            [5.5, 5.5],
            [true, 1],
            [false, 0],
        ];
        for (const [value, expected] of numbers) {
            it(`reads ${JSON.stringify(value)} as ${expected}`, () => {
                expect(parseFloatValue(value)).to.equal(expected);
            });
        }

        /** @type {unknown[]} */
        const noNumbers = ['', ' ', 'x', '1.5 l', '0x10', '1,5', NaN, null, undefined, [1], {}];
        for (const value of noNumbers) {
            it(`takes ${String(JSON.stringify(value))} as no number`, () => {
                expect(parseFloatValue(value)).to.be.null;
            });
        }
    });

    describe('parseIntValue', () => {
        it('cuts off the fraction towards zero', () => {
            expect(parseIntValue('7.9')).to.equal(7);
            expect(parseIntValue('-7.9')).to.equal(-7);
            expect(parseIntValue('90.0')).to.equal(90);
            expect(parseIntValue(90)).to.equal(90);
        });

        it('takes no number and an infinite number as null', () => {
            expect(parseIntValue('x')).to.be.null;
            expect(parseIntValue('')).to.be.null;
            expect(parseIntValue(null)).to.be.null;
            expect(parseIntValue(Infinity)).to.be.null;
            expect(parseIntValue('1e999')).to.be.null;
        });
    });

    describe('isValueTrue', () => {
        /** @type {Array<[unknown, boolean]>} */
        const flags = [
            [true, true],
            [false, false],
            [1, true],
            [0, false],
            [0.5, false],
            [2, true],
            [NaN, false],
            ['1', true],
            ['0', false],
            ['True', true],
            [' false ', false],
            ['2', true],
            ['2.0', true],
            ['0.0', false],
            ['yes', false],
            ['', false],
            [null, false],
            [undefined, false],
        ];
        for (const [value, expected] of flags) {
            it(`reads ${String(JSON.stringify(value))} as ${expected}`, () => {
                expect(isValueTrue(value)).to.equal(expected);
            });
        }
    });
});
