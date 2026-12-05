![Logo](admin/syrconnectapp.png)

# ioBroker.syrconnectapp

[![NPM version](https://img.shields.io/npm/v/iobroker.syrconnectapp.svg)](https://www.npmjs.com/package/iobroker.syrconnectapp)
[![Downloads](https://img.shields.io/npm/dm/iobroker.syrconnectapp.svg)](https://www.npmjs.com/package/iobroker.syrconnectapp)
![Number of Installations](https://iobroker.live/badges/syrconnectapp-installed.svg)
![Current version in stable repository](https://iobroker.live/badges/syrconnectapp-stable.svg)

[![NPM](https://nodei.co/npm/iobroker.syrconnectapp.png?downloads=true)](https://nodei.co/npm/iobroker.syrconnectapp/)

**Tests:** ![Test and Release](https://github.com/TA2k/ioBroker.syrconnectapp/workflows/Test%20and%20Release/badge.svg)
**This adapter uses Sentry libraries to automatically report exceptions and code errors to the developers.** For more details and for information how to disable the error reporting see [Sentry-Plugin Documentation](https://github.com/ioBroker/plugin-sentry#plugin-sentry)! Sentry reporting is used starting with js-controller 3.0.

## syrconnectapp adapter for ioBroker

Adapter for the water softeners, filters and leak protection devices of SYR and its partner brands (CONEL, Sanibel, concept, DITECH, Optima, TAKE, Hansgrohe, RWC, POLYGONVATRO). It reads the values of the devices and writes their settings, either through the cloud of the app or directly over the local network.

German documentation: [docs/de/README.md](docs/de/README.md)

### Connections

| Connection | Devices | Settings |
| ------ | ------ | ------ |
| Cloud (app account) | All devices of the account, in all projects | App, username and password of the app |
| Local network (device) | One device, through its local JSON API (port 5333) | IP address or host name, model |

The cloud supports the apps SYR Connect, CONEL CLEAR PRO, Sanibel comfort CONNECT, concept CONNECT, DITECH Haustechnik, Optima CONNECT, RWC MultiSafe and POLYGONVATRO Connect. Every app has its own accounts: the app the account was created in must be selected.

The local network needs no account and answers faster. It is available for the devices with a local JSON API (SafeTech, SafeTech+, Trio, NeoSoft, All-in-One+, CONEL CLEAR PRO, Pontos Base and their partner models). The model of the device must be selected, as the local API does not report it reliably.

The update interval is at least 60 seconds for the cloud and at least 10 seconds for the local network.

### Devices

The model of every device is detected from its device kind and its values. Each model only gets the states it really has, with unit, role and translated names. Supported are, among others:

- Leak protection: SafeTech, SafeTech+, SafeTech V3/V4, Safe-T+, Trio DFR/LS, TRIO Lock, SafeFloor, Pontos Base and the partner models
- Water softeners: NeoSoft 2500/5000, NeoSoft Lock, LEX family (LEX, i-LEX, LEXplus 10/10 S/10 SL), AC 3200, AC All-in-One 3228, All-in-One+ and the partner models
- Filters and MultiController: RSA, backwash filters, Connection Module Plus, dosing pump, HygBox, hygiene modules

A device whose model is unknown gets no states; a warning in the log names its device kind. Please report this line in an issue.

### Objects

Each device is a device object named by its serial number, with these channels:

| Channel | Content |
| ------ | ------ |
| `info` | `unreach` (`true` = not reachable), `model`, `manufacturer`, `serialNumber` |
| `status` | Measured values, states and technical values (flow, pressure, volume, salt, alarm, firmware, network, counters, flags, ...) |
| `settings` | Writable settings: selects (`common.states` lists the options) and switches |
| `remote` | Buttons (regeneration, microleakage test, reset of alarm, notification and warning, firmware update) and the shut-off valve `getAB` (`true` = closed) |
| `statistic` | SafeFloor through the cloud only, fetched every 12 hours: for each series (`getCEL` temperature, `getHMD` humidity) minimum, maximum and average (`<key>_min`, `<key>_max`, `<key>_avg`) and the measurements as JSON (`<key>_measurements`, `[{"ts": <ms>, "val": <value>}, ...]`) |

Settings and remote controls are written with `ack=false`. The adapter checks the value before it is sent: an option the device does not offer, a regeneration while one is running or a reset without an active alarm is refused with a warning in the log. A written value is confirmed (`ack=true`) when the device has taken the command; switches are read again right after the write.

A failed update keeps the last values. When the connection fails for more than one hour, `info.connection` becomes `false`, `info.unreach` of every device becomes `true` and an error is logged once.

### Upgrade from version 1

Version 2 is a new adapter. The object tree is different, and the objects of version 1 are deleted at the first start. Scripts, visualizations and history settings must be adapted to the new states. The settings (app, username, password, interval) are taken over.

## Development

The device knowledge of the adapter (models and their detection, device profiles, value descriptions, alarm, notification and warning codes, values of the settings, translations) comes from the Home Assistant integration [syr_connect](https://github.com/alexhass/syr_connect), which keeps it in its library aiosyrconnect. Its script `scripts/export_iobroker_data.py` writes it into these files of the adapter:

- `lib/syrconnect/data/protocol.json`
- `lib/syrconnect/data/signatures.json`
- `lib/data/datapoints.json`
- `lib/data/profiles.json`
- `lib/data/i18n.json`
- the options of the app and model selection in `admin/jsonConfig.json`

These files are not edited by hand: a new model, code or text is added in syr_connect and exported again. The code that reads the data (`lib/syrconnect/*.js`, `lib/datapoints.js`) is a port of the Python code and is changed by hand.

To export the data:

1. Check out syr_connect next to this repository and set up its virtual environment (Python 3.14 with Home Assistant, `pip install -r requirements-dev.txt`).
2. Run `python scripts/export_iobroker_data.py ../ioBroker.syrconnectapp` in the syr_connect checkout.
3. Run `npm test`, `npm run lint` and `npm run check` in this repository and commit the changed files together with the code that needs them.

The script, its requirements and the sources of every written file are described in [scripts/export_iobroker_data.md](https://github.com/alexhass/syr_connect/blob/main/scripts/export_iobroker_data.md).

## Disclaimer

SYR, the SYR logo and the names and logos of the partner brands (CONEL, Sanibel, concept, DITECH, Optima, TAKE, Hansgrohe, RWC, POLYGONVATRO) are trademarks of their respective owners. This adapter is not affiliated with, endorsed or supported by any of them; the trademarks are only used to name the supported devices and apps.

## Changelog

<!--
    Placeholder for the next version (at the beginning of the line):
    ### **WORK IN PROGRESS**
-->
### **WORK IN PROGRESS**

- (alexhass) BREAKING: New object tree: one device object per device with the channels `info`, `status`, `settings` and `remote`; the states of version 1 are deleted
- (alexhass) BREAKING: Only the values with a known meaning become states, with unit, role and names in all languages; there are no raw `dvs.d.c` states any more, and the `remote` channel only holds the commands the model supports
- (alexhass) BREAKING: The update interval is set in seconds (at least 60 for the cloud); the interval in minutes of version 1 is converted
- (alexhass) BREAKING: Values are converted to the same unit for every device (flow in l/h, pressure in bar, water hardness in the unit of the device, salt supply in days)
- (alexhass) BREAKING: Node.js 22 or newer and admin 7.6.20 or newer are required
- (alexhass) Add the local network (JSON API of the device) as second connection
- (alexhass) After a change of the connection or the local device, the objects of the devices that are no longer reported are removed
- (alexhass) Add the apps Sanibel comfort CONNECT, concept CONNECT, DITECH Haustechnik, Optima CONNECT, RWC MultiSafe and POLYGONVATRO Connect
- (alexhass) Add the detection of more than 100 models and their device-specific values, settings, alarms, notifications and warnings
- (alexhass) Add writable settings (selects and switches), buttons, the shut-off valve and the firmware update
- (alexhass) Add the statistics of the SafeFloor (temperature and humidity: minimum, maximum, average and the measurements as JSON), fetched every 12 hours
- (alexhass) A rejected or expired session token leads to a new login; a temporary failure keeps the last values, and the polling backs off up to 15 minutes
- (alexhass) Values the device has not applied yet are shown right away, and broken status answers of the cloud are ignored
- (alexhass) The adapter names itself in the User-Agent instead of imitating the iOS app

### 1.0.5 (2026-09-16)

- Add backend selection (SYR Connect / Conel CLEAR PRO) - Conel accounts use api.conelclearpro.de
- Fix: handle rejected login gracefully instead of throwing (log server message, no TypeError)

### 1.0.4 (2026-05-17)

- Fix: Alarm acknowledge before opening valve (send clrALA/setALA together with setAB in one request)
- Auto-detect alarm clear method based on device type (getTYP >= 1100 uses set, older uses clr)
- Auto-detect correct statistics endpoint based on device type (SafeT, LexPlus, SafeTech, TrioLs, NeoSoft, MuCo, etc.)

### 1.0.3 (2025-07-12)

- fix device list for different api version

### 1.0.2 (2025-02-06)

- (TA2k) initial release

Older changes: [CHANGELOG_OLD.md](CHANGELOG_OLD.md)

## License

MIT License

Copyright (c) 2026 TA2k <tombox2020@gmail.com>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
