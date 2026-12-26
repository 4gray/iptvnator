export default {
    displayName: 'shared-epg-store',
    preset: '../../../jest.preset.js',
    testEnvironment: 'node',
    transform: {
        '^.+\\.[tj]s$': [
            'ts-jest',
            { tsconfig: '<rootDir>/tsconfig.spec.json' },
        ],
    },
    moduleFileExtensions: ['ts', 'js'],
    coverageDirectory: '../../../coverage/libs/shared/epg-store',
};
