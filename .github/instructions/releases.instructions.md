---
description: Version, news, changelog and dependencies
applyTo: "{package.json,package-lock.json,io-package.json,README.md}"
---

# Releases

- Releases are made with the release script of AlCalzone (`npm run release`, `.releaseconfig.json` with the plugins iobroker, license and manual-review). It sets the version in `package.json` and `io-package.json`, moves the changelog entries from the placeholder to the new version, adds the `news` entry and creates the tag; the tag starts the deployment in `.github/workflows/test-and-release.yml`. Do not set versions or dates by hand.
- During development all changes go under `### **WORK IN PROGRESS**` in the changelog of `README.md`. Every user-facing change adds a line there in the same commit, in the format of the adapter template of `create-adapter`: `- (author) description`, with the GitHub name of the author. A change that existing installations must adapt to starts with `BREAKING:`; issues are referenced as `(fixes #12)`. The line describes the effect for the user, not the code.
- The maintainer decides which part of the version is raised: major for a breaking change (a new object tree, removed states, changed units), minor for new features, patch for fixes.
- The `news` entry of `io-package.json` and the version are written by the release script from the changelog; the repository checker warns about a version or a `news` entry that is not on npm yet (W2002, W2004). Neither is added by hand.
- The minimum versions (`engines.node` in `package.json`, `js-controller` and `admin` in `io-package.json`) are only raised when the code needs it: an API or feature that older versions do not have. A raise is a breaking change and gets a changelog line.
- Dependencies are updated by Dependabot in separate pull requests. A new dependency is only added after asking; `package.json` and `package-lock.json` are committed together.
