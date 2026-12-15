import base from './playwright.config';
export default {
    ...base,
    testMatch: ['**/zz-account-shots.e2e.ts'],
    reporter: [['list']],
    retries: 0,
    projects: [
        {
            name: 'chromium',
            use: {
                ...(base.projects?.[0]?.use ?? {}),
                launchOptions: { executablePath: '/opt/pw-browsers/chromium' },
            },
        },
    ],
};
