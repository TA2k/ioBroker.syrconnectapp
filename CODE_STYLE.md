# Code Style

Conventions for all JavaScript code in `main.js`, `lib/` and `test/`. They describe how the existing code is written; new code must read like the code around it.

## Language and Tooling

- CommonJS modules for Node.js 22 or newer (`engines` in `package.json`). Every file starts with `'use strict';` and a block comment that says what the module does.
- ESLint with the config of `@iobroker/eslint-config` (`eslint.config.mjs`) also checks the formatting with Prettier: 4 spaces, single quotes, trailing commas, line length 120. Run `npm run lint`; unformatted code is not accepted. Format with `npx prettier --write <files>`.
- `tsc` checks the JavaScript (`checkJs`, `npm run check`). The JSDoc types are the type system: every function has `@param` and `@returns` with types, a class field without an obvious type gets `/** @type {...} */`, and shared shapes are `@typedef`s. Types of other modules are referenced with `import('./module').Name`, not by importing the module for its type.
- No `any` where a real type is known; a cast is written as `/** @type {X} */ (value)`.
- Do not add dependencies without asking. The library uses `fast-xml-parser`, the adapter `@iobroker/adapter-core`; everything else comes from Node.js (`fetch`, `node:crypto`, `node:net`). HTTP requests go through `HttpClient` in `lib/syrconnect/httpClient.js`, never through a direct `fetch` call.

## Naming

- Classes of the library start with `SyrConnect` (`SyrConnectXmlApi`, `SyrConnectJsonApi`, `SyrConnectModelSignature`). The adapter class is `SyrConnectApp`.
- Module constants are `UPPER_SNAKE_CASE` (`MINIMUM_INTERVAL_SECONDS`, `BACKOFF_MAXIMUM_MS`) and end with their unit when they hold a number with a unit (`_MS`, `_SECONDS`).
- Device keys keep the protocol spelling: `getFLO`, `setAB`, `clrALA`.
- Functions and variables are `camelCase`; a function that is only used in its module is not exported.

## Formatting for Small Diffs

- Write lists, sets and objects with one entry per line and a trailing comma, so that adding or removing an entry changes one line. Prettier keeps a collection on several lines once it does not fit on one, so write maintained lists (code tables, maps of the settings) one entry per line from the start.
- Keep values that are maintained by hand as literal entries, sorted alphabetically where there is no other order.
- When refactoring, keep existing code where it is and change only what the refactoring needs.

## Comments

- Every exported function, class and method has a JSDoc comment. The first line is one sentence that says what it does.
- Comments and JSDoc are in American English (`behavior`, `synchronization`).
- A comment about a device key names the value first and the key in parentheses: `Mains voltage (getNET)`.
- List several value formats one per line: `- Safe-Tech+: "11,86" -> 11.86`.
- Comments explain why something is done, especially protocol quirks and workarounds.
- No commented-out code and no notes about the change history.
- Comments do not mention other projects (the Python integration, Home Assistant) or link to their documentation.

## Library lib/syrconnect

`lib/syrconnect/` is the protocol library. It keeps the protocol separate from ioBroker, so it can be tested alone and used by other code.

- The library requires neither `@iobroker/adapter-core` nor any module outside `lib/syrconnect/` (no `../datapoints`, no `../data`). `test/unit/package.test.js` checks this.
- What the adapter uses is exported in `lib/syrconnect/index.js`. `main.js` and `lib/datapoints.js` require the package (`require('./lib/syrconnect')`); only the tests require single modules.
- The caller passes in what it knows: the User-Agent, the language, the logger (`{ debug, info }`), the clock (`now`) and, for tests, a `fetch` function. The library never logs above debug level.
- The protocol knowledge lives in the library: URLs, checksum, encryption, client identity and services (`data/protocol.json`), the model signatures and their detection (`models.js`, `modelDetection.js`, `data/signatures.json`), value formats (`values.js`), commands (`commands.js`). The ioBroker presentation (channels, roles, names, which key becomes which state) lives in `lib/datapoints.js`.
- Cloud modules start with `xml` (`xmlApi.js`, `xmlParser.js`, `xmlPayload.js`), the local API is `jsonApi.js`, HTTP is `httpClient.js`, errors are `errors.js`.

## Errors

- The library throws the errors of `lib/syrconnect/errors.js`. `SyrConnectError` is the base class. `SyrConnectAuthError` means wrong credentials. `SyrConnectConnectionError` and its subclasses (`SyrConnectLoginFailedError`, `SyrConnectSessionExpiredError`, `SyrConnectHttpError`) mean a network or server problem. `SyrConnectInvalidResponseError` means an answer that cannot be used. `SyrConnectDeviceNotFoundError` means the device is in no device list fetched so far.
- Chain errors with `{ cause: err }`.
- The library logs a failure at debug level and throws; it never logs it as warning or error. `main.js` decides what the user sees (`logError()`, `updateFailed()`).
- `lib/datapoints.js` throws `WriteRefused` for a write the device would not take now; `main.js` logs it as warning.
- Catch only errors that real input can raise. No defensive `try`/`catch` around code that cannot fail.

## Values and XML

- Check for missing values with `=== null`, `=== undefined` or `??`, never with truthiness: device values can be `0`, `''` or `false`.
- Parse numbers with `parseFloatValue()` and `parseIntValue()` of `lib/syrconnect/numbers.js`, not with `Number()` or `parseFloat()`: they reject text with trailing garbage and return `null` instead of `NaN`.
- Parse XML only with `parseXml()` of `xmlParser.js` (fast-xml-parser, DOCTYPE and entities rejected). Build request payloads with `element()` and `serialize()` of `xmlPayload.js`, which escape the values. Never build XML by string concatenation.
- Every XML request after the login carries the checksum of `SyrChecksum`. When a payload changes, the request fixtures in `test/fixtures/xml/requests/` change too.

## Adapter

- Use the timers of the adapter (`this.setTimeout`, `this.clearTimeout`), never the global ones, and clear them in `onUnload()`.
- Write states with `setStateChangedAsync(..., true)` for values of the device; a write by the user (`ack=false`) is handled only in `onStateChange()`.
- Objects are written through `writeObject()` and `writeState()`, which compare with a cache and keep `common.custom` (history settings).
- `info.connection` reports the connection to the cloud or the device, not the state of a single device; that is `info.unreach` of the device.
