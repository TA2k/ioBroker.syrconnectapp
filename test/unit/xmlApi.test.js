'use strict';

const { expect } = require('chai');
const errors = require('../../lib/syrconnect/errors');
const { maskSessionToken } = require('../../lib/syrconnect/httpClient');
const { protocol } = require('../../lib/syrconnect/models');
const { SyrConnectXmlApi } = require('../../lib/syrconnect/xmlApi');
const { encrypt, encryptionOf, fakeFetch, readXml } = require('./helpers');

const SERVICE = protocol.services['de.consoft.syr.connect'];
const PROJECT = '<prs><pre id="p1" n="My+Project" /></prs>';

/**
 * Return a login answer of the cloud.
 *
 * @param {string} decrypted - Content of <api> before encryption
 * @param {boolean} success - Value of <suc>
 * @returns {string} The answer
 */
function loginAnswer(decrypted, success = true) {
    const encrypted = encrypt(encryptionOf('de.consoft.syr.connect'), decrypted);
    return `<?xml version="1.0" encoding="utf-8"?><sc><suc v="${success}" /><api>${encrypted}</api></sc>`;
}

/**
 * Create a cloud client with a fake fetch.
 *
 * @param {(url: string, data: string) => unknown} handler - Answer of a request
 * @returns {{ api: SyrConnectXmlApi, requests: import('./helpers').RecordedRequest[] }} The client and the requests
 */
function create(handler) {
    const { fetch, requests } = fakeFetch(request => handler(request.url, String(request.data)));
    const api = new SyrConnectXmlApi({
        username: 'user@example.com',
        password: 'secret',
        service: SERVICE,
        userAgent: 'ioBroker.syrconnectapp/2.0.0',
        language: 'de-DE',
        fetch,
    });
    return { api, requests };
}

/**
 * Answer the requests of a SafeTech+ account.
 *
 * @param {string} token - Session token of the login
 * @returns {(url: string, data: string) => string} The handler
 */
function safeTechAccount(token = 'token1') {
    return url => {
        if (url.endsWith(protocol.xml.loginUrl)) {
            return loginAnswer(`<usr id="${token}" />${PROJECT}`);
        }
        if (url.endsWith(protocol.xml.deviceListUrl)) {
            return readXml('SyrSafeTechPlus_GetProjectDeviceCollections.xml');
        }
        if (url.endsWith(protocol.xml.deviceStatusUrl)) {
            return readXml('SyrSafeTechPlus_GetDeviceCollectionStatus.xml');
        }
        return '<sc />';
    };
}

describe('SyrConnectXmlApi', () => {
    it('logs in and reads the projects', async () => {
        const { api, requests } = create(safeTechAccount());
        await api.login();
        expect(api.sessionId).to.equal('token1');
        expect(api.projects).to.deep.equal([{ id: 'p1', name: 'My+Project' }]);
        expect(requests[0].headers).to.include({ 'Content-Type': 'text/xml' });
        expect(String(requests[0].data)).to.include('<usr n="user@example.com" v="secret" />');
    });

    it('reads devices and status with one login', async () => {
        const { api, requests } = create(safeTechAccount());
        await api.ensureSession();
        const [device] = await api.getDevices('p1');
        const status = await api.getDeviceStatus(device.id);
        expect(status?.getSRN).to.equal('112AAA12345');
        expect(requests.filter(request => String(request.url).endsWith(protocol.xml.loginUrl))).to.have.length(1);
        const form = new URLSearchParams(String(requests[2].data));
        expect(form.get('xml')).to.include('dclg="0b2bf13e-3222-f111-8011-be3af2b6059f"');
    });

    it('logs in again once when the cloud rejects the token', async () => {
        let logins = 0;
        let statusRequests = 0;
        const account = safeTechAccount();
        const { api } = create((url, data) => {
            if (url.endsWith(protocol.xml.loginUrl)) {
                logins++;
                return loginAnswer(`<usr id="token${logins}" />${PROJECT}`);
            }
            if (url.endsWith(protocol.xml.deviceStatusUrl)) {
                statusRequests++;
                if (statusRequests === 1) {
                    return readXml('SyrTestDevice_InvalidSessionResponse.xml');
                }
                expect(new URLSearchParams(data).get('xml')).to.include('ug="token2"');
            }
            return account(url, data);
        });
        await api.getDevices('p1');
        expect((await api.getDeviceStatus('112AAA12345'))?.getSRN).to.equal('112AAA12345');
        expect(logins).to.equal(2);
    });

    it('shares one login between parallel requests', async () => {
        let logins = 0;
        const account = safeTechAccount();
        const { api } = create((url, data) => {
            if (url.endsWith(protocol.xml.loginUrl)) {
                logins++;
            }
            return account(url, data);
        });
        await Promise.all([api.getDevices('p1'), api.getDevices('p1')]);
        expect(logins).to.equal(1);
    });

    it('takes the wrong password as auth error', async () => {
        const { api } = create(() =>
            loginAnswer('<msg v="Der Benutzername und das Passwort stimmen nicht überein." />', false),
        );
        await expect(api.login()).to.be.rejectedWith(errors.SyrConnectAuthError);
    });

    it('takes another rejected login as failed login', async () => {
        const { api } = create(() => loginAnswer('<msg v="Ein Fehler ist aufgetreten." />', false));
        const error = await api.login().catch(err => err);
        expect(error).to.be.instanceOf(errors.SyrConnectLoginFailedError);
        expect(error).to.not.be.instanceOf(errors.SyrConnectAuthError);
    });

    it('needs the device list before a device is addressed', async () => {
        const { api } = create(safeTechAccount());
        await expect(api.getDeviceStatus('unknown')).to.be.rejectedWith(errors.SyrConnectDeviceNotFoundError);
    });

    it('sends booleans as 1 and 0', async () => {
        const { api, requests } = create(safeTechAccount());
        await api.getDevices('p1');
        await api.setDeviceStatus('112AAA12345', [
            ['setAB', true],
            ['setBUZ', false],
        ]);
        const payload = String(new URLSearchParams(String(requests.at(-1)?.data)).get('xml'));
        expect(payload).to.include('<c n="setAB" v="1" /><c n="setBUZ" v="0" />');
    });

    it('reads the statistics of a SafeFloor', async () => {
        const safeFloor = /** @type {any} */ (require('../../lib/syrconnect/data/signatures.json')).find(
            (/** @type {any} */ signature) => signature.name === 'safefloor',
        );
        const { api } = create(url => {
            if (url.endsWith(protocol.xml.loginUrl)) {
                return loginAnswer(`<usr id="token" />${PROJECT}`);
            }
            if (url.endsWith(protocol.xml.deviceListUrl)) {
                return readXml('SyrSafeFloor_GetProjectDeviceCollections.xml');
            }
            return readXml('SyrSafeFloor_GetSafeFloorStatistics_Humidity.xml');
        });
        const [device] = await api.getDevices('p1');
        expect(await api.getStatistics(device.id, safeFloor.statistics[1])).to.have.length(140);
    });

    it('acknowledges a code with FF', () => {
        expect(create(safeTechAccount()).api.clearValue).to.equal('FF');
    });

    it('masks the session token', () => {
        expect(maskSessionToken('<us ug="abc"/><x dug="keep"/>')).to.equal('<us ug="***"/><x dug="keep"/>');
    });
});
