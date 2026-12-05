'use strict';

const http = require('node:http');
const path = require('node:path');
const { expect } = require('chai');
const { tests } = require('@iobroker/testing');
const { readJson } = require('./unit/helpers');

const DEVICE = '112AAA12345';

/**
 * Start a fake SafeTech+ that answers the local JSON API on 127.0.0.1:5333.
 *
 * @returns {Promise<{ server: http.Server, paths: string[] }>} The server and the requested paths
 */
function startFakeDevice() {
    const status = readJson('SyrSafeTechPlus_get_all.json');
    /** @type {string[]} */
    const paths = [];
    const server = http.createServer((request, response) => {
        const url = String(request.url);
        paths.push(url);
        let answer = {};
        if (url.endsWith('/get/all')) {
            answer = status;
        } else if (url.includes('/set/ADM/')) {
            answer = { 'setADM(2)f': 'OK' };
        } else {
            const match = /\/set\/(\w+)\/(.*)$/.exec(url);
            if (match) {
                answer = { [`set${match[1].toUpperCase()}${match[2]}`]: 'OK' };
            }
        }
        response.end(JSON.stringify(answer));
    });
    return new Promise(resolve => server.listen(5333, '127.0.0.1', () => resolve({ server, paths })));
}

/**
 * Wait until a condition holds.
 *
 * @param {() => Promise<boolean>} condition - Condition
 * @param {number} timeoutMs - Timeout
 * @returns {Promise<void>}
 */
async function waitFor(condition, timeoutMs = 20000) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
        if (await condition()) {
            return;
        }
        await new Promise(resolve => setTimeout(resolve, 250));
    }
    throw new Error('Timeout');
}

// Run integration tests - See https://github.com/ioBroker/testing for a detailed explanation and further options
tests.integration(path.join(__dirname, '..'), {
    defineAdditionalTests({ suite }) {
        suite('Settings of version 1', getHarness => {
            it('converts backend and interval in minutes', async function () {
                this.timeout(60000);
                const harness = getHarness();
                await harness.changeAdapterConfig('syrconnectapp', { native: { backend: 'rwc', interval: 20 } });
                await harness.startAdapterAndWait();
                const id = 'system.adapter.syrconnectapp.0';
                await waitFor(async () => !('backend' in ((await harness.objects.getObjectAsync(id))?.native ?? {})));
                const { native } = await harness.objects.getObjectAsync(id);
                expect(native).to.include({
                    connectionType: 'cloud',
                    service: 'de.consoft.rwc.connect',
                    interval: 1200,
                });
            });
        });

        suite('Local device', getHarness => {
            /** @type {{ server: http.Server, paths: string[] }} */
            let device;
            before(async () => {
                device = await startFakeDevice();
            });
            after(() => {
                device.server.close();
            });

            it('creates the states of the device and sends a written setting', async function () {
                this.timeout(60000);
                const harness = getHarness();
                await harness.changeAdapterConfig('syrconnectapp', {
                    native: { connectionType: 'local', host: '127.0.0.1', model: 'safetechplus', interval: 10 },
                });
                await harness.startAdapterAndWait(true);

                const namespace = `${harness.adapterName}.0.${DEVICE}`;
                await waitFor(async () => Boolean(await harness.states.getStateAsync(`${namespace}.info.unreach`)));
                expect((await harness.objects.getObjectAsync(namespace))?.type).to.equal('device');
                expect((await harness.objects.getObjectAsync(`${namespace}.settings`))?.type).to.equal('channel');
                expect((await harness.states.getStateAsync(`${namespace}.info.model`))?.val).to.be.a('string');
                expect((await harness.states.getStateAsync(`${namespace}.settings.getBUZ`))?.val).to.be.a('boolean');
                expect((await harness.states.getStateAsync('syrconnectapp.0.info.connection'))?.val).to.equal(true);

                await harness.states.setStateAsync(`${namespace}.settings.getBUZ`, { val: false, ack: false });
                await waitFor(async () => device.paths.some(url => url.startsWith('/trio/set/buz/')));
                await waitFor(
                    async () => (await harness.states.getStateAsync(`${namespace}.settings.getBUZ`))?.ack === true,
                );
            });
        });
    },
});
