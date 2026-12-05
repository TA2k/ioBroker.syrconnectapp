// ESLint config of ioBroker (@iobroker/eslint-config), which also checks the formatting with Prettier
import config from '@iobroker/eslint-config';
import globals from 'globals';

export default [
    ...config,
    {
        // Plain JavaScript checked by tsc (checkJs): the JSDoc types (@typedef, @type) are the type system
        files: ['**/*.js'],
        rules: {
            'jsdoc/check-tag-names': ['warn', { typed: false }],
            'jsdoc/reject-any-type': 'off',
        },
    },
    {
        // The tests run with mocha (describe, it)
        files: ['**/*.test.js', 'test/**/*.js'],
        languageOptions: {
            globals: globals.mocha,
        },
    },
];
