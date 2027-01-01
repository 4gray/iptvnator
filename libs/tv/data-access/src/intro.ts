/**
 * Crowdsourced episode intro times: TheIntroDB, then SkipDB for the episodes
 * it lacks. Both allow cross-origin reads from a packaged TV app. SkipDB data
 * is ODbL: credited on the About page, and only ever displayed, never stored.
 */
export interface IntroSpan {
    start: number;
    end: number;
}

interface Times {
    start_ms: number | null;
    end_ms: number | null;
}

/** An unknown episode or an unreachable service both mean "no times". */
async function read<T>(url: string, signal: AbortSignal) {
    try {
        const response = await fetch(url, { signal, credentials: 'omit' });
        return response.ok ? ((await response.json()) as T) : undefined;
    } catch {
        return undefined;
    }
}

const spans = (times: (Times | null | undefined)[]): IntroSpan[] =>
    times
        .filter((t): t is Times => !!t?.end_ms)
        .map((t) => ({
            start: (t.start_ms ?? 0) / 1000,
            end: t.end_ms! / 1000,
        }));

/** `id` is the Stremio episode ID, `tt…:season:episode`. Times in seconds. */
export async function loadIntro(
    id: string,
    signal: AbortSignal
): Promise<IntroSpan[]> {
    const [imdb, season, episode] = id.split(':');
    const query = `imdb_id=${imdb}&season=${season}&episode=${episode}`;
    const first = await read<{ intro?: Times[] }>(
        `https://api.theintrodb.org/v4/media?${query}`,
        signal
    );
    const found = spans(first?.intro ?? []);
    if (found.length || signal.aborted) return found;
    const fallback = await read<{ segments?: { intro?: Times | null } }>(
        `https://api.skipdb.tv/api/segments?${query}`,
        signal
    );
    return spans([fallback?.segments?.intro]);
}
