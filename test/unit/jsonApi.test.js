'use strict';

const { expect } = require('chai');
const errors = require('../../lib/syrconnect/errors');
const { SyrConnectJsonApi } = require('../../lib/syrconnect/jsonApi');
const { fakeFetch, httpError, networkError, readJson, timeoutError } = require('./helpers');

const USER_AGENT = 'ioBroker.syrconnectapp/2.0.0';

/**
 * Create a client of the local API with a fake fetch.
 *
 * @param {(url: string) => unknown} handler - Answer of a URL
 * @param {{ host?: string, userAgent?: string, admRequired?: boolean }} [options] - Further options of the client;
 *     admRequired false skips ADM
 * @returns {{ api: SyrConnectJsonApi, urls: string[] }} The client and the requested URLs
 */
function create(handler, options = {}) {
    const { admRequired, ...clientOptions } = options;
    const { fetch, requests } = fakeFetch(request => handler(request.url));
    const api = new SyrConnectJsonApi({
        host: '192.168.178.20',
        basePath: '/trio',
        userAgent: USER_AGENT,
        fetch,
        ...clientOptions,
    });
    if (admRequired !== undefined) {
        api.admRequired = admRequired;
    }
    return {
        api,
        get urls() {
            return requests.map(request => request.url);
        },
    };
}

describe('SyrConnectJsonApi', () => {
    const status = readJson('SyrSafeTechPlus_get_all.json');

    it('logs in with ADM and returns the status', async () => {
        const client = create(url => (url.endsWith('/set/ADM/(2)f') ? '{"setADM(2)f":"OK"}' : JSON.stringify(status)));
        expect(await client.api.getDeviceStatus()).to.deep.equal(status);
        expect(client.urls).to.deep.equal([
            'http://192.168.178.20:5333/trio/set/ADM/(2)f',
            'http://192.168.178.20:5333/trio/get/all',
        ]);
        expect(client.api.admRequired).to.be.true;
    });

    it('repeats ADM only after 30 minutes', async () => {
        const client = create(url => (url.includes('ADM') ? '{"setADM(2)f":"OK"}' : '{}'));
        await client.api.getDeviceStatus();
        await client.api.getDeviceStatus();
        expect(client.urls.filter(url => url.includes('ADM'))).to.have.length(1);
        client.api.lastAdm = Date.now() - 31 * 60 * 1000;
        await client.api.getDeviceStatus();
        expect(client.urls.filter(url => url.includes('ADM'))).to.have.length(2);
    });

    /** @type {Array<[string, () => unknown]>} */
    const admRefusals = [
        ['404', () => Promise.reject(httpError(404))],
        ['NSC', () => '{"setADM(2)f":"ERROR: NSC"}'],
    ];
    for (const [name, answer] of admRefusals) {
        it(`never sends ADM again after ${name}`, async () => {
            const client = create(url => (url.includes('ADM') ? answer() : '{}'));
            await client.api.getDeviceStatus();
            client.api.lastAdm = 0;
            await client.api.getDeviceStatus();
            expect(client.urls.filter(url => url.includes('ADM'))).to.have.length(1);
            expect(client.api.admRequired).to.be.false;
        });
    }

    it('accepts the answer FACTORY without "set"', async () => {
        const client = create(url => (url.includes('ADM') ? '{"ADM(2)f":"FACTORY"}' : '{}'));
        await client.api.getDeviceStatus();
        expect(client.api.admRequired).to.be.true;
    });

    it('rejects a refused ADM', async () => {
        const client = create(() => '{"setADM(2)f":"WRONG"}');
        await expect(client.api.getDeviceStatus()).to.be.rejectedWith(errors.SyrConnectAuthError);
    });

    it('takes HTTP 403 as auth error', async () => {
        const client = create(() => Promise.reject(httpError(403)), { admRequired: false });
        await expect(client.api.getDeviceStatus()).to.be.rejectedWith(errors.SyrConnectAuthError);
    });

    it('takes HTTP 500 as HTTP error', async () => {
        const client = create(() => Promise.reject(httpError(500)), { admRequired: false });
        await expect(client.api.getDeviceStatus()).to.be.rejectedWith(errors.SyrConnectHttpError);
    });

    it('takes a refused connection as network error', async () => {
        const client = create(() => Promise.reject(networkError('ECONNREFUSED')), { admRequired: false });
        const error = await client.api.getDeviceStatus().catch(err => err);
        expect(error).to.be.instanceOf(errors.SyrConnectConnectionError);
        expect(errors.isNetworkError(error)).to.be.true;
    });

    it('takes a timeout as no network error', async () => {
        const client = create(() => Promise.reject(timeoutError()), { admRequired: false });
        const error = await client.api.getDeviceStatus().catch(err => err);
        expect(error).to.be.instanceOf(errors.SyrConnectConnectionError);
        expect(errors.isNetworkError(error)).to.be.false;
    });

    it('rejects an answer that is no JSON', async () => {
        const client = create(() => '<html>', { admRequired: false });
        await expect(client.api.getDeviceStatus()).to.be.rejectedWith(errors.SyrConnectConnectionError);
    });

    it('rejects JSON that is no object', async () => {
        const client = create(() => '[1]', { admRequired: false });
        await expect(client.api.getDeviceStatus()).to.be.rejectedWith(errors.SyrConnectInvalidResponseError);
    });

    it('sends set and clr commands in order', async () => {
        const client = create(url => (url.endsWith('/set/rmn/true') ? '{"setRMNtrue":"OK"}' : '{}'), {
            admRequired: false,
        });
        await client.api.setDeviceStatus([
            ['setRMN', true],
            ['setTMP', '02:30'],
            ['clrALA', ''],
        ]);
        expect(client.urls).to.deep.equal([
            'http://192.168.178.20:5333/trio/set/rmn/true',
            'http://192.168.178.20:5333/trio/set/tmp/02:30',
            'http://192.168.178.20:5333/trio/clr/ala',
        ]);
    });

    it('rejects a value out of range (MIMA)', async () => {
        const client = create(() => '{"setsv15":"MIMA"}', { admRequired: false });
        await expect(client.api.setDeviceStatus([['setSV1', 5]])).to.be.rejectedWith(
            errors.SyrConnectInvalidResponseError,
            'out of range',
        );
    });

    it('rejects an unknown command (NSC)', async () => {
        const client = create(() => '{"setXYZ1":"NSC"}', { admRequired: false });
        await expect(client.api.setDeviceStatus([['setXYZ', 1]])).to.be.rejectedWith(
            errors.SyrConnectInvalidResponseError,
            'does not know',
        );
    });

    it('brackets an IPv6 address', () => {
        const client = create(() => '{}', { host: 'fe80::1' });
        expect(client.api.baseUrl).to.equal('http://[fe80::1]:5333/trio');
    });

    it('acknowledges a code with 255', () => {
        expect(create(() => '{}').api.clearValue).to.equal(255);
    });

    it('needs host and base path', () => {
        expect(() => create(() => '{}', { host: '' })).to.throw(TypeError);
    });

    it('rejects a User-Agent with control characters', () => {
        expect(() => create(() => '{}', { userAgent: 'agent\n' })).to.throw(TypeError);
    });
});
