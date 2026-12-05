'use strict';

/**
 * ioBroker adapter for the water softeners, filters and leak protection devices of SYR and its brands.
 *
 * The devices are reached through the cloud of the SYR Connect app (and its rebranded apps) or directly over the
 * local network. The protocol lives in lib/syrconnect, which does not depend on ioBroker.
 *
 * Behavior on errors:
 * - A temporary error (timeout, maintenance page, broken answer) is logged; the states keep their values.
 * - While the whole update fails, the interval doubles after every failed update, up to 15 minutes.
 * - A failure that lasts longer than one hour is no longer temporary: info.connection becomes false, the unreach state
 *   of the devices becomes true, and an error is logged once.
 * - Wrong credentials stop the polling until the configuration is changed.
 */

const utils = require('@iobroker/adapter-core');
const { buildDatapoints, profileOf, WriteRefused } = require('./lib/datapoints');
const lib = require('./lib/syrconnect');

/** @typedef {import('./lib/datapoints').Datapoint} Datapoint */
/** @typedef {import('./lib/syrconnect/models').SyrConnectStatus} SyrConnectStatus */
/** @typedef {import('./lib/syrconnect/models').SyrConnectModelSignature} SyrConnectModelSignature */

const MINIMUM_INTERVAL_SECONDS = { cloud: 60, local: 10 };
const BACKOFF_MAXIMUM_MS = 15 * 60 * 1000;
const UNREACHABLE_TIMEOUT_MS = 60 * 60 * 1000;
const REFRESH_AFTER_SWITCH_MS = 2000;
const STATISTICS_INTERVAL_MS = 12 * 60 * 60 * 1000;
/** Channel of the statistics of the cloud; only devices with statistics get it */
const STATISTICS_CHANNEL = 'statistic';
/** Settings of version 1: backend -> app (service) of the cloud */
const VERSION_1_BACKENDS = /** @type {Record<string, string>} */ ({
    comfort: 'de.consoft.gsh.comfort.connect',
    concept: 'de.consoft.isg.concept.connect',
    conel: 'de.consoft.gc.conel.connect',
    ditech: 'de.consoft.sanitaerunion.ditech.connect',
    optima: 'de.consoft.isg.optima.connect',
    polygonvatro: 'de.consoft.polygonvatro.connect',
    rwc: 'de.consoft.rwc.connect',
    syr: 'de.consoft.syr.connect',
});
const CHANNELS = {
    info: { en: 'Information', de: 'Informationen' },
    status: { en: 'Status', de: 'Status' },
    settings: { en: 'Settings', de: 'Einstellungen' },
    remote: { en: 'Remote controls', de: 'Fernsteuerung' },
};
const REGIONS = /** @type {Record<string, string>} */ ({
    de: 'de-DE',
    en: 'en-US',
    es: 'es-ES',
    fr: 'fr-FR',
    it: 'it-IT',
    nl: 'nl-NL',
    pl: 'pl-PL',
    pt: 'pt-PT',
    ru: 'ru-RU',
    uk: 'uk-UA',
    'zh-cn': 'zh-CN',
});

/**
 * @typedef {object} DeviceState
 * @property {string} id - Object id of the device
 * @property {string} serialNumber - Serial number, the id of the device for the API
 * @property {string} name - Name of the device
 * @property {string | null} projectId - Project of the cloud
 * @property {SyrConnectModelSignature} signature - Signature of the model
 * @property {SyrConnectStatus} status - Last complete status
 * @property {Map<string, Datapoint>} datapoints - States by id relative to the device
 * @property {Set<string>} objects - Ids of the existing states relative to the device
 * @property {number | null} failingSince - Time of the first failed update in a row, in ms
 * @property {number} statisticsDueAt - Time of the next fetch of the statistics, in ms
 */

class SyrConnectApp extends utils.Adapter {
    /** @param {Partial<utils.AdapterOptions>} [options] - Options of the adapter */
    constructor(options = {}) {
        super({ ...options, name: 'syrconnectapp' });
        /** @type {import('./lib/syrconnect/xmlApi').SyrConnectXmlApi | import('./lib/syrconnect/jsonApi').SyrConnectJsonApi | null} */
        this.api = null;
        /** @type {Map<string, DeviceState>} Devices by object id */
        this.devices = new Map();
        /** @type {Map<string, string>} JSON of the common part of each object written in this run */
        this.objectCache = new Map();
        /** Language of the labels of the states (system language) */
        this.uiLanguage = 'en';
        /** @type {Map<string, string | null> | undefined} Device ids of an earlier run -> project */
        this.existingDevices = undefined;
        /** @type {Map<string, Set<string>> | undefined} States of an earlier run by device */
        this.existingStates = undefined;
        /** @type {SyrConnectModelSignature | undefined} Configured model of the local API */
        this.localSignature = undefined;
        /** @type {string | undefined} Bundle identifier of the cloud service */
        this.service = undefined;
        this.intervalMs = 60_000;
        this.currentIntervalMs = 60_000;
        /** @type {ioBroker.Timeout | undefined} */
        this.pollTimer = undefined;
        this.polling = false;
        this.stopped = false;
        /** @type {number | null} Time of the first failed update in a row, in ms */
        this.failingSince = null;
        this.unreachableReported = false;
        /** @type {string | null} Last logged error, so a repeated error is logged at debug level only */
        this.lastError = null;
        this.on('ready', this.onReady.bind(this));
        this.on('stateChange', this.onStateChange.bind(this));
        this.on('unload', this.onUnload.bind(this));
    }

    /**
     * Convert the settings of version 1 (backend, interval in minutes); saving them restarts the adapter.
     *
     * @returns {Promise<boolean>} True if the settings were converted
     */
    async migrateVersion1Config() {
        const id = `system.adapter.${this.namespace}`;
        const instance = await this.getForeignObjectAsync(id);
        const native = instance?.native;
        if (!instance || !native || !('backend' in native)) {
            return false;
        }
        const minutes = Number(native.interval);
        native.connectionType = 'cloud';
        native.service = VERSION_1_BACKENDS[native.backend] ?? VERSION_1_BACKENDS.syr;
        native.interval = Math.max(
            Number.isFinite(minutes) && minutes > 0 ? minutes * 60 : 60,
            MINIMUM_INTERVAL_SECONDS.cloud,
        );
        delete native.backend;
        this.log.info(
            `Settings of version 1 converted: app ${native.service}, update interval ${native.interval} seconds`,
        );
        await this.setForeignObjectAsync(id, instance);
        return true;
    }

    /** Validate the configuration, create the client and start polling. */
    async onReady() {
        await this.setState('info.connection', false, true);
        if (await this.migrateVersion1Config()) {
            return;
        }
        const config = this.config;
        const systemConfig = await this.getForeignObjectAsync('system.config');
        this.uiLanguage = systemConfig?.common?.language || 'en';

        const connectionType = config.connectionType === 'local' ? 'local' : 'cloud';
        const minimum = MINIMUM_INTERVAL_SECONDS[connectionType];
        const interval = Number(config.interval) || minimum;
        if (interval < minimum) {
            this.log.warn(`The update interval is raised to the minimum of ${minimum} seconds`);
        }
        this.intervalMs = Math.max(interval, minimum) * 1000;
        this.currentIntervalMs = this.intervalMs;
        const userAgent = `ioBroker.syrconnectapp/${this.version}`;
        const log = {
            debug: (/** @type {string} */ message) => this.log.debug(message),
            info: (/** @type {string} */ message) => this.log.debug(message),
        };

        try {
            if (connectionType === 'local') {
                const signature = lib.MODEL_SIGNATURES.find(sig => sig.name === config.model && sig.basePath);
                if (!config.host || !signature) {
                    this.log.error('Host name and model of the device must be set in the configuration');
                    return;
                }
                this.localSignature = signature;
                this.api = new lib.SyrConnectJsonApi({
                    host: config.host.trim(),
                    basePath: /** @type {string} */ (signature.basePath),
                    userAgent,
                    log,
                });
            } else {
                const service =
                    lib.protocol.services[config.service] ?? lib.protocol.services['de.consoft.syr.connect'];
                if (!config.username || !config.password) {
                    this.log.error('Username and password of the app must be set in the configuration');
                    return;
                }
                this.api = new lib.SyrConnectXmlApi({
                    username: config.username.trim(),
                    password: config.password,
                    service,
                    userAgent,
                    language: REGIONS[this.uiLanguage] ?? 'en-US',
                    log,
                });
                this.service = service.cf_bundle_identifier;
            }
        } catch (err) {
            this.log.error(`Invalid configuration: ${err.message}`);
            return;
        }

        await this.loadExistingDevices();
        this.subscribeStates('*.settings.*');
        this.subscribeStates('*.remote.*');
        await this.poll();
    }

    /**
     * Read the device objects of an earlier run, so devices that are gone can be removed.
     *
     * Objects of version 1 (a raw copy of the answers) are deleted: they do not fit the object tree of version 2.
     */
    async loadExistingDevices() {
        const objects = await this.getAdapterObjectsAsync();
        for (const [fullId, object] of Object.entries(objects)) {
            const id = fullId.slice(this.namespace.length + 1);
            const [deviceId, channel, ...rest] = id.split('.');
            if (deviceId === 'info') {
                continue;
            }
            const deviceObject = objects[`${this.namespace}.${deviceId}`];
            const isCurrent =
                deviceObject?.type === 'device' &&
                deviceObject.native?.serialNumber !== undefined &&
                (channel === undefined || channel in CHANNELS || channel === STATISTICS_CHANNEL);
            if (!isCurrent) {
                this.log.debug(`Removing ${id} of an earlier version`);
                await this.delObjectAsync(id);
                continue;
            }
            if (object.type === 'device') {
                this.existingDevices ??= new Map();
                this.existingDevices.set(deviceId, object.native?.projectId ?? null);
            } else if (object.type === 'state' && rest.length && channel !== 'info' && channel !== STATISTICS_CHANNEL) {
                this.existingStates ??= new Map();
                if (!this.existingStates.has(deviceId)) {
                    this.existingStates.set(deviceId, new Set());
                }
                this.existingStates.get(deviceId)?.add(`${channel}.${rest.join('.')}`);
            }
        }
    }

    /** Fetch the status of all devices and schedule the next update. */
    async poll() {
        if (this.pollTimer) {
            this.clearTimeout(this.pollTimer);
            this.pollTimer = undefined;
        }
        if (this.polling || this.stopped || !this.api) {
            return;
        }
        this.polling = true;
        try {
            if (this.api instanceof lib.SyrConnectJsonApi) {
                await this.pollLocal(this.api);
            } else {
                await this.pollCloud(this.api);
            }
            this.updateSucceeded();
        } catch (err) {
            this.updateFailed(err);
        } finally {
            this.polling = false;
        }
        if (!this.stopped) {
            this.pollTimer = this.setTimeout(() => this.poll(), this.currentIntervalMs);
        }
    }

    /**
     * Fetch all projects and devices of the cloud account.
     *
     * @param {import('./lib/syrconnect/xmlApi').SyrConnectXmlApi} api - Cloud client
     */
    async pollCloud(api) {
        await api.ensureSession();
        /** @type {Set<string>} */
        const seen = new Set();
        let projectsFailed = 0;
        for (const project of api.projects) {
            let devices;
            try {
                devices = await api.getDevices(project.id);
            } catch (err) {
                if (err instanceof lib.SyrConnectAuthError) {
                    throw err;
                }
                projectsFailed++;
                this.logError(`Device list of project ${project.name} failed: ${err.message}`);
                // The devices of this project keep their states
                for (const device of this.devices.values()) {
                    if (device.projectId === project.id) {
                        seen.add(device.id);
                    }
                }
                continue;
            }
            for (const device of devices) {
                const id = this.deviceId(device.id);
                seen.add(id);
                try {
                    const status = await api.getDeviceStatus(device.id);
                    await this.updateDevice(id, device.id, device.name, project.id, status, {
                        dk: device.dk,
                        dkv: device.dkv,
                        sbt: device.sbt,
                    });
                    await this.updateStatistics(api, id);
                } catch (err) {
                    if (err instanceof lib.SyrConnectAuthError) {
                        throw err;
                    }
                    await this.deviceFailed(id, err);
                }
            }
        }
        if (api.projects.length && projectsFailed === api.projects.length) {
            throw new lib.SyrConnectConnectionError('No project could be fetched');
        }
        await this.removeDevicesNotIn(seen);
    }

    /**
     * Fetch the status of the local device.
     *
     * The devices of an earlier configuration (the cloud or another local device) are removed after a valid status.
     *
     * @param {import('./lib/syrconnect/jsonApi').SyrConnectJsonApi} api - Local client
     */
    async pollLocal(api) {
        const status = await api.getDeviceStatus();
        const serialNumber = lib.getSerialNumber(status);
        if (!serialNumber) {
            throw new lib.SyrConnectInvalidResponseError('The device reports no serial number (getSRN)');
        }
        const id = this.deviceId(serialNumber);
        await this.updateDevice(id, serialNumber, serialNumber, null, status, null);
        await this.removeDevicesNotIn(new Set([id]));
    }

    /**
     * Return the object id of a device.
     *
     * @param {string} serialNumber - Serial number
     * @returns {string} The id
     */
    deviceId(serialNumber) {
        return serialNumber.replace(this.FORBIDDEN_CHARS, '_').replace(/[.\s]/g, '_');
    }

    /**
     * Write the objects and states of a device from a status.
     *
     * @param {string} id - Object id
     * @param {string} serialNumber - Serial number
     * @param {string} name - Name
     * @param {string | null} projectId - Project of the cloud
     * @param {SyrConnectStatus | null} status - Status; null for an incomplete answer, which keeps the states
     * @param {{ dk: number, dkv: number, sbt: number } | null} kind - Device kind of the cloud
     */
    async updateDevice(id, serialNumber, name, projectId, status, kind) {
        let device = this.devices.get(id);
        if (!status) {
            this.log.debug(`Device ${name}: incomplete answer, the states keep their values`);
            if (device) {
                device.failingSince = null;
            }
            return;
        }
        const signature =
            this.localSignature ??
            lib.detectModelSignature(status, lib.MODEL_SIGNATURES, kind ?? {}) ??
            lib.UNKNOWN_MODEL_SIGNATURE;
        if (!device) {
            device = {
                id,
                serialNumber,
                name,
                projectId,
                signature,
                status,
                datapoints: new Map(),
                objects: this.existingStates?.get(id) ?? new Set(),
                failingSince: null,
                statisticsDueAt: 0,
            };
            this.devices.set(id, device);
            if (signature === lib.UNKNOWN_MODEL_SIGNATURE) {
                this.log.warn(
                    `Device ${name}: unknown model (dk=${kind?.dk ?? '-'}, dkv=${kind?.dkv ?? '-'}, getCNA=${String(status.getCNA ?? '')}, getVER=${String(status.getVER ?? '')}); it gets no states. Please report the model.`,
                );
            }
        }
        device.name = name;
        device.signature = signature;
        device.status = status;
        device.failingSince = null;

        const [manufacturer, model] = signature.branded(this.service ?? null);
        const offline = lib.isDeviceOffline(status.dst);
        await this.writeObject(id, 'device', name, {
            serialNumber,
            projectId,
            model: signature.name,
            dk: kind?.dk ?? null,
            dkv: kind?.dkv ?? null,
            sbt: kind?.sbt ?? null,
        });
        for (const [channel, channelName] of Object.entries(CHANNELS)) {
            await this.writeObject(`${id}.${channel}`, 'channel', channelName);
        }
        await this.writeState(
            `${id}.info.unreach`,
            {
                name: { en: 'Unreachable', de: 'Nicht erreichbar' },
                type: 'boolean',
                role: 'indicator.maintenance.unreach',
                read: true,
                write: false,
            },
            offline,
        );
        await this.writeState(
            `${id}.info.model`,
            { name: { en: 'Model', de: 'Modell' }, type: 'string', role: 'info.model', read: true, write: false },
            model,
        );
        await this.writeState(
            `${id}.info.manufacturer`,
            {
                name: { en: 'Manufacturer', de: 'Hersteller' },
                type: 'string',
                role: 'text',
                read: true,
                write: false,
            },
            manufacturer,
        );
        await this.writeState(
            `${id}.info.serialNumber`,
            {
                name: { en: 'Serial number', de: 'Seriennummer' },
                type: 'string',
                role: 'info.serial',
                read: true,
                write: false,
            },
            serialNumber,
        );

        if (signature === lib.UNKNOWN_MODEL_SIGNATURE) {
            return;
        }
        const datapoints = buildDatapoints({
            signature,
            profile: profileOf(signature.name),
            status,
            local: this.api instanceof lib.SyrConnectJsonApi,
            clearValue: /** @type {any} */ (this.api).clearValue,
            language: this.uiLanguage,
            existing: device.objects,
        });
        device.datapoints = new Map(datapoints.map(datapoint => [datapoint.id, datapoint]));
        for (const datapoint of datapoints) {
            await this.writeState(`${id}.${datapoint.id}`, datapoint.common, datapoint.value);
            device.objects.add(datapoint.id);
        }
        // States the device no longer has: keys out of the allowlist, inactive profiles, other cartridge types
        for (const stale of [...device.objects].filter(stateId => !device.datapoints.has(stateId))) {
            this.log.debug(`Device ${name}: removing ${stale}`);
            await this.delObjectAsync(`${id}.${stale}`);
            this.objectCache.delete(`${id}.${stale}`);
            device.objects.delete(stale);
        }
    }

    /**
     * Fetch the statistics of a cloud device every 12 hours and write them to its statistic channel.
     *
     * A failed or empty series is logged and keeps its states until the next fetch.
     *
     * @param {import('./lib/syrconnect/xmlApi').SyrConnectXmlApi} api - Cloud client
     * @param {string} id - Object id
     */
    async updateStatistics(api, id) {
        const device = this.devices.get(id);
        if (!device?.signature.statistics.length || Date.now() < device.statisticsDueAt) {
            return;
        }
        device.statisticsDueAt = Date.now() + STATISTICS_INTERVAL_MS;
        await this.writeObject(`${id}.${STATISTICS_CHANNEL}`, 'channel', { en: 'Statistics', de: 'Statistik' });
        for (const statistic of device.signature.statistics) {
            let measurements;
            try {
                measurements = await api.getStatistics(device.serialNumber, statistic);
            } catch (err) {
                if (err instanceof lib.SyrConnectAuthError) {
                    throw err;
                }
                this.logError(`Statistics ${statistic.key} of device ${device.name} failed: ${err.message}`);
                continue;
            }
            if (!measurements.length) {
                this.log.debug(`Device ${device.name}: no statistics ${statistic.key}`);
                continue;
            }
            await this.writeStatistic(device, statistic, measurements);
        }
    }

    /**
     * Write minimum, maximum, average and the measurements of a statistics series.
     *
     * @param {DeviceState} device - Device
     * @param {import('./lib/syrconnect/models').SyrConnectStatistic} statistic - Series
     * @param {Array<[Date, number]>} measurements - Measurements, sorted by time
     */
    async writeStatistic(device, statistic, measurements) {
        const values = measurements.map(([, value]) => value);
        const name = [...device.datapoints.values()].find(datapoint => datapoint.id.endsWith(`.${statistic.key}`))
            ?.common.name;
        const base =
            typeof name === 'object' && name
                ? { en: name.en, de: name.de ?? name.en }
                : { en: name ?? statistic.key, de: name ?? statistic.key };
        const prefix = `${device.id}.${STATISTICS_CHANNEL}.${statistic.key}`;
        /** @type {Array<[string, string, string, string, number]>} suffix, role, English, German, value */
        const summaries = [
            ['min', 'value.min', 'minimum', 'Minimum', Math.min(...values)],
            ['max', 'value.max', 'maximum', 'Maximum', Math.max(...values)],
            ['avg', 'value', 'average', 'Durchschnitt', values.reduce((sum, value) => sum + value, 0) / values.length],
        ];
        for (const [suffix, role, en, de, value] of summaries) {
            await this.writeState(
                `${prefix}_${suffix}`,
                {
                    name: { en: `${base.en} (${en})`, de: `${base.de} (${de})` },
                    type: 'number',
                    role,
                    unit: statistic.unit,
                    read: true,
                    write: false,
                },
                value,
            );
        }
        await this.writeState(
            `${prefix}_measurements`,
            {
                name: { en: `${base.en} (measurements)`, de: `${base.de} (Messwerte)` },
                type: 'string',
                role: 'chart',
                read: true,
                write: false,
            },
            JSON.stringify(measurements.map(([date, value]) => ({ ts: date.getTime(), val: value }))),
        );
    }

    /**
     * Handle a failed device in an otherwise working update: its states keep their values for up to an hour.
     *
     * @param {string} id - Object id
     * @param {Error} err - Error
     */
    async deviceFailed(id, err) {
        this.logError(`Status of device ${id} failed: ${err.message}`);
        const device = this.devices.get(id);
        if (!device) {
            return;
        }
        device.failingSince ??= Date.now();
        if (Date.now() - device.failingSince >= UNREACHABLE_TIMEOUT_MS) {
            await this.setStateChangedAsync(`${id}.info.unreach`, true, true);
        }
    }

    /**
     * Remove the devices that a valid answer no longer lists: they were deleted from the account, or the configuration
     * names another connection or device.
     *
     * @param {Set<string>} seen - Ids of the devices in the answer
     */
    async removeDevicesNotIn(seen) {
        const known = new Set([...this.devices.keys(), ...(this.existingDevices?.keys() ?? [])]);
        for (const id of known) {
            if (!seen.has(id)) {
                this.log.info(`Device ${id} is no longer reported; removing its objects`);
                await this.delObjectAsync(id, { recursive: true });
                this.devices.delete(id);
                this.existingDevices?.delete(id);
                for (const key of [...this.objectCache.keys()].filter(key => key === id || key.startsWith(`${id}.`))) {
                    this.objectCache.delete(key);
                }
            }
        }
    }

    /** Reset the error state after a successful update. */
    updateSucceeded() {
        if (this.failingSince !== null) {
            this.log.info('Connection restored');
        }
        this.failingSince = null;
        this.unreachableReported = false;
        this.lastError = null;
        this.currentIntervalMs = this.intervalMs;
        this.setState('info.connection', true, true);
    }

    /**
     * Handle a failed update: back off, and after an hour mark the connection lost.
     *
     * @param {Error} err - Error
     */
    updateFailed(err) {
        if (err instanceof lib.SyrConnectAuthError) {
            this.log.error(
                `Login refused: ${err.message}. The username and the password must be checked in the configuration.`,
            );
            this.setState('info.connection', false, true);
            this.stopped = true;
            return;
        }
        this.failingSince ??= Date.now();
        this.currentIntervalMs = Math.min(this.currentIntervalMs * 2, BACKOFF_MAXIMUM_MS);
        if (Date.now() - this.failingSince >= UNREACHABLE_TIMEOUT_MS) {
            if (!this.unreachableReported) {
                const hint = lib.isNetworkError(err)
                    ? ' The network and the name resolution (DNS) must be checked.'
                    : '';
                this.log.error(
                    `${this.config.connectionType === 'local' ? 'The device' : 'The SYR Connect cloud'} has not been reachable for over an hour: ${err.message}.${hint}`,
                );
                this.unreachableReported = true;
            }
            this.setState('info.connection', false, true);
            for (const device of this.devices.values()) {
                this.setStateChanged(`${device.id}.info.unreach`, true, true);
            }
            return;
        }
        this.logError(`Update failed, the states keep their values: ${err.message}`);
    }

    /**
     * Log an error as warning the first time and at debug level while it repeats.
     *
     * @param {string} message - Message
     */
    logError(message) {
        if (message === this.lastError) {
            this.log.debug(message);
        } else {
            this.log.warn(message);
            this.lastError = message;
        }
    }

    /**
     * Create or update a device or channel object.
     *
     * @param {string} id - Id
     * @param {'device' | 'channel'} type - Type
     * @param {ioBroker.StringOrTranslated} name - Name
     * @param {Record<string, unknown>} [native] - Native part
     */
    async writeObject(id, type, name, native = {}) {
        const key = JSON.stringify({ type, name, native });
        if (this.objectCache.get(id) === key) {
            return;
        }
        await this.extendObjectAsync(id, { type, common: { name }, native });
        this.objectCache.set(id, key);
    }

    /**
     * Create or update a state object and set its value; undefined keeps the value.
     *
     * The common part is replaced only when it changed, so its states can shrink; custom settings (history) stay.
     *
     * @param {string} id - Id
     * @param {Record<string, any>} common - Common part
     * @param {unknown} value - Value
     */
    async writeState(id, common, value) {
        const key = JSON.stringify(common);
        if (this.objectCache.get(id) !== key) {
            const existing = await this.getObjectAsync(id);
            /** @type {Record<string, any>} */
            const merged = { ...common };
            if (existing?.common?.custom) {
                merged.custom = existing.common.custom;
            }
            const sameAsBefore =
                existing && JSON.stringify(stripCustom(existing.common)) === JSON.stringify(stripCustom(merged));
            if (!sameAsBefore) {
                await this.setObjectAsync(id, {
                    type: 'state',
                    common: /** @type {ioBroker.StateCommon} */ (merged),
                    native: existing?.native ?? {},
                });
            }
            this.objectCache.set(id, key);
        }
        if (value !== undefined && common.read !== false) {
            await this.setStateChangedAsync(id, /** @type {ioBroker.StateValue} */ (value), true);
        }
    }

    /**
     * Send the commands of a written state to the device.
     *
     * @param {string} fullId - Id of the state
     * @param {ioBroker.State | null | undefined} state - State
     */
    async onStateChange(fullId, state) {
        if (!state || state.ack || !this.api) {
            return;
        }
        const id = fullId.slice(this.namespace.length + 1);
        const [deviceId, ...rest] = id.split('.');
        const device = this.devices.get(deviceId);
        const datapoint = device?.datapoints.get(rest.join('.'));
        if (!device || !datapoint?.write) {
            this.log.warn(`${id} cannot be written now: the device has not been read yet`);
            return;
        }
        try {
            const commands = datapoint.write(state.val);
            this.log.info(
                `${device.name}: ${commands.map(([command, value]) => `${command}=${String(value)}`).join(', ')}`,
            );
            if (this.api instanceof lib.SyrConnectJsonApi) {
                await this.api.setDeviceStatus(commands);
            } else {
                await this.api.setDeviceStatus(device.serialNumber, commands);
            }
            // The cloud sends no confirmation: a value is shown until the next update shows what the device took
            await this.setStateAsync(id, state.val, true);
            if (datapoint.common.role === 'switch.enable') {
                // A switch shows within seconds whether the device took the value
                this.setTimeout(() => this.poll(), REFRESH_AFTER_SWITCH_MS);
            }
        } catch (err) {
            if (err instanceof WriteRefused) {
                this.log.warn(`${device.name}: ${err.message}`);
            } else {
                this.log.error(`${device.name}: ${id} could not be set: ${err.message}`);
            }
            // Show the value of the device again
            if (datapoint.value !== undefined && datapoint.common.read !== false) {
                await this.setStateAsync(id, /** @type {ioBroker.StateValue} */ (datapoint.value), true);
            }
        }
    }

    /**
     * Stop polling.
     *
     * @param {() => void} callback - Called when done
     */
    onUnload(callback) {
        try {
            this.stopped = true;
            if (this.pollTimer) {
                this.clearTimeout(this.pollTimer);
            }
            callback();
        } catch {
            callback();
        }
    }
}

/**
 * Return a common part without its custom settings.
 *
 * @param {Record<string, any>} common - Common part
 * @returns {Record<string, any>} The common part
 */
function stripCustom(common) {
    const { custom: _custom, ...rest } = common;
    return rest;
}

if (require.main !== module) {
    /** @param {Partial<utils.AdapterOptions>} [options] - Options */
    module.exports = options => new SyrConnectApp(options);
} else {
    new SyrConnectApp();
}
