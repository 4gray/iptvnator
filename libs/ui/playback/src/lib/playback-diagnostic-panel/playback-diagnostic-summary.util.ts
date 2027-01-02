import {
    PlaybackRuntimeSupport,
    SHAKA_ERROR_CODE,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import { playbackHttpErrorKey } from './playback-http-error';

/** Read evidence only from the engine that owns this diagnostic. */
export function getDiagnosticEvidence(issue: PlaybackDiagnostic) {
    switch (issue.source) {
        case 'shaka':
            return issue.shaka;
        case 'hls':
            return issue.hls;
        case 'vhs':
            return issue.vhs;
        case 'mpegts':
            return issue.mpegTs;
        default:
            return undefined;
    }
}

/** Source DRM declarations alone never select a failure explanation. */
export function getDiagnosticSummaryKey(
    issue: PlaybackDiagnostic
): string | undefined {
    const prefix = 'PLAYBACK_DIAGNOSTICS.';
    if (
        issue.code === 'drm-or-encryption' &&
        issue.runtimeSupport ===
            PlaybackRuntimeSupport.DrmConfigurationUnsupported
    ) {
        return prefix + 'DRM_CONFIGURATION_UNSUPPORTED';
    }
    if (issue.source === 'shaka' && issue.shaka?.category === 'drm') {
        switch (issue.shaka.engineCode) {
            case SHAKA_ERROR_CODE.REQUESTED_KEY_SYSTEM_CONFIG_UNAVAILABLE:
                return prefix + 'DRM_CONFIGURATION_UNAVAILABLE';
            case SHAKA_ERROR_CODE.LICENSE_REQUEST_FAILED:
                return prefix + 'LICENSE_REQUEST_FAILED';
            case SHAKA_ERROR_CODE.LICENSE_RESPONSE_REJECTED:
                return prefix + 'LICENSE_RESPONSE_REJECTED';
            case SHAKA_ERROR_CODE.NO_LICENSE_SERVER_GIVEN:
                return prefix + 'LICENSE_SERVER_MISSING';
        }
    }
    return issue.code === 'network-error'
        ? networkSummaryKey(issue)
        : undefined;
}

function networkSummaryKey(issue: PlaybackDiagnostic): string | undefined {
    const prefix = 'PLAYBACK_DIAGNOSTICS.';
    const evidence = getDiagnosticEvidence(issue);
    const status = evidence?.httpStatus ?? issue.httpStatus;
    const stage = evidence?.stage;
    const denied = status === 401 || status === 403;
    if (stage === 'segment' && denied) {
        return prefix + 'SEGMENT_ACCESS_DENIED';
    }
    if (stage === 'license') {
        return prefix + 'LICENSE_REQUEST_FAILED';
    }
    if (
        (denied || status === 404 || status === 410) &&
        (stage === 'segment' ||
            stage === 'key' ||
            stage === 'level' ||
            stage === 'playlist')
    ) {
        return prefix + 'HTTP_RESOURCE_UNAVAILABLE';
    }
    return playbackHttpErrorKey(status);
}
