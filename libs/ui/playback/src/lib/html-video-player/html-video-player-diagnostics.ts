import type { ErrorData, ManifestParsedData } from 'hls.js';
import {
    InlinePlaybackPlayer,
    type PlaybackDiagnostic,
    type PlaybackSourceMetadata,
    classifyMpegTsPlaybackIssue,
    classifyUnsupportedHlsManifestCodecs,
    createMpegTsPlaybackEvidence,
    createPlaybackSourceMetadata,
    collectPlaybackCodecs,
    type PlaybackCodecTrack,
} from '@iptvnator/playback/util';
import {
    classifyHlsPlaybackIssue,
    createHlsPlaybackEvidence,
} from '@iptvnator/playback/util/hls-diagnostics';
import { isBrowserMediaTypeSupported } from '../web-video-support/browser-media-type-support';

/**
 * HTML5-player diagnostics glue extracted from the component: builds source
 * metadata and turns engine error payloads into emitted playback issues.
 */

export function createHtml5SourceMetadata(
    url: string,
    mimeType?: string,
    audioCodecs: readonly string[] = [],
    videoCodecs: readonly string[] = []
): PlaybackSourceMetadata {
    return createPlaybackSourceMetadata({
        url,
        mimeType,
        player: InlinePlaybackPlayer.Html5,
        audioCodecs,
        videoCodecs,
    });
}

export function emitUnsupportedHlsManifestCodecs(
    url: string,
    data: ManifestParsedData,
    emitPlaybackIssue: (issue: PlaybackDiagnostic) => void
): void {
    const metadata = createHtml5SourceMetadata(
        url,
        'application/x-mpegURL',
        data.levels
            .map((level) => level.audioCodec)
            .filter((codec): codec is string => Boolean(codec)),
        data.levels
            .map((level) => level.videoCodec)
            .filter((codec): codec is string => Boolean(codec))
    );
    const issue = classifyUnsupportedHlsManifestCodecs(
        metadata,
        isBrowserMediaTypeSupported
    );
    if (issue) {
        emitPlaybackIssue(issue);
    }
}

export function emitFatalHlsPlaybackError(
    url: string,
    data: ErrorData,
    emitPlaybackIssue: (issue: PlaybackDiagnostic) => void,
    levels: readonly PlaybackCodecTrack[] = []
): void {
    const codecs = collectPlaybackCodecs(levels);
    const issue = classifyHlsPlaybackIssue(
        createHlsPlaybackEvidence(data),
        createHtml5SourceMetadata(
            url,
            'application/x-mpegURL',
            codecs.audioCodecs,
            codecs.videoCodecs
        )
    );
    if (!issue) {
        return;
    }

    emitPlaybackIssue(issue);
}

export function emitMpegTsPlaybackError(
    url: string,
    error: { type: unknown; details: unknown; info: unknown },
    emitPlaybackIssue: (issue: PlaybackDiagnostic) => void,
    mediaInfo: unknown = {}
): void {
    const codecs = collectPlaybackCodecs([mediaInfo]);
    emitPlaybackIssue(
        classifyMpegTsPlaybackIssue(
            createMpegTsPlaybackEvidence(error.type, error.details, error.info),
            createHtml5SourceMetadata(
                url,
                'video/mp2t',
                codecs.audioCodecs,
                codecs.videoCodecs
            )
        )
    );
}
