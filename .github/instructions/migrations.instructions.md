---
description: Settings and objects of earlier versions
applyTo: "{main.js,io-package.json,admin/jsonConfig.json}"
---

# Migrations

- A migration is needed when stored data no longer fits the code: a setting in `native` that is renamed, removed or changes its unit, or an object id that changes. Without it, existing installations lose their settings, their history or their scripts.
- New settings get a default in `native` of `io-package.json`. On an upgrade js-controller adds missing settings with their default but keeps the existing values and the settings that are no longer in `io-package.json`. A migration must therefore recognize old settings by a key or value of the old version, not by a missing new key.
- Settings are converted at the start of `onReady()`, before anything else reads `this.config`. The conversion writes the instance object (`system.adapter.<namespace>`), which restarts the adapter, and logs what it converted at info level. It runs once: it removes the key it recognizes the old version by. See `migrateVersion1Config()` (version 1: `backend` -> `connectionType` and `service`, interval in minutes -> seconds).
- Encrypted settings (`encryptedNative`, the password) are copied as they are stored; never decrypt and re-encrypt them in a migration.
- Objects of an earlier version that do not fit the object tree are deleted by `loadExistingDevices()`. An id change of states that should keep their history needs its own migration that renames the objects instead of deleting them.
- Every migration has a test: `test/integration.js` starts the adapter with the old settings and checks the converted instance object.
- A migration is never removed while users may still upgrade from that version; the old settings must be documented in the changelog of the version that converts them.
