// jsdom 31 and its dependencies ship ESM only; this project runs as CJS.
const ESM_ONLY_PACKAGES = [
    '@exodus/bytes',
    'bcp-47',
    'bcp-47-match',
    'character-entities',
    'entities',
    'is-alphabetical',
    'is-alphanumerical',
    'is-decimal',
    'parse5',
    'parse5-parser-stream',
].map((name) => name.replace('/', '[/+]'));

export default {
    displayName: 'web-backend',
    preset: '../../jest.preset.js',
    testEnvironment: 'node',
    transformIgnorePatterns: [
        `node_modules/(?!(\\.pnpm/)?(${ESM_ONLY_PACKAGES.join('|')})[/@])`,
    ],
    transform: {
        '^.+\\.[tj]s$': [
            'ts-jest',
            { tsconfig: '<rootDir>/tsconfig.spec.json' },
        ],
    },
    moduleFileExtensions: ['ts', 'js', 'html'],
    coverageDirectory: '../../coverage/apps/web-backend',
};
