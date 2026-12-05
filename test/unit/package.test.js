'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { builtinModules } = require('node:module');
const { expect } = require('chai');

const LIBRARY = path.join(__dirname, '..', '..', 'lib', 'syrconnect');
/** Third-party packages the library may use */
const LIBRARY_DEPENDENCIES = ['fast-xml-parser'];

describe('library lib/syrconnect', () => {
    const files = fs.readdirSync(LIBRARY).filter(name => name.endsWith('.js'));

    for (const file of files) {
        it(`${file} requires only the library, Node.js and its dependencies`, () => {
            const source = fs.readFileSync(path.join(LIBRARY, file), 'utf8');
            for (const [, target] of source.matchAll(/require\(\s*'([^']+)'\s*\)/g)) {
                if (target.startsWith('.')) {
                    const resolved = path.resolve(LIBRARY, target);
                    expect(resolved.startsWith(LIBRARY + path.sep) || resolved === LIBRARY, target).to.be.true;
                } else {
                    const name = target.replace(/^node:/, '');
                    expect(
                        builtinModules.includes(name) || LIBRARY_DEPENDENCIES.includes(target),
                        `${file} requires ${target}`,
                    ).to.be.true;
                }
            }
        });
    }

    it('lists its dependencies in package.json', () => {
        const { dependencies } = require('../../package.json');
        for (const name of LIBRARY_DEPENDENCIES) {
            expect(dependencies).to.have.property(name);
        }
    });
});
