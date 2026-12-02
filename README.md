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

Adapter for SYR Connect App. The adapter can fetch all information/statistics and can control all configuration of the syr connect device.

Current Values:
syrconnectapp.0.project.deviceid.status

**Login:**

Enter SYR Connect App Login information

**Control**

syconnect.0.project.deviceid.remote

set to true for the commands

and

syrconnect.0.project.deviceId.status.dvs.d.c.

#### Examples:

syrconnectapp.0.XXXXX.XXXXX.status.dvs.d.c.getAB

set to 2 to close the valve

syrconnectapp.0.XXXXX.XXXXX.status.dvs.d.c.getPRF

to set the profile to absence or present

## Changelog

<!--
    Placeholder for the next version (at the beginning of the line):
    ### **WORK IN PROGRESS**
-->
### **WORK IN PROGRESS**

- (BREAKING) Node.js 22 or newer and admin 7.6.20 or newer are required
- (BREAKING) Values are converted to the same unit for every device. Existing scripts, charts and history may need an update:
  - getFLO in l/h: the LEX family (LEX, L10-L100, i-LEX, LEXplus10/10S/10SL) reported l/min, the value is now 60 times higher
  - getPRS in bar instead of 1/10 bar, the value is now 10 times lower
  - getCYT in minutes instead of mm:ss on the LEX family
  - getWHU shows the unit of the water hardness (e.g. °dH) instead of its code, and getIWH and getOWH get this unit; on the NeoSoft in mmol/l they are now 10 times lower (it reports tenths)
  - getLAR of the LEXplus is the real UTC time (it reported its local time)
- Add backends Sanibel comfort CONNECT, concept CONNECT, DITECH Haustechnik, Optima CONNECT, RWC MultiSafe and POLYGONVATRO Connect
- Use the AES key and IV of the selected backend to decrypt the login response (RWC MultiSafe and POLYGONVATRO use their own)
- Fix: log in again when the cloud rejects or expires the session token, instead of staying without data until the weekly login; a command is repeated after the new login
- Fix: log in again at the next poll if the login failed at startup
- Fix: requests time out after 30 seconds instead of blocking the adapter
- Fix: devices are no longer added twice (and polled twice) after every login
- Fix: Regenerate now sends the right command for each device (setSIR 0, setSIR true or dmSIR for the NeoSoft family); writing false no longer starts a regeneration
- Fix: the valve takes true/false on SafeTech+, Trio and MultiController, and an active alarm is acknowledged when the valve is opened (it was never found before)
- Fix: values that the device has not applied yet (s) are shown right away, without an extra channel with stale values
- Fix: broken status answers of the cloud (only getSRN, getALA, getNOT and getWRN) are ignored, so the states no longer flap
- Fix: writing a value with a timestamp (`<key>.v`) sends the set command of the key
- Fix: username, password and command values with &, <, > or quotes work
- Fix: the login sends the real UTC offset of the time zone instead of always 01:00:00
- Fix: correct units and descriptions of several status values
- The adapter names itself in the User-Agent instead of imitating the iOS app
- Simplify the checksum calculation; update dependencies and the GitHub workflows (issues of the repository checker)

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
