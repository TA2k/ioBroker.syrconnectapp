'use strict';

/**
 * Request checksum of the SYR Connect cloud (<cs v="...">).
 *
 * @typedef {import('./xmlPayload').XmlElement} XmlElement
 */

/** Calculate the checksum of a cloud request. */
class SyrChecksum {
    /**
     * @param {string} baseCharacters - Alphabet of the checksum (first checksum key)
     * @param {string} key - Key that shifts the Base32 values (second checksum key)
     */
    constructor(baseCharacters, key) {
        this.baseCharacters = baseCharacters;
        // Position of each key character in baseCharacters (0 if missing)
        this.keyOffsets = [...key].map(char => Math.max(baseCharacters.indexOf(char), 0));
    }

    /**
     * Compute the contribution of one attribute value to the checksum.
     *
     * Proprietary SYR algorithm; only step 1 is a standard method:
     * 1. Base32-encode (RFC 4648) the UTF-8 bytes of the trimmed text: one 5-bit value per chunk, the last chunk
     *    zero-padded
     * 2. Shift each value by the position of a key character in baseCharacters, cycling through the key (Vigenère-like)
     * 3. Wrap values past the alphabet to 1 instead of 0 (a SYR quirk, not a modulo; the checksums depend on it)
     * 4. Sum the character codes of the resulting baseCharacters
     *
     * This is an obfuscation, not a cryptographic checksum: both keys ship with every app.
     *
     * @param {string} value - Attribute value
     * @returns {number} The contribution
     */
    computeChecksumValue(value) {
        const bytes = Buffer.from((value || '').trim(), 'utf8');
        let contribution = 0;
        for (let chunkIndex = 0; chunkIndex * 5 < bytes.length * 8; chunkIndex++) {
            // The 5 bits at this position, read from the two bytes they can span: bit >> 3 is the byte, bit & 7 the
            // bit in it; a missing second byte counts as 0 (the zero padding of the last chunk)
            const bit = chunkIndex * 5;
            const twoBytes = (bytes[bit >> 3] << 8) | (bytes[(bit >> 3) + 1] || 0);
            const chunk = (twoBytes >> (11 - (bit & 7))) & 31;
            let index = chunk + this.keyOffsets[chunkIndex % this.keyOffsets.length];
            if (index >= this.baseCharacters.length) {
                index -= this.baseCharacters.length - 1;
            }
            contribution += this.baseCharacters.charCodeAt(index) & 0xff;
        }
        return contribution;
    }

    /**
     * Compute the checksum of a request: the sum over all attribute values except n, in uppercase hexadecimal.
     *
     * @param {XmlElement} root - Root element of the request, without <cs>
     * @returns {string} The checksum
     */
    computeElementChecksum(root) {
        let sum = 0;
        /** @param {XmlElement} element - Element whose attributes are added */
        const visit = element => {
            for (const [name, value] of element.attributes) {
                if (name !== 'n') {
                    sum += this.computeChecksumValue(value);
                }
            }
            element.children.forEach(visit);
        };
        visit(root);
        return sum.toString(16).toUpperCase();
    }
}

module.exports = { SyrChecksum };
