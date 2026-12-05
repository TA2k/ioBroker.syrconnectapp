'use strict';

/** Package tests of `@iobroker/testing`: checks package.json and io-package.json. */

const path = require('path');
const { tests } = require('@iobroker/testing');

// Validate the package files
tests.packageFiles(path.join(__dirname, '..'));
