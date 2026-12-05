'use strict';

/**
 * Detection of the device model from the cloud device kind and the status.
 *
 * @typedef {import('./models').SyrConnectModelSignature} SyrConnectModelSignature
 * @typedef {import('./models').SyrConnectStatus} SyrConnectStatus
 */

/**
 * Return the first signature that matches the status values.
 *
 * Order of the checks:
 * 1. Serial number: getSRN starts with srnPrefix + srnInfix
 * 2. Model name: getCNA equals cnaEquals
 * 3. Firmware: getVER starts with verPrefix and contains verContains
 *
 * @template {SyrConnectModelSignature} S
 * @param {SyrConnectStatus | null | undefined} status - Flattened status
 * @param {S[]} signatures - Signatures to choose from
 * @returns {S | null} The signature
 */
function matchStatusValues(status, signatures) {
    if (!status || typeof status !== 'object') {
        return null;
    }
    const cna = String(status.getCNA ?? '');
    const srn = String(status.getSRN ?? '');
    const ver = String(status.getVER ?? '');

    const bySerial = signatures.find(sig => sig.srnPrefix && srn.startsWith(`${sig.srnPrefix}${sig.srnInfix}`));
    if (bySerial) {
        return bySerial;
    }
    const byName = signatures.find(sig => sig.cnaEquals && cna === sig.cnaEquals);
    if (byName) {
        return byName;
    }
    return (
        signatures.find(
            sig =>
                (sig.verPrefix || sig.verContains) &&
                (!sig.verPrefix || ver.startsWith(sig.verPrefix)) &&
                (!sig.verContains || ver.includes(sig.verContains)),
        ) ?? null
    );
}

/**
 * Detect the signature of a device from the cloud device kind and its status.
 *
 * The cloud reports dk, dkv and sbt for every device; they select the family of signatures (a signature without sbt
 * matches every subtype). A MultiController reports its role in getDFM; a signature with dfm only matches a device
 * with that role. A family of one signature is the result; in a larger family the status decides between its
 * signatures only. Without a family (local API, unknown device kind), the status decides between all signatures.
 *
 * @template {SyrConnectModelSignature} S
 * @param {SyrConnectStatus | null | undefined} status - Flattened status
 * @param {S[]} signatures - Signatures to choose from
 * @param {{ dk?: number | null, dkv?: number | null, sbt?: number | null }} [kind] - Device kind of the cloud
 * @returns {S | null} The signature, or null if none matches
 */
function detectModelSignature(status, signatures, kind = {}) {
    // getDFM is text in the cloud status and a number in the local status
    const dfm = status && typeof status === 'object' ? String(status.getDFM) : null;
    const candidates = signatures.filter(sig => sig.dfm === null || String(sig.dfm) === dfm);
    const { dk = null, dkv = null, sbt = null } = kind;
    if (dk !== null) {
        const family = candidates.filter(
            sig => sig.dk === dk && sig.dkv === dkv && (sig.sbt === null || sig.sbt === sbt),
        );
        if (family.length === 1) {
            return family[0];
        }
        if (family.length) {
            return matchStatusValues(status, family);
        }
    }
    return matchStatusValues(status, candidates);
}

module.exports = { detectModelSignature };
