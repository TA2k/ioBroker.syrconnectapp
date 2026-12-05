'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { expect } = require('chai');

const ADMIN = path.join(__dirname, '..', '..', 'admin');
const LANGUAGES = ['de', 'en', 'es', 'fr', 'it', 'nl', 'pl', 'pt', 'ru', 'uk', 'zh-cn'];
/** Selects whose options are product names, generated with the device data */
const UNTRANSLATED_OPTIONS = ['model', 'service'];

/**
 * Collect the texts of the admin UI that need a translation.
 *
 * @param {Record<string, any>} items - Items of jsonConfig.json
 * @returns {Set<string>} The texts
 */
function requiredTexts(items) {
    /** @type {Set<string>} */
    const texts = new Set();
    for (const [name, item] of Object.entries(items)) {
        for (const key of ['label', 'help']) {
            if (typeof item[key] === 'string') {
                texts.add(item[key]);
            }
        }
        if (Array.isArray(item.options) && !UNTRANSLATED_OPTIONS.includes(name)) {
            for (const option of item.options) {
                texts.add(option.label);
            }
        }
        if (item.items) {
            requiredTexts(item.items).forEach(text => texts.add(text));
        }
    }
    return texts;
}

describe('translations of the admin UI', () => {
    const config = JSON.parse(fs.readFileSync(path.join(ADMIN, 'jsonConfig.json'), 'utf8'));
    const required = requiredTexts(config.items);

    for (const language of LANGUAGES) {
        describe(language, () => {
            const file = path.join(ADMIN, 'i18n', `${language}.json`);
            const text = fs.readFileSync(file, 'utf8');
            const translations = JSON.parse(text);

            it('translates every text of jsonConfig.json and nothing else', () => {
                expect(Object.keys(translations).sort()).to.deep.equal([...required].sort());
            });

            it('sorts the keys and translates every text', () => {
                const keys = Object.keys(translations);
                expect(keys).to.deep.equal([...keys].sort());
                for (const [key, value] of Object.entries(translations)) {
                    expect(value, key).to.be.a('string').and.not.empty;
                }
            });

            it('is formatted with 4 spaces and a final newline', () => {
                expect(text).to.equal(`${JSON.stringify(translations, null, 4)}\n`);
            });
        });
    }
});
