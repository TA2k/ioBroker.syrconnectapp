---
description: Running and writing tests
applyTo: "test/**"
---

# Tests

- Unit tests are `test/unit/*.test.js` (mocha, chai with `should`, `chai-as-promised` and `sinon-chai`, set up by `test/mocha.setup.js`). Run them with `npm run test:js`. Shared helpers are in `test/unit/helpers.js`: fixtures (`readXml`, `readJson`, `fixtureNames`), an element tree of an XML text (`toElementTree`), a fake fetch (`fakeFetch`, `httpError`, `networkError`, `timeoutError`) and the encryption of a login answer (`encrypt`, `encryptionOf`).
- One test file per library module (`xmlParser.test.js` for `xmlParser.js`); `datapoints.test.js` covers `lib/datapoints.js`.
- `main.test.js` covers the adapter `main.js`. It loads `main.js` with a fake `@iobroker/adapter-core` (objects, states and timers in memory). The local device is the real JSON client with a stubbed `globalThis.fetch`; the cloud is a stub of `SyrConnectXmlApi`. The time of the one-hour rules is moved with `sinon.useFakeTimers({ toFake: ['Date'] })`.
- Every behavior change comes with a test. Bug fixes get a test that fails without the fix.
- The APIs are tested with a fake fetch (`fetch` option), never against the cloud or a real device. `httpClient.test.js` also runs the `fetch` of Node.js against a local test server (redirect, timeout, refused connection); a refused connection needs a free port, as fetch refuses the ports of other protocols (1, 9, ...) by itself.
- Fixtures in `test/fixtures/xml/` and `test/fixtures/json/` are anonymized copies of real answers, the same as in syr_connect. New fixtures come from there, with the same anonymization (serial numbers `123456789` or `<prefix>AAA12345`, MAC addresses `XX:XX:XX`, IP addresses `192.168.178.20`, user `user@example.com`/`secret`, project `My+Project`, device names `Example+<kind>`). Measured values, settings, firmware versions and model keys stay unchanged. Keep the XML checksums valid: `checksum.test.js` checks every fixture.
- `datapoints.test.js` builds the states of every fixture and checks the common rules (unique ids in known channels, roles, types, names, write functions, labeled values). A new fixture is covered by these checks without a new test; add specific tests for the behavior of its model.
- Do not tie generic tests to the order of the real signatures; take a signature by name or detect it from a fixture.
- `test/integration.js` starts the adapter in a js-controller (`@iobroker/testing`). The suite `Local device` runs a fake device on `127.0.0.1:5333` that answers with a JSON fixture and checks objects, states and a write. There are no demo credentials of the cloud; cloud behavior is tested in the unit tests.
- The integration tests reuse `/tmp/test-iobroker.syrconnectapp`. Delete it when a run shows objects or settings of another version.
- `test/package.js` checks `package.json` and `io-package.json` (repository checker rules of `@iobroker/testing`).
- All tests pass on Linux, Windows and macOS: use `path.join`, no shell commands and no fixed ports other than the one of the device API.
