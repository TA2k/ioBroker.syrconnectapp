'use strict';

/*
 * Created with @iobroker/create-adapter v2.6.5
 */

// The adapter-core module gives you access to the core ioBroker functions
// you need to create an adapter
const utils = require('@iobroker/adapter-core');
const axios = require('axios').default;
const Json2iob = require('json2iob');
const crypto = require('crypto');
const Checksum = require('./lib/checksum');
const description = require('./lib/description');
const units = require('./lib/units');

const convert = require('xml-js');

class Syrconnectapp extends utils.Adapter {
  /**
   * @param [options]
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
    this.json2iob = new Json2iob(this);
    this.requestClient = axios.create({});
    this.key = Buffer.from('d805a5c409dc354b6ccf03a2c29a5825851cf31979abf526ede72570c52cf954', 'hex');
    this.iv = Buffer.from('408a42beb8a1cefad990098584ed51a5', 'hex');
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

    // Backend selection: SYR Connect and Conel CLEAR PRO share the same API (svcPath, crypto),
    // but differ in host and app name (see the respective app config).
    const backends = {
      syr: { host: 'syrconnect.de', appName: 'SYR Connect', pkg: 'de.consoft.syr.connect' },
      conel: { host: 'api.conelclearpro.de', appName: 'CLEAR PRO', pkg: 'de.consoft.gc.conel.connect' },
    };
    this.backend = backends[this.config.backend] || backends.syr;
    this.log.info(`Using backend ${this.backend.host}`);

    this.updateInterval = null;
    this.session = {};
    this.subscribeStates('*');
    this.log.info('Get projects and devices');
    await this.getProjects();
    await this.updateDevices();
    await this.getStatistics();

    this.updateInterval = setInterval(async () => {
      await this.updateDevices();
    }, this.config.interval * 60 * 1000);

    this.log.info;
    ('Statistics fetched every 6 hour');
    this.statisticInterval = this.setInterval(async () => {
      await this.getStatistics();
    }, 1000 * 60 * 60 * 6);
    //every 1 week
    this.refreshTokenInterval = setInterval(async () => {
      await this.getProjects();
    }, 1000 * 60 * 60 * 24 * 7);
  }
  async getProjects() {
    //create timestamp format YYYY-MM-DD HH:MM:SS
    const timestamp = new Date().toISOString().replace(/T/, ' ').replace(/\..+/, '');
    const payload = `<nfo v="${this.backend.appName}" version="3.7.10" osv="15.8.3" os="iOS" dn="iPhone" ts="${timestamp}" tzo="01:00:00" lng="de" reg="DE" /><usr n="${this.config.username}" v="${this.config.password}" />`;
    await this.requestClient({
      method: 'post',
      maxBodyLength: Infinity,
      url: `https://${this.backend.host}/WebServices/Api/SyrApiService.svc/REST/GetProjects`,
      headers: {
        'Content-Type': 'text/xml',
        Connection: 'keep-alive',
        Accept: '*/*',
        'User-Agent': 'SYR/400 CFNetwork/1335.0.3.4 Darwin/21.6.0',
        'Accept-Language': 'de-DE,de;q=0.9',
      },
      data: `<?xml version="1.0" encoding="utf-8"?><sc><api version="1.0">${payload}</api></sc>`,
    })
      .then(async (res) => {
        this.log.debug(JSON.stringify(res.data));
        const encryptedXml = JSON.parse(convert.xml2json(res.data, { compact: true, spaces: 2, nativeTypeAttributes: true }));

        const decrypted = this.decryptPayload(encryptedXml.sc.api._text);
        this.log.debug(decrypted);
        const convertedJson = convert.xml2json('<xml>' + decrypted + '</xml>', {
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

          this.json2iob.parse(id + '.general', project, { forceIndex: true, channelName: 'General Information' });
          await this.getDeviceList(id);
        }
      })
      .catch((error) => {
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
        'User-Agent': 'SYR/400 CFNetwork/1335.0.3.4 Darwin/21.6.0',
        'Accept-Language': 'de-DE,de;q=0.9',
      },
      data: {
        xml: payload,
      },
    })
      .then(async (res) => {
        this.log.debug(JSON.stringify(res.data));

        const convertedJson = convert.xml2json(res.data, { compact: true, spaces: 2, nativeTypeAttributes: true });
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

          this.deviceArray.push({ id: deviceAttrs.dclg, pg: projectId, dk: parseInt(deviceAttrs.dk) || 0 });
          const name = deviceAttrs.dfw;

          await this.extendObject(projectId + '.' + id, {
            type: 'device',
            common: {
              name: name,
            },
            native: {},
          });
          await this.extendObject(projectId + '.' + id + '.statistic', {
            type: 'channel',
            common: {
              name: 'Statistic of the device',
            },
            native: {},
          });
          await this.extendObject(projectId + '.' + id + '.remote', {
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
          remoteArray.forEach((remote) => {
            this.extendObject(projectId + '.' + id + '.remote.' + remote.command, {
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
          this.json2iob.parse(projectId + '.' + id + '.info', device, { forceIndex: true, channelName: 'Information' });
        }
      })
      .catch((error) => {
        this.log.error('Failed to get device list');
        this.log.error(error);
        error.response && this.log.error(JSON.stringify(error.response.data));
      });
  }
  async updateDevices() {
    for (const device of this.deviceArray) {
      this.log.debug('Update device: ' + device.id);
      let payload = `<?xml version="1.0" encoding="utf-8"?><sc><si v="App-3.7.10-de-DE-iOS-iPhone-15.8.3-${this.backend.pkg}" /><us ug="${this.session.id}" /><col><dcl dclg="${device.id}" fref="1" /></col></sc>`;
      this.checksum.resetChecksum();
      this.checksum.addXmlToChecksum(payload);
      const checksum = this.checksum.getChecksum();
      payload = payload.replace('</sc>', `<cs v="${checksum}"/></sc>`);
      await this.requestClient({
        method: 'post',
        maxBodyLength: Infinity,
        url: `https://${this.backend.host}/WebServices/SyrControlWebServiceTest2.asmx/GetDeviceCollectionStatus`,
        headers: {
          Host: this.backend.host,
          'Content-Type': 'application/x-www-form-urlencoded',
          Connection: 'keep-alive',
          Accept: '*/*',
          'User-Agent': 'SYR/400 CFNetwork/1335.0.3.4 Darwin/21.6.0',
          'Accept-Language': 'de-DE,de;q=0.9',
        },
        data: {
          xml: payload,
        },
      })
        .then(async (res) => {
          this.log.debug(JSON.stringify(res.data));
          try {
            const convertedJson = convert.xml2json(res.data, { compact: true, spaces: 2, nativeTypeAttributes: true });
            this.log.debug(convertedJson);
            const jsonParsed = JSON.parse(convertedJson);
            if (jsonParsed.sc.msg) {
              this.log.error(JSON.stringify(jsonParsed.sc.msg));
              return;
            }
            delete jsonParsed.cs;
            delete jsonParsed.sc.cs;
            this.replaceAttributesTagWithChildren(jsonParsed.sc);
            const deviceUnits = this.convertDeviceValues(device.id, jsonParsed.sc);
            this.json2iob.parse(device.pg + '.' + device.id + '.status', jsonParsed.sc, {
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
        .catch((error) => {
          this.log.error('Failed to get device list');
          this.log.error(error);
          error.response && this.log.error(JSON.stringify(error.response.data));
        });
    }
  }
  async getStatistics() {
    const baseUrl = `https://${this.backend.host}/WebServices/SyrControlWebServiceTest2.asmx/`;

    for (const device of this.deviceArray) {
      this.log.debug('Get Statistics device: ' + device.id);

      const statsConfig = this.getStatisticsConfig(device);
      if (!statsConfig) {
        this.log.debug('No statistics config for device: ' + device.id);
        continue;
      }

      for (const stat of statsConfig.payloads) {
        let payload = `<?xml version="1.0" encoding="utf-8"?><sc><si v="App-3.7.10-de-DE-iOS-iPhone-15.8.3-${this.backend.pkg}" /><us ug="${this.session.id}" /><col><dcl dclg="${device.id}">${stat.sh}</dcl></col></sc>`;
        this.checksum.resetChecksum();
        this.checksum.addXmlToChecksum(payload);
        const checksum = this.checksum.getChecksum();
        payload = payload.replace('</sc>', `<cs v="${checksum}"/></sc>`);
        await this.requestClient({
          method: 'post',
          maxBodyLength: Infinity,
          url: statsConfig.url.startsWith('http') ? statsConfig.url : baseUrl + statsConfig.url,
          headers: {
            Host: this.backend.host,
            'Content-Type': 'application/x-www-form-urlencoded',
            Connection: 'keep-alive',
            Accept: '*/*',
            'User-Agent': 'SYR/400 CFNetwork/1335.0.3.4 Darwin/21.6.0',
            'Accept-Language': 'de-DE,de;q=0.9',
          },
          data: {
            xml: payload,
          },
        })
          .then(async (res) => {
            this.log.debug(JSON.stringify(res.data));
            try {
              const convertedJson = convert.xml2json(res.data, { compact: true, spaces: 2, nativeTypeAttributes: true });
              this.log.debug(convertedJson);
              const jsonParsed = JSON.parse(convertedJson);
              if (!jsonParsed.sc) {
                this.log.debug('No statistics found for: ' + stat.name);
                return;
              }
              if (jsonParsed.sc.msg) {
                this.log.error(JSON.stringify(jsonParsed.sc.msg));
                return;
              }
              delete jsonParsed.cs;
              delete jsonParsed.sc.cs;
              this.replaceAttributesTagWithChildren(jsonParsed.sc);
              this.json2iob.parse(device.pg + '.' + device.id + '.statistic.' + stat.name, jsonParsed.sc, {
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
          .catch((error) => {
            this.log.error('Failed to get statistics for: ' + stat.name);
            this.log.error(error);
            error.response && this.log.error(JSON.stringify(error.response.data));
          });
      }
    }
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
  encryptPayload(payload) {
    const cypher = crypto.createCipheriv('aes-256-cbc', this.key, this.iv);
    return cypher.update(payload, 'utf8', 'base64');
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
    const device = this.deviceArray.find((d) => d.id === deviceId);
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
        deviceKinds: [1200, 1206, 1207, 1208, 1209, 1210, 1211, 1212, 1213, 1214, 1215, 1216, 1217, 1218, 1219, 1220, 1221, 1222],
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
    return whuUnitTables.find((table) => table.deviceKinds.includes(device.dk));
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
    const device = this.deviceArray.find((d) => d.id === deviceId);
    const flowPerMinute = !!device && flowPerMinuteDeviceKinds.includes(device.dk);
    // Device kinds (dk) that report the last regeneration (getLAR) in local time instead of UTC: the LEXplus (80).
    // Read as UTC, its value is one hour late in winter and two hours in summer (Germany).
    const localTimeDeviceKinds = [80];
    const localTime = !!device && localTimeDeviceKinds.includes(device.dk);
    const whuUnitTable = this.getWhuUnitTable(deviceId);
    const values = [].concat(status.dvs.d).flatMap((d) => [].concat(d.c || []));
    // A value can have a pending value s: the cloud has set it (e.g. a command), but the device has not applied it
    // yet. A battery-powered SafeFloor applies a setting only when it connects, up to 12 hours later, and the valve
    // (getAB) needs 60-120 seconds to move. The app shows s; once the device has applied it, s disappears and v holds
    // the new value. Without this, the state kept the old value, and
    // json2iob stored the element as a channel <key> with v and s, which kept stale values after s had disappeared.
    // Done first for all values, so that a pending getWHU also decides the unit of the hardness, and a pending value
    // is converted like the others.
    for (const value of values) {
      if (value.s !== undefined) {
        value.v = value.s;
        delete value.s;
      }
    }
    const whuValue = values.find((value) => value.n === 'getWHU');
    const whuCode = whuValue ? Number(whuValue.v) : undefined;
    const hardnessUnit = whuUnitTable && (whuUnitTable.hardnessInDh ? '°dH' : whuUnitTable.units[whuCode]);
    const hardnessDivisor = (whuUnitTable && whuUnitTable.hardnessDivisors && whuUnitTable.hardnessDivisors[whuCode]) || 1;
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
   * @param {() => void} callback
   */
  async onUnload(callback) {
    try {
      this.setState('info.connection', false, true);
      this.updateInterval && clearInterval(this.updateInterval);
      callback();
    } catch (e) {
      this.log.error(e);
      callback();
    }
  }

  /**
   * Is called if a subscribed state changes
   * @param {string} id
   * @param {ioBroker.State | null | undefined} state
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
          const code = whuUnitTable && Object.keys(whuUnitTable.units).find((key) => whuUnitTable.units[key] === state.val);
          if (code !== undefined) {
            state = { ...state, val: Number(code) };
          }
        }

        let value = state.val;
        if (state.val === true || state.val === false) {
          value = state.val ? 1 : 0;
        }

        command = command.replace('get', 'set');

        let commands = `<c n="${command}" v="${value}" />`;

        if (command === 'setAB' && String(value) === '1') {
          const alarmClearCmd = await this.buildAlarmClearCommand(projectId, deviceId);
          if (alarmClearCmd) {
            commands = alarmClearCmd + commands;
            this.log.info('Alarm active - sending alarm clear before opening valve');
          }
        }

        let payload = `<?xml version="1.0" encoding="utf-8"?><sc><si v="App-3.7.10-de-DE-iOS-iPhone-15.8.3-${this.backend.pkg}" /><us ug="${this.session.id}" /><col><dcl dclg="${deviceId}" fref="1">${commands}</dcl></col></sc>`;
        this.checksum.resetChecksum();
        this.checksum.addXmlToChecksum(payload);
        const checksum = this.checksum.getChecksum();
        payload = payload.replace('</sc>', `<cs v="${checksum}"/></sc>`);
        this.log.debug('Send command: ' + command + ' with value: ' + value);
        this.log.debug('Payload: ' + payload);
        await this.requestClient({
          method: 'post',
          maxBodyLength: Infinity,
          url: `https://${this.backend.host}/WebServices/SyrControlWebServiceTest2.asmx/SetDeviceCollectionStatus`,
          headers: {
            Host: this.backend.host,
            'Content-Type': 'application/x-www-form-urlencoded',
            Connection: 'keep-alive',
            Accept: '*/*',
            'User-Agent': 'SYR/400 CFNetwork/1335.0.3.4 Darwin/21.6.0',
            'Accept-Language': 'de-DE,de;q=0.9',
          },
          data: {
            xml: payload,
          },
        })
          .then(async (res) => {
            this.log.debug(JSON.stringify(res.data));

            const convertedJson = convert.xml2json(res.data, { compact: true, spaces: 2, nativeTypeAttributes: true });
            this.log.debug(convertedJson);
            const jsonParsed = JSON.parse(convertedJson);
            if (jsonParsed.sc.msg) {
              this.log.error(JSON.stringify(jsonParsed.sc.msg));
              return;
            }
            delete jsonParsed.cs;
            delete jsonParsed.sc.cs;
            this.replaceAttributesTagWithChildren(jsonParsed.sc);
            const deviceUnits = this.convertDeviceValues(deviceId, jsonParsed.sc);
            this.json2iob.parse(projectId + '.' + deviceId + '.status', jsonParsed.sc, {
              preferedArrayName: 'n',
              channelName: 'Status',
              write: true,
              descriptions: description,
              units: { ...units, ...deviceUnits },
            });
          })
          .catch((error) => {
            this.log.error('Failed to set command: ' + command);
            this.log.error(error);
            error.response && this.log.error(JSON.stringify(error.response.data));
          });
      }
    }
  }

  async buildAlarmClearCommand(projectId, deviceId) {
    const device = this.deviceArray.find((d) => d.id === deviceId);
    const dk = device ? device.dk : 0;

    const useAlmField = dk === 40 || dk === 80;
    const fieldName = useAlmField ? 'ALM' : 'ALA';

    const basePath = `${this.namespace}.${projectId}.${deviceId}.status.col.dcl`;
    const alarmState = await this.getStateAsync(`${basePath}.get${fieldName}`);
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
   * @param [options]
   */
  module.exports = (options) => new Syrconnectapp(options);
} else {
  // otherwise start the instance directly
  new Syrconnectapp();
}
