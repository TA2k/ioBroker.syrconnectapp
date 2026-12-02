'use strict';

/*
 * Created with @iobroker/create-adapter v2.6.5
 */

// The adapter-core module gives you access to the core ioBroker functions
// you need to create an adapter
const utils = require('@iobroker/adapter-core');
const axios = require('axios');
const Json2iob = require('json2iob');
const crypto = require('node:crypto');
const Checksum = require('./lib/checksum');
const description = require('./lib/description');
const units = require('./lib/units');

const convert = require('xml-js');

class Syrconnectapp extends utils.Adapter {
    /**
     * @param [options] Options of the adapter, passed on to utils.Adapter
     */
    constructor(options) {
        super({
            ...options,
            name: 'syrconnectapp',
        });
        this.on('ready', this.onReady.bind(this));
        this.on('stateChange', this.onStateChange.bind(this));
        this.on('unload', this.onUnload.bind(this));
        this.deviceArray = [];
        // The User-Agent names the adapter and its version instead of imitating the iOS app (SYR/400 CFNetwork/...
        // Darwin/...), so that SYR can tell the requests of the adapter apart from app traffic. The client values in the
        // XML of the requests (<nfo>, <si>) stay as the app sends them.
        this.userAgent = `ioBroker.syrconnectapp/${require('./package.json').version}`;
        this.json2iob = new Json2iob(this);
        // AES key and IV of the login response; onReady() sets them from the selected backend
        this.key = Buffer.alloc(0);
        this.iv = Buffer.alloc(0);
        this.requestClient = axios.create({});
        this.checksum = new Checksum('L8KZG4F5DSM6ANBV3CXY7W2ER1T9H0UP', 'KHGK5X29LVNZU56T');
    }

    /**
     * Is called when databases are connected and adapter received configuration.
     */
    async onReady() {
        // Reset the connection indicator during startup
        this.setState('info.connection', false, true);
        if (this.config.interval < 0.5) {
            this.log.info('Set interval to minimum 0.5');
            this.config.interval = 0.5;
        }
        if (!this.config.username || !this.config.password) {
            this.log.error('Please set username and password in the instance settings');
            return;
        }

        // Backend selection. All apps of this cloud platform (packages de.consoft.*) use the same API, the same
        // request checksum and the same requests. They differ in:
        // - host: the server of the app
        // - appName: the app name in the login request (<nfo v="...">)
        // - pkg: the package name, part of the client string of every other request (<si v="App-...-<pkg>">)
        // - cryptKey, cryptVector: AES-256 key and IV of the encrypted login response. RWC MultiSafe and
        //   POLYGONVATRO have their own, all other apps use the SYR key; a login response decrypted with the
        //   wrong key is unreadable. The apps keep both values encrypted in their config. They are kept here
        //   exactly as in the app config, so that new or changed values can be copied unchanged;
        //   decryptCryptValue() decrypts them at startup.
        // An unknown backend falls back to SYR Connect.
        const backends = {
            syr: {
                host: 'syrconnect.de',
                appName: 'SYR Connect',
                pkg: 'de.consoft.syr.connect',
                cryptKey: 'TQh4nNlMG04Po2HyOgiL1064MK5mMOvkrMucUCBALIZKA4sIcgJ+pjj2Y1g3n+45',
                cryptVector: 'bPOhrL7NhCZwb1E4CFEpzq1Ds6iTUpMF5XRpHwqDJNo=',
            },
            conel: {
                host: 'api.conelclearpro.de',
                appName: 'CLEAR PRO',
                pkg: 'de.consoft.gc.conel.connect',
                cryptKey: 'TQh4nNlMG04Po2HyOgiL1064MK5mMOvkrMucUCBALIZKA4sIcgJ+pjj2Y1g3n+45',
                cryptVector: 'bPOhrL7NhCZwb1E4CFEpzq1Ds6iTUpMF5XRpHwqDJNo=',
            },
            comfort: {
                host: 'syrconnect.de',
                appName: 'comfort CONNECT',
                pkg: 'de.consoft.gsh.comfort.connect',
                cryptKey: 'TQh4nNlMG04Po2HyOgiL1064MK5mMOvkrMucUCBALIZKA4sIcgJ+pjj2Y1g3n+45',
                cryptVector: 'bPOhrL7NhCZwb1E4CFEpzq1Ds6iTUpMF5XRpHwqDJNo=',
            },
            concept: {
                host: 'syrconnect.de',
                appName: 'concept CONNECT',
                pkg: 'de.consoft.isg.concept.connect',
                cryptKey: 'TQh4nNlMG04Po2HyOgiL1064MK5mMOvkrMucUCBALIZKA4sIcgJ+pjj2Y1g3n+45',
                cryptVector: 'bPOhrL7NhCZwb1E4CFEpzq1Ds6iTUpMF5XRpHwqDJNo=',
            },
            ditech: {
                host: 'syrconnect.de',
                appName: 'DITECH Geräte',
                pkg: 'de.consoft.sanitaerunion.ditech.connect',
                cryptKey: 'TQh4nNlMG04Po2HyOgiL1064MK5mMOvkrMucUCBALIZKA4sIcgJ+pjj2Y1g3n+45',
                cryptVector: 'bPOhrL7NhCZwb1E4CFEpzq1Ds6iTUpMF5XRpHwqDJNo=',
            },
            optima: {
                host: 'syrconnect.de',
                appName: 'optima CONNECT',
                pkg: 'de.consoft.isg.optima.connect',
                cryptKey: 'TQh4nNlMG04Po2HyOgiL1064MK5mMOvkrMucUCBALIZKA4sIcgJ+pjj2Y1g3n+45',
                cryptVector: 'bPOhrL7NhCZwb1E4CFEpzq1Ds6iTUpMF5XRpHwqDJNo=',
            },
            rwc: {
                host: 'rwcmultisafe.com',
                appName: 'RwcMultisafe',
                pkg: 'de.consoft.rwc.connect',
                cryptKey: '/Kw4BYbtziKm86EgdCvydMB1wc0ewZ8Da2ySHuUatZDWtWlLllF5ICV6/rS03/ii',
                cryptVector: 'fSsr1qI0JFuCXbxLHdBT/R0AbFDQNvKGimWmrmGNVvU=',
            },
            polygonvatro: {
                host: 'polygonvatro-connect.de',
                appName: 'POLYGONVATRO Connect',
                pkg: 'de.consoft.polygonvatro.connect',
                cryptKey: 'yNKCPje+GkPWJ/wvQC71JcH6ee2Q1hhSORbi1Der+uV/oFXOr0U6qZzB9ysysFBq',
                cryptVector: 'CqBWdQ1PJSqhhWV4sGAFkJxuuBvtjdav+/ScxgBnYH0=',
            },
        };
        this.backend = backends[this.config.backend] || backends.syr;
        this.key = this.decryptCryptValue(this.backend.cryptKey);
        this.iv = this.decryptCryptValue(this.backend.cryptVector);
        this.log.info(`Using backend ${this.backend.host}`);

        this.updateInterval = null;
        this.session = {};
        // axios has no timeout by default (0 = wait forever). A request to the cloud that never gets an answer would
        // block the adapter for good: at startup getProjects() would never return, and onReady() would never set up
        // the intervals.
        this.requestClient.defaults.timeout = 30 * 1000;
        this.subscribeStates('*');
        this.log.info('Get projects and devices');
        await this.getProjects();
        await this.updateDevices();
        await this.getStatistics();

        // this.setInterval() of the adapter instead of the global setInterval(): the adapter clears these intervals
        // itself when it stops (repository checker E5004)
        this.updateInterval = this.setInterval(
            async () => {
                await this.updateDevices();
            },
            this.config.interval * 60 * 1000,
        );

        this.log.info('Statistics fetched every 6 hours');
        this.statisticInterval = this.setInterval(
            async () => {
                await this.getStatistics();
            },
            1000 * 60 * 60 * 6,
        );
        //every 1 week
        this.refreshTokenInterval = this.setInterval(
            async () => {
                await this.getProjects();
            },
            1000 * 60 * 60 * 24 * 7,
        );
    }
    async getProjects() {
        //create timestamp format YYYY-MM-DD HH:MM:SS
        const timestamp = new Date().toISOString().replace(/T/, ' ').replace(/\..+/, '');
        // tzo is the UTC offset of the client, which the app sends with the login: the current offset of the local time
        // zone including daylight saving time (e.g. 01:00:00 in winter and 02:00:00 in summer in Germany), in the format
        // of the cloud: HH:MM:SS, no sign when positive, "-" when negative (e.g. -05:00:00, 05:30:00).
        const offset = -new Date().getTimezoneOffset();
        const pad = n => String(n).padStart(2, '0');
        const tzo = `${offset < 0 ? '-' : ''}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}:00`;
        const payload = `<nfo v="${this.backend.appName}" version="3.7.10" osv="15.8.3" os="iOS" dn="iPhone" ts="${timestamp}" tzo="${tzo}" lng="de" reg="DE" /><usr n="${this.escapeXml(this.config.username)}" v="${this.escapeXml(this.config.password)}" />`;
        await this.requestClient({
            method: 'post',
            maxBodyLength: Infinity,
            url: `https://${this.backend.host}/WebServices/Api/SyrApiService.svc/REST/GetProjects`,
            headers: {
                'Content-Type': 'text/xml',
                Connection: 'keep-alive',
                Accept: '*/*',
                'User-Agent': this.userAgent,
                'Accept-Language': 'de-DE,de;q=0.9',
            },
            data: `<?xml version="1.0" encoding="utf-8"?><sc><api version="1.0">${payload}</api></sc>`,
        })
            .then(async res => {
                this.log.debug(JSON.stringify(res.data));
                const encryptedXml = JSON.parse(
                    convert.xml2json(res.data, { compact: true, spaces: 2, nativeTypeAttributes: true }),
                );

                const decrypted = this.decryptPayload(encryptedXml.sc.api._text);
                this.log.debug(decrypted);
                const convertedJson = convert.xml2json(`<xml>${decrypted}</xml>`, {
                    compact: true,
                    spaces: 2,
                    nativeTypeAttributes: true,
                });
                const parsedJSON = JSON.parse(convertedJson);
                this.log.debug(JSON.stringify(parsedJSON));
                // Server rejects the login without a usr node (e.g. wrong credentials or account on a different backend)
                if (!parsedJSON.xml || !parsedJSON.xml.usr) {
                    const msg = parsedJSON.xml && parsedJSON.xml.msg && parsedJSON.xml.msg._attributes;
                    this.log.error(
                        `Login abgelehnt${msg ? `: ${msg.hl} - ${msg.v}` : ''}. Bitte Benutzername/Passwort prüfen bzw. ob das Konto auf ${this.backend.host} gültig ist.`,
                    );
                    this.setState('info.connection', false, true);
                    return;
                }
                this.session = parsedJSON.xml.usr._attributes;
                this.setState('info.connection', true, true);
                if (!parsedJSON.xml.prs || !parsedJSON.xml.prs.pre) {
                    this.log.info('Found 0 projects');
                    return;
                }
                // if (Array.isArray(json.prs.pre)) {
                // test if pre is an array
                let projectArray = parsedJSON.xml.prs.pre;
                if (!Array.isArray(parsedJSON.xml.prs.pre)) {
                    projectArray = [parsedJSON.xml.prs.pre];
                }
                this.log.info(`Found ${projectArray.length} projects`);
                for (let project of projectArray) {
                    project = project._attributes;
                    const id = project.id;
                    const name = project.n;

                    await this.extendObject(id, {
                        type: 'device',
                        common: {
                            name: name,
                        },
                        native: {},
                    });

                    this.json2iob.parse(`${id}.general`, project, {
                        forceIndex: true,
                        channelName: 'General Information',
                    });
                    await this.getDeviceList(id);
                }
            })
            .catch(error => {
                this.log.error(error);
                error.response && this.log.error(JSON.stringify(error.response.data));
            });
    }
    async getDeviceList(projectId) {
        let payload = `<?xml version="1.0" encoding="utf-8"?><sc><si v="App-3.7.10-de-DE-iOS-iPhone-15.8.3-${this.backend.pkg}" /><us ug="${this.session.id}" /><prs><pr pg="${projectId}" /></prs></sc>`;
        this.checksum.resetChecksum();
        this.checksum.addXmlToChecksum(payload);
        const checksum = this.checksum.getChecksum();
        payload = payload.replace('</sc>', `<cs v="${checksum}"/></sc>`);
        await this.requestClient({
            method: 'post',
            maxBodyLength: Infinity,
            url: `https://${this.backend.host}/WebServices/SyrControlWebServiceTest2.asmx/GetProjectDeviceCollections`,
            headers: {
                Host: this.backend.host,
                'Content-Type': 'application/x-www-form-urlencoded',
                Connection: 'keep-alive',
                Accept: '*/*',
                'User-Agent': this.userAgent,
                'Accept-Language': 'de-DE,de;q=0.9',
            },
            data: {
                xml: payload,
            },
        })
            .then(async res => {
                this.log.debug(JSON.stringify(res.data));

                const convertedJson = convert.xml2json(res.data, {
                    compact: true,
                    spaces: 2,
                    nativeTypeAttributes: true,
                });
                this.log.debug(convertedJson);
                const jsonParsed = JSON.parse(convertedJson);
                // this.log.info(`Found ${json.prs} devices`);
                // if (Array.isArray(json.prs.pre)) {
                // test if pre is an array
                let deviceArray;

                // Handle both cases: dvs.d as array (current API) or dvs as direct array (fallback)
                if (jsonParsed.sc.dvs && jsonParsed.sc.dvs.d) {
                    // Case where devices are in dvs.d (current API structure)
                    deviceArray = jsonParsed.sc.dvs.d;
                    if (!Array.isArray(deviceArray)) {
                        deviceArray = [deviceArray];
                    }
                } else if (Array.isArray(jsonParsed.sc.dvs)) {
                    // Fallback case where dvs is directly an array
                    deviceArray = jsonParsed.sc.dvs;
                } else if (jsonParsed.sc.dvs) {
                    // Fallback case where dvs is a single object
                    deviceArray = [jsonParsed.sc.dvs];
                } else {
                    this.log.error('No devices found in API response');
                    return;
                }

                this.log.info(`Found ${deviceArray.length} devices in project ${projectId}`);
                for (const device of deviceArray) {
                    // Handle the device attributes properly
                    const deviceAttrs = device._attributes || device;
                    const id = deviceAttrs.dclg;

                    // getProjects() runs again on every new login (weekly and when the cloud rejects the session token,
                    // see sendRequest()) and reads the device list again: update a known device instead of adding it a
                    // second time, which would poll it twice
                    const deviceInfo = { id: deviceAttrs.dclg, pg: projectId, dk: parseInt(deviceAttrs.dk) || 0 };
                    const knownIndex = this.deviceArray.findIndex(d => d.id === deviceInfo.id);
                    if (knownIndex === -1) {
                        this.deviceArray.push(deviceInfo);
                    } else {
                        this.deviceArray[knownIndex] = deviceInfo;
                    }
                    const name = deviceAttrs.dfw;

                    await this.extendObject(`${projectId}.${id}`, {
                        type: 'device',
                        common: {
                            name: name,
                        },
                        native: {},
                    });
                    await this.extendObject(`${projectId}.${id}.statistic`, {
                        type: 'channel',
                        common: {
                            name: 'Statistic of the device',
                        },
                        native: {},
                    });
                    await this.extendObject(`${projectId}.${id}.remote`, {
                        type: 'channel',
                        common: {
                            name: 'Remote Controls',
                        },
                        native: {},
                    });

                    const remoteArray = [
                        { command: 'Refresh', name: 'True = Refresh' },
                        { command: 'setSIR', name: 'Regenerate now' },
                        { command: 'setSDR', name: 'Regenerate later' },
                        { command: 'setSMR', name: 'Multi regenerate' },
                        { command: 'setRST', name: 'Reset device' },
                        { command: 'setCFG', name: 'Apply configuration' },
                    ];
                    remoteArray.forEach(remote => {
                        this.extendObject(`${projectId}.${id}.remote.${remote.command}`, {
                            type: 'state',
                            common: {
                                name: remote.name || '',
                                type: remote.type || 'boolean',
                                role: remote.role || 'boolean',
                                def: remote.def == null ? false : remote.def,
                                write: true,
                                read: true,
                            },
                            native: {},
                        });
                    });
                    this.json2iob.parse(`${projectId}.${id}.info`, device, {
                        forceIndex: true,
                        channelName: 'Information',
                    });
                }
            })
            .catch(error => {
                this.log.error('Failed to get device list');
                this.log.error(error);
                error.response && this.log.error(JSON.stringify(error.response.data));
            });
    }
    async updateDevices() {
        // Without a session token or devices (e.g. the cloud was not reachable at startup, or the device list failed)
        // nothing would be polled until the weekly login of refreshTokenInterval. Log in again at every poll until it
        // works. An account without devices logs in at every poll, which does no harm.
        if (!this.session.id || this.deviceArray.length === 0) {
            await this.relogin();
        }
        for (const device of this.deviceArray) {
            this.log.debug(`Update device: ${device.id}`);
            await this.sendRequest(
                `https://${this.backend.host}/WebServices/SyrControlWebServiceTest2.asmx/GetDeviceCollectionStatus`,
                `<col><dcl dclg="${device.id}" fref="1" /></col>`,
            )
                .then(async res => {
                    this.log.debug(JSON.stringify(res.data));
                    try {
                        const convertedJson = convert.xml2json(res.data, {
                            compact: true,
                            spaces: 2,
                            nativeTypeAttributes: true,
                        });
                        this.log.debug(convertedJson);
                        const jsonParsed = JSON.parse(convertedJson);
                        if (jsonParsed.sc.msg) {
                            this.log.error(JSON.stringify(jsonParsed.sc.msg));
                            return;
                        }
                        if (this.isBrokenResponse(jsonParsed.sc)) {
                            this.log.debug(`Ignoring broken status response of device ${device.id}`);
                            return;
                        }
                        delete jsonParsed.cs;
                        delete jsonParsed.sc.cs;
                        this.replaceAttributesTagWithChildren(jsonParsed.sc);
                        const deviceUnits = this.convertDeviceValues(device.id, jsonParsed.sc);
                        this.json2iob.parse(`${device.pg}.${device.id}.status`, jsonParsed.sc, {
                            preferedArrayName: 'n',
                            channelName: 'Status',
                            write: true,
                            descriptions: description,
                            units: { ...units, ...deviceUnits },
                        });
                    } catch (error) {
                        this.log.error('Failed to parse response');
                        this.log.error(error);
                        this.log.error(error.stack);
                    }
                })
                .catch(error => {
                    this.log.error('Failed to get device list');
                    this.log.error(error);
                    error.response && this.log.error(JSON.stringify(error.response.data));
                });
        }
    }
    async getStatistics() {
        const baseUrl = `https://${this.backend.host}/WebServices/SyrControlWebServiceTest2.asmx/`;

        for (const device of this.deviceArray) {
            this.log.debug(`Get Statistics device: ${device.id}`);

            const statsConfig = this.getStatisticsConfig(device);
            if (!statsConfig) {
                this.log.debug(`No statistics config for device: ${device.id}`);
                continue;
            }

            for (const stat of statsConfig.payloads) {
                await this.sendRequest(
                    statsConfig.url.startsWith('http') ? statsConfig.url : baseUrl + statsConfig.url,
                    `<col><dcl dclg="${device.id}">${stat.sh}</dcl></col>`,
                )
                    .then(async res => {
                        this.log.debug(JSON.stringify(res.data));
                        try {
                            const convertedJson = convert.xml2json(res.data, {
                                compact: true,
                                spaces: 2,
                                nativeTypeAttributes: true,
                            });
                            this.log.debug(convertedJson);
                            const jsonParsed = JSON.parse(convertedJson);
                            if (!jsonParsed.sc) {
                                this.log.debug(`No statistics found for: ${stat.name}`);
                                return;
                            }
                            if (jsonParsed.sc.msg) {
                                this.log.error(JSON.stringify(jsonParsed.sc.msg));
                                return;
                            }
                            delete jsonParsed.cs;
                            delete jsonParsed.sc.cs;
                            this.replaceAttributesTagWithChildren(jsonParsed.sc);
                            this.json2iob.parse(`${device.pg}.${device.id}.statistic.${stat.name}`, jsonParsed.sc, {
                                preferedArrayName: 'n',
                                forceIndex: true,
                                channelName: 'Statistic',
                                write: true,
                                descriptions: description,
                                units: units,
                            });
                        } catch (error) {
                            this.log.error('Failed to parse statistics response');
                            this.log.error(error);
                            this.log.error(error.stack);
                        }
                    })
                    .catch(error => {
                        this.log.error(`Failed to get statistics for: ${stat.name}`);
                        this.log.error(error);
                        error.response && this.log.error(JSON.stringify(error.response.data));
                    });
            }
        }
    }
    /**
     * Returns true if a status response is broken and must be ignored, so that the states keep their values.
     * The cloud sometimes answers for an online device (dst 2) with getSRN, getALA, getNOT and getWRN only, seen
     * often on the Trio DFR/LS. Stored, these answers would make the states flap. A device the cloud reports offline
     * (dst 0 = never online, 1 = offline) has no more data than that; its answer is genuine and passed on. An online
     * device in the same answer is still checked.
     * This is a heuristic: no list of keys makes an answer complete, and the check is extended when the cloud sends
     * other broken answers.
     *
     * @param sc The sc element of the parsed response, before replaceAttributesTagWithChildren()
     */
    isBrokenResponse(sc) {
        const brokenNames = ['getSRN', 'getALA', 'getNOT', 'getWRN'];
        const devices = sc.dvs && sc.dvs.d ? [].concat(sc.dvs.d) : [];
        const onlineDevices = devices.filter(d => {
            const dst = d._attributes && d._attributes.dst;
            return dst !== 0 && dst !== 1;
        });
        if (onlineDevices.length === 0) {
            return false;
        }
        return onlineDevices.every(d => {
            const names = [d.c || []].flat().map(c => c._attributes && c._attributes.n);
            return names.length > 0 && names.every(name => brokenNames.includes(name));
        });
    }

    getStatisticsConfig(device) {
        const dk = device.dk || 0;
        this.log.debug(`Device ${device.id} has dk=${dk}`);

        if (dk >= 1500) {
            return {
                url: 'GetMuCoStatistics',
                payloads: [{ name: 'Wasser', sh: '<sh t="1" rtyp="1" lg="de" rg="DE" unit="l" />' }],
            };
        }
        if (dk >= 1200) {
            return {
                url: 'GetNeoSoftStatistics',
                payloads: [
                    { name: 'Wasser', sh: '<sh t="1" rtyp="1" lg="de" rg="DE" unit="l" />' },
                    { name: 'Salz', sh: '<sh t="2" rtyp="1" lg="de" rg="DE" unit="kg" />' },
                ],
            };
        }
        if (dk >= 1100) {
            return {
                url: 'GetTrioLsStatistics',
                payloads: [{ name: 'Wasser', sh: '<sh t="1" rtyp="1" lg="de" rg="DE" unit="l" />' }],
            };
        }
        if (dk >= 190) {
            return {
                url: 'GetDosingPumpStatistics',
                payloads: [
                    { name: 'Dosierung', sh: '<sh t="1" rtyp="1" lg="de" rg="DE" unit="ml" />' },
                    { name: 'Wasser', sh: '<sh t="2" rtyp="1" lg="de" rg="DE" unit="l" />' },
                ],
            };
        }
        if (dk >= 180) {
            return {
                url: 'GetHygBoxStatistics',
                payloads: [{ name: 'Wasser', sh: '<sh t="1" rtyp="1" lg="de" rg="DE" unit="l" />' }],
            };
        }
        if (dk >= 160) {
            return {
                url: 'GetAllInOnePlusStatistics',
                payloads: [{ name: 'Wasser', sh: '<sh t="1" rtyp="1" lg="de" rg="DE" unit="l" />' }],
            };
        }
        if (dk >= 140) {
            return {
                url: 'GetSafeTechStatistics',
                payloads: [{ name: 'Wasser', sh: '<sh t="1" rtyp="1" lg="de" rg="DE" unit="l" />' }],
            };
        }
        if (dk >= 120) {
            return {
                url: 'GetSafeFloorStatistics',
                payloads: [
                    { name: 'Temperatur', sh: '<sh t="1" rtyp="1" lg="de" rg="DE" unit="°C" />' },
                    { name: 'Feuchtigkeit', sh: '<sh t="2" rtyp="1" lg="de" rg="DE" unit="%" />' },
                ],
            };
        }
        if (dk >= 80) {
            return {
                url: 'GetLexPlusStatistics',
                payloads: [
                    { name: 'Wasser', sh: '<sh t="1" rtyp="1" lg="de" rg="DE" unit="l" />' },
                    { name: 'Salz', sh: '<sh t="2" rtyp="1" lg="de" rg="DE" unit="kg" />' },
                ],
            };
        }
        if (dk >= 40) {
            return {
                url: `https://${this.backend.host}/WebServices/SyrConnectLimexWebService.asmx/GetSaltConsumption`,
                payloads: [
                    { name: 'Wasser', sh: '<sh t="1" rtyp="1" lg="de" rg="DE" unit="l" />' },
                    { name: 'Salz', sh: '<sh t="2" rtyp="1" lg="de" rg="DE" unit="kg" />' },
                ],
            };
        }
        if (dk >= 20) {
            return {
                url: 'GetFillingVolumeConsumption',
                payloads: [{ name: 'Wasser', sh: '<sh t="1" rtyp="1" lg="de" rg="DE" unit="l" />' }],
            };
        }
        return {
            url: 'GetWaterConsumption',
            payloads: [{ name: 'Wasser', sh: '<sh t="1" rtyp="1" lg="de" rg="DE" unit="l" />' }],
        };
    }
    /**
     * Sends a request with the current session token and checksum and returns the response.
     * The cloud does not answer a rejected or expired session token with an HTTP error, but with HTTP 200 and only
     * a message instead of the data, always in German:
     * <msg v="Der Access-Token ist ungültig oder abgelaufen. Bitte loggen Sie sich erneut ein." hl="Ungültiger Token !" mtid="1" />
     * The lifetime of a session is not known. On this answer the adapter logs in again and repeats the request once
     * with the new token, so that a command is not lost. Only once: if the new token is rejected as well (e.g. during
     * a cloud outage), the answer is handled like any other error and the next poll tries again.
     *
     * @param url URL of the web service method
     * @param body XML elements after the session token, e.g. <col>...</col>
     * @param [retry] Log in again and repeat the request when the token is rejected
     */
    async sendRequest(url, body, retry = true) {
        let payload = `<?xml version="1.0" encoding="utf-8"?><sc><si v="App-3.7.10-de-DE-iOS-iPhone-15.8.3-${this.backend.pkg}" /><us ug="${this.session.id}" />${body}</sc>`;
        this.checksum.resetChecksum();
        this.checksum.addXmlToChecksum(payload);
        const checksum = this.checksum.getChecksum();
        payload = payload.replace('</sc>', `<cs v="${checksum}"/></sc>`);
        this.log.debug(`Payload: ${payload}`);
        const res = await this.requestClient({
            method: 'post',
            maxBodyLength: Infinity,
            url: url,
            headers: {
                Host: this.backend.host,
                'Content-Type': 'application/x-www-form-urlencoded',
                Connection: 'keep-alive',
                Accept: '*/*',
                'User-Agent': this.userAgent,
                'Accept-Language': 'de-DE,de;q=0.9',
            },
            data: {
                xml: payload,
            },
        });
        if (retry && this.isSessionRejected(res.data)) {
            this.log.info('Session token rejected or expired, logging in again');
            await this.relogin();
            return this.sendRequest(url, body, false);
        }
        return res;
    }
    /**
     * Returns true if the response is <msg mtid="1" />, the answer to a rejected or expired session token.
     * mtid="1" does not tell a rejected token from other errors: during a cloud outage the answer is
     * <msg v="An error has occurred." hl="Error" mtid="1" />. Then the new login fails as well, and the repeated
     * request gets the same answer, which is logged as before.
     *
     * @param data Response body
     */
    isSessionRejected(data) {
        try {
            const parsed = JSON.parse(convert.xml2json(data, { compact: true, nativeTypeAttributes: true }));
            const msg = parsed.sc && parsed.sc.msg;
            return !!(msg && msg._attributes && msg._attributes.mtid === 1);
        } catch {
            return false;
        }
    }
    /**
     * Logs in again. A poll and a command can run at the same time and both get the rejection; they share one login
     * instead of sending two, the second request waits for the first login. getProjects() also reads the device
     * list again.
     */
    async relogin() {
        if (!this.reloginPromise) {
            this.reloginPromise = this.getProjects().finally(() => {
                this.reloginPromise = null;
            });
        }
        await this.reloginPromise;
    }
    replaceAttributesTagWithChildren(json) {
        //replace attributes tag with children
        for (const key in json) {
            if (key === '_attributes') {
                for (const attribute in json[key]) {
                    json[attribute] = json[key][attribute];
                }
                delete json[key];
            } else if (typeof json[key] === 'object') {
                this.replaceAttributesTagWithChildren(json[key]);
            }
        }
    }
    /**
     * Escapes a value for an XML attribute.
     * The requests are built as strings. A password or a command value with &, <, > or a quote would make the XML
     * invalid: the cloud rejects the login, and with a quote even addXmlToChecksum() fails, because it parses the
     * request to compute the checksum. The cloud decodes the entities, and the checksum is computed over the decoded
     * values, so the value arrives unchanged.
     *
     * @param value Value of the attribute
     */
    escapeXml(value) {
        return String(value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&apos;');
    }
    /**
     * Returns the raw bytes of an encrypted cryptKey or cryptVector of the app config.
     * The apps do not ship the key and IV of the login response in clear text: their config holds the base64 text
     * of the AES-256-CBC encrypted (PKCS7 padding) base64 text of the raw bytes. The secure key and vector they are
     * encrypted with are the same in all apps. Decrypting them here, instead of keeping the decrypted bytes, lets
     * new values be copied from an app config unchanged.
     *
     * @param value Encrypted value of the app config
     */
    decryptCryptValue(value) {
        const secureKey = Buffer.from('v6XrGwdRGjcUNlM5BPYEPDEWExpNB4jWdmlMjtGljZ4=', 'base64');
        const secureVector = Buffer.from('4zfS5TBSqLpnRlKwOZt/CQ==', 'base64');
        const decipher = crypto.createDecipheriv('aes-256-cbc', secureKey, secureVector);
        const text = decipher.update(value, 'base64', 'utf8') + decipher.final('utf8');
        return Buffer.from(text, 'base64');
    }
    decryptPayload(payload) {
        const encryptedBuffer = Buffer.from(payload, 'base64');
        const decipher = crypto.createDecipheriv('aes-256-cbc', this.key, this.iv);
        decipher.setAutoPadding(false);
        let decrypted = decipher.update(encryptedBuffer, undefined, 'utf8');
        decrypted += decipher.final('utf8');
        return decrypted;
    }
    /**
     * Returns the water hardness unit table (getWHU) of the device family, or undefined for devices without one.
     * getWHU is a code, and every device family numbers the units differently (0 is always °dH). The table is used to
     * store the unit instead of the code, to give getIWH/getOWH their unit, and to convert a unit written by the user
     * back to the code.
     *
     * @param deviceId Device ID
     */
    getWhuUnitTable(deviceId) {
        const device = this.deviceArray.find(d => d.id === deviceId);
        if (!device) {
            return undefined;
        }
        // Water hardness units (getWHU) of the MultiController and the All-in-One+: code -> unit
        const whuUnitsMultiController = {
            0: '°dH',
            1: '°e',
            2: '°fH',
            3: 'ppm',
        };
        // Water hardness units (getWHU) per device family: code -> unit
        // - hardnessInDh: the MultiController keeps the water hardness (getIWH, getOWH) in °dH whatever getWHU says;
        //   getWHU is only the unit of its display. The LEX, the All-in-One+ and the NeoSoft report the hardness in the
        //   unit of getWHU.
        // - hardnessDivisors: code -> divisor of the water hardness; the NeoSoft reports mmol/l in tenths (15 = 1.5)
        const whuUnitTables = [
            {
                deviceKinds: [40, 80],
                units: {
                    0: '°dH',
                    1: '°fH',
                    2: '°e',
                    3: 'mg/l CaCO₃',
                    4: 'ppm',
                    5: 'mmol/l',
                    6: 'mval/l',
                },
            },
            {
                deviceKinds: [160],
                units: whuUnitsMultiController,
            },
            {
                deviceKinds: [1500, 1501, 1502, 1503, 1504, 1505, 1506],
                units: whuUnitsMultiController,
                hardnessInDh: true,
            },
            {
                deviceKinds: [
                    1200, 1206, 1207, 1208, 1209, 1210, 1211, 1212, 1213, 1214, 1215, 1216, 1217, 1218, 1219, 1220,
                    1221, 1222,
                ],
                units: {
                    0: '°dH',
                    1: 'mmol/l',
                    2: '°fH',
                },
                hardnessDivisors: {
                    1: 10,
                },
            },
        ];
        return whuUnitTables.find(table => table.deviceKinds.includes(device.dk));
    }

    /**
     * Converts raw values to the units of lib/units.js, so that every device reports the same unit.
     * The devices report some values in different units or formats, and lib/units.js can only give one unit per key.
     * The conversions:
     * - getFLO: l/h; the LEX family (dk 40 and 80) reports l/min, e.g. 4 = 240 l/h
     * - getCYT: minutes; the LEX family reports mm:ss, e.g. 12:30 = 12.5 min
     * - getPRS: bar; all devices report 1/10 bar, e.g. 40 = 4.0 bar
     * - getWHU: the unit of the water hardness instead of its code, e.g. 0 = °dH; the codes differ per device family
     * - getIWH, getOWH: in the unit of getWHU; the NeoSoft family reports mmol/l in tenths, e.g. 15 = 1.5 mmol/l
     * - getLAR: UNIX timestamp in UTC; the LEXplus (dk 80) reports its local time as UNIX timestamp, read in the local
     *   time zone.
     * A value with a pending value (s) takes the pending value first, see the comment in the code.
     *
     * @param deviceId Device ID
     * @param status Status after replaceAttributesTagWithChildren()
     * @returns Units of this device that differ from lib/units.js, e.g. { getIWH: '°fH', getOWH: '°fH' }
     */
    convertDeviceValues(deviceId, status) {
        if (!status.dvs || !status.dvs.d) {
            return {};
        }
        // Device kinds (dk) that report the flow (getFLO) in l/min: LEX, L10-L100, i-LEX (40), LEXplus10/10S/10SL (80);
        // all other devices report l/h
        const flowPerMinuteDeviceKinds = [40, 80];
        const device = this.deviceArray.find(d => d.id === deviceId);
        const flowPerMinute = !!device && flowPerMinuteDeviceKinds.includes(device.dk);
        // Device kinds (dk) that report the last regeneration (getLAR) in local time instead of UTC: the LEXplus (80).
        // Read as UTC, its value is one hour late in winter and two hours in summer (Germany).
        const localTimeDeviceKinds = [80];
        const localTime = !!device && localTimeDeviceKinds.includes(device.dk);
        const whuUnitTable = this.getWhuUnitTable(deviceId);
        const values = [status.dvs.d].flat().flatMap(d => [d.c || []].flat());
        // A value can have a pending value s: the cloud has set it (e.g. a command), but the device has not applied it
        // yet. A battery-powered SafeFloor applies a setting only when it connects, up to 12 hours later, and the valve
        // (getAB) needs 60-120 seconds to move. The app shows s; once the device has applied it, s disappears and v holds
        // the new value. Removing s also keeps the value a plain state: with s, json2iob would store the element as a
        // channel <key> with v and s, which would keep stale values after s has disappeared.
        // Done first for all values, so that a pending getWHU also decides the unit of the hardness, and a pending value
        // is converted like the others.
        for (const value of values) {
            if (value.s !== undefined) {
                value.v = value.s;
                delete value.s;
            }
        }
        const whuValue = values.find(value => value.n === 'getWHU');
        const whuCode = whuValue ? Number(whuValue.v) : undefined;
        const hardnessUnit = whuUnitTable && (whuUnitTable.hardnessInDh ? '°dH' : whuUnitTable.units[whuCode]);
        const hardnessDivisor =
            (whuUnitTable && whuUnitTable.hardnessDivisors && whuUnitTable.hardnessDivisors[whuCode]) || 1;
        for (const value of values) {
            if (value.n === 'getFLO' && flowPerMinute && !isNaN(Number(value.v))) {
                value.v = Number(value.v) * 60;
            }
            if (value.n === 'getPRS' && !isNaN(Number(value.v))) {
                value.v = Number(value.v) / 10;
            }
            if (value.n === 'getWHU' && whuUnitTable && whuUnitTable.units[Number(value.v)]) {
                value.v = whuUnitTable.units[Number(value.v)];
            }
            if ((value.n === 'getIWH' || value.n === 'getOWH') && hardnessDivisor !== 1 && !isNaN(Number(value.v))) {
                value.v = Number(value.v) / hardnessDivisor;
            }
            // 0 means no regeneration yet. new Date(year, month, ...) reads the wall time in the local time zone of the
            // adapter, with the offset of that day, also across the change of daylight saving time. A LEXplus in another
            // time zone than the adapter is off by the difference.
            if (value.n === 'getLAR' && localTime && Number(value.v) > 0) {
                const wallTime = new Date(Number(value.v) * 1000);
                value.v =
                    new Date(
                        wallTime.getUTCFullYear(),
                        wallTime.getUTCMonth(),
                        wallTime.getUTCDate(),
                        wallTime.getUTCHours(),
                        wallTime.getUTCMinutes(),
                        wallTime.getUTCSeconds(),
                    ).getTime() / 1000;
            }
            const cyt = value.n === 'getCYT' && /^(\d+):(\d{2})$/.exec(String(value.v).trim());
            if (cyt) {
                value.v = Number(cyt[1]) + Number(cyt[2]) / 60;
            }
        }
        return hardnessUnit ? { getIWH: hardnessUnit, getOWH: hardnessUnit } : {};
    }

    /**
     * Is called when adapter shuts down - callback has to be called under any circumstances!
     *
     * @param {() => void} callback Function that must be called when the adapter is done
     */
    async onUnload(callback) {
        try {
            this.setState('info.connection', false, true);
            this.updateInterval && this.clearInterval(this.updateInterval);
            this.refreshTokenInterval && this.clearInterval(this.refreshTokenInterval);
            callback();
        } catch (e) {
            this.log.error(e);
            callback();
        }
    }

    /**
     * Is called if a subscribed state changes
     *
     * @param {string} id ID of the state
     * @param {ioBroker.State | null | undefined} state New state, null or undefined if the state was deleted
     */
    async onStateChange(id, state) {
        if (state) {
            if (!state.ack) {
                const projectId = id.split('.')[2];
                const deviceId = id.split('.')[3];
                let command = id.split('.')[5];
                if (id.split('.')[4] !== 'remote') {
                    const length = id.split('.').length;
                    command = id.split('.')[length - 1];
                    // json2iob stores a value with further attributes (e.g. the timestamp dt of getALA, or getUL on the
                    // Safe-T+) as the channel <key> with the states n, v and dt. Writing <key>.v must send set<key>, not "v".
                    if (command === 'v') {
                        command = id.split('.')[length - 2];
                    }
                }

                if (command === 'Refresh') {
                    this.updateDevices();
                    return;
                }
                // getWHU is stored as unit (see convertDeviceValues()), but the device takes the code of the unit, and the
                // codes differ per device family. Writing a unit (e.g. °fH) sends its code; a code written directly is sent
                // unchanged.
                if (command === 'getWHU') {
                    const whuUnitTable = this.getWhuUnitTable(deviceId);
                    const writtenUnit = state.val;
                    const code =
                        whuUnitTable &&
                        Object.keys(whuUnitTable.units).find(key => whuUnitTable.units[key] === writtenUnit);
                    if (code !== undefined) {
                        state = { ...state, val: Number(code) };
                    }
                }

                let value = state.val;
                if (state.val === true || state.val === false) {
                    value = state.val ? 1 : 0;
                }
                // The value is put into an XML attribute of the request, see escapeXml()
                value = this.escapeXml(value);

                command = command.replace('get', 'set');

                // Regenerate now (remote.setSIR) is a boolean button. The generic conversion above would send true as
                // setSIR 1, but setSIR 0 starts a regeneration and 1 stops it (LEX Plus); false would even start one. So false
                // sends nothing, and true sends the command of buildRegenerateCommand(), which depends on the device.
                if (id.split('.')[4] === 'remote' && command === 'setSIR') {
                    if (!state.val) {
                        return;
                    }
                    const regenerateCommand = await this.buildRegenerateCommand(projectId, deviceId);
                    command = regenerateCommand.command;
                    value = regenerateCommand.value;
                }

                let commands = `<c n="${command}" v="${value}" />`;

                // The valve takes the format the device reports in getAB: newer devices (SafeTech+, Trio, MultiController)
                // report true/false (true = closed), older ones 1/2 (1 = open, 2 = closed). The generic conversion above would
                // send true/false as 1/0.
                if (command === 'setAB' && typeof state.val === 'boolean') {
                    value = state.val ? 'true' : 'false';
                    commands = `<c n="${command}" v="${value}" />`;
                }
                // Opening the valve with an active alarm needs the alarm acknowledged first, in the same request. Opening is
                // false on newer devices and 1 on older ones; closing must not acknowledge an alarm.
                if (command === 'setAB' && (value === 'false' || String(value) === '1')) {
                    const alarmClearCmd = await this.buildAlarmClearCommand(projectId, deviceId);
                    if (alarmClearCmd) {
                        commands = alarmClearCmd + commands;
                        this.log.info('Alarm active - sending alarm clear before opening valve');
                    }
                }

                this.log.debug(`Send command: ${command} with value: ${value}`);
                await this.sendRequest(
                    `https://${this.backend.host}/WebServices/SyrControlWebServiceTest2.asmx/SetDeviceCollectionStatus`,
                    `<col><dcl dclg="${deviceId}" fref="1">${commands}</dcl></col>`,
                )
                    .then(async res => {
                        this.log.debug(JSON.stringify(res.data));

                        const convertedJson = convert.xml2json(res.data, {
                            compact: true,
                            spaces: 2,
                            nativeTypeAttributes: true,
                        });
                        this.log.debug(convertedJson);
                        const jsonParsed = JSON.parse(convertedJson);
                        if (jsonParsed.sc.msg) {
                            this.log.error(JSON.stringify(jsonParsed.sc.msg));
                            return;
                        }
                        if (this.isBrokenResponse(jsonParsed.sc)) {
                            this.log.debug(`Ignoring broken status response of device ${deviceId}`);
                            return;
                        }
                        delete jsonParsed.cs;
                        delete jsonParsed.sc.cs;
                        this.replaceAttributesTagWithChildren(jsonParsed.sc);
                        const deviceUnits = this.convertDeviceValues(deviceId, jsonParsed.sc);
                        this.json2iob.parse(`${projectId}.${deviceId}.status`, jsonParsed.sc, {
                            preferedArrayName: 'n',
                            channelName: 'Status',
                            write: true,
                            descriptions: description,
                            units: { ...units, ...deviceUnits },
                        });
                    })
                    .catch(error => {
                        this.log.error(`Failed to set command: ${command}`);
                        this.log.error(error);
                        error.response && this.log.error(JSON.stringify(error.response.data));
                    });
            }
        }
    }

    /**
     * Returns the command that starts a regeneration immediately.
     * - NeoSoft family (see dmSirDeviceKinds): dmSIR "true", the cloud does not take setSIR for them
     * - Devices that report getSIR as true/false: setSIR "true", the device takes the format it reports
     * - All others: setSIR 0
     * The cloud keeps 0 as pending value (s) while the device rinses, and the device reports 1 again when it
     * regenerates (getRG1-3); a regeneration cannot be started again during both phases.
     *
     * @param projectId Project ID
     * @param deviceId Device ID
     */
    async buildRegenerateCommand(projectId, deviceId) {
        const device = this.deviceArray.find(d => d.id === deviceId);
        const dk = device ? device.dk : 0;
        // Device kinds (dk) of the NeoSoft family (NeoSoft 2500/5000 and Lock, Sanibel Softwater, concept, Optima,
        // DITECH, TAKE, Conel Clear Pro Soft); the cloud takes dmSIR for them instead of setSIR
        const dmSirDeviceKinds = [
            1200, 1206, 1207, 1208, 1209, 1210, 1211, 1212, 1213, 1214, 1215, 1216, 1217, 1218, 1219, 1220, 1221, 1222,
        ];
        if (dmSirDeviceKinds.includes(dk)) {
            return { command: 'dmSIR', value: 'true' };
        }
        const sirState = await this.getStatusState(projectId, deviceId, 'getSIR');
        if (sirState && String(sirState.val).trim().toLowerCase() === 'false') {
            return { command: 'setSIR', value: 'true' };
        }
        return { command: 'setSIR', value: 0 };
    }

    /**
     * Returns the state of a status value of a device.
     * The values are in <c n="<key>" v="..."> below <dvs><d> of the status answer. json2iob stores a value without
     * further attributes as status.dvs.d.c.<key>, and a value with further attributes (e.g. the timestamp dt that
     * getALA and getALM always have) as the channel status.dvs.d.<key> with the state v. A value can change between
     * both when an attribute comes or goes, so both are read and the newer one is returned.
     *
     * @param projectId Project ID
     * @param deviceId Device ID
     * @param key Status key, e.g. getSIR
     */
    async getStatusState(projectId, deviceId, key) {
        const basePath = `${this.namespace}.${projectId}.${deviceId}.status.dvs.d`;
        const plainState = await this.getStateAsync(`${basePath}.c.${key}`);
        const attributeState = await this.getStateAsync(`${basePath}.${key}.v`);
        if (plainState && attributeState) {
            return plainState.ts >= attributeState.ts ? plainState : attributeState;
        }
        return plainState || attributeState;
    }

    async buildAlarmClearCommand(projectId, deviceId) {
        const device = this.deviceArray.find(d => d.id === deviceId);
        const dk = device ? device.dk : 0;

        const useAlmField = dk === 40 || dk === 80;
        const fieldName = useAlmField ? 'ALM' : 'ALA';

        const alarmState = await this.getStatusState(projectId, deviceId, `get${fieldName}`);
        if (!alarmState || !alarmState.val) {
            return null;
        }
        const alarmValue = String(alarmState.val).trim().toLowerCase();
        // Values of getALA/getALM that mean no alarm: FF after a reset, 255 is the same as a decimal number, A0x0000 on
        // the SafeFloor. xml-js turns numbers into numbers ("00" becomes 0).
        const noAlarmValues = ['', '0', '00', 'ff', 'a0x0000', '255'];
        if (noAlarmValues.includes(alarmValue)) {
            return null;
        }

        const useSetMethod = dk >= 1100;
        if (useSetMethod) {
            this.log.debug(`Device dk=${dk}, using set${fieldName} v="FF"`);
            return `<c n="set${fieldName}" v="FF" />`;
        }
        this.log.debug(`Device dk=${dk}, using clr${fieldName}`);
        return `<c n="clr${fieldName}" v="" />`;
    }
}

if (require.main !== module) {
    // Export the constructor in compact mode
    /**
     * @param [options] Options of the adapter, passed on to utils.Adapter
     */
    module.exports = options => new Syrconnectapp(options);
} else {
    // otherwise start the instance directly
    new Syrconnectapp();
}
