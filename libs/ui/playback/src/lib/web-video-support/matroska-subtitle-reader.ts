import type { SubtitleHost } from './matroska-subtitles';
import {
    readSubtitleCue,
    readSubtitleIndex,
    type ReadRange,
    type SubtitleIndex,
    type SubtitlePoint,
} from './matroska-subtitle-index';

const HEAD_SIZE = 64 * 1024;

async function fetchRange(
    url: string,
    offset: number,
    size: number,
    signal: AbortSignal
) {
    if (
        offset < 0 ||
        !Number.isSafeInteger(offset + size) ||
        size > 2 * 1024 * 1024
    ) {
        throw new Error('Invalid subtitle range');
    }
    const response = await fetch(url, {
        headers: { Range: 'bytes=' + offset + '-' + (offset + size - 1) },
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
    });
    const reader = response.body?.getReader();
    if (!reader) throw new Error('Missing subtitle data');
    try {
        // Content-Range may be hidden by CORS. Never buffer a full movie,
        // even if the server ignores Range or misreports Content-Length.
        const range = response.headers.get('content-range');
        if (
            response.status !== 206 ||
            (range && !range.startsWith('bytes ' + offset + '-')) ||
            Number(response.headers.get('content-length')) > size
        ) {
            throw new Error('Unsupported subtitle range response');
        }
        const data = new Uint8Array(size);
        let length = 0;
        while (length < size) {
            const { done, value } = await reader.read();
            if (done) break;
            data.set(value, length);
            length += value.length;
        }
        return data.subarray(0, length);
    } finally {
        void reader.cancel().catch(() => undefined);
    }
}

export async function openMatroskaSubtitles(url: string, signal: AbortSignal) {
    const head = await fetchRange(url, 0, HEAD_SIZE, signal);
    const reader =
        (scope: AbortSignal): ReadRange =>
        async (offset, size) => {
            scope.throwIfAborted();
            if (offset + size <= head.length || head.length < HEAD_SIZE) {
                return head.subarray(offset, offset + size);
            }
            return fetchRange(url, offset, size, scope);
        };
    const tracks = await readSubtitleIndex(head, reader(signal));
    return {
        tracks,
        readCue: (
            track: SubtitleIndex,
            point: SubtitlePoint,
            selection: AbortSignal
        ) => readSubtitleCue(reader(selection), track, point),
    };
}

/** A seek may land anywhere in the movie. Only fetch the current cue and
 * the next nearby one. TextTrack owns timing, rendering and pause/seek. */
function nearby(points: SubtitlePoint[], time: number) {
    let low = 0;
    let high = points.length;
    while (low < high) {
        const mid = Math.floor((low + high) / 2);
        if (points[mid].start <= time) low = mid + 1;
        else high = mid;
    }
    return points
        .slice(Math.max(0, low - 1), low + 1)
        .filter((p) => p.start <= time + 5);
}

export async function bindMatroskaSubtitles(
    host: SubtitleHost,
    url: string,
    signal: AbortSignal
) {
    const { video } = host;
    const { tracks, readCue } = await openMatroskaSubtitles(url, signal);
    if (
        !tracks.length ||
        signal.aborted ||
        video.currentSrc !== url ||
        host.hasSubtitles()
    )
        return;

    const preferred = host.showCaptions()
        ? tracks.find((t) => t.default)
        : undefined;
    const entries = tracks.map((index) => {
        const { track, remove, ready } = host.addTrack(index);
        signal.addEventListener('abort', remove, { once: true });
        track.mode = index === preferred ? 'showing' : 'disabled';
        return { track, index, ready };
    });
    host.refresh();

    let selected: (typeof entries)[number] | undefined;
    let selection = new AbortController();
    const loaded = new Map<SubtitlePoint, VTTCue | null>();
    let pending = false;
    const cancelPending = () => {
        selection.abort();
        selection = new AbortController();
        pending = false;
    };
    const reset = () => {
        cancelPending();
        for (const cue of loaded.values()) {
            if (cue) selected?.track.removeCue(cue);
        }
        loaded.clear();
    };
    const remember = (point: SubtitlePoint, cue: VTTCue | null) => {
        loaded.set(point, cue);
        if (loaded.size <= 64) return;
        const oldest = loaded.entries().next();
        if (oldest.done) return;
        const [expired, previousCue] = oldest.value;
        if (previousCue) selected?.track.removeCue(previousCue);
        loaded.delete(expired);
    };
    // Paused seeks may have no further timeupdate once seeked has fired.
    video.addEventListener('seeking', cancelPending, { signal });
    signal.addEventListener('abort', reset, { once: true });
    const update = () => {
        if (signal.aborted || video.currentSrc !== url) return;
        const current = entries.find((e) => e.track.mode === 'showing');
        if (selected !== current) {
            reset();
            selected = current;
        }
        if (!current || pending || video.seeking) return;
        const { index, track } = current;
        const point = nearby(index.points, video.currentTime).find(
            (p) => !loaded.has(p)
        );
        if (!point) return;
        const scope = selection.signal;
        pending = true;
        void Promise.all([readCue(index, point, scope), current.ready])
            .then(([{ start, end, text }]) => {
                if (
                    scope.aborted ||
                    signal.aborted ||
                    video.currentSrc !== url ||
                    track.mode !== 'showing'
                )
                    return;
                const cue = new VTTCue(
                    start,
                    end,
                    text
                        .replace(/&/g, '&amp;')
                        .replace(/</g, '&lt;')
                        .replace(/>/g, '&gt;')
                );
                track.addCue(cue);
                remember(point, cue);
            })
            .catch(() => {
                // Skip only this broken range. Later cues can still be valid.
                if (!scope.aborted) remember(point, null);
            })
            .finally(() => {
                if (!scope.aborted) pending = false;
            });
    };
    for (const event of ['timeupdate', 'seeked'])
        video.addEventListener(event, update, { signal });
    update();
    return update;
}
