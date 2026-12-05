---
description: Texts of the admin UI and of the objects
applyTo: "{admin/jsonConfig.json,admin/i18n/*.json,main.js,lib/datapoints.js}"
---

# Translations

- The admin UI (`admin/jsonConfig.json`, `"i18n": true`) uses English texts as keys. Every `label` and `help` text has a translation in all 11 languages of `admin/i18n/<lang>.json` (`de`, `en`, `es`, `fr`, `it`, `nl`, `pl`, `pt`, `ru`, `uk`, `zh-cn`): no missing keys, no orphaned keys, keys sorted alphabetically, 4 spaces. `test/unit/translations.test.js` checks this.
- The labels of the select options for the app (service) and the model are product names and generated with the device data; they are not translated.
- Names and state texts of the data points come from `lib/data/i18n.json` (generated, see `devices.instructions.md`). A new text is added in syr_connect and exported. Names of channels and `info` states are written in `main.js` in English and German.
- Messages in the log are in English and are not translated.

## Wording

- Strings are software texts: they are written impersonally, in the passive, and never address the user (no "you", "Sie", "du", "vous", "usted", "tu"). `Model of the device`, `Modell des Geräts`; not `Select your model`.
- Every language uses one term per concept across all strings (app, device, update interval).
- A qualifier after a name goes in parentheses: `Cloud (app account)`, `Update interval (in seconds)`.
- English is American English in sentence case (`Update interval`).
- German joins compounds and joins a product name with a hyphen: `App-Konto`, `SYR Connect-App`, `IP-Adresse`.
- French puts a space before `:` and uses straight apostrophes (`'`).
- `pt.json` is European Portuguese (`utilizador`, `palavra-passe`, `ligação`).
