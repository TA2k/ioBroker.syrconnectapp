'use strict';

const http = require('node:http');
const { expect } = require('chai');
const errors = require('../../lib/syrconnect/errors');
const { HttpClient } = require('../../lib/syrconnect/httpClient');
const { protocol } = require('../../lib/syrconnect/models');
const { fakeFetch } = require('./helpers');

const USER_AGENT = 'ioBroker.syrconnectapp/2.0.0';

describe('HttpClient', () => {
    it('sends the User-Agent, the language and the form', async () => {
        const { fetch, requests } = fakeFetch(() => 'answer');
        const client = new HttpClient({ userAgent: USER_AGENT, timeoutSeconds: 5, language: 'de-DE', fetch });
        expect(await client.post('http://example.invalid/', { xml: '<a b="1"/>' })).to.equal('answer');
        expect(requests[0].method).to.equal('POST');
        expect(requests[0].data).to.equal('xml=%3Ca+b%3D%221%22%2F%3E');
        expect(requests[0].headers).to.include({
            'User-Agent': USER_AGENT,
            'Accept-Language': 'de-DE,de;q=0.9',
            'Content-Type': 'application/x-www-form-urlencoded',
        });
    });

    it('takes a redirect as HTTP error instead of following it', async () => {
        const { fetch } = fakeFetch(() => new Response(null, { status: 302, headers: { Location: 'http://other/' } }));
        const client = new HttpClient({ userAgent: USER_AGENT, timeoutSeconds: 5, fetch });
        const error = await client.get('http://example.invalid/').catch(err => err);
        expect(error).to.be.instanceOf(errors.SyrConnectHttpError);
        expect(error.status).to.equal(302);
    });

    it('rejects an answer larger than the limit', async () => {
        const { fetch } = fakeFetch(() => new Response(new Uint8Array(protocol.responseSizeMaximum + 1)));
        const client = new HttpClient({ userAgent: USER_AGENT, timeoutSeconds: 5, fetch });
        await expect(client.get('http://example.invalid/')).to.be.rejectedWith(
            errors.SyrConnectConnectionError,
            'larger than',
        );
    });

    it('rejects an answer that announces a size over the limit', async () => {
        const { fetch } = fakeFetch(
            () => new Response('x', { headers: { 'Content-Length': String(protocol.responseSizeMaximum + 1) } }),
        );
        const client = new HttpClient({ userAgent: USER_AGENT, timeoutSeconds: 5, fetch });
        await expect(client.get('http://example.invalid/')).to.be.rejectedWith(
            errors.SyrConnectConnectionError,
            'larger than',
        );
    });

    describe('with the fetch of Node.js', () => {
        /** @type {http.Server} */
        let server;
        let base = '';
        before(async () => {
            server = http.createServer((request, response) => {
                if (request.url === '/redirect') {
                    response.writeHead(302, { Location: '/secret' }).end();
                } else if (request.url === '/slow') {
                    setTimeout(() => response.end('late'), 3000);
                } else {
                    response.end(request.url === '/secret' ? 'followed' : 'ok');
                }
            });
            await new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(undefined)));
            const address = /** @type {import('node:net').AddressInfo} */ (server.address());
            base = `http://127.0.0.1:${address.port}`;
        });
        after(() => {
            server.closeAllConnections();
            server.close();
        });

        it('reads an answer', async () => {
            const client = new HttpClient({ userAgent: USER_AGENT, timeoutSeconds: 5 });
            expect(await client.get(`${base}/`)).to.equal('ok');
        });

        it('does not follow a redirect', async () => {
            const client = new HttpClient({ userAgent: USER_AGENT, timeoutSeconds: 5 });
            await expect(client.get(`${base}/redirect`)).to.be.rejectedWith(errors.SyrConnectHttpError);
        });

        it('stops a request after the timeout', async () => {
            const client = new HttpClient({ userAgent: USER_AGENT, timeoutSeconds: 0.2 });
            const error = await client.get(`${base}/slow`).catch(err => err);
            expect(error).to.be.instanceOf(errors.SyrConnectConnectionError);
            expect(errors.isNetworkError(error)).to.be.false;
        });

        it('takes a refused connection as network error', async () => {
            // A port that was free a moment ago; fetch refuses the ports of other protocols (1, 9, ...) itself
            const closed = http.createServer();
            await new Promise(resolve => closed.listen(0, '127.0.0.1', () => resolve(undefined)));
            const { port } = /** @type {import('node:net').AddressInfo} */ (closed.address());
            await new Promise(resolve => closed.close(() => resolve(undefined)));
            const client = new HttpClient({ userAgent: USER_AGENT, timeoutSeconds: 5 });
            const error = await client.get(`http://127.0.0.1:${port}/`).catch(err => err);
            expect(error).to.be.instanceOf(errors.SyrConnectConnectionError);
            expect(errors.isNetworkError(error)).to.be.true;
        });
    });
});
