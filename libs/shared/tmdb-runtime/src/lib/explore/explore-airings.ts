import {
    epgDisplayTimeMs,
    type ElectronBridgeEpgAiring,
    type ElectronBridgeEpgAiringStream,
} from '@iptvnator/shared/interfaces';
import type { ExploreNode } from './explore-graph';

/** How far ahead Explore looks for airings. */
export const EXPLORE_AIRINGS_WINDOW_MS = 48 * 60 * 60 * 1000;

/** One programme airing a graph title, in renderer terms. */
export interface ExploreAiring {
    readonly title: string;
    readonly startMs: number;
    readonly stopMs: number;
    readonly channelName: string | null;
    readonly channelIcon: string | null;
    /** The Xtream live stream that plays it, when a source carries it. */
    readonly stream: ElectronBridgeEpgAiringStream | null;
}

/** Airings by node key, soonest first. */
export type ExploreAirings = ReadonlyMap<string, readonly ExploreAiring[]>;

/** A translation key and its parameters for an airing's time. */
export interface ExploreAiringLabel {
    readonly key: string;
    readonly params: Record<string, string>;
}

/** The airings queries for title nodes: localized title, then original. */
export function exploreAiringQueries(nodes: readonly ExploreNode[]) {
    const seen = new Set<string>();
    const queries: { key: string; titles: string[]; year?: number }[] = [];
    for (const node of nodes) {
        if (node.kind === 'person' || seen.has(node.key)) continue;
        seen.add(node.key);
        const titles = [node.title, node.originalTitle].filter(
            (title, index, all): title is string =>
                !!title && all.indexOf(title) === index
        );
        if (titles.length)
            queries.push({
                key: node.key,
                titles,
                ...(node.year ? { year: node.year } : {}),
            });
    }
    return queries;
}

export function toExploreAirings(
    answer: Record<string, ElectronBridgeEpgAiring[]> | null | undefined,
    offsetMinutes = 0
): Map<string, ExploreAiring[]> {
    const airings = new Map<string, ExploreAiring[]>();
    for (const [key, rows] of Object.entries(answer ?? {})) {
        const list = (rows ?? [])
            .map((row) => ({
                title: row.title,
                startMs: epgDisplayTimeMs(Date.parse(row.start), offsetMinutes),
                stopMs: epgDisplayTimeMs(Date.parse(row.stop), offsetMinutes),
                channelName: row.channelName,
                channelIcon: row.channelIcon,
                stream: row.stream,
            }))
            .filter(
                (row) =>
                    Number.isFinite(row.startMs) && row.stopMs > row.startMs
            )
            .sort((a, b) => a.startMs - b.startMs);
        if (list.length) airings.set(key, list);
    }
    return airings;
}

export function isExploreAiringLive(
    airing: Pick<ExploreAiring, 'startMs' | 'stopMs'>,
    nowMs: number
): boolean {
    return airing.startMs <= nowMs && nowMs < airing.stopMs;
}

/** Airings that have not ended by `nowMs`; nodes left with none drop out. */
export function currentExploreAirings(
    airings: ExploreAirings,
    nowMs: number
): ExploreAirings {
    const current = new Map<string, readonly ExploreAiring[]>();
    for (const [key, list] of airings) {
        const left = list.filter((airing) => airing.stopMs > nowMs);
        if (left.length > 0) current.set(key, left);
    }
    return current;
}

function startOfDay(ms: number): number {
    const date = new Date(ms);
    date.setHours(0, 0, 0, 0);
    return date.getTime();
}

/**
 * "Now · until 21:40", "Today 21:00", "Tomorrow 09:15" or "Wed 21:00", in
 * the device's time zone and the app's locale.
 */
export function exploreAiringLabel(
    airing: Pick<ExploreAiring, 'startMs' | 'stopMs'>,
    nowMs: number,
    locale: string
): ExploreAiringLabel {
    const time = (ms: number) =>
        new Date(ms).toLocaleTimeString(locale, {
            hour: '2-digit',
            minute: '2-digit',
        });
    if (isExploreAiringLive(airing, nowMs)) {
        return {
            key: 'EXPLORE.ON_AIR.NOW_UNTIL',
            params: { time: time(airing.stopMs) },
        };
    }
    const days = Math.round(
        (startOfDay(airing.startMs) - startOfDay(nowMs)) / (24 * 60 * 60 * 1000)
    );
    if (days === 0)
        return {
            key: 'EXPLORE.ON_AIR.TODAY_AT',
            params: { time: time(airing.startMs) },
        };
    if (days === 1)
        return {
            key: 'EXPLORE.ON_AIR.TOMORROW_AT',
            params: { time: time(airing.startMs) },
        };
    return {
        key: 'EXPLORE.ON_AIR.DAY_AT',
        params: {
            day: new Date(airing.startMs).toLocaleDateString(locale, {
                weekday: 'short',
            }),
            time: time(airing.startMs),
        },
    };
}
