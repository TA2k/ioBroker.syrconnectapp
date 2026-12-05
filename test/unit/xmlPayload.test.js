'use strict';

const { expect } = require('chai');
const { SyrChecksum } = require('../../lib/syrconnect/checksum');
const { protocol } = require('../../lib/syrconnect/models');
const { PayloadBuilder, element, serialize } = require('../../lib/syrconnect/xmlPayload');
const { readXml, toElementTree } = require('./helpers');

const SESSION = '9f3c1a52-7d4e-4b8a-a1c6-2e5d8b07f413';
const DCLG = '0b09f7ce-41a0-4085-9e69-fa8827a32b6f';
const PROJECT = '8625a6fc-3547-45c4-b394-671b5c99b6b9';
const SERVICE = protocol.services['de.consoft.syr.connect'];

/**
 * Create a payload builder like the cloud client does.
 *
 * @param {string} [language] - Locale
 * @param {Date} [now] - Current time
 * @returns {PayloadBuilder} The builder
 */
function builder(language = 'de-DE', now = new Date('2026-10-17T10:00:00Z')) {
    const { client } = protocol.xml;
    return new PayloadBuilder({
        appVersion: [
            'App',
            client.bundleVersion,
            language,
            client.osName,
            client.osModel,
            client.osVersion,
            SERVICE.cf_bundle_identifier,
        ].join('-'),
        appName: SERVICE.api_app_name,
        language,
        client,
        checksum: new SyrChecksum(protocol.xml.checksumKey1, protocol.xml.checksumKey2),
        now: () => now,
    });
}

describe('PayloadBuilder', () => {
    const originalTz = process.env.TZ;
    before(() => {
        process.env.TZ = 'Europe/Berlin';
    });
    after(() => {
        process.env.TZ = originalTz;
    });

    const safeFloor = /** @type {any} */ (require('../../lib/syrconnect/data/signatures.json')).find(
        (/** @type {any} */ signature) => signature.name === 'safefloor',
    );

    /** @type {Array<[string, () => string]>} */
    const cases = [
        ['ExampleRequest_Login.xml', () => builder().buildLoginPayload('user@example.com', 'secret')],
        ['ExampleRequest_GetProjectDeviceCollections.xml', () => builder().buildDeviceListPayload(SESSION, PROJECT)],
        ['ExampleRequest_GetDeviceCollectionStatus.xml', () => builder().buildDeviceStatusPayload(SESSION, DCLG)],
        [
            'ExampleRequest_SetDeviceCollectionStatus.xml',
            () =>
                builder().buildSetStatusPayload(SESSION, DCLG, [
                    ['setAB', 1],
                    ['setSIR', ''],
                ]),
        ],
        [
            'ExampleRequest_GetSafeFloorStatistics_Temperature.xml',
            () => builder().buildStatisticsPayload(SESSION, DCLG, safeFloor.statistics[0]),
        ],
        [
            'ExampleRequest_GetSafeFloorStatistics_Humidity.xml',
            () => builder().buildStatisticsPayload(SESSION, DCLG, safeFloor.statistics[1]),
        ],
    ];
    for (const [name, build] of cases) {
        it(`builds the request of ${name}`, () => {
            expect(toElementTree(build())).to.deep.equal(toElementTree(readXml(`requests/${name}`)));
        });
    }

    for (const value of ['a&b', '<tag>', 'quote"d', "it's", 'line\nbreak', 'tab\there', 'ümlaut']) {
        it(`escapes ${JSON.stringify(value)} so it reads back unchanged`, () => {
            const tree = toElementTree(builder().buildSetStatusPayload(SESSION, DCLG, [['setRMN', value]]));
            const command = tree.children[2].children[0].children[0];
            expect(command.attributes).to.deep.equal([
                ['n', 'setRMN'],
                ['v', value],
            ]);
        });
    }

    it('rejects a missing attribute value instead of sending "undefined"', () => {
        expect(() => builder().buildDeviceStatusPayload(SESSION, /** @type {any} */ (undefined))).to.throw(TypeError);
    });

    it('appends the checksum as last element', () => {
        const tree = toElementTree(builder().buildDeviceStatusPayload(SESSION, DCLG));
        expect(tree.children.map(child => child.tag)).to.deep.equal(['si', 'us', 'col', 'cs']);
    });

    it('uses region US for a language without region', () => {
        expect(builder('en').languageRegion()).to.deep.equal(['en', 'US']);
        expect(builder('pt_PT').languageRegion()).to.deep.equal(['pt', 'PT']);
    });

    it('sends a negative UTC offset with a sign', () => {
        process.env.TZ = 'America/New_York';
        try {
            expect(builder('en-US', new Date('2026-01-15T12:00:00Z')).localTzo()).to.equal('-05:00:00');
        } finally {
            process.env.TZ = 'Europe/Berlin';
        }
    });

    it('serializes an element without children as empty element', () => {
        expect(serialize(element(null, 'a', { v: 1 }))).to.equal('<a v="1" />');
    });
});
