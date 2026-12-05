'use strict';

const { expect } = require('chai');
const { SyrChecksum } = require('../../lib/syrconnect/checksum');
const { protocol } = require('../../lib/syrconnect/models');
const { fixtureNames, readXml, toElementTree } = require('./helpers');

const checksum = new SyrChecksum(protocol.xml.checksumKey1, protocol.xml.checksumKey2);

describe('SyrChecksum', () => {
    for (const [value, expected] of [
        ['a', 122],
        ['test', 395],
        [' test ', 395],
        ['zz', 287],
        ['üöä', 738],
        ['0b09f7ce-41a0-4085-9e69-fa8827a32b6f', 4011],
        ['App-3.9.7-de-DE-iOS-iPhone-27.0.0-de.consoft.syr.connect', 6169],
        ['', 0],
        ['   ', 0],
    ]) {
        it(`computes ${expected} for ${JSON.stringify(value)}`, () => {
            expect(checksum.computeChecksumValue(String(value))).to.equal(expected);
        });
    }

    it('skips the attribute n', () => {
        const withName = toElementTree('<root><element a="value1" b="value2" n="ignored"/></root>');
        const withoutName = toElementTree('<root><element a="value1" b="value2"/></root>');
        expect(checksum.computeElementChecksum(withName)).to.equal(checksum.computeElementChecksum(withoutName));
    });

    it('uses offset 0 for a key character missing from the alphabet', () => {
        const missing = new SyrChecksum('ABCDEFGH', '#');
        const first = new SyrChecksum('ABCDEFGH', 'A');
        expect(missing.computeChecksumValue('test')).to.equal(first.computeChecksumValue('test'));
    });

    describe('fixtures', () => {
        for (const name of [...fixtureNames('xml'), ...fixtureNames('xml/requests').map(file => `requests/${file}`)]) {
            const xml = readXml(name);
            if (!/<cs\b/.test(xml)) {
                continue;
            }
            it(`has a valid checksum in ${name}`, () => {
                const root = toElementTree(xml);
                const cs = root.children.find(child => child.tag === 'cs');
                root.children = root.children.filter(child => child.tag !== 'cs');
                expect(cs && cs.attributes.find(([attribute]) => attribute === 'v')?.[1]).to.equal(
                    checksum.computeElementChecksum(root),
                );
            });
        }
    });
});
