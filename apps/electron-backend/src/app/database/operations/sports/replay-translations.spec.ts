// Synthetic teams, channels and schedules only.
import assert from 'node:assert/strict';
import { prepare } from './broadcast';
import { fixtureView } from './fixtures';
import { detect } from './match';
import { replayTranslations } from './replay-translations';
import { reviewSchedule, matchCards, watchCards } from './cards';
import { broadcastFor } from './coverage';

const minute = 60000;
const kickoff = +new Date(2032, 4, 10, 17);
const local = 'Велта Дол vs Зарница Град';
const visitor = 'Aurora Hill vs Welta Vale';
function row(
    ref,
    offset,
    names,
    { symbol = true, live = false, typed = true } = {}
): any {
    const start = kickoff + offset * minute;
    const programme = {
        title: (symbol ? '★ ' : '') + (typed ? 'Football. ' : '') + names,
        start,
        stop: start + 120 * minute,
        category: live ? 'LIVE' : '',
        description: '',
    };
    const ch: any = {
        ref,
        source: 1 + (ref % 2),
        channel: ref,
        name: 'Station ' + ref,
        display: 'Station ' + ref,
    };
    ch.slots = new Map(
        Array.from({ length: 12 }, (_, i) => [
            kickoff - (i + 1) * 120 * minute + ref * minute,
            {},
        ])
    );
    const result = {
        ...programme,
        ...detect({ ...programme, allowUnknown: true }),
        ch,
    };
    if (!typed) return result;
    prepare(result);
    return result;
}

function sample(): any {
    const earlier = row(1, -8, visitor, { typed: false });
    const copy = row(1, 510, visitor, { typed: false, symbol: false });
    copy.sport = 'soccer';
    copy.key = 'soccer|' + copy.identity;
    copy.borrowed = true;
    prepare(copy);
    const groups = [
        [copy, row(2, 510, visitor, { symbol: false })],
        [row(3, 600, local, { symbol: false })],
        [row(4, 980, local, { symbol: false })],
    ];
    const context = [
        row(5, 0, local, { live: true, symbol: false }),
        row(6, 0, local),
        row(7, -4, visitor),
        row(8, -3000, 'Aurora vs Portlend'),
        row(9, -2990, 'Портленд vs Зарница'),
        row(8, -2600, 'Gardenia vs Welta'),
        row(9, -2600, 'Велта vs Гардения'),
    ];
    for (const r of groups.flat())
        r.broadcast = { state: 'unknown', reason: 'insufficient' };
    const events = groups.map((g, index) => ({
        id: 'event' + index,
        sport: 'soccer',
        title: index ? local : visitor,
        count: g.length,
        spread: 0,
        rows: g.map((r) => ({
            start: r.start,
            stop: r.stop,
            channel: r.ch.display,
            source: r.ch.source,
            title: r.title,
            broadcast: r.broadcast,
            matches: [
                {
                    playlist: index ? 'local' : 'away',
                    via: 'id',
                    name: r.ch.name,
                },
            ],
        })),
    }));
    const fixture = fixtureView(
        [{ index: 1 }, { index: 2, reason: 'sameListing' }],
        groups.slice(1).flat(),
        events
    );
    const changes = [1, 2].map((index) => ({
        index,
        row: 0,
        broadcast: {
            state: 'likelyReplay',
            reason: 'historyLive',
            history: true,
            at: kickoff,
            source: 2,
        },
    }));
    const signals = groups[0].map((_, i) => ({
        index: 0,
        row: i,
        broadcast: {
            state: 'likelyReplay',
            reason: 'symbolReturn',
            signal: true,
            at: earlier.start,
            source: 1,
        },
    }));
    const fixtures = [fixture];
    const data = {
        events,
        fixtures,
        signals,
        history: { aliases: { changes, fixtures } },
    };
    return { groups, context, hints: [earlier], data };
}

function compute({ groups, context, hints, data }): any {
    const schedule = reviewSchedule(data, true, true, true, true);
    return replayTranslations(groups, context, hints, schedule);
}

test('two independent prior games join reversed scripts without adding a live slot or a channel', () => {
    const s = sample();
    const { data } = s;
    const snapshot = structuredClone(s);
    const translations = compute(s);
    expect(s).toEqual(snapshot);
    assert.equal(translations.length, 1);
    data.translations = translations;
    const merged = reviewSchedule(data, true, true, true, true, true, true);
    const slots = merged.events.map((e) => ({
        ...e,
        air: broadcastFor(e, '', 'exact'),
    }));
    const cards = matchCards(slots, merged);
    assert.equal(cards.length, 1);
    const [card] = cards;
    assert.notEqual(card.id, data.fixtures[0].id);
    assert.deepEqual(
        card.parts.map((p) => p.id),
        slots.map((s) => s.id)
    );
    assert.equal(card.count, 4);
    assert.equal(card.rows.length, 4);
    assert.equal(card.historyRemoved, 0);
    assert.equal(card.removed, 0);
    assert.equal(card.translation.previous.length, 2);
    const [result] = watchCards(cards, '', 'exact', kickoff).results;
    assert.equal(result.watch, 'replay');
    assert.ok(result.translation);
    const titles = result.parts.map((p) => p.title).join(' ');
    assert.ok(titles.includes(visitor) && titles.includes(local));
    assert.equal(
        watchCards(cards, 'away', 'exact', kickoff).results[0].air.rows.length,
        2
    );
    const [only] = matchCards(slots.slice(0, 1), merged);
    assert.equal(only.included, 1);
    assert.equal(only.historyRemoved, 0);
    for (const i of [0, 1, 2, 3, 5]) {
        const switches: [boolean, boolean, boolean, boolean, boolean, boolean] =
            [true, true, true, true, true, true];
        switches[i] = false;
        const guide = reviewSchedule(data, ...switches);
        assert.equal(matchCards(slots, guide).length, 2);
    }
});

test('no join from timing alone, one witness, simultaneous unrelated games or mirrored feeds', () => {
    for (const change of [
        (s) => s.context.splice(3),
        (s) => s.context.pop(),
        (s) => (s.context[4] = row(9, -2990, 'Лазурный vs Зарница')),
        (s) => (s.context[4] = row(9, -2940, 'Портленд vs Зарница')),
        (s) => (s.context[6].ch.source = s.context[5].ch.source),
        (s) => (s.context[5].borrowed = true),
        (s) => (s.context[6].inferred = true),
        (s) =>
            (s.context[6] = row(9, -2600, 'Велта vs Гардения', {
                symbol: false,
            })),
        (s) => s.context.push(row(9, -3000, 'Портленд vs Велта')),
        (s) => (s.context[3] = row(8, -3000, 'Aurora vs Welta')),
    ]) {
        const s = sample();
        change(s);
        assert.deepEqual(compute(s), [], String(change));
    }
});

test('conflicts, missing evidence, additional kickoffs and conflicting class or round block the join', () => {
    for (const change of [
        (s) => (s.hints[0].inferred = true),
        (s) => (s.hints[0].ch.ref = 11),
        (s) => (s.context[0].broadcast = undefined),
        (s) => (s.context[1].inferred = true),
        (s) => (s.context[2].inferred = true),
        (s) => (s.context[1].ch.source = s.context[0].ch.source),
        (s) => (s.context[1].ch.name = s.context[0].ch.name),
        (s) => (s.context[1].ch.slots = s.context[0].ch.slots),
        (s) => (s.context[5].ch.slots = s.context[6].ch.slots),
        (s) => s.hints.push(row(1, -1800, visitor, { typed: false })),
        (s) => s.groups.push([row(11, 800, local, { live: true })]),
        (s) => s.groups.push([row(11, 800, visitor, { live: true })]),
        (s) => s.data.signals.pop(),
        (s) =>
            (s.data.history.aliases.changes[0].broadcast.state = 'likelyLive'),
        (s) => s.context.push(row(10, -1200, local, { live: true })),
        (s) => s.context.push(row(10, -1200, visitor, { live: true })),
        (s) => (s.groups[1][0].identity = 'teams|u18|airing|'),
        (s) => {
            s.groups[1][0].title += ' Round 2';
            s.groups[2][0].title += ' Round 3';
        },
    ]) {
        const s = sample();
        change(s);
        assert.deepEqual(compute(s), [], String(change));
    }
});

test('one-to-many and many-to-one candidates remain separate', () => {
    for (const extra of ['schedule', 'return']) {
        const s = sample(),
            { data, groups } = s;
        if (extra === 'schedule') {
            const other = structuredClone(data.fixtures[0]);
            other.id = 'other';
            for (const part of other.parts) {
                groups.push(structuredClone(groups[part.index]));
                data.events.push(structuredClone(data.events[part.index]));
                const copy = structuredClone(
                    data.history.aliases.changes[part.index - 1]
                );
                part.index = copy.index = groups.length - 1;
                data.history.aliases.changes.push(copy);
            }
            data.fixtures.push(other);
        } else {
            groups.push(structuredClone(groups[0]));
            data.events.push(structuredClone(data.events[0]));
            data.signals.push(
                ...data.signals.map((c) => ({ ...c, index: groups.length - 1 }))
            );
        }
        assert.deepEqual(compute(s), []);
    }
});
