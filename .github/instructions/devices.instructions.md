---
description: Models, device profiles and generated device data
applyTo: "{lib/syrconnect/{models,modelDetection}.js,lib/syrconnect/data/*.json,lib/data/*.json,admin/jsonConfig.json}"
---

# Models and generated data

- The device knowledge comes from the Python project syr_connect: the model signatures, cloud services, codes, setting values and value tables of its library, and the device profiles, value descriptions and translations of its integration. Its script `scripts/export_iobroker_data.py` writes them into a checkout of this adapter:
  - `lib/syrconnect/data/protocol.json`: services, constants, codes, settings, value tables
  - `lib/syrconnect/data/signatures.json`: the model signatures
  - `lib/data/datapoints.json`: value descriptions and global allowlists
  - `lib/data/profiles.json`: the device profiles of the models
  - `lib/data/i18n.json`: names and state texts in all languages
  - `admin/jsonConfig.json`: the options of the app (service) and model selects
- These files are never edited by hand. A new model, code, setting value or text is added in syr_connect and exported again; then the logic that reads it is ported here if it is new. Run the export in syr_connect (see `AGENTS.md`, Commands) and commit the regenerated files here together with the code that needs them. The files are excluded from Prettier (`.prettierignore`), so an export without changes leaves them unchanged.
- The rest of `admin/jsonConfig.json` (items, labels, help texts, layout) is maintained by hand; the export only replaces the `options` of `service` and `model`.
- A model has a signature (`SyrConnectModelSignature` in `models.js`) and, if it has writable states, a profile (`profiles.json`, read by `profileOf()` in `lib/datapoints.js`). A profile allowlist of `null` keeps the global allowlist of the platform; an empty list means "no states" of that platform.
- `detectModelSignature()` first narrows the signatures by `dfm`, then by the cloud `dk`/`dkv`/`sbt`; one signature is the result, in a larger family the status checks decide (`srnPrefix`/`srnInfix`, `cnaEquals`, `verPrefix`/`verContains`). The status checks over all signatures are the fallback for the local API. An unknown device kind or role stays an unknown model: do not add catch-all signatures.
- The local API does not report the device kind. The model of a local device is the one configured in the admin UI (`config.model`); only signatures with a `basePath` (the path of their JSON API) can be configured.
- There are no generic alarm, notification or warning codes: every family numbers them differently. Their meanings come from the tables of the signature (`alarmMeaning()`, `notificationMeaning()`, `warningMeaning()`).
- The port of the logic (`values.js`, `commands.js`, `modelDetection.js`, the value functions of `lib/datapoints.js`) follows the Python library. When the Python code changes, the JavaScript changes the same way, with a test from the same fixture.
