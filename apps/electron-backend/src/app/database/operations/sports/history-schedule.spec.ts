// Synthetic teams, channels and schedules only.
import assert from 'node:assert/strict';
import { classifyBroadcasts } from './broadcast';
import { detect, groupMatches } from './match';
import { fixtures } from './fixtures';
import { historySchedule } from './history-schedule';
import { reviewSchedule, matchCards, watchCards } from './cards';
import { broadcastFor } from './coverage';

const hour = 3600000;
const day = Date.UTC(2031, 3, 16);
const base = 'Football: Caluna vs Newford';
function hit(at, ref, options: any = {}): any {
    const { title = base, live = false, mins = 120, ...extra } = options;
    const start = day + at * hour;
    const programme = {
        title: title + (live ? ' LIVE' : ''),
        start,
        stop: start + mins * 60000,
        description: '',
        category: '',
        ch: {
            ref,
            channel: ref,
            source: ref,
            display: 'Station <' + ref + '>',
            slots: new Map(),
        },
        ...extra,
    };
    const parsed = detect(programme);
    assert.ok(parsed.pair);
    return { ...parsed, ...programme };
}

function review(shown, context = [], aliases = false): any {
    const groups = groupMatches(shown);
    const links = classifyBroadcasts(groups, context);
    const events = groups.map((group) => ({
        id: String(group[0].start) + '-' + group[0].ch.ref,
        title: group[0].title,
        sport: 'soccer',
        spread: 0,
        count: group.length,
        rows: group.map((r) => ({
            start: r.start,
            stop: r.stop,
            channel: r.ch.display,
            source: r.ch.source,
            title: r.title,
            broadcast: r.broadcast,
            matches: [{ via: 'id', name: 'Station', playlist: 'p' + r.ch.ref }],
        })),
    }));
    const strict = fixtures(groups, links, events);
    const changes = historySchedule(
        groups,
        context,
        strict,
        events,
        aliases,
        (s) => s.replace(/<.*>/u, '…')
    );
    const data = {
        fixtures: strict,
        events,
        history: { [aliases ? 'aliases' : 'strict']: changes },
    };
    function cards(extended, which = () => true): any {
        const view = reviewSchedule(data, aliases, extended);
        const slots = view.events
            .filter(which)
            .map((e) => ({ ...e, air: broadcastFor(e, '', 'exact', day) }));
        return matchCards(slots, view);
    }
    return { data, changes, cards };
}

function series(): any {
    return [hit(-66, 1, { live: true, mins: 150 }), hit(-52, 1), hit(-30, 2)];
}

test('two unknown schedules share one historical LIVE without importing context or mutating the baseline', () => {
    const { cards, changes, data } = review([hit(0, 1), hit(24, 1)], series());
    const before = cards(false);
    assert.equal(before.length, 2);
    assert.equal(watchCards(before, '', 'exact', day).totals.unknown, 2);
    const after = cards(true);
    assert.equal(after.length, 1);
    assert.equal(after[0].historyRemoved, 1);
    assert.deepEqual(
        after[0].parts.map((p) => p.reason),
        [undefined, 'historyOrigin']
    );
    assert.equal(after[0].rows.length, 2);
    assert.equal(new Set(after[0].rows.map((r) => r.broadcast.at)).size, 1);
    assert.equal(after[0].rows[0].broadcast.at, day - 66 * hour);
    assert.equal(after[0].rows[0].broadcast.reason, 'historyRun');
    const result = watchCards(after, '', 'exact', day, false, true);
    assert.equal(result.totals.replay, 1);
    assert.equal(result.historyCount, 1);
    assert.equal(result.resolved, 2);
    assert.equal(
        watchCards(after, 'p9', 'exact', day, false, true).historyCount,
        0
    );
    assert.equal(
        watchCards(after, '', 'later', day + hour, false, true).resolved,
        1
    );
    const subset = cards(true, (e) => e.rows[0].start === day);
    assert.equal(subset[0].id, after[0].id);
    assert.equal(subset[0].historyRemoved, 0);
    assert.equal(watchCards(subset, '', 'exact', day, false, true).resolved, 1);
    assert.equal(data.events[0].rows[0].broadcast.state, 'unknown');
    assert.deepEqual(cards(false), before);
    assert.doesNotMatch(JSON.stringify(changes), /Caluna|Newford|Station </);
    assert.ok(result.results[0].historical);
});

test('simulcasts alone and earlier meetings without matching channel and title are not a replay run', () => {
    for (const past of [
        [hit(-48, 1, { live: true }), hit(-48, 2), hit(-48, 3)],
        [hit(-48, 1, { live: true }), hit(-40, 2), hit(-40, 3), hit(-40, 4)],
        [hit(-48, 2, { live: true }), hit(-40, 3), hit(-36, 4)],
        [hit(-200, 1, { live: true }), hit(-195, 1), hit(-190, 1)],
    ])
        assert.equal(review([hit(0, 1)], past).changes.changes.length, 0);
});

test('a return game, future LIVE, archive, conflicting episode, different class or longer new broadcast vetoes inference', () => {
    for (const candidate of [
        hit(0, 1, { live: true }),
        hit(0, 1, { mins: 195 }),
        hit(0, 1, { title: base + '. Women' }),
        hit(0, 1, { title: base + '. 01.01.2030' }),
        hit(0, 1, { borrowed: true }),
        hit(0, 1, { title: base + ' LIVE', description: 'Replay' }),
    ])
        assert.equal(review([candidate], series()).changes.changes.length, 0);
    for (const extra of [
        hit(-28, 1, { live: true }),
        hit(6, 2, { live: true }),
        hit(-1, 2, { live: true }),
    ])
        assert.equal(
            review([hit(0, 1)], [...series(), extra]).changes.changes.length,
            0
        );
    for (const [a, b] of [
        ['Game 1', 'Game 2'],
        ['14.04.2031', '15.04.2031'],
    ]) {
        const earlier = series();
        earlier.push(hit(-22, 3, { title: base + '. ' + a }));
        assert.equal(
            review([hit(0, 1), hit(0, 2, { title: base + '. ' + b })], earlier)
                .changes.changes.length,
            0
        );
    }
});

test('an inferred LIVE end requires a simultaneous measured slot on a different channel', () => {
    const inferred = series();
    inferred[0].inferred = true;
    assert.equal(review([hit(0, 1)], inferred).changes.changes.length, 0);
    const both = [...inferred, hit(-66, 2, { mins: 150 })];
    assert.equal(
        review([hit(0, 1)], both).changes.changes[0].broadcast.reason,
        'historyRun'
    );
});

test('without a LIVE flag the same channel can establish a likely return but cannot group across days', () => {
    const earlier = [
        hit(-22, 1, { mins: 150 }),
        hit(-22, 2, { mins: 150 }),
        hit(-9, 3),
    ];
    const { changes } = review([hit(0, 1)], earlier);
    assert.equal(changes.changes[0].broadcast.reason, 'historyReturn');
    assert.equal(changes.fixtures.length, 0);
    assert.equal(
        review([hit(0, 1)], earlier.slice(0, 2)).changes.changes.length,
        0
    );
});

test('short editions can share an unmarked launch only within a bounded series with full phonetic names', () => {
    const other = 'Футбол. Калуна — Ньюфорд';
    const initial = [hit(-4, 1, { mins: 150 }), hit(-4, 2, { mins: 150 })];
    const shown = [
        hit(0, 3, { title: other }),
        hit(4, 4),
        hit(8, 1),
        hit(9, 4),
        hit(12, 3, { title: other }),
    ];
    const strict = review(shown, initial);
    assert.equal(strict.changes.changes.length, 0);
    const { changes } = review(shown, initial, true);
    assert.ok(
        changes.changes.some((x) => x.broadcast.reason === 'historySeries')
    );
    assert.ok(
        changes.fixtures.some((f) =>
            f.parts.some((p) => p.reason === 'historyOrigin')
        )
    );
    assert.equal(
        review(shown.slice(0, 2), initial, true).changes.changes.length,
        0
    );
    assert.equal(
        review(shown, initial.slice(0, 1), true).changes.changes.length,
        0
    );
    assert.equal(
        review(shown, [...initial, hit(14, 5, { live: true })], true).changes
            .changes.length,
        0
    );
});
