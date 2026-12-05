'use strict';

/**
 * Library of the SYR Connect cloud and the local API of the SYR devices, independent of ioBroker.
 *
 * The protocol data (models, codes, settings) in data/*.json are generated and never edited by hand (see
 * .github/instructions/devices.instructions.md).
 */

const commands = require('./commands');
const errors = require('./errors');
const { SyrConnectJsonApi } = require('./jsonApi');
const { detectModelSignature } = require('./modelDetection');
const models = require('./models');
const numbers = require('./numbers');
const values = require('./values');
const { SyrConnectXmlApi } = require('./xmlApi');
const { isDeviceOffline } = require('./xmlParser');

module.exports = {
    ...errors,
    ...models,
    ...numbers,
    ...values,
    ...commands,
    SyrConnectXmlApi,
    SyrConnectJsonApi,
    detectModelSignature,
    isDeviceOffline,
};
