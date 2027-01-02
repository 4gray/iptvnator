import type {
    LiveChannelCopy,
    StreamPassport,
    StreamPassportFacts,
    StreamPassportPriority,
} from '@iptvnator/shared/interfaces';

/**
 * Stream passport, read side: how stable, sharp and quick a stream proved,
 * and the order a search for a copy that plays tries the copies in.
 */

/** Share of recent starts that held, 0 to 1; null before the first start. */
export function passportStability(
    passport: StreamPassport | undefined
): number | null {
    const starts = passport?.starts ?? [];
    if (starts.length === 0) return null;
    const held = starts.reduce(
        (sum, start) => sum + (!start.ok ? 0 : start.dropped ? 0.5 : 1),
        0
    );
    return held / starts.length;
}

/** The latest starts all failed: the stream is most likely gone. */
function passportLooksDead(passport: StreamPassport | undefined): boolean {
    const latest = (passport?.starts ?? []).slice(-3);
    return latest.length >= 2 && latest.every((start) => !start.ok);
}

/** Typical time to the first picture in milliseconds. */
export function passportStartMs(
    passport: StreamPassport | undefined
): number | null {
    const times = (passport?.starts ?? [])
        .map((start) => (start.ok ? start.startMs : null))
        .filter((time): time is number => typeof time === 'number')
        .sort((a, b) => a - b);
    return times.length > 0 ? times[Math.floor(times.length / 2)] : null;
}

/** Picture size with the frame rate as a tie-break. */
function passportPicture(passport: StreamPassport | undefined): number | null {
    const height = passport?.facts?.height;
    return height ? height * 1000 + (passport?.facts?.fps ?? 0) : null;
}

/** Higher is better; a stream nothing is known about sorts after known ones. */
function priorityScore(
    passport: StreamPassport | undefined,
    priority: StreamPassportPriority
): number {
    if (priority === 'picture') return passportPicture(passport) ?? -1;
    if (priority === 'fast') {
        const time = passportStartMs(passport);
        return time === null ? Number.NEGATIVE_INFINITY : -time;
    }
    // Unknown stability sits between a stream that held and one that did not.
    return passportStability(passport) ?? 0.5;
}

/**
 * Order in which a search tries copies. Sources that played since the
 * layout opened come first and sources that failed last; a copy whose
 * latest starts all failed waits behind the rest; surely the same channel
 * comes before a similar name; then the viewer's priority decides, with
 * stability and the lookup's order as tie-breaks.
 */
export function orderLiveCopies(
    copies: readonly LiveChannelCopy[],
    health: ReadonlyMap<string, boolean>,
    passportOf: (copy: LiveChannelCopy) => StreamPassport | undefined = () =>
        undefined,
    priority: StreamPassportPriority = 'stable'
): LiveChannelCopy[] {
    const ranked = copies.map((copy, index) => {
        const passport = passportOf(copy);
        const played = health.get(copy.playlistId);
        return {
            copy,
            index,
            tiers: [
                played === true ? 0 : played === false ? 2 : 1,
                passportLooksDead(passport) ? 1 : 0,
                copy.match === 'reliable' ? 0 : 1,
                -priorityScore(passport, priority),
                -(passportStability(passport) ?? 0.5),
            ],
        };
    });
    return ranked
        .sort((a, b) => {
            for (let tier = 0; tier < a.tiers.length; tier++) {
                const difference = a.tiers[tier] - b.tiers[tier];
                // Two unknown speeds are both minus infinity: NaN means a tie.
                if (difference && !Number.isNaN(difference)) return difference;
            }
            return a.index - b.index;
        })
        .map(({ copy }) => copy);
}

const CODEC_NAMES: readonly [RegExp, string][] = [
    [/hevc|h265|hvc1|hev1/i, 'HEVC'],
    [/h264|avc/i, 'H.264'],
    [/av01|av1/i, 'AV1'],
    [/mpeg2|mp2v/i, 'MPEG-2'],
];

/** "1080p50" from the measured picture, or '' when it is unknown. */
export function passportPictureLabel(
    facts: StreamPassportFacts | null | undefined
): string {
    if (!facts?.height) return '';
    const fps = facts.fps ? Math.round(facts.fps) : 0;
    return `${facts.height}p${fps >= 40 ? fps : ''}`;
}

/** The facts as short labels for a source row: picture, codec, languages. */
export function passportFactLabels(
    facts: StreamPassportFacts | null | undefined
): string[] {
    if (!facts) return [];
    const codec = facts.videoCodec ?? '';
    const languages = facts.audioLanguages.map((language) =>
        language.toUpperCase()
    );
    const shown = languages.slice(0, 3).join(', ');
    return [
        passportPictureLabel(facts),
        CODEC_NAMES.find(([pattern]) => pattern.test(codec))?.[1] ?? '',
        languages.length > 3 ? `${shown} +${languages.length - 3}` : shown,
    ].filter(Boolean);
}

/** How the recent starts went, for the mark on a source row. */
export interface PassportStartsSummary {
    held: number;
    total: number;
    tone: 'good' | 'fair' | 'poor';
    /** Typical time to the first picture in seconds, one decimal. */
    seconds: string;
}

export function passportStartsSummary(
    passport: StreamPassport | undefined
): PassportStartsSummary | null {
    const stability = passportStability(passport);
    if (!passport || stability === null) return null;
    const time = passportStartMs(passport);
    return {
        held: passport.starts.filter((start) => start.ok && !start.dropped)
            .length,
        total: passport.starts.length,
        tone: stability >= 0.8 ? 'good' : stability >= 0.5 ? 'fair' : 'poor',
        seconds: time === null ? '' : (time / 1000).toFixed(1),
    };
}
