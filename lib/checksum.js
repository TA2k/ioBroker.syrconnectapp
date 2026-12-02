const xmljs = require('xml-js');

/**
 * Checksum calculation class for generating a unique hash from input strings.
 * Now includes XML parsing using xml-js.
 */
class Checksum {
    /**
     * Initializes the checksum calculator.
     *
     * @param {string} baseCharacters - A string representing the character set used for encoding.
     * @param {string} key - A keyword used in the encoding process.
     */
    constructor(baseCharacters, key) {
        this.baseCharacters = baseCharacters;
        this.key = key;
        this.checksumValue = 0;
    }

    /**
     * Computes a checksum-compatible numeric value from the input string.
     * The checksum of a request (<cs v="...">) is the sum of these values over all attribute values except n,
     * in hexadecimal. Proprietary SYR algorithm; only step 1 is a standard method:
     * 1. Split the UTF-8 bytes into 5-bit chunks, the last one zero-padded (standard Base32, RFC 4648)
     * 2. Shift each chunk by the position of a key character in baseCharacters, cycling through the key
     *    (Vigenère-like)
     * 3. Wrap values past baseCharacters to 1 instead of 0 (a SYR quirk, not a modulo; the checksums depend on it)
     * 4. Sum the character codes of the resulting baseCharacters
     * This is an obfuscation, not a cryptographic checksum: both keys ship with every app, and a sum does not depend
     * on the order of its parts.
     *
     * @param {string} value - The input string to process.
     * @returns {number} - Computed numeric checksum contribution.
     */
    computeChecksumValue(value) {
        const bytes = Buffer.from((value || '').trim(), 'utf8');
        let contribution = 0;
        for (let chunkIndex = 0; chunkIndex * 5 < bytes.length * 8; chunkIndex++) {
            // The 5 bits at this position, read from the two bytes they can span: bit >> 3 is the byte, bit & 7 the bit
            // in it; a missing second byte counts as 0 (the zero padding of the last chunk)
            const bit = chunkIndex * 5;
            const twoBytes = (bytes[bit >> 3] << 8) | (bytes[(bit >> 3) + 1] || 0);
            const chunk = (twoBytes >> (11 - (bit & 7))) & 31;

            let index = chunk + Math.max(this.baseCharacters.indexOf(this.key.charAt(chunkIndex % this.key.length)), 0);
            if (index >= this.baseCharacters.length) {
                index -= this.baseCharacters.length - 1;
            }
            contribution += this.baseCharacters.charCodeAt(index) & 0xff;
        }
        return contribution;
    }

    /**
     * Adds a string's computed value to the checksum total.
     *
     * @param {string} input - The input string to process.
     */
    addToChecksum(input) {
        this.checksumValue += this.computeChecksumValue(input);
    }

    /**
     * Parses an XML string, extracts all attribute values, and adds them to the checksum.
     *
     * @param {string} xmlString - The XML string to process.
     */
    addXmlToChecksum(xmlString) {
        try {
            const json = xmljs.xml2js(xmlString, { compact: true, ignoreDeclaration: true });
            const values = [];

            function extractValues(obj) {
                for (const key in obj) {
                    if (typeof obj[key] === 'object') {
                        extractValues(obj[key]); // Recursively extract values
                    } else {
                        if (key !== 'n') {
                            values.push(obj[key]); // Add attribute values
                        }
                    }
                }
            }

            extractValues(json);

            // Add each extracted value to the checksum calculation
            values.forEach(value => this.addToChecksum(value));
        } catch (error) {
            console.error('Error parsing XML:', error);
        }
    }

    /**
     * Resets the checksum to zero.
     */
    resetChecksum() {
        this.checksumValue = 0;
    }

    /**
     * Returns the computed checksum as a hexadecimal string.
     *
     * @returns {string} - Checksum value in uppercase hexadecimal.
     */
    getChecksum() {
        return this.checksumValue.toString(16).toUpperCase();
    }

    /**
     * Manually sets the checksum value from a hex string.
     *
     * @param {string} hexString - Hexadecimal string representation of the checksum.
     */
    setChecksum(hexString) {
        this.checksumValue = parseInt(hexString, 16);
    }
}

module.exports = Checksum;
