---
description: Markdown conventions (markdownlint) for README and docs files
applyTo: "**/*.md"
---

# Markdown conventions

- Lint rules are defined in `.markdownlint.json`: markdownlint defaults, except MD013 (line length) and MD041 (the README starts with the logo, as in the adapter template of `create-adapter`). Check every changed file with `npx markdownlint-cli <files>` and fix the problems before finishing.
- Tables use the compact style with a spaced separator row: `| ------ | ------ |`.
- URLs are never bare: use `<https://example.com/>` or `[text](https://example.com/)`.
- `README.md` (English) and `docs/de/README.md` (German) describe the same; a change of one is made in the other in the same commit. Names of settings and states are the texts the user sees in the admin UI (`admin/i18n/<lang>.json`) and in the object tree.
- The changelog is only in `README.md`, see `releases.instructions.md`. Older entries are in `CHANGELOG_OLD.md`.
- English uses American English. German follows the wording rules of `translations.instructions.md` (impersonal, passive; a product name in a compound is joined with a hyphen: `SYR Connect-App`, `ioBroker-Adapter`).
- Sentences end with a period, also in lists. Lists of fragments without a verb (device lists, overviews) have no periods.
