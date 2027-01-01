// Synthetic teams, channels and schedules only.
import assert from 'node:assert/strict';
import { classifyBroadcasts } from './broadcast';
import { detect } from './match';
import { channelPredictions } from './live-profile';
import { reviewSchedule, watchCards } from './cards';

const hour = 3600000,
    minute = 60000;
const time = Date.UTC(2031, 4, 12, 15);
const names = [
    'Andera',
    'Brindale',
    'Caluna',
    'Delta',
    'Everly',
    'Firth',
    'Glendale',
    'Heath',
    'Indra',
    'Juniper',
];
function hit(ref, at, n, minutes = 135, extra: any = {}): any {
    const start = time + at * hour;
    const row = {
        start,
        stop: start + minutes * minute,
        title: `Football. ${names[n]} vs Northport`,
        category: '',
        description: '',
        ch: {
            ref,
            channel: ref,
            name: 'arena' + ref,
            source: ref,
            display: 'Arena <' + ref + '>',
            slots: new Map(
                Array.from({ length: 14 }, (_, i) => [
                    time - (i + 1) * 10 * hour - ref * minute,
                    {},
                ])
            ),
        },
        ...extra,
    };
    const match = detect(row);
    assert.ok(match.pair);
    return { ...match, ...row };
}
const opening = () => [hit(1, 0, 0), hit(2, 0, 0, 115)];
const past = () =>
    [1, 2, 3].map((i) => hit(1, -24 * i, i, 135, { category: 'LIVE' }));
function run(rows = opening(), context = past()): any {
    classifyBroadcasts([rows], context);
    return channelPredictions([rows], context);
}

test('a measured duration associated with past LIVE games changes one channel and preserves the original rows', () => {
    const rows = opening();
    const [decision] = run(rows);
    assert.equal(decision.row, 0);
    assert.equal(decision.broadcast.reason, 'channelLive');
    assert.equal(decision.broadcast.count, 3);
    assert.equal(decision.broadcast.state, 'likelyLive');
    assert.deepEqual(
        rows.map((r) => r.broadcast.state),
        ['unknown', 'unknown']
    );
    assert.deepEqual(run([rows[0]]), []);
    rows[1].ch.slots = rows[0].ch.slots;
    assert.deepEqual(run(rows), []);
});

test('no future data, stale games, unrelated sports, inferred ends, other feeds, current opponents or duplicate starts as training', () => {
    const cases = [
        hit(1, 4, 4),
        hit(1, -169, 4),
        hit(1, -1, 4),
        hit(1, -8, 4, 135, { sport: 'hockey' }),
        hit(1, -8, 4, 135, { inferred: true }),
        hit(4, -8, 4),
        hit(1, -8, 0),
        hit(1, -24, 4),
        hit(1, -8, 1),
    ];
    for (const row of cases) {
        row.category = 'LIVE';
        assert.deepEqual(run(opening(), [...past().slice(0, 2), row]), []);
    }
    const future = hit(2, 4, 0, 135, { category: 'LIVE' });
    assert.deepEqual(run(opening(), [...past(), future]), []);
    assert.deepEqual(run(opening(), [...past(), hit(2, -4, 0)]), []);
    assert.deepEqual(
        run(opening(), [...past(), hit(1, -8, 5, 135, { category: 'Replay' })]),
        []
    );
    for (const extra of [
        { inferred: true },
        { field: 'description' },
        { category: 'Replay' },
        { category: 'Replay', description: 'LIVE' },
    ])
        assert.deepEqual(run([hit(1, 0, 0, 135, extra), opening()[1]]), []);
});

test('round and game numbers are compared independently, including ordinal forms', () => {
    const first = hit(1, 0, 0, 135, {
        title: 'Футбол. 8 тур. Матч 2. Калуна — Север',
    });
    const parallel = (round, game) =>
        hit(2, 0, 0, 135, {
            title: `Футбол. ${round}-й тур. ${game}-й матч. Калуна — Север. LIVE`,
            inferred: true,
            category: 'LIVE',
        });
    assert.equal(
        run([first, parallel(8, 2)])[0].broadcast.reason,
        'channelLive'
    );
    assert.deepEqual(run([first, parallel(9, 2)]), []);
    assert.deepEqual(run([first, parallel(8, 1)]), []);
    assert.deepEqual(run([first, parallel(8, 2)], []), []);
});

test('a long block needs recurring short repeats and independent full-length games', () => {
    const long = [1, 2, 3].flatMap((i) => [
        hit(1, -24 * i, i, 175),
        hit(3, -24 * i, i, 160),
    ]);
    const short = [4, 5, 6, 7].map((i) =>
        hit(1, -16 * i - 4, i, 105, { category: 'Replay' })
    );
    const game = [hit(1, 0, 0, 175), hit(2, 0, 0, 175)];
    const [decision] = run(game, [...long, ...short]);
    assert.equal(decision.broadcast.reason, 'channelLong');
    assert.equal(decision.broadcast.short, 105);
    assert.deepEqual(run(game, long), []);
    assert.deepEqual(
        run(game, [
            ...long,
            ...short,
            hit(1, -6, 8, 175, { category: 'Replay' }),
        ]),
        []
    );
    assert.deepEqual(run(game, [...long, ...short, hit(2, -12, 0, 170)]), []);
    assert.deepEqual(
        run([hit(1, 0, 0, 105), hit(2, 0, 0, 105)], [...long, ...short]),
        []
    );
});

test('weekly slot needs long gaps, same duration, offset starts and aligned ends', () => {
    const rows = [hit(1, 0, 0, 150), hit(2, 0.5, 0, 120)];
    const prior = [hit(1, -168, 1, 150), hit(1, -120, 2), hit(1, -48, 3)];
    rows[0].ch.slots = new Map(
        Array.from({ length: 10 }, (_, i) => [time - (i + 1) * 16 * hour, {}])
    );
    const [result] = run(rows, prior);
    assert.equal(result.broadcast.reason, 'channelWeekly');
    assert.equal(result.broadcast.lead, 30);
    assert.deepEqual(run([rows[0], hit(2, 0.5, 0, 100)], prior), []);
    assert.deepEqual(run([rows[0], hit(2, 0, 0, 120)], prior), []);
    assert.deepEqual(run([hit(1, 0, 0, 150), rows[1]], prior), []);
    assert.deepEqual(run(rows, [hit(1, -167, 1, 150), ...prior.slice(1)]), []);
});

test('borrowed sports need independent titles now and in the same weekly slot with repeated corroboration', () => {
    const rows = [hit(1, 0, 0, 135, { borrowed: true }), hit(2, 0, 0)];
    const history = [168, 72, 48, 24].flatMap((at, i) => [
        hit(1, -at, i + 1, 135, { borrowed: true }),
        hit(2, -at, i + 1),
    ]);
    const [result] = run(rows, history);
    assert.equal(result.broadcast.reason, 'channelWeeklyParallel');
    assert.deepEqual(
        run(
            rows,
            history.filter((_, i) => i !== 1)
        ),
        []
    );
    assert.deepEqual(run(rows, history.slice(0, 4)), []);
    rows[1].borrowed = true;
    assert.deepEqual(run(rows, history), []);
});

test('profiles are reversible, respect aliases and replay history and only count new LIVE on the selected playlist', () => {
    const rows = opening();
    const profiles = run(rows);
    const event = {
        id: 'example',
        sport: 'soccer',
        title: 'Juniper vs Caluna',
        count: 2,
        sources: 2,
        spread: 0,
        rows: rows.map((r, i) => ({
            ...r,
            channel: r.ch.display,
            source: r.ch.source,
            matches: [{ playlist: 'p' + i, via: 'id', name: 'Station' }],
        })),
    };
    const data: any = { events: [event], fixtures: [], profiles };
    const review = (enabled, aliases = true) =>
        reviewSchedule(data, aliases, true, enabled).events;
    const select = (cards, playlist = '') =>
        watchCards(cards, playlist, 'exact', time, false, false, true);
    const current = review(true);
    assert.equal(select(current).profileCount, 1);
    assert.equal(select(current, 'p1').profileCount, 0);
    assert.equal(select(review(false)).results.length, 0);
    assert.ok(select(current).results[0].profiled);
    profiles[0].alias = true;
    assert.equal(select(review(true, false)).profileCount, 0);
    event.rows[1].broadcast = { state: 'live', reason: 'title' };
    assert.equal(select(review(true)).profileCount, 0);
    assert.equal(select(review(true), 'p0').profileCount, 1);
    data.history = {
        aliases: {
            fixtures: [],
            changes: [
                {
                    index: 0,
                    row: 0,
                    broadcast: { state: 'likelyReplay', history: true },
                },
            ],
        },
    };
    assert.equal(review(true)[0].rows[0].broadcast.state, 'likelyReplay');
    assert.equal(event.rows[0].broadcast.state, 'unknown');
});
