// ESLint config of ioBroker (@iobroker/eslint-config), which also checks the formatting with Prettier
import config from '@iobroker/eslint-config';
import globals from 'globals';

export default [
    ...config,
    {
        ignores: ['build/**', 'admin/words.js'],
    },
    {
        // The tests run with mocha (describe, it)
        files: ['**/*.test.js', 'test/**/*.js'],
        languageOptions: {
            globals: globals.mocha,
        },
    },
];
