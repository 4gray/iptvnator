import {
    EmbeddedMpvFrameSource,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { joinMpvHeaderFields } from '../util/mpv-string-list.util';
import type { NativeEmbeddedMpvSessionSnapshot } from './embedded-mpv-native.service';
import { createLogger } from '@iptvnator/shared/logging';
import { getPlaybackMediaExtensionFromUrl } from '@iptvnator/shared/m3u-utils';

const logger = createLogger('embedded-mpv-fc');

/**
 * Wire protocol for the `iptvnator_mpv_helper` frame-copy process:
 * tab-separated commands over stdin, JSON events over stdout.
 *
 * Kept separate from the adapter so the encoding rules and the event contract
 * can be read (and tested) without the process-lifecycle machinery around them.
 */

/**
 * Percent-escape the protocol's structural characters so a title or URL can
 * never inject an extra field or line into a command.
 */
export function encodeProtocolValue(value: string): string {
    return value
        .replace(/%/g, '%25')
        .replace(/\t/g, '%09')
        .replace(/\n/g, '%0A')
        .replace(/\r/g, '%0D');
}

/**
 * The first line the adapter writes to a helper started with
 * `--mpv-options-stdin`: the session's libmpv options in application order.
 * They travel over stdin rather than argv so a credential-bearing option is
 * never visible to `ps`; zero-padded keys keep the order through the
 * helper's unordered field map.
 */
export function buildMpvOptionsPreamble(options: readonly string[]): string {
    return [
        'mpv-options',
        ...options.map(
            (option, index) =>
                `o${String(index).padStart(3, '0')}=${encodeProtocolValue(option)}`
        ),
    ].join('\t');
}

export function createInitialSnapshot(): NativeEmbeddedMpvSessionSnapshot {
    return {
        status: 'loading',
        positionSeconds: 0,
        durationSeconds: null,
        volume: 1,
        streamUrl: '',
        audioTracks: [],
        selectedAudioTrackId: null,
        subtitleTracks: [],
        selectedSubtitleTrackId: null,
        chapters: [],
        playbackSpeed: 1,
        aspectOverride: 'no',
        recording: { active: false },
    };
}

/**
 * FFmpeg treats a live MPEG-TS response without Content-Length as a streamed
 * resource, and IPTV providers routinely close such responses early. Without
 * `reconnect_streamed` the HTTP layer gives up at that point and MPV reports
 * the stream as ended, forcing the app to reload the whole channel. The same
 * options must never reach HLS: there a playlist/segment boundary is a normal
 * end of response and reconnecting replays stale data (#1682).
 */
const LIVE_MPEG_TS_LOAD_OPTIONS = [
    'stream-lavf-o=reconnect=1,reconnect_streamed=1,reconnect_delay_max=1',
    // A reconnect restarts the provider's live buffer from its beginning.
    // Keeping the live cache short stops MPV replaying the last seconds and
    // bounds the post-reconnect position rewind to the cache window (the
    // observed 1 s rewind is shortened to <= 0.5 s).
    'cache-secs=0.5',
    'demuxer-max-back-bytes=0',
];

/**
 * When HLS resets PTS and changes sample rate together, reopening the audio
 * output can leave mpv waiting for it to drain forever (#1468). Reuse it and
 * buffer enough audio to notice the reset before decoding the next keyframe.
 * Leave explicit gapless settings and encoded audio passthrough alone.
 */
export function liveHlsAudioOptions(
    platform: NodeJS.Platform,
    extraOptions: readonly string[] = []
): readonly string[] {
    if (
        platform !== 'linux' ||
        extraOptions.some((option) =>
            /^(gapless-audio|audio-spdif)=/.test(option)
        )
    ) {
        return [];
    }
    const options = ['gapless-audio=yes'];
    if (!extraOptions.some((option) => option.startsWith('audio-buffer='))) {
        options.push('audio-buffer=0.5');
    }
    return options;
}

/** Build the `load` command line for a resolved playback target. */
export function buildLoadPlaybackCommand(
    playback: ResolvedPortalPlayback,
    liveHlsOptions: readonly string[] = []
): string {
    const fields: string[] = [`url=${encodeProtocolValue(playback.streamUrl)}`];
    if (playback.title) {
        fields.push(
            `opt.force-media-title=${encodeProtocolValue(playback.title)}`
        );
    }
    if (playback.userAgent) {
        fields.push(
            `opt.user-agent=${encodeProtocolValue(playback.userAgent)}`
        );
    }
    if (playback.referer) {
        fields.push(`opt.referrer=${encodeProtocolValue(playback.referer)}`);
    }
    if (
        typeof playback.startTime === 'number' &&
        Number.isFinite(playback.startTime) &&
        playback.startTime >= 0
    ) {
        fields.push(`opt.start=${playback.startTime}`);
    }
    if (playback.headers && Object.keys(playback.headers).length > 0) {
        // The helper %len%-quotes the value at the loadfile-options level, but
        // mpv still parses it as a comma-separated stringlist afterwards, so
        // commas inside header values must be mpv-escaped here.
        const headerFields = joinMpvHeaderFields(
            Object.entries(playback.headers).map(
                ([key, value]) => `${key}: ${value}`
            )
        );
        fields.push(
            `opt.http-header-fields=${encodeProtocolValue(headerFields)}`
        );
    }
    // Explicit query metadata such as extension=m3u8 wins over a .ts path.
    const extension =
        playback.isLive === true
            ? getPlaybackMediaExtensionFromUrl(playback.streamUrl)
            : '';
    if (extension === 'ts') {
        fields.push(
            ...LIVE_MPEG_TS_LOAD_OPTIONS.map((option) => `opt.${option}`)
        );
    } else if (extension === 'm3u8' || extension === 'm3u') {
        fields.push(...liveHlsOptions.map((option) => `opt.${option}`));
    }
    return `load\t${fields.join('\t')}`;
}

/** The mutable per-session state a helper event can act on. */
export interface HelperEventTarget {
    readonly id: string;
    snapshot: NativeEmbeddedMpvSessionSnapshot;
    frameSource: EmbeddedMpvFrameSource | null;
    /** The helper's last `color-space` event; unset means sRGB. */
    colorSpace?: EmbeddedMpvFrameSource['colorSpace'];
}

export interface HelperEventHandlers {
    resolveReaderPath: () => string;
    onFrameSourceChanged: (
        sessionId: string,
        source: EmbeddedMpvFrameSource
    ) => void;
}

/**
 * The helper switched its output gamut for the current source. Frames and
 * canvas tag must agree, so the frame source is announced again.
 */
function applyColorSpace(
    session: HelperEventTarget,
    colorSpace: EmbeddedMpvFrameSource['colorSpace'],
    handlers: HelperEventHandlers
): void {
    session.colorSpace = colorSpace;
    if (!session.frameSource) return;
    const { colorSpace: _previous, ...rest } = session.frameSource;
    const source: EmbeddedMpvFrameSource = {
        ...rest,
        ...(colorSpace ? { colorSpace } : {}),
    };
    session.frameSource = source;
    handlers.onFrameSourceChanged(session.id, source);
}

/** Apply one decoded helper stdout event to the session. */
export function applyHelperEvent(
    session: HelperEventTarget,
    event: Record<string, unknown>,
    handlers: HelperEventHandlers
): void {
    switch (event.event) {
        case 'snapshot': {
            const { event: _ignored, ...snapshot } = event;
            session.snapshot = {
                ...session.snapshot,
                ...(snapshot as Partial<NativeEmbeddedMpvSessionSnapshot>),
            } as NativeEmbeddedMpvSessionSnapshot;
            break;
        }
        case 'shm': {
            const source: EmbeddedMpvFrameSource = {
                shmName: String(event.name ?? ''),
                width: Number(event.width ?? 0),
                height: Number(event.height ?? 0),
                generation: Number(event.generation ?? 0),
                readerPath: handlers.resolveReaderPath(),
                ...(session.colorSpace
                    ? { colorSpace: session.colorSpace }
                    : {}),
            };
            session.frameSource = source;
            handlers.onFrameSourceChanged(session.id, source);
            break;
        }
        case 'color-space':
            applyColorSpace(
                session,
                event.value === 'display-p3' ? 'display-p3' : undefined,
                handlers
            );
            break;
        case 'fatal':
            session.snapshot.status = 'error';
            session.snapshot.error = String(
                event.error ?? 'Embedded MPV helper failed.'
            );
            session.snapshot.errorOrigin = 'engine';
            break;
        case 'log':
            if (event.level === 'error' || event.level === 'fatal') {
                logger.error(
                    `[${session.id}][mpv/${String(
                        event.prefix ?? ''
                    )}] ${String(event.text ?? '').trim()}`
                );
            } else if (event.level === 'warn' && event.prefix === 'iptvnator') {
                // The helper's own warnings (a session option libmpv
                // rejected) must reach the main-process log like the
                // native-view trace does; mpv's warn-level chatter stays
                // filtered.
                logger.warn(
                    `[${session.id}] ${String(event.text ?? '').trim()}`
                );
            }
            break;
        default:
            break;
    }
}
