import { execFileSync } from 'node:child_process';
import {
    createShakaPlaybackEvidence,
    SHAKA_DIAGNOSTIC_VERSION,
    SHAKA_ERROR_CATEGORY,
    SHAKA_ERROR_CODE,
    SHAKA_ERROR_SEVERITY,
} from './shaka-error-classifier';
import { SHAKA_REQUEST_TYPE } from './shaka-error-contract';

interface ShakaErrorInput {
    readonly severity?: number;
    readonly category?: number;
    readonly code?: number;
    readonly message?: unknown;
    readonly data?: readonly unknown[];
    readonly [key: string]: unknown;
}

interface ExpectedShakaPlaybackEvidence {
    readonly severity: string;
    readonly category: string;
    readonly engineCode: number | string;
    readonly disposition: string;
    readonly stage: string;
    readonly failure: string;
    readonly httpStatus?: number;
}

interface InstalledShakaContract {
    readonly requestTypes: Readonly<Record<string, number>>;
    readonly version: string;
    readonly severity: Readonly<Record<string, number>>;
    readonly category: Readonly<Record<string, number>>;
    readonly code: Readonly<Record<string, number>>;
}

describe('Shaka playback evidence', () => {
    it.each([
        [1001, ['secret-url', 403, 'secret-body', {}, 0], 'manifest'],
        [1001, ['secret-url', 404, null, {}, 1], 'segment'],
        [1001, ['secret-url', 403, null, {}, 2], 'license'],
        [1002, ['secret-url', new Error('secret'), 1], 'segment'],
        [1003, ['secret-url', 0], 'manifest'],
        [1003, ['secret-url', 2], 'license'],
        [1003, ['secret-url', 5], 'unknown'],
        [1001, ['secret-url', 404, null, {}, '1'], 'unknown'],
        [1001, ['secret-url', 404, null, {}, 999], 'unknown'],
    ])(
        'reads documented network request slots for code %s',
        (code, data, stage) => {
            const evidence = createShakaPlaybackEvidence(
                { severity: 2, category: 1, code, data },
                'terminal'
            );
            expect(evidence?.stage).toBe(stage);
            expect(JSON.stringify(evidence)).not.toContain('secret');
        }
    );

    it('matches the installed public Shaka 5.3.9 error contract', () => {
        const installed = getInstalledShakaContract();
        expect(installed.requestTypes).toEqual(
            expect.objectContaining(SHAKA_REQUEST_TYPE)
        );

        expect(SHAKA_DIAGNOSTIC_VERSION).toBe(installed.version);
        expect(SHAKA_ERROR_SEVERITY).toEqual(installed.severity);
        expect(SHAKA_ERROR_CATEGORY).toEqual(installed.category);
        expect(SHAKA_ERROR_CODE).toBeDefined();

        for (const [name, value] of Object.entries(SHAKA_ERROR_CODE)) {
            expect(installed.code[name]).toBe(value);
        }
    });

    it('extracts only the documented status from a real bad-status shape', () => {
        const secret = 'shaka-direct-secret';
        const evidence = createEvidence(
            {
                severity: 1,
                category: 1,
                code: 1001,
                message: `request failed at https://user:${secret}@provider.example`,
                data: [
                    `https://provider.example/manifest.mpd?token=${secret}`,
                    503,
                    `provider response body ${secret}`,
                    { Authorization: `Bearer ${secret}` },
                    0,
                    `https://provider.example/final?token=${secret}`,
                ],
                providerPayload: { key: secret },
            },
            'terminal'
        );
        const serialized = JSON.stringify(evidence);

        expect(evidence).toEqual({
            severity: 'recoverable',
            category: 'network',
            engineCode: 1001,
            disposition: 'terminal',
            stage: 'manifest',
            failure: 'network',
            httpStatus: 503,
        });
        expect(serialized).not.toContain(secret);
        expect(serialized).not.toContain('provider.example');
        expect(serialized).not.toContain('Authorization');
        expect(serialized).not.toContain('response body');
        expect(Object.keys(evidence).sort()).toEqual(
            [
                'category',
                'disposition',
                'engineCode',
                'failure',
                'httpStatus',
                'severity',
                'stage',
            ].sort()
        );
    });

    it.each([
        { code: 6007, label: 'license request' },
        { code: 6017, label: 'server certificate request' },
    ])(
        'extracts a nested bad status from the documented $label layout',
        ({ code }) => {
            const secret = 'shaka-nested-secret';
            const evidence = createEvidence(
                {
                    severity: 2,
                    category: 6,
                    code,
                    data: [
                        {
                            severity: 1,
                            category: 1,
                            code: 1001,
                            data: [
                                `https://provider.example/license?token=${secret}`,
                                403,
                                `license response ${secret}`,
                                { Authorization: `Bearer ${secret}` },
                            ],
                        },
                        {
                            licenseRequest: secret,
                            sessionMetadata: secret,
                        },
                    ],
                },
                'terminal'
            );
            const serialized = JSON.stringify(evidence);

            expect(evidence).toEqual({
                severity: 'critical',
                category: 'drm',
                engineCode: code,
                disposition: 'terminal',
                stage: 'license',
                failure: 'drm',
                httpStatus: 403,
            });
            expect(serialized).not.toContain(secret);
            expect(serialized).not.toContain('provider.example');
            expect(serialized).not.toContain('Authorization');
        }
    );

    it.each([
        { status: 99, expected: undefined },
        { status: 100, expected: 100 },
        { status: 599, expected: 599 },
        { status: 600, expected: undefined },
        { status: 404.5, expected: undefined },
        { status: '503', expected: undefined },
    ])(
        'retains documented HTTP status $status only inside the protocol range',
        ({ status, expected }) => {
            const evidence = createEvidence(
                {
                    severity: 1,
                    category: 1,
                    code: 1001,
                    data: ['https://provider.example/manifest.mpd', status],
                },
                'terminal'
            );

            expect(evidence.httpStatus).toBe(expected);
        }
    );

    it('ignores status-like data on every undocumented layout', () => {
        const evidence = createEvidence(
            {
                severity: 2,
                category: 4,
                code: 4001,
                data: [503, 504, { status: 505 }],
            },
            'terminal'
        );

        expect(evidence.httpStatus).toBeUndefined();
    });

    it('preserves the exact public streaming startup code as unknown failure evidence', () => {
        expect(
            createEvidence({ severity: 2, category: 5, code: 5006 }, 'terminal')
        ).toEqual({
            severity: 'critical',
            category: 'streaming',
            engineCode: 5006,
            disposition: 'terminal',
            stage: 'unknown',
            failure: 'unknown',
        });
    });

    it.each([
        ['INVALID_TEXT_HEADER', 2000],
        ['INVALID_TEXT_CUE', 2001],
        ['UNABLE_TO_DETECT_ENCODING', 2003],
        ['BAD_ENCODING', 2004],
        ['INVALID_XML', 2005],
        ['INVALID_MP4_TTML', 2007],
        ['INVALID_MP4_VTT', 2008],
        ['INVALID_MP4_CEA', 2010],
    ])('preserves the exact public DASH text code %s', (_name, code) => {
        expect(
            createEvidence({ severity: 2, category: 2, code }, 'terminal')
        ).toEqual({
            severity: 'critical',
            category: 'text',
            engineCode: code,
            disposition: 'terminal',
            stage: 'unknown',
            failure: 'unknown',
        });
    });

    it('rejects public text codes from app-uninvoked explicit-track APIs', () => {
        expect(
            createEvidence({ severity: 2, category: 2, code: 2014 }, 'terminal')
        ).toEqual({
            severity: 'critical',
            category: 'text',
            engineCode: 'unknown',
            disposition: 'terminal',
            stage: 'unknown',
            failure: 'unknown',
        });
    });

    it.each([
        {
            label: 'manifest parsing',
            error: { severity: 2, category: 4, code: 4001 },
            stage: 'manifest',
            failure: 'manifest',
        },
        {
            label: 'segment index parsing',
            error: { severity: 2, category: 3, code: 3004 },
            stage: 'segment',
            failure: 'media',
        },
        {
            label: 'media source operation',
            error: { severity: 2, category: 3, code: 3014 },
            stage: 'media',
            failure: 'media',
        },
        {
            label: 'license response',
            error: { severity: 2, category: 6, code: 6008 },
            stage: 'license',
            failure: 'drm',
        },
        {
            label: 'network without proven request stage',
            error: { severity: 2, category: 1, code: 1002 },
            stage: 'unknown',
            failure: 'network',
        },
    ])(
        'maps exact $label evidence without reading messages',
        ({ error, stage, failure }) => {
            const evidence = createEvidence(
                {
                    ...error,
                    message:
                        'CORS codec manifest license segment provider guess',
                },
                'terminal'
            );

            expect(evidence.stage).toBe(stage);
            expect(evidence.failure).toBe(failure);
        }
    );

    it.each([
        {
            label: 'ambiguous restrictions',
            error: { severity: 2, category: 4, code: 4012 },
            stage: 'manifest',
        },
        {
            label: 'mismatched public pair',
            error: { severity: 2, category: 1, code: 6001 },
            stage: 'unknown',
        },
        {
            label: 'mismatched media stage pair',
            error: { severity: 2, category: 1, code: 3004 },
            stage: 'unknown',
        },
        {
            label: 'unknown provider code',
            error: { severity: 3, category: 11, code: 123456 },
            stage: 'unknown',
        },
    ])('keeps $label failure evidence unknown', ({ error, stage }) => {
        const evidence = createEvidence(error, 'terminal');

        expect(evidence.failure).toBe('unknown');
        expect(evidence.stage).toBe(stage);
    });

    it('validates severity, category, code, and explicit disposition independently', () => {
        expect(
            createEvidence(
                { severity: 99, category: 99, code: 999999 },
                'recoverable'
            )
        ).toEqual({
            severity: 'unknown',
            category: 'unknown',
            engineCode: 'unknown',
            disposition: 'recoverable',
            stage: 'unknown',
            failure: 'unknown',
        });
    });
});

function createEvidence(
    error: ShakaErrorInput | null | undefined,
    disposition: 'terminal' | 'recoverable'
): ExpectedShakaPlaybackEvidence {
    expect(createShakaPlaybackEvidence).toBeDefined();
    return createShakaPlaybackEvidence(error, disposition);
}

function getInstalledShakaContract(): InstalledShakaContract {
    const script = `
global.self = globalThis;
import('shaka-player').then((module) => {
    const shaka = module.default ?? module;
    process.stdout.write(JSON.stringify({
        version: shaka.Player.version,
        severity: shaka.util.Error.Severity,
        category: shaka.util.Error.Category,
        code: shaka.util.Error.Code,
        requestTypes: shaka.net.NetworkingEngine.RequestType,
    }));
}).catch((error) => {
    console.error(error);
    process.exit(1);
});
`;
    return JSON.parse(
        execFileSync(process.execPath, ['-e', script], {
            cwd: process.cwd(),
            encoding: 'utf8',
        })
    ) as InstalledShakaContract;
}
