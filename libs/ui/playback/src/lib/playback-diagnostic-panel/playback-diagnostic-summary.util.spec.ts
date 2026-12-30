import { ErrorDetails, ErrorTypes } from 'hls.js';
import {
    classifyHlsPlaybackIssue,
    createHlsPlaybackEvidence,
} from '@iptvnator/playback/util/hls-diagnostics';
import {
    createUnsupportedDrmDiagnostic,
    createPlaybackSourceMetadata,
    classifyShakaPlaybackIssue,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import { getDiagnosticDescriptionKey } from './playback-diagnostic-view.util';
import { playbackHttpErrorKey } from './playback-http-error';

const metadata = createPlaybackSourceMetadata({
    url: 'https://private.test/live.mpd',
});
function shaka(code: number, category = 6): PlaybackDiagnostic {
    const result = classifyShakaPlaybackIssue(
        { code, category, severity: 2 },
        metadata,
        'terminal'
    );
    if (!result) throw new Error('Expected terminal diagnostic');
    return result;
}
const description = (issue: PlaybackDiagnostic) =>
    getDiagnosticDescriptionKey(issue, false, false);

describe('evidence-backed diagnostic summaries', () => {
    it.each([
        [401, 'DENIED'],
        [403, 'DENIED'],
        [404, 'NOT_FOUND'],
        [410, 'NOT_FOUND'],
        [429, 'RATE_LIMIT'],
        [451, 'REJECTED'],
        [503, 'SERVER'],
        [511, 'NETWORK_AUTH'],
    ])('explains HTTP %s without relying on the reason phrase', (code, key) => {
        expect(playbackHttpErrorKey(Number(code))).toBe(
            `PLAYBACK_DIAGNOSTICS.HTTP_${key}`
        );
    });
    it.each([undefined, 0, 200, 302, 403.5, 600])(
        'ignores non-error status %s',
        (status) => {
            expect(playbackHttpErrorKey(status)).toBeUndefined();
        }
    );
    it.each([
        [ErrorDetails.FRAG_LOAD_ERROR, 404, 'RESOURCE_UNAVAILABLE'],
        [ErrorDetails.KEY_LOAD_ERROR, 410, 'RESOURCE_UNAVAILABLE'],
        [ErrorDetails.LEVEL_LOAD_ERROR, 403, 'RESOURCE_UNAVAILABLE'],
        [ErrorDetails.MANIFEST_LOAD_ERROR, 404, 'NOT_FOUND'],
    ] as const)(
        'identifies the failed HLS request for %s',
        (details, code, key) => {
            const evidence = createHlsPlaybackEvidence({
                type: ErrorTypes.NETWORK_ERROR,
                details,
                error: new Error('Request failed'),
                fatal: true,
                response: { url: 'https://media.example/item', code },
            });
            const issue = classifyHlsPlaybackIssue(evidence, metadata);
            if (!issue) throw new Error('Expected terminal diagnostic');
            expect(description(issue)).toBe(`PLAYBACK_DIAGNOSTICS.HTTP_${key}`);
            expect(issue.httpStatus).toBe(code);
        }
    );
    it('explains an explicitly unsupported app DRM configuration', () => {
        expect(
            description(
                createUnsupportedDrmDiagnostic('com.widevine.alpha', metadata)
            )
        ).toBe('PLAYBACK_DIAGNOSTICS.DRM_CONFIGURATION_UNSUPPORTED');
    });
    it.each([
        [6001, 'DRM_CONFIGURATION_UNAVAILABLE'],
        [6007, 'LICENSE_REQUEST_FAILED'],
        [6008, 'LICENSE_RESPONSE_REJECTED'],
        [6012, 'LICENSE_SERVER_MISSING'],
    ])('explains Shaka DRM code %s', (code, key) => {
        expect(description(shaka(code))).toBe(`PLAYBACK_DIAGNOSTICS.${key}`);
    });
    it('does not infer unsupported DRM from the manifest or arbitrary message', () => {
        expect(
            description({
                ...shaka(6002),
                drmSystems: ['widevine'],
                details: 'Unsupported DRM license configuration',
            })
        ).toBe('PLAYBACK_DIAGNOSTICS.DRM_OR_ENCRYPTION.DESCRIPTION');
    });
    it('distinguishes denial of a segment from a general HTTP refusal', () => {
        const result = classifyShakaPlaybackIssue(
            {
                code: 1001,
                category: 1,
                severity: 2,
                data: ['secret', 403, 'body', {}, 1],
            },
            metadata,
            'terminal'
        );
        if (!result) throw new Error('Expected terminal diagnostic');
        expect(description(result)).toBe(
            'PLAYBACK_DIAGNOSTICS.SEGMENT_ACCESS_DENIED'
        );
        expect(description({ ...result, shaka: undefined })).toBe(
            'PLAYBACK_DIAGNOSTICS.HTTP_DENIED'
        );
    });
});
