// Synthetic teams, channels and schedules only.
import assert from 'node:assert/strict';
import { classifyBroadcasts } from './broadcast';
import { aliasFixtures } from './aliases';
import { fixtures } from './fixtures';
import { detect, groupMatches } from './match';
import { matchCards, watchCards } from './cards';
import { broadcastFor } from './coverage';

const minute = 60000;
const short = 'Football: Newford vs Reelport';
const full = 'Football: Newford United vs Reelport City';
const alternate = 'Футбол. Рилпорт Сити — Ньюфорд Юнайтед';
function hit(title, ref, at = 0, duration = 120, options: any = {}): any {
    const start = Date.UTC(2031, 3, 4, 12) + at * minute;
    const item = {
        title,
        start,
        stop: start + duration * minute,
        category: '',
        description: '',
        ch: {
            ref,
            channel: ref,
            source: ref,
            display: 'Station ' + ref,
            slots: new Map(),
        },
        ...options,
    };
    const result = detect(item);
    assert.ok(result.key, title);
    return { ...item, ...result };
}

function schedule(...items): any {
    const groups = groupMatches(items);
    const links = classifyBroadcasts(groups, []);
    const events = groups.map((group) => ({
        id: group
            .map((r) => r.ch.ref)
            .sort()
            .join('-'),
        title: group[0].title,
        sport: group[0].sport,
        count: group.length,
        spread: 0,
        rows: group.map((r) => ({
            start: r.start,
            stop: r.stop,
            channel: r.ch.display,
            source: r.ch.source,
            title: r.title,
            broadcast: r.broadcast,
            matches: [{ playlist: 'p' + r.ch.ref, via: 'id', name: 'Station' }],
        })),
    }));
    const strict = fixtures(groups, links, events);
    const aliases = aliasFixtures(groups, strict, events);
    const slots = events.map((e) => ({
        ...e,
        air: broadcastFor(e, '', 'exact', 0),
    }));
    return {
        slots,
        data: { events, fixtures: strict, aliasFixtures: aliases },
    };
}
function merges(...items): any {
    return schedule(...items).data.aliasFixtures.filter(
        (f) => f.parts[0].member !== undefined
    );
}

test('compares both spellings, word boundaries, suffixes, abbreviations and reversed sides', () => {
    for (const title of [
        full,
        alternate,
        'Football: Reelport vs Newford Utd',
        'Football: SC Reelport vs Newford Athletic',
    ])
        assert.equal(merges(hit(short, 1), hit(title, 2, 5)).length, 1, title);
    assert.equal(
        merges(
            hit('Football: Silverham vs Caluna', 1),
            hit('Футбол. Калуна — Силверхем', 2)
        ).length,
        1
    );
    assert.equal(
        merges(
            hit('Football: Newford Hornets vs Caluna', 1),
            hit('Футбол. Калуна — Ньюфорд Горнетс', 2)
        ).length,
        1
    );
});

test('no partial words, shared suffix alone, competing long names or two weak vowel matches', () => {
    for (const [a, b] of [
        [short, 'Football: Newfordia vs Reelport'],
        [short, 'Football: Newford vs Bridge'],
        [full, 'Football: Newford City vs Reelport City'],
        [full, 'Football: United vs Reelport'],
        [short, 'Football: Newford II vs Reelport'],
        [short, 'Football: Newford B vs Reelport'],
        [short, 'Football: Newford 04 vs Reelport'],
        ['Football: Silverham vs Avalorn', 'Футбол. Силверхем — Авалерн'],
        [
            'Football: Newford vs Newford City',
            'Football: Newford United vs Newford',
        ],
    ])
        assert.equal(merges(hit(a, 1), hit(b, 2)).length, 0, b);
});

test('an ambiguous middle spelling cannot link two clubs, independent of arrival order', () => {
    const a = hit(short, 1),
        b = hit(full, 2),
        c = hit('Football: Newford City vs Reelport', 3);
    assert.equal(merges(a, b, c).length, 0);
    assert.equal(merges(c, a, b).length, 0);
    const series = [hit(short, 1), hit(full, 2, 10), hit(alternate, 3, 20)];
    assert.equal(merges(...series).length, 0);
});

test('sport, class, episode and full-slot overlap constrain the comparison', () => {
    for (const [a, b] of [
        [hit(short, 1), hit(full.replace('Football', 'Hockey'), 2)],
        [hit(short, 1), hit(full + '. Women', 2)],
        [hit(short, 1), hit(full + '. U19', 2)],
        [hit(short + '. Round 1', 1), hit(full + '. Round 2', 2)],
        [hit(short + '. 04.04.2031', 1), hit(full + '. 03.04.2031', 2)],
        [hit(short, 1), hit(full + '. Replay', 2)],
        [hit(short, 1), hit(full, 2, 16)],
        [hit(short, 1), hit(full, 2, 0, 75)],
        [hit(short, 1), hit(full, 1)],
        [hit(short, 1), hit(full, 2, 0, 120, { borrowed: true })],
        [hit(short, 1), hit(full, 2, 0, 120, { inferred: true })],
        [hit(short, 1), hit(full + ' LIVE', 2, 0, 120, { inferred: true })],
    ])
        assert.equal(merges(a, b).length, 0, b.title);
    assert.equal(merges(hit(short, 1), hit(full, 2, 15)).length, 1);
    assert.equal(
        merges(
            hit(short, 1),
            hit(full + ' LIVE', 2, 0, 120, { inferred: true }),
            hit(full, 3, 0, 115, { borrowed: true })
        ).length,
        1
    );
});

test('never transfers a known LIVE to another playlist or changes individual broadcast labels', () => {
    const { slots, data } = schedule(
        hit(short + ' LIVE', 1),
        hit(full, 2, 5),
        hit(alternate, 3, 10)
    );
    const strict = matchCards(slots, data);
    const [match] = matchCards(slots, data, true);
    assert.equal(strict.length, 3);
    assert.equal(match.removed, 2);
    assert.equal(match.variants.length, 3);
    assert.equal(match.count, 3);
    assert.deepEqual(
        match.rows.map((r) => r.broadcast.state),
        ['live', 'unknown', 'unknown']
    );
    assert.equal(watchCards([match], '', 'exact', 0).totals.live, 1);
    assert.equal(watchCards([match], 'p2', 'exact', 0).totals.unknown, 1);
    assert.equal(watchCards([match], 'p3', 'exact', 0).totals.unknown, 1);
    const [limited] = matchCards([slots[1]], data, true);
    assert.equal(limited.id, match.id);
    assert.equal(limited.removed, 0);
    assert.equal(limited.included, 1);
    assert.equal(limited.parts.length, 3);
    assert.ok(!strict.some((c) => c.id === match.id));
    assert.ok(match.variants.length > 1);
});

test('counts strict cards, preserves replays and rejects a link via a later replay', () => {
    const early = hit(short + ' LIVE', 1);
    const later = hit(short, 1, 250);
    const alt = hit(full, 2, 5);
    const { slots, data } = schedule(early, later, alt);
    assert.equal(data.fixtures.length, 1);
    const [card] = matchCards(slots, data, true);
    assert.equal(card.removed, 1);
    assert.equal(card.parts.length, 3);
    assert.deepEqual(
        card.parts.map((p) => p.reason),
        [undefined, undefined, 'earlierLive']
    );
    assert.equal(card.id, merges(alt, later, early)[0].id);
    assert.notEqual(card.id, data.fixtures[0].id);
    assert.equal(merges(early, later, hit(full, 2, 250)).length, 0);
    assert.equal(
        merges(
            hit(short + ' LIVE', 1),
            hit(full, 2, 5),
            hit(full + ' LIVE', 3, -240)
        ).length,
        0
    );
});

test('joins a slot that opens with a pre-game studio and ends with the game', () => {
    // 30 minutes of studio in front, the same final whistle.
    assert.equal(merges(hit(full, 2, -30, 150), hit(short, 1)).length, 1);
    assert.equal(merges(hit(full, 2, -45, 165), hit(short, 1)).length, 1);
    // An earlier slot of the same length is another showing, not a studio.
    assert.equal(merges(hit(full, 2, -30, 120), hit(short, 1)).length, 0);
    assert.equal(merges(hit(full, 2, -50, 170), hit(short, 1)).length, 0);
});
