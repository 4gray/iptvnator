// Synthetic teams, channels and schedules only.
import assert from 'node:assert/strict';
import { classifyBroadcasts, compactListing } from './broadcast';
import { detect } from './match';
import { scheduleSignals } from './schedule-signals';
import { reviewSchedule, watchCards } from './cards';

const hour = 3600000,
    minute = 60000;
const now = Date.UTC(2031, 4, 12, 15);
const teams = [
    'Orchid',
    'Iris',
    'Violet',
    'Linden',
    'Willow',
    'Pine',
    'Elder',
    'Fennel',
    'Rose',
    'Laurel',
    'Fir',
    'Holly',
    'Moss',
    'Lilac',
    'Clover',
];
function hit(ref, at, n = 0, minutes = 120, options: any = {}): any {
    const title = options.title ?? `Football. ${teams[n]} vs Windport`;
    const start = now + at * hour;
    const row = {
        start,
        stop: start + minutes * minute,
        title,
        category: '',
        description: '',
        allowUnknown: true,
        ch: {
            ref,
            channel: ref,
            name: 'arena' + ref,
            source: ref,
            display: 'Channel <' + ref + '>',
            slots: new Map(
                Array.from({ length: 15 }, (_, i) => [
                    now - (i + 1) * 6 * hour - ref * minute,
                    {},
                ])
            ),
        },
        ...options,
    };
    const parsed = detect(row);
    assert.ok(parsed.pair);
    return { ...parsed, ...row };
}
const game = () => [hit(1, 0), hit(2, 0)];
function predict(rows, context = [], hints = []): any {
    classifyBroadcasts([rows], context);
    return scheduleSignals([rows], context, hints);
}

test('compact LIVE needs a real boundary and a second measured broadcast', () => {
    const original = hit(5, -5, 0, 150);
    const raw = { ...original, title: 'Football. Orchid (East)-Windport LIVE' };
    const compact = compactListing(raw, original.ch, false);
    assert.equal(compact.key, original.key);
    assert.equal(compact.broadcast.state, 'live');
    assert.equal(compactListing(raw, original.ch, true), undefined);
    assert.equal(
        compactListing(
            { ...raw, title: 'Football. Orchid-Windport LIVE' },
            original.ch,
            false
        ),
        undefined
    );
    const supporting = hit(4, -5, 0, 140);
    assert.deepEqual(predict(game(), [], [compact]), []);
    assert.deepEqual(predict(game(), [hit(4, -3)], [compact]), []);
    const results = predict(game(), [supporting], [compact]);
    assert.equal(results.length, 2);
    assert.equal(results[0].broadcast.reason, 'compactLive');
    assert.equal(results[0].broadcast.state, 'likelyReplay');
    assert.deepEqual(
        predict(game(), [supporting], [{ ...compact, category: 'Replay' }]),
        []
    );
});

test('a future LIVE is a conflict and never a replay or a reason to merge', () => {
    const later = hit(3, 2.5, 0, 150, { category: 'LIVE' });
    const [result] = predict(game(), [later]);
    assert.equal(result.broadcast.state, 'unknown');
    assert.equal(result.broadcast.count, 30);
    assert.equal(result.broadcast.reason, 'laterKickoff');
    const first = hit(1, 0, 0, 120, {
        title: 'Football. Game 1. Orchid vs Windport',
    });
    later.title = 'Football. Game 2. Orchid vs Windport';
    assert.deepEqual(predict([first, hit(2, 0)], [later]), []);
});

const flagged = (ref, at, n = 0, minutes = 120) =>
    hit(ref, at, n, minutes, { title: `★ Football. ${teams[n]} vs Windport` });
function train(): any {
    return Array.from({ length: 11 }, (_, j) => {
        const i = j + 1,
            t = -12 * i - 9;
        return [
            flagged(1, t, i),
            flagged(2, t, i),
            hit(3, t, i, 135, { category: 'LIVE' }),
            hit(1, t + 5, i),
            hit(2, t + 5, i),
        ];
    }).flat();
}
const simulcast = () => [flagged(1, 0), flagged(2, 0), hit(4, 0)];
const delayed = () => [
    hit(5, 8, 0, 120, { title: 'Orchid vs Windport' }),
    hit(6, 29, 0, 120, { title: 'Orchid vs Windport' }),
];

test('learns a symbol per source from other pairs, with no feedback to unmarked channels', () => {
    const context = train(),
        rows = simulcast(),
        hints = delayed();
    const predictions = predict(rows, context, hints);
    assert.deepEqual(
        predictions.map((d) => d.row),
        [0, 1]
    );
    assert.equal(predictions[0].broadcast.reason, 'symbolLive');
    assert.equal(predictions[0].broadcast.state, 'likelyLive');
    assert.equal(predictions[0].broadcast.count, 11);
    assert.equal(rows[0].broadcast.state, 'unknown');
    assert.deepEqual(predict(simulcast(), [], hints), []);
    assert.deepEqual(predict(simulcast(), context.slice(10), hints), []);
    assert.deepEqual(
        predict(
            simulcast(),
            context.filter((p) => p.ch.source !== 1),
            hints
        ),
        []
    );
    assert.deepEqual(
        predict(
            simulcast(),
            context.filter(
                (p) => p.title.startsWith('★') || p.category === 'LIVE'
            ),
            hints
        ),
        []
    );
    const repeats = [flagged(1, -15, 1), flagged(1, -27, 2)];
    assert.deepEqual(predict(simulcast(), context.concat(repeats), hints), []);
});

test('mirrored grids, missing copies, earlier games and a conflicting later LIVE veto the inferred simulcast', () => {
    const context = train(),
        hints = delayed();
    const mirrors = simulcast();
    mirrors[1].ch.slots = mirrors[0].ch.slots;
    assert.deepEqual(predict(mirrors, context, hints), []);
    assert.deepEqual(predict(simulcast(), context, hints.slice(1)), []);
    assert.deepEqual(predict(simulcast(), context, [hints[0], hit(5, 29)]), []);
    assert.deepEqual(predict(simulcast(), context, [hints[0], hit(6, 38)]), []);
    assert.deepEqual(
        predict(simulcast(), context, [
            hints[0],
            hit(6, 29, 0, 120, { sport: 'hockey' }),
        ]),
        []
    );
    assert.deepEqual(
        predict(simulcast(), context.concat(hit(4, -8)), hints),
        []
    );
    const conflict = predict(
        simulcast(),
        context.concat(hit(7, 3, 0, 120, { category: 'LIVE' })),
        hints
    );
    assert.ok(conflict.every((r) => r.broadcast.state === 'unknown'));
});

test('a symbol missing on a shorter copy requires a return on the same channel', () => {
    const before = flagged(1, -6, 0, 150),
        after = hit(1, 8);
    before.sport = undefined;
    before.key = undefined;
    const [result] = predict(game(), train(), [before, after]);
    assert.equal(result.broadcast.reason, 'symbolReturn');
    assert.deepEqual(predict(game(), train(), [before]), []);
    assert.deepEqual(predict(game(), train(), [before, hit(5, 8)]), []);
    assert.deepEqual(
        predict(game(), train(), [
            { ...before, stop: before.start + 2 * hour },
            after,
        ]),
        []
    );
});

test('shorter edition needs a title match and three separate earlier showings', () => {
    const series = [hit(6, -17), hit(7, -12, 0, 150), hit(8, -7, 0, 130)];
    assert.equal(predict(game(), series)[0].broadcast.reason, 'shorterEdition');
    assert.deepEqual(predict(game(), series.slice(1)), []);
    assert.deepEqual(predict(game(), [hit(6, -12), ...series.slice(1)]), []);
    assert.deepEqual(
        predict(game(), [
            ...series.slice(0, 2),
            hit(8, -7, 0, 130, {
                title: 'Football. Other. Orchid vs Windport',
            }),
        ]),
        []
    );
});

test('daily rounds need a recurring tournament, sequential rounds and multiple same-day repeats', () => {
    const slot = (n, at, round) =>
        hit(1, at, n, 120, {
            title: `Football. Hill Championship. Round ${round}. ${teams[n]} vs Windport`,
        });
    const games = Array.from({ length: 6 }, (_, i) =>
        slot(i + 1, -24 * (6 - i), i < 3 ? 1 : 2)
    );
    const copies = [slot(1, -136, 1), slot(2, -112, 1)];
    const rows = [slot(0, 0, 3), hit(2, 0)];
    assert.equal(
        predict(rows, games.concat(copies))[0].broadcast.reason,
        'dailyRounds'
    );
    assert.deepEqual(predict(rows, games), []);
    assert.deepEqual(
        predict([slot(0, 0, 6), hit(2, 0)], games.concat(copies)),
        []
    );
    games[1].category = 'LIVE';
    assert.deepEqual(predict(rows, games.concat(copies)), []);
});

test('same-day dates require a strong archive pattern, a shorter slot and two dated listings', () => {
    const current = (ref) =>
        hit(ref, 0, 0, 120, {
            title: 'Football. Orchid vs Windport (12.05.2031)',
        });
    const old = Array.from({ length: 8 }, (_, i) =>
        hit(1, -12 * i - 40, i + 1, 120, {
            title: `Football. ${teams[i + 1]} vs Windport (01.04.2031)`,
        })
    );
    const short = hit(1, -8, 9, 115, {
        title: 'Football. Laurel vs Windport (12.05.2031)',
    });
    const originals = [10, 11, 12].map((i) =>
        hit(1, -(i - 9) * 10 - 4, i, 150, { category: 'LIVE' })
    );
    const cases = [...old, short, ...originals];
    assert.equal(
        predict([current(1), current(2)], cases)[0].broadcast.reason,
        'datedEdition'
    );
    assert.deepEqual(predict([current(1), hit(2, 0)], cases), []);
    assert.deepEqual(predict([current(1), current(2)], cases.slice(5)), []);
    short.category = 'LIVE';
    assert.deepEqual(predict([current(1), current(2)], cases), []);
});

test('frequent rebroadcasts require both past evidence on the channel and a later matching copy', () => {
    const past = Array.from({ length: 7 }, (_, i) => [
        hit(5, -12 * (i + 1) - 4, i + 1),
        hit(1, -12 * (i + 1), i + 1),
    ]).flat();
    const after = hit(1, 5);
    assert.equal(
        predict(game(), past.concat(after))[0].broadcast.reason,
        'frequentRepeat'
    );
    assert.deepEqual(predict(game(), past), []);
    assert.deepEqual(
        predict(game(), past.filter((p) => p.ch.ref === 1).concat(after)),
        []
    );
    past[1].category = 'LIVE';
    assert.deepEqual(predict(game(), past.concat(after)), []);
});

test('review mode preserves its cohort, compares the same rows and ignores previously available LIVE', () => {
    const rows = game();
    const signals = predict(rows, [hit(3, 2.5, 0, 150, { category: 'LIVE' })]);
    const base = {
        id: 'abc',
        sport: 'soccer',
        title: 'Orchid vs Windport',
        spread: 0,
        count: 2,
        sources: 2,
        rows: rows.map((r, i) => ({
            ...r,
            channel: r.ch.display,
            source: r.ch.source,
            matches: [{ name: 'Station', playlist: 'p' + i, via: 'id' }],
        })),
    };
    const data = { events: [base], fixtures: [], signals };
    const review = (on) =>
        watchCards(
            reviewSchedule(data, true, true, true, on).events,
            '',
            'exact',
            now,
            false,
            false,
            false,
            true
        );
    const result = review(true);
    assert.equal(result.reviewCount, 1);
    assert.equal(result.totals.unknown, 1);
    assert.equal(result.results[0].signal.reason, 'laterKickoff');
    assert.equal(result.results[0].signal.count, 30);
    assert.equal(review(false).results[0].signal, undefined);
    assert.equal(base.rows[0].broadcast.reason, 'insufficient');
    base.rows[1].broadcast = { state: 'live', reason: 'title' };
    assert.equal(review(true).reviewCount, 0);
});
