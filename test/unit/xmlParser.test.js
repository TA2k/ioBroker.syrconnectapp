'use strict';

const { expect } = require('chai');
const errors = require('../../lib/syrconnect/errors');
const parser = require('../../lib/syrconnect/xmlParser');
const { fixtureNames, readXml } = require('./helpers');

describe('xmlParser', () => {
    describe('status', () => {
        for (const name of fixtureNames('xml', /_GetDeviceCollectionStatus\.xml$/)) {
            it(`parses ${name}`, () => {
                const status = parser.parseDeviceStatusResponse(readXml(name));
                expect(status).to.be.an('object');
                expect(status).to.have.property('getSRN');
            });
        }

        it('flattens the values of the SafeTech+', () => {
            const status = parser.parseDeviceStatusResponse(readXml('SyrSafeTechPlus_GetDeviceCollectionStatus.xml'));
            expect(status).to.include({ getSRN: '112AAA12345', getVOL: '2122', getVER: 'syr001-A-B-000-176' });
        });

        it('keeps the attributes of a value as <key>_<attribute>', () => {
            const status = parser.parseDeviceStatusResponse(
                readXml('SyrSafeFloor_GetDeviceCollectionStatus_DelayedSet.xml'),
            );
            expect(status).to.include({ getSRN_dt: '01.05.2026 13:54:50', getALA_dt: '12.12.2024 10:27:49' });
        });

        it('ignores a broken answer of an online device', () => {
            expect(parser.parseDeviceStatusResponse(readXml('SyrTrioDFRLS_GetDeviceCollectionStatus_Bug1.xml'))).to.be
                .null;
        });

        it('rejects an expired session', () => {
            expect(() =>
                parser.parseDeviceStatusResponse(readXml('SyrTestDevice_InvalidSessionResponse.xml')),
            ).to.throw(errors.SyrConnectSessionExpiredError);
        });

        for (const xml of [
            '<html><body>Maintenance</body></html>',
            '<sc><err /></sc>',
            '<sc><col><dcl /></col></sc>',
        ]) {
            it(`takes ${xml} as incomplete status`, () => {
                expect(parser.parseDeviceStatusResponse(xml)).to.be.null;
            });
        }

        it('rejects a DOCTYPE', () => {
            const xml = '<?xml version="1.0"?><!DOCTYPE sc [<!ENTITY x "y">]><sc>&x;</sc>';
            expect(() => parser.parseXml(xml)).to.throw(errors.SyrConnectInvalidResponseError);
        });
    });

    describe('device list', () => {
        it('returns the devices of a project', () => {
            expect(
                parser.parseDeviceListResponse(readXml('SyrSafeTechPlus_GetProjectDeviceCollections.xml')),
            ).to.deep.equal([
                {
                    id: '112AAA12345',
                    dclg: '0b2bf13e-3222-f111-8011-be3af2b6059f',
                    serialNumber: '112AAA12345',
                    name: 'Example SafeTechPlus',
                    dk: 1112,
                    dkv: 112,
                    sbt: 0,
                },
            ]);
        });

        it('returns no devices for an empty project', () => {
            expect(
                parser.parseDeviceListResponse(readXml('SyrTestDevice_GetProjectDeviceCollections_NoDevices.xml')),
            ).to.deep.equal([]);
        });

        for (const xml of [
            '<html><body>Maintenance</body></html>',
            '<sc><err /></sc>',
            '<sc><prs /><dvs><d dclg="abc" sn="SN1"/></dvs></sc>',
        ]) {
            it(`rejects ${xml} instead of taking it as empty project`, () => {
                expect(() => parser.parseDeviceListResponse(xml)).to.throw(errors.SyrConnectError);
            });
        }

        for (const name of fixtureNames('xml', /_GetProjectDeviceCollections\.xml$/)) {
            it(`parses ${name}`, () => {
                for (const device of parser.parseDeviceListResponse(readXml(name))) {
                    expect(device.id).to.be.a('string').and.not.empty;
                    expect(device.dclg).to.be.a('string').and.not.empty;
                }
            });
        }
    });

    describe('statistics', () => {
        it('returns the measurements sorted by time', () => {
            const series = parser.parseStatisticsResponse(readXml('SyrSafeFloor_GetSafeFloorStatistics_Humidity.xml'));
            expect(series).to.have.length(140);
            expect(series[0][0].toISOString()).to.equal('2026-10-19T16:42:50.000Z');
            expect(series[0][1]).to.equal(58);
            for (let index = 1; index < series.length; index++) {
                expect(series[index][0].getTime()).to.be.at.least(series[index - 1][0].getTime());
            }
        });

        it('takes the error answer of an invalid unit as rejected session', () => {
            expect(() =>
                parser.parseStatisticsResponse(readXml('SyrSafeFloor_GetSafeFloorStatistics_InvalidUnit.xml')),
            ).to.throw(errors.SyrConnectSessionExpiredError, 'An error has occurred');
        });
    });

    describe('login', () => {
        it('reads token and projects', () => {
            expect(
                parser.parseDecryptedLogin('<usr id="token" /><prs><pre id="p1" n="Home" /><pre id="p2" /></prs>'),
            ).to.deep.equal([
                'token',
                [
                    { id: 'p1', name: 'Home' },
                    { id: 'p2', name: '' },
                ],
            ]);
        });

        it('rejects a login without session', () => {
            expect(() => parser.parseDecryptedLogin('<prs />')).to.throw(errors.SyrConnectInvalidResponseError);
        });

        it('takes the wrong password text as auth error', () => {
            expect(() =>
                parser.raiseLoginRejected('<msg v="Benutzername und das Passwort stimmen nicht überein" />'),
            ).to.throw(errors.SyrConnectAuthError);
        });

        it('takes any other rejection as failed login', () => {
            expect(() => parser.raiseLoginRejected('<msg v="Fehler" />')).to.throw(errors.SyrConnectLoginFailedError);
            expect(() => parser.raiseLoginRejected('<<<')).to.throw(errors.SyrConnectLoginFailedError);
        });

        it('reads the success flag', () => {
            expect(parser.isLoginSuccessful(parser.parseXml('<sc><suc v="True" /></sc>'))).to.be.true;
            expect(parser.isLoginSuccessful(parser.parseXml('<sc><suc v="false" /></sc>'))).to.be.false;
        });
    });

    it('takes dst 0 and 1 as offline', () => {
        expect(parser.isDeviceOffline('0')).to.be.true;
        expect(parser.isDeviceOffline('1')).to.be.true;
        expect(parser.isDeviceOffline('2')).to.be.false;
        expect(parser.isDeviceOffline(undefined)).to.be.false;
    });

    it('ignores a set answer that is no XML', () => {
        expect(() => parser.checkSessionExpired('not xml <')).to.not.throw();
    });
});
