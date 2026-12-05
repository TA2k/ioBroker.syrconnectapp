# ioBroker.syrconnectapp – Instructions for AI Agents

ioBroker adapter for SYR water treatment and leak protection devices and their partner brands. It talks to the SYR Connect cloud (XML API) or to one device in the local network (JSON API) through the library in `lib/syrconnect/`, which must not depend on ioBroker. The adapter (`main.js`) polls the devices, and `lib/datapoints.js` turns the status of a device into ioBroker states. The tests live in `test/unit/` (mocha), `test/package.js` and `test/integration.js` (`@iobroker/testing`), the recorded device answers in `test/fixtures/`.

The device knowledge (models, profiles, value descriptions, codes, translations) comes from the Python project syr_connect and is exported by its script `scripts/export_iobroker_data.py` into `lib/syrconnect/data/*.json`, `lib/data/*.json` and the select options of `admin/jsonConfig.json`. Those files are generated: they are never edited by hand.

## Rules to Read First

All of these files apply. Read the matching ones before changing code.

| File | Applies to |
| ------ | ------ |
| `CODE_STYLE.md` | All JavaScript code |
| `.github/copilot-instructions.md` | ioBroker adapter rules (links the repository checker, the adapter template and the developer documentation) |
| `.github/instructions/datapoints.instructions.md` | `lib/datapoints.js`, objects and states in `main.js` |
| `.github/instructions/devices.instructions.md` | Models, profiles, generated data |
| `.github/instructions/logging.instructions.md` | Logging and masking |
| `.github/instructions/markdown.instructions.md` | All Markdown files |
| `.github/instructions/migrations.instructions.md` | Settings and objects of earlier versions |
| `.github/instructions/releases.instructions.md` | Version, `news`, changelog, dependencies in `io-package.json` and `package.json` |
| `.github/instructions/tests.instructions.md` | `test/` |
| `.github/instructions/translations.instructions.md` | `admin/jsonConfig.json`, `admin/i18n/*.json`, names of objects |

## Commands

- Install: `npm ci` (`npm install` only when a dependency is added or updated; commit `package.json` and `package-lock.json` together).
- Unit tests: `npm run test:js`. Package tests: `npm run test:package`. Both: `npm test`.
- Integration tests: `npm run test:integration`. They start a js-controller in `/tmp/test-iobroker.syrconnectapp`; delete that directory when an earlier run left objects of another version.
- Lint and format check: `npm run lint` (ESLint with Prettier, the config of `@iobroker/eslint-config`). Format: `npx prettier --write <files>`.
- Types: `npm run check` (`tsc` over the JavaScript with `checkJs`; the JSDoc types are the type system).
- Markdown: `npx markdownlint-cli README.md docs/de/README.md` with `.markdownlint.json`.
- Regenerate the device data: in a checkout of syr_connect, with its virtualenv (Python 3.14 with Home Assistant), run `python scripts/export_iobroker_data.py <path of this checkout>`; then run the tests here and commit the written files.

All of `npm test`, `npm run lint` and `npm run check` must pass before a commit; CI runs them on Linux, Windows and macOS with Node.js 22, 24 and 26.

## Deliberate Decisions

These behaviors are intended. Do not change them and do not report them as findings in reviews.

- **Temporary errors keep old values.** Timeouts, HTTP errors, maintenance pages, broken answers and failed polls are only logged (warning once, then debug while the same error repeats). States keep their values; `info.connection` stays `true`. An incomplete status answer (`null` from the library) keeps the states as well.
- **Long failures are shown.** When the whole update fails for more than one hour, `info.connection` becomes `false`, `info.unreach` of every device becomes `true` and one error is logged; the error names the network and DNS only for a network error (`isNetworkError`). A single device that fails for an hour gets `info.unreach = true`. Polling never stops: while the whole update fails, the interval doubles after every failure up to 15 minutes, and the first successful update restores the configured interval.
- **Wrong credentials stop polling.** A `SyrConnectAuthError` stops the polling until the configuration is changed: every further login would send the wrong password again.
- **Minimum intervals.** The cloud is polled at most every 60 seconds, the local device at most every 10 seconds. A smaller configured value is raised with a warning.
- **Unknown models get no states.** A device whose model is not detected gets its device object and `info` states and a warning naming its device kind, but no raw states. There is no raw dump of the answer (as in version 1) and no fallback model.
- **Only known keys become states.** A key without a description in `lib/data/datapoints.json` and outside the allowlists of the model never becomes a state, even if the device reports it.
- **`isBrokenResponse()` stays broad.** The parser (`lib/syrconnect/xmlParser.js`) drops every status answer of an online device that only carries getSRN, getALA, getNOT and getWRN. Offline devices (`dst` 0 or 1) are exempt.
- **Writes are acknowledged optimistically.** After a command was sent, the written value is set with `ack=true`; the cloud sends no confirmation. Only switches (`switch.enable`) trigger a poll 2 seconds later, so a switch that the device did not take flips back. A refused or failed write restores the value of the device.
- **Writes are checked before they are sent.** `WriteRefused` (an option the select does not offer, a regeneration while one runs, a reset without an active code, a filling the device refuses) is logged as warning and sends nothing.
- **No redirects, limited answers.** The library uses the `fetch` of Node.js with `redirect: 'manual'`: a redirect is an HTTP error and is never followed, because the requests carry the password or the session token. Answers are read with a size limit (`readLimited()`, `protocol.responseSizeMaximum`) and every request has a timeout. Do not follow redirects and do not read a body without the limit.
- **Client fingerprint.** The iOS and app version values of the XML payload in `lib/syrconnect/data/protocol.json` come from a real capture of the SYR app. Do not "correct" them. The HTTP User-Agent names the adapter (`ioBroker.syrconnectapp/<version>`) and does not imitate the app.
- **Objects of version 1 are deleted.** `loadExistingDevices()` deletes every object that is not under a device object with `native.serialNumber` and a known channel. The settings of version 1 are converted, see `migrations.instructions.md`.
- **Debug logs are not masked**, except passwords and session tokens. See `.github/instructions/logging.instructions.md`.
