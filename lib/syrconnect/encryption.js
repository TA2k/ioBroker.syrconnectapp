'use strict';

/** Decryption of the login answer of the SYR Connect cloud. */

const crypto = require('node:crypto');
const { SyrConnectInvalidResponseError } = require('./errors');

/**
 * Return the raw bytes of an encrypted key or IV of a cloud service.
 *
 * Both are AES-256-CBC encrypted (PKCS7) with the secure key and vector around the base64 text of the raw bytes.
 *
 * @param {string} value - Base64 text of the encrypted value
 * @param {string} secureKey - Base64 secure key
 * @param {string} secureVector - Base64 secure vector
 * @returns {Buffer} The raw key or IV
 */
function decryptCryptValue(value, secureKey, secureVector) {
    const decipher = crypto.createDecipheriv(
        'aes-256-cbc',
        Buffer.from(secureKey, 'base64'),
        Buffer.from(secureVector, 'base64'),
    );
    const base64 = Buffer.concat([decipher.update(Buffer.from(value, 'base64')), decipher.final()]).toString('utf8');
    return Buffer.from(base64, 'base64');
}

/** Decrypt the encrypted part (<api>) of the login answer. */
class SyrEncryption {
    /**
     * The key and the IV are fixed values of the service; a static IV is a weakness of the protocol that cannot be
     * changed on the client side.
     *
     * @param {string} cryptKey - Encrypted key of the service
     * @param {string} cryptVector - Encrypted IV of the service
     * @param {string} secureKey - Base64 secure key
     * @param {string} secureVector - Base64 secure vector
     */
    constructor(cryptKey, cryptVector, secureKey, secureVector) {
        this.key = decryptCryptValue(cryptKey, secureKey, secureVector);
        this.iv = decryptCryptValue(cryptVector, secureKey, secureVector);
    }

    /**
     * Decrypt the base64 text of <api>.
     *
     * @param {string} payload - Base64 text
     * @returns {string} The decrypted XML fragment
     * @throws {SyrConnectInvalidResponseError} If the payload is empty or no whole number of AES blocks
     */
    decrypt(payload) {
        if (!payload) {
            throw new SyrConnectInvalidResponseError('Encrypted payload of the login answer is empty');
        }
        const decipher = crypto.createDecipheriv('aes-256-cbc', this.key, this.iv);
        // The cloud pads with null bytes (zero padding), not with PKCS7, so the padding is removed by hand. Null
        // bytes are not allowed in XML, and whitespace before them is no content either.
        decipher.setAutoPadding(false);
        let decrypted;
        try {
            decrypted = Buffer.concat([decipher.update(Buffer.from(payload, 'base64')), decipher.final()]);
        } catch (err) {
            throw new SyrConnectInvalidResponseError('Encrypted payload of the login answer cannot be decrypted', {
                cause: err,
            });
        }
        return decrypted.toString('utf8').replace(/\0+$/, '').trimEnd();
    }
}

module.exports = { SyrEncryption };
