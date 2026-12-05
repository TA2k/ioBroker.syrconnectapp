'use strict';

/**
 * Tests of the adapter main.js with a fake adapter-core: objects and states live in memory instead of a js-controller.
 *
 * The local device is the real JSON client with a fake fetch, the cloud a stub of the XML client.
 */

const { EventEmitter } = require('node:events');
const Module = require('node:module');
const { expect } = require('chai');
const sinon = require('sinon');
const lib = require('../../lib/syrconnect');
const parser = require('../../lib/syrconnect/xmlParser');
const { fakeFetch, httpError, networkError, readJson, readXml } = require('./helpers');

const NAMESPACE = 'syrconnectapp.0';
const SERIAL = '112AAA12345';
const OTHER_SERIAL = '112AAA99999';
const HOUR_MS = 60 * 60 * 1000;

/** Adapter class of the fake adapter-core: the methods main.js uses, on an in-memory database. */
class FakeAdapter extends EventEmitter {
    /** @param {{ name: string }} options - Options of the adapter */
    constructor(options) {
        super();
        this.namespace = `${options.name}.0`;
        /** @type {Record<string, any>} */
        this.config = {};
        this.version = '2.0.0';
        this.FORBIDDEN_CHARS = /[^._\-/ :!#$%&()+=@^{}|~\p{Ll}\p{Lu}\p{Nd}]+/gu;
        /** @type {Map<string, Record<string, any>>} Objects by full id */
        this.objects = new Map();
        /** @type {Map<string, { val: unknown, ack: boolean }>} States by full id */
        this.states = new Map();
        /** @type {Array<{ callback: () => void, ms: number }>} */
        this.timers = [];
        /** @type {string[]} */
        this.subscriptions = [];
        this.log = { debug: sinon.spy(), info: sinon.spy(), warn: sinon.spy(), error: sinon.spy() };
    }

    /**
     * Return the full id of an id relative to the namespace.
     *
     * @param {string} id - Id
     * @returns {string} The full id
     */
    fullId(id) {
        return id.startsWith(`${this.namespace}.`) ? id : `${this.namespace}.${id}`;
    }

    /**
     * @param {string} id - Full id
     * @returns {Promise<Record<string, any> | null>} A copy of the object
     */
    async getForeignObjectAsync(id) {
        const object = this.objects.get(id);
        return object ? structuredClone(object) : null;
    }

    /**
     * @param {string} id - Full id
     * @param {Record<string, any>} object - Object
     */
    async setForeignObjectAsync(id, object) {
        this.objects.set(id, structuredClone(object));
    }

    /** @param {string} id - Id */
    async getObjectAsync(id) {
        return this.getForeignObjectAsync(this.fullId(id));
    }

    /**
     * @param {string} id - Id
     * @param {Record<string, any>} object - Object
     */
    async setObjectAsync(id, object) {
        this.objects.set(this.fullId(id), structuredClone(object));
    }

    /**
     * @param {string} id - Id
     * @param {Record<string, any>} object - Part of the object
     */
    async extendObjectAsync(id, object) {
        const existing = this.objects.get(this.fullId(id)) ?? {};
        this.objects.set(this.fullId(id), {
            ...existing,
            ...structuredClone(object),
            common: { ...existing.common, ...object.common },
            native: { ...existing.native, ...object.native },
        });
    }

    async getAdapterObjectsAsync() {
        return Object.fromEntries(
            [...this.objects].filter(([id]) => id.startsWith(`${this.namespace}.`)).map(([id, o]) => [id, o]),
        );
    }

    /**
     * Delete an object and its state; recursive also below it.
     *
     * @param {string} id - Id
     * @param {{ recursive?: boolean }} [options] - Options
     */
    async delObjectAsync(id, options = {}) {
        const full = this.fullId(id);
        for (const map of [this.objects, this.states]) {
            for (const key of [...map.keys()]) {
                if (key === full || (options.recursive && key.startsWith(`${full}.`))) {
                    map.delete(key);
                }
            }
        }
    }

    /**
     * @param {string} id - Id
     * @param {unknown} val - Value
     * @param {boolean} ack - Acknowledged
     */
    async setState(id, val, ack) {
        this.states.set(this.fullId(id), { val, ack });
    }

    /**
     * @param {string} id - Id
     * @param {unknown} val - Value
     * @param {boolean} ack - Acknowledged
     */
    async setStateAsync(id, val, ack) {
        return this.setState(id, val, ack);
    }

    /**
     * @param {string} id - Id
     * @param {unknown} val - Value
     * @param {boolean} ack - Acknowledged
     */
    async setStateChanged(id, val, ack) {
        return this.setState(id, val, ack);
    }

    /**
     * @param {string} id - Id
     * @param {unknown} val - Value
     * @param {boolean} ack - Acknowledged
     */
    async setStateChangedAsync(id, val, ack) {
        return this.setState(id, val, ack);
    }

    /** @param {string} pattern - Pattern */
    subscribeStates(pattern) {
        this.subscriptions.push(pattern);
    }

    /**
     * @param {() => void} callback - Callback
     * @param {number} ms - Delay
     * @returns {{ callback: () => void, ms: number }} The timer
     */
    setTimeout(callback, ms) {
        const timer = { callback, ms };
        this.timers.push(timer);
        return timer;
    }

    /** @param {{ callback: () => void, ms: number }} timer - Timer */
    clearTimeout(timer) {
        this.timers = this.timers.filter(other => other !== timer);
    }
}

/**
 * Load main.js with the fake adapter-core.
 *
 * @returns {(options?: object) => any} The factory of the adapter
 */
function loadMain() {
    const corePath = require.resolve('@iobroker/adapter-core');
    const mainPath = require.resolve('../../main');
    const original = require.cache[corePath];
    const fake = new Module(corePath);
    fake.exports = { Adapter: FakeAdapter };
    fake.loaded = true;
    require.cache[corePath] = fake;
    delete require.cache[mainPath];
    try {
        return require('../../main');
    } finally {
        if (original) {
            require.cache[corePath] = original;
        } else {
            delete require.cache[corePath];
        }
        delete require.cache[mainPath];
    }
}

describe('SyrConnectApp (main.js)', () => {
    const createAdapter = loadMain();
    const status = readJson('SyrSafeTechPlus_get_all.json');

    /** @type {any} */
    let adapter;
    /** @type {(url: string) => unknown} Answer of the local device */
    let answer;
    /** @type {string[]} */
    let urls;

    /**
     * Create the adapter.
     *
     * @param {Record<string, unknown>} [config] - Settings
     * @returns {any} The adapter
     */
    function create(config = {}) {
        adapter = createAdapter();
        adapter.config = {
            connectionType: 'local',
            host: '192.168.178.20',
            model: 'safetechplus',
            interval: 10,
            ...config,
        };
        return adapter;
    }

    /**
     * Return a state value.
     *
     * @param {string} id - Id relative to the namespace
     * @returns {unknown} The value
     */
    function valueOf(id) {
        return adapter.states.get(`${NAMESPACE}.${id}`)?.val;
    }

    /**
     * Return whether an object exists.
     *
     * @param {string} id - Id relative to the namespace
     * @returns {boolean} True if it exists
     */
    function hasObject(id) {
        return adapter.objects.has(`${NAMESPACE}.${id}`);
    }

    /**
     * Answer of the device that reports a status and takes ADM.
     *
     * @param {Record<string, unknown>} deviceStatus - Status
     * @returns {(url: string) => unknown} The answer
     */
    function reporting(deviceStatus) {
        return url => {
            if (url.endsWith('/get/all')) {
                return JSON.stringify(deviceStatus);
            }
            return url.endsWith('/set/ADM/(2)f') ? '{"setADM(2)f":"OK"}' : '{}';
        };
    }

    beforeEach(() => {
        answer = reporting(status);
        const fake = fakeFetch(request => answer(request.url));
        urls = [];
        sinon.stub(globalThis, 'fetch').callsFake(async (url, init) => {
            urls.push(String(url));
            return fake.fetch(url, init);
        });
    });

    afterEach(() => {
        sinon.restore();
    });

    describe('settings', () => {
        it('converts the settings of version 1 and waits for the restart', async () => {
            create();
            adapter.objects.set(`system.adapter.${NAMESPACE}`, { native: { backend: 'rwc', interval: 20 } });
            await adapter.onReady();
            const { native } = adapter.objects.get(`system.adapter.${NAMESPACE}`);
            expect(native).to.deep.equal({
                connectionType: 'cloud',
                service: 'de.consoft.rwc.connect',
                interval: 1200,
            });
            expect(adapter.api).to.be.null;
            expect(urls).to.be.empty;
        });

        it('raises the update interval to the minimum', async () => {
            create({ interval: 5 });
            await adapter.onReady();
            expect(adapter.log.warn).to.have.been.calledWithMatch('minimum of 10 seconds');
            expect(adapter.timers.map(timer => timer.ms)).to.deep.equal([10000]);
        });

        it('needs host and model of the local device', async () => {
            create({ host: '' });
            await adapter.onReady();
            expect(adapter.log.error).to.have.been.calledWithMatch('Host name and model');
            expect(adapter.api).to.be.null;
            expect(adapter.timers).to.be.empty;
        });

        it('needs username and password of the cloud', async () => {
            create({ connectionType: 'cloud', username: 'user@example.com', password: '' });
            await adapter.onReady();
            expect(adapter.log.error).to.have.been.calledWithMatch('Username and password');
            expect(adapter.api).to.be.null;
        });
    });

    describe('local device', () => {
        it('creates the device with its channels and states', async () => {
            create();
            await adapter.onReady();
            expect(adapter.objects.get(`${NAMESPACE}.${SERIAL}`)).to.deep.include({ type: 'device' });
            expect(adapter.objects.get(`${NAMESPACE}.${SERIAL}`).native).to.include({
                serialNumber: SERIAL,
                model: 'safetechplus',
            });
            expect(adapter.objects.get(`${NAMESPACE}.${SERIAL}.settings`)).to.deep.include({ type: 'channel' });
            expect(valueOf(`${SERIAL}.info.unreach`)).to.be.false;
            expect(valueOf(`${SERIAL}.info.serialNumber`)).to.equal(SERIAL);
            expect(valueOf(`${SERIAL}.settings.getBUZ`)).to.be.true;
            expect(valueOf('info.connection')).to.be.true;
            expect(adapter.subscriptions).to.deep.equal(['*.settings.*', '*.remote.*']);
        });

        it('removes the devices of an earlier configuration', async () => {
            create();
            const earlier = `${NAMESPACE}.${OTHER_SERIAL}`;
            adapter.objects.set(earlier, { type: 'device', common: {}, native: { serialNumber: OTHER_SERIAL } });
            adapter.objects.set(`${earlier}.status`, { type: 'channel', common: {}, native: {} });
            adapter.objects.set(`${earlier}.status.getFLO`, { type: 'state', common: {}, native: {} });
            adapter.states.set(`${earlier}.status.getFLO`, { val: 5, ack: true });
            await adapter.onReady();
            expect([...adapter.objects.keys()].filter(id => id.startsWith(earlier))).to.be.empty;
            expect(adapter.states.has(`${earlier}.status.getFLO`)).to.be.false;
            expect(adapter.log.info).to.have.been.calledWithMatch(`Device ${OTHER_SERIAL} is no longer reported`);
            expect(hasObject(SERIAL)).to.be.true;
        });

        it('removes a replaced device and creates it again when it comes back', async () => {
            create();
            await adapter.onReady();
            answer = reporting({ ...status, getSRN: OTHER_SERIAL });
            await adapter.poll();
            expect(hasObject(SERIAL)).to.be.false;
            expect(hasObject(`${SERIAL}.settings.getBUZ`)).to.be.false;
            expect(hasObject(`${OTHER_SERIAL}.settings.getBUZ`)).to.be.true;
            expect([...adapter.devices.keys()]).to.deep.equal([OTHER_SERIAL]);

            // The objects of the first device are no longer cached, so they are written again
            answer = reporting(status);
            await adapter.poll();
            expect(hasObject(SERIAL)).to.be.true;
            expect(hasObject(`${SERIAL}.settings`)).to.be.true;
            expect(hasObject(`${SERIAL}.settings.getBUZ`)).to.be.true;
            expect(hasObject(OTHER_SERIAL)).to.be.false;
        });

        it('deletes the objects of version 1 and keeps info.connection', async () => {
            create();
            adapter.objects.set(`${NAMESPACE}.info.connection`, { type: 'state', common: {}, native: {} });
            adapter.objects.set(`${NAMESPACE}.${SERIAL}`, { type: 'channel', common: {}, native: {} });
            adapter.objects.set(`${NAMESPACE}.${SERIAL}.getFLO`, { type: 'state', common: {}, native: {} });
            await adapter.onReady();
            expect(hasObject(`${SERIAL}.getFLO`)).to.be.false;
            expect(hasObject('info.connection')).to.be.true;
            expect(adapter.objects.get(`${NAMESPACE}.${SERIAL}`)).to.deep.include({ type: 'device' });
        });

        it('removes a state the device no longer reports', async () => {
            create();
            await adapter.onReady();
            const { getBUZ: _getBUZ, ...withoutBuzzer } = status;
            answer = reporting(withoutBuzzer);
            await adapter.poll();
            expect(hasObject(`${SERIAL}.settings.getBUZ`)).to.be.false;
            expect(hasObject(`${SERIAL}.settings`)).to.be.true;
        });

        it('rejects a status without serial number', async () => {
            create();
            const { getSRN: _getSRN, ...withoutSerial } = status;
            answer = reporting(withoutSerial);
            await adapter.onReady();
            expect(adapter.log.warn).to.have.been.calledWithMatch('no serial number');
            expect(adapter.devices.size).to.equal(0);
        });

        it('keeps the states for an hour of failures, then reports the connection lost', async () => {
            const clock = sinon.useFakeTimers({ toFake: ['Date'], now: 1_000_000 });
            create();
            await adapter.onReady();
            answer = () => Promise.reject(networkError('ENOTFOUND'));

            await adapter.poll();
            await adapter.poll();
            expect(adapter.log.warn).to.have.been.calledOnce;
            expect(adapter.log.warn).to.have.been.calledWithMatch('Update failed, the states keep their values');
            expect(adapter.currentIntervalMs).to.equal(40000);
            expect(valueOf('info.connection')).to.be.true;
            expect(valueOf(`${SERIAL}.info.unreach`)).to.be.false;

            clock.tick(HOUR_MS);
            await adapter.poll();
            await adapter.poll();
            expect(adapter.log.error).to.have.been.calledOnce;
            expect(adapter.log.error).to.have.been.calledWithMatch(/not been reachable for over an hour.*DNS/);
            expect(valueOf('info.connection')).to.be.false;
            expect(valueOf(`${SERIAL}.info.unreach`)).to.be.true;
            expect(valueOf(`${SERIAL}.settings.getBUZ`)).to.be.true;

            answer = reporting(status);
            await adapter.poll();
            expect(adapter.log.info).to.have.been.calledWith('Connection restored');
            expect(adapter.currentIntervalMs).to.equal(10000);
            expect(valueOf('info.connection')).to.be.true;
            expect(valueOf(`${SERIAL}.info.unreach`)).to.be.false;
        });

        it('doubles the interval up to 15 minutes', async () => {
            create();
            answer = () => Promise.reject(httpError(500));
            await adapter.onReady();
            for (let i = 0; i < 10; i++) {
                await adapter.poll();
            }
            expect(adapter.currentIntervalMs).to.equal(15 * 60 * 1000);
            expect(adapter.timers.map(timer => timer.ms)).to.deep.equal([15 * 60 * 1000]);
        });

        it('stops polling when the device refuses access', async () => {
            create();
            answer = () => Promise.reject(httpError(403));
            await adapter.onReady();
            expect(adapter.log.error).to.have.been.calledWithMatch('Login refused');
            expect(adapter.stopped).to.be.true;
            expect(adapter.timers).to.be.empty;
        });

        it('clears the timer at unload', async () => {
            create();
            await adapter.onReady();
            const callback = sinon.spy();
            adapter.onUnload(callback);
            expect(callback).to.have.been.calledOnce;
            expect(adapter.timers).to.be.empty;
            await adapter.poll();
            expect(adapter.timers).to.be.empty;
        });
    });

    describe('writes', () => {
        const buzzer = `${NAMESPACE}.${SERIAL}.settings.getBUZ`;

        it('sends a switch and reads the device again after 2 seconds', async () => {
            create();
            await adapter.onReady();
            await adapter.onStateChange(buzzer, { val: false, ack: false });
            expect(urls.some(url => url.includes('/trio/set/buz/'))).to.be.true;
            expect(adapter.states.get(buzzer)).to.deep.equal({ val: false, ack: true });
            expect(adapter.timers.map(timer => timer.ms)).to.include(2000);
        });

        it('refuses a write the device would not take and sends nothing', async () => {
            create();
            await adapter.onReady();
            const sent = urls.length;
            await adapter.onStateChange(`${NAMESPACE}.${SERIAL}.remote.setALA`, { val: true, ack: false });
            expect(adapter.log.warn).to.have.been.calledWithMatch('Nothing to reset');
            expect(urls).to.have.length(sent);
        });

        it('restores the value of the device after a failed write', async () => {
            create();
            await adapter.onReady();
            answer = url => (url.includes('/set/') ? Promise.reject(httpError(500)) : reporting(status)(url));
            await adapter.onStateChange(buzzer, { val: false, ack: false });
            expect(adapter.log.error).to.have.been.calledWithMatch('could not be set');
            expect(adapter.states.get(buzzer)).to.deep.equal({ val: true, ack: true });
        });

        it('ignores a write before the device was read and acknowledged values', async () => {
            create();
            adapter.api = new lib.SyrConnectJsonApi({ host: '192.168.178.20', basePath: '/trio', userAgent: 'test' });
            await adapter.onStateChange(buzzer, { val: false, ack: false });
            expect(adapter.log.warn).to.have.been.calledWithMatch('has not been read yet');
            await adapter.onStateChange(buzzer, { val: false, ack: true });
            expect(adapter.log.warn).to.have.been.calledOnce;
            expect(urls).to.be.empty;
        });
    });

    describe('cloud', () => {
        const cloudStatus = parser.parseDeviceStatusResponse(readXml('SyrSafeTechPlus_GetDeviceCollectionStatus.xml'));
        const kind = { dk: 1112, dkv: 112, sbt: 0 };

        /** @type {any} */
        let api;

        /**
         * Create the adapter with a stub of the cloud client: project p1 with SERIAL, p2 with OTHER_SERIAL.
         *
         * @returns {any} The adapter
         */
        function createCloud() {
            create({ connectionType: 'cloud', interval: 60 });
            api = Object.create(lib.SyrConnectXmlApi.prototype);
            api.projects = [
                { id: 'p1', name: 'Project 1' },
                { id: 'p2', name: 'Project 2' },
            ];
            api.ensureSession = sinon.stub().resolves();
            api.getDevices = sinon
                .stub()
                .callsFake(async projectId => [
                    { id: projectId === 'p1' ? SERIAL : OTHER_SERIAL, name: `Device ${projectId}`, ...kind },
                ]);
            api.getDeviceStatus = sinon.stub().resolves(cloudStatus);
            adapter.api = api;
            adapter.service = 'de.consoft.syr.connect';
            adapter.intervalMs = 60000;
            adapter.currentIntervalMs = 60000;
            return adapter;
        }

        it('creates the devices of all projects', async () => {
            createCloud();
            await adapter.poll();
            expect(adapter.objects.get(`${NAMESPACE}.${SERIAL}`).native).to.include({ projectId: 'p1', dk: 1112 });
            expect(adapter.objects.get(`${NAMESPACE}.${OTHER_SERIAL}`).native).to.include({ projectId: 'p2' });
            expect(valueOf(`${SERIAL}.info.unreach`)).to.be.false;
            expect(valueOf('info.connection')).to.be.true;
            expect(urls).to.be.empty;
        });

        it('keeps the devices of a project whose device list failed', async () => {
            createCloud();
            await adapter.poll();
            api.getDevices.withArgs('p2').rejects(new lib.SyrConnectHttpError('HTTP 500', 500));
            await adapter.poll();
            expect(adapter.log.warn).to.have.been.calledWithMatch('Device list of project Project 2 failed');
            expect(hasObject(OTHER_SERIAL)).to.be.true;
            expect(valueOf('info.connection')).to.be.true;
        });

        it('takes an update without any device list as failed', async () => {
            createCloud();
            await adapter.poll();
            api.getDevices.rejects(new lib.SyrConnectHttpError('HTTP 500', 500));
            await adapter.poll();
            expect(adapter.log.warn).to.have.been.calledWithMatch('No project could be fetched');
            expect(adapter.currentIntervalMs).to.equal(120000);
            expect(hasObject(SERIAL)).to.be.true;
            expect(hasObject(OTHER_SERIAL)).to.be.true;
        });

        it('removes a device the account no longer lists', async () => {
            createCloud();
            await adapter.poll();
            api.getDevices.withArgs('p2').resolves([]);
            await adapter.poll();
            expect(hasObject(OTHER_SERIAL)).to.be.false;
            expect(hasObject(SERIAL)).to.be.true;
        });

        it('marks a device offline after an hour of failures', async () => {
            const clock = sinon.useFakeTimers({ toFake: ['Date'], now: 1_000_000 });
            createCloud();
            await adapter.poll();
            api.getDeviceStatus.withArgs(OTHER_SERIAL).rejects(new lib.SyrConnectHttpError('HTTP 500', 500));
            await adapter.poll();
            expect(valueOf(`${OTHER_SERIAL}.info.unreach`)).to.be.false;
            clock.tick(HOUR_MS);
            await adapter.poll();
            expect(valueOf(`${OTHER_SERIAL}.info.unreach`)).to.be.true;
            expect(valueOf(`${SERIAL}.info.unreach`)).to.be.false;
            expect(valueOf('info.connection')).to.be.true;
        });

        it('stops polling after a refused login', async () => {
            createCloud();
            api.ensureSession.rejects(new lib.SyrConnectAuthError('wrong password'));
            await adapter.poll();
            expect(adapter.log.error).to.have.been.calledWithMatch('Login refused');
            expect(adapter.stopped).to.be.true;
            expect(adapter.timers).to.be.empty;
        });

        it('sends a write with the serial number', async () => {
            createCloud();
            await adapter.poll();
            api.setDeviceStatus = sinon.stub().resolves();
            await adapter.onStateChange(`${NAMESPACE}.${SERIAL}.settings.getBUZ`, { val: false, ack: false });
            expect(api.setDeviceStatus).to.have.been.calledOnceWith(SERIAL);
        });
    });

    describe('statistics', () => {
        const FLOOR = '123456789';
        const floorStatus = parser.parseDeviceStatusResponse(readXml('SyrSafeFloor_GetDeviceCollectionStatus.xml'));
        const temperature = parser.parseStatisticsResponse(
            readXml('SyrSafeFloor_GetSafeFloorStatistics_Temperature.xml'),
        );
        const humidity = parser.parseStatisticsResponse(readXml('SyrSafeFloor_GetSafeFloorStatistics_Humidity.xml'));

        /** @type {any} */
        let api;

        /**
         * Create the adapter with a stub of the cloud client that lists one SafeFloor.
         *
         * @returns {any} The adapter
         */
        function createFloor() {
            create({ connectionType: 'cloud', interval: 60 });
            api = Object.create(lib.SyrConnectXmlApi.prototype);
            api.projects = [{ id: 'p1', name: 'Project 1' }];
            api.ensureSession = sinon.stub().resolves();
            api.getDevices = sinon.stub().resolves([{ id: FLOOR, name: 'Floor', dk: 120, dkv: 34, sbt: 0 }]);
            api.getDeviceStatus = sinon.stub().resolves(floorStatus);
            api.getStatistics = sinon
                .stub()
                .callsFake(async (_serial, statistic) => (statistic.key === 'getCEL' ? temperature : humidity));
            adapter.api = api;
            adapter.service = 'de.consoft.syr.connect';
            return adapter;
        }

        it('writes minimum, maximum, average and the measurements of every series', async () => {
            createFloor();
            await adapter.poll();
            expect(api.getStatistics).to.have.been.calledTwice;
            expect(adapter.objects.get(`${NAMESPACE}.${FLOOR}.statistic`)).to.deep.include({ type: 'channel' });
            expect(valueOf(`${FLOOR}.statistic.getCEL_min`)).to.equal(22.4);
            expect(valueOf(`${FLOOR}.statistic.getCEL_max`)).to.equal(25.7);
            expect(valueOf(`${FLOOR}.statistic.getHMD_avg`)).to.be.closeTo(52.764, 0.001);
            expect(adapter.objects.get(`${NAMESPACE}.${FLOOR}.statistic.getCEL_min`).common).to.deep.include({
                name: { en: 'Temperature (minimum)', de: 'Temperatur (Minimum)' },
                role: 'value.min',
                unit: '°C',
            });
            const series = JSON.parse(String(valueOf(`${FLOOR}.statistic.getHMD_measurements`)));
            expect(adapter.objects.get(`${NAMESPACE}.${FLOOR}.statistic.getHMD_measurements`).common.role).to.equal(
                'chart',
            );
            expect(series).to.have.length(140);
            expect(series[0]).to.deep.equal({ ts: humidity[0][0].getTime(), val: humidity[0][1] });
        });

        it('fetches the statistics again after 12 hours only', async () => {
            const clock = sinon.useFakeTimers({ toFake: ['Date'], now: 1_000_000 });
            createFloor();
            await adapter.poll();
            clock.tick(12 * HOUR_MS - 1);
            await adapter.poll();
            expect(api.getStatistics).to.have.been.calledTwice;
            clock.tick(1);
            await adapter.poll();
            expect(api.getStatistics).to.have.callCount(4);
        });

        it('keeps the other series and the states when a series fails', async () => {
            createFloor();
            api.getStatistics.onFirstCall().rejects(new lib.SyrConnectHttpError('HTTP 500', 500));
            await adapter.poll();
            expect(adapter.log.warn).to.have.been.calledWithMatch('Statistics getCEL of device Floor failed');
            expect(hasObject(`${FLOOR}.statistic.getCEL_min`)).to.be.false;
            expect(valueOf(`${FLOOR}.statistic.getHMD_min`)).to.equal(45);
            expect(valueOf('info.connection')).to.be.true;
        });

        it('keeps the statistics states at a restart', async () => {
            createFloor();
            await adapter.poll();
            const objects = adapter.objects;
            const states = adapter.states;
            createFloor();
            adapter.objects = objects;
            adapter.states = states;
            api.getStatistics.rejects(new lib.SyrConnectHttpError('HTTP 500', 500));
            await adapter.loadExistingDevices();
            await adapter.poll();
            expect(valueOf(`${FLOOR}.statistic.getCEL_min`)).to.equal(22.4);
            expect(hasObject(`${FLOOR}.statistic.getHMD_measurements`)).to.be.true;
        });
    });

    describe('writeState', () => {
        const id = `${SERIAL}.status.getFLO`;
        const common = { name: 'Flow', type: 'number', role: 'value', read: true, write: false };

        it('keeps the history settings when the common part changes', async () => {
            create();
            adapter.objects.set(`${NAMESPACE}.${id}`, {
                type: 'state',
                common: { ...common, unit: 'm3', custom: { 'history.0': { enabled: true } } },
                native: {},
            });
            await adapter.writeState(id, common, 3);
            expect(adapter.objects.get(`${NAMESPACE}.${id}`).common).to.deep.equal({
                ...common,
                custom: { 'history.0': { enabled: true } },
            });
            expect(valueOf(id)).to.equal(3);
        });

        it('writes an unchanged object only once', async () => {
            create();
            const setObject = sinon.spy(adapter, 'setObjectAsync');
            await adapter.writeState(id, common, 1);
            await adapter.writeState(id, common, 2);
            create();
            const again = sinon.spy(adapter, 'setObjectAsync');
            adapter.objects.set(`${NAMESPACE}.${id}`, { type: 'state', common, native: {} });
            await adapter.writeState(id, common, 2);
            expect(setObject).to.have.been.calledOnce;
            expect(again).to.not.have.been.called;
        });
    });
});
