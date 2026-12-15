import base from './playwright.config';
export default {
    ...base,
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
