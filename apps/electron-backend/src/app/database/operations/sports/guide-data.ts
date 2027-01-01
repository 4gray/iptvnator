import type {
    SportsCatalogOptions,
    SportsDb,
    SportsGuideChannel,
} from './sports.types';
import { createHash } from 'node:crypto';
import { scan } from './scan';
import { matchCatalog } from './catalog';
import { displaySides, groupMatches } from './match';
import { gridIndex, hasDifferentGrid } from './measure';
import { classifyBroadcasts } from './broadcast';
import { fixtures } from './fixtures';
import { aliasFixtures } from './aliases';
import { historySchedule } from './history-schedule';
import { channelPredictions } from './live-profile';
import { scheduleSignals } from './schedule-signals';
import { timeConflicts } from './time-conflicts';
import { replayTranslations } from './replay-translations';
import { reviewSchedule } from './cards';

// Only display guide text. No stream URLs, raw channel keys, profile names or
// source addresses are part of the response or the review export.
function label(text) {
    return (text ?? '')
        .replace(/(?:[a-z][\w+.-]*:\/\/|www\.)\S+/giu, '[…]')
        .replace(
            /(?:username|password|passwd|token|api[_-]?key|authorization|secret)\s*[:=]\s*\S+/giu,
            '[…]'
        )
        .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
        .replace(/\s+/gu, ' ')
        .trim();
}

function eventView(items, grid, missed = false) {
    const first = items[0];
    const archive = ['repeat', 'olderDate'].includes(first.kind);
    const diverse = !missed && hasDifferentGrid(items, grid);
    const count = new Set(items.map((x) => x.ch.channel)).size;
    const rows = items.map((hit) => ({
        channel: label(hit.ch.display),
        source: hit.ch.source,
        start: hit.start,
        stop: hit.stop,
        title: label(hit.title),
        description: label(hit.description),
        detail: label(hit.detail),
        kind: hit.kind,
        broadcast: hit.broadcast && {
            ...hit.broadcast,
            channel: label(hit.broadcast.channel) || undefined,
        },
        field: hit.field,
        inferred: hit.inferred,
        borrowed: !!hit.borrowed,
        // The channel's own list: `tidyMatches` and a later catalog pass
        // change it in place for every row at once.
        matches: hit.ch.matches ?? [],
    }));
    const named = missed
        ? []
        : items
              .map((hit) => {
                  const text =
                      hit.field === 'description'
                          ? hit.description.split(/[\n!?]/, 1)[0]
                          : hit.title;
                  return { hit, pair: displaySides(label(text)) };
              })
              .filter(({ pair }) => pair?.every(Boolean));
    const names = named.map(({ pair }) => pair);
    const title = names[0]?.join(' — ') || rows[0].title;
    const lead = named[0];
    const known = items.find((hit) => hit.known);
    // Labels are scoped to this precise grouping. A changed airing or changed
    // membership needs a new verdict. No programme text is saved in the browser.
    const signature = rows
        .map((r) =>
            JSON.stringify([
                r.source,
                r.channel,
                r.start,
                r.stop,
                r.title,
                r.field === 'description' ? r.description : '',
            ])
        )
        .sort();
    const id = createHash('sha256')
        .update(JSON.stringify([first.sport, missed, archive, signature]))
        .digest('hex')
        .slice(0, 32);
    return {
        id,
        title,
        sport: first.sport,
        // Sides in title order: dictionary ids when known, spelling otherwise.
        sides: (known ?? lead?.hit)?.teams.map(({ words }, i) => ({
            key: known?.known[i] ?? 'n:' + words.join(''),
            name: known ? undefined : lead?.pair[i],
        })),
        league: known?.league,
        spellings: [...new Set(names.map((pair) => pair.join(' — ')))],
        rows,
        count,
        diverse,
        archive,
        missed,
        live: rows.some((r) =>
            missed ? r.kind === 'markedLive' : r.broadcast?.state === 'live'
        ),
        sources: new Set(rows.map((r) => r.source)).size,
        spread: Math.round((items.at(-1).start - first.start) / 60000),
    };
}

/** Display names only, exact bindings before name hints. */
function tidyMatches(channels: Iterable<SportsGuideChannel>) {
    for (const ch of channels) {
        if (!ch.matches?.length) continue;
        const tidy = ch.matches
            .map(({ playlist, name, via, item }) => ({
                playlist,
                name: label(name),
                via,
                item,
            }))
            .sort(
                (a, b) => Number(a.via === 'name') - Number(b.via === 'name')
            );
        ch.matches.splice(0, ch.matches.length, ...tidy);
    }
}

/**
 * Binds the user's channels again on scan data that is still current: a
 * catalog change (a lock, a hidden group, a manual binding, a viewed
 * channel) needs no new pass over the programmes.
 */
export function rematchSportsCatalog(
    db: SportsDb,
    data: { catalog?: unknown; channelIndex: Map<number, SportsGuideChannel> },
    catalog: SportsCatalogOptions = {}
): void {
    for (const ch of data.channelIndex.values()) {
        if (ch.matches) ch.matches.length = 0;
        else ch.matches = [];
    }
    db.exec('BEGIN');
    try {
        data.catalog = matchCatalog(db, data.channelIndex, catalog);
    } finally {
        db.exec('COMMIT');
    }
    tidyMatches(data.channelIndex.values());
}

/**
 * The whole pipeline for one window: programme rows → simultaneous showings
 * → matches, plus every refinement overlay. Playlist and clock dependent
 * choices are made later, per request, from this cached result.
 */
export function sportsGuideData(db: SportsDb, { from, to }, catalog = {}) {
    const {
        stats,
        hits,
        missed,
        catalog: inventory,
        channelIndex,
        context,
        profileRows,
        hints,
    } = scan(db, from, to, { linksOnly: true, review: true, catalog });
    tidyMatches(channelIndex.values());
    const grid = gridIndex();
    const grouped = groupMatches(hits);
    const links = classifyBroadcasts(grouped, context);
    const groups = grouped.map((g) => eventView(g, grid));
    const strict = fixtures(grouped, links, groups);
    const aliases = aliasFixtures(grouped, strict, groups);
    const signals = scheduleSignals(grouped, context, hints, label);
    const unpaired = missed.map((hit) => eventView([hit], grid, true));
    const data: any = {
        from,
        to,
        rows: stats.rows,
        sources: stats.sources,
        channels: stats.channels,
        catalog: inventory,
        channelIndex,
        fixtures: strict,
        aliasFixtures: aliases,
        signals,
        timing: timeConflicts(grouped, context, groups, aliases, signals),
        profiles: channelPredictions(
            grouped,
            context,
            profileRows,
            label,
            aliases
        ),
        history: {
            strict: historySchedule(
                grouped,
                context,
                strict,
                groups,
                false,
                label
            ),
            aliases: historySchedule(
                grouped,
                context,
                aliases,
                groups,
                true,
                label
            ),
        },
        events: [...groups, ...unpaired],
    };
    data.translations = replayTranslations(
        grouped,
        context,
        hints,
        reviewSchedule(data, true, true, true, true)
    );
    // The result is kept for a while, and binding channels again needs only
    // their names: let the per-programme timetables go.
    for (const ch of channelIndex.values()) {
        ch.slots.clear();
        ch.contextStarts = undefined;
        ch.profileStarts = undefined;
    }
    return data;
}
