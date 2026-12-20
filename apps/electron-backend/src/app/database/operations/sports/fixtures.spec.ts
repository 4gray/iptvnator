// Synthetic teams, channels and schedules only.
import assert from 'node:assert/strict';
import { classifyBroadcasts } from './broadcast';
import { fixtures } from './fixtures';
import { detect, groupMatches } from './match';

const hour = 3600000;
function slot(at, ref, suffix = '', title = 'Football: North vs South'): any {
    const programme = {
        start: Date.UTC(2031, 3, 4) + at * hour,
        stop: Date.UTC(2031, 3, 4) + (at + 2) * hour,
        title: title + suffix,
        category: '',
        description: '',
        ch: {
            ref,
            channel: ref,
            source: ref,
            display: 'Station',
            slots: new Map(),
        },
    };
    const result = detect(programme);
    assert.ok(result.key);
    return { ...programme, ...result };
}
function merge(shows, context = []): any {
    const groups = groupMatches(shows);
    const links = classifyBroadcasts(groups, context);
    return fixtures(
        groups,
        links,
        groups.map((g) => ({ id: String(g[0].start) }))
    );
}
const indexes = (cards) => cards.map((c) => c.parts.map((p) => p.index));

test('live, simulcast, unmarked replay and explicit repeat across midnight form one schedule', () => {
    const original = slot(22, 1, ' LIVE');
    const simulcast = slot(22.1, 2);
    const replay = slot(25, 3, '', 'Football: South vs North');
    const repeat = slot(30, 1, '. Replay');
    const shows = [replay, simulcast, original, repeat];
    const [card] = merge(shows);
    assert.deepEqual(card.parts, [
        { index: 0 },
        { index: 1, reason: 'earlierLive' },
        { index: 2, reason: 'explicitAfterLive' },
    ]);
    assert.equal(card.count, 3);
    assert.equal(merge(shows.slice().reverse())[0].id, card.id);
    assert.notEqual(merge(shows.slice(0, 3))[0].id, card.id);
});

test('two replays can share one earlier LIVE outside the selection without importing that slot', () => {
    const cards = merge([slot(1, 2), slot(7, 3)], [slot(-5, 1, ' LIVE')]);
    assert.deepEqual(cards[0].parts, [
        { index: 0 },
        { index: 1, reason: 'sharedLive' },
    ]);
    assert.equal(cards[0].count, 2);
});

test('an explicit replay on another channel needs a LIVE, date or game number', () => {
    assert.deepEqual(merge([slot(1, 1), slot(6, 2, '. Replay')]), []);
    assert.deepEqual(
        indexes(merge([slot(1, 1, ' LIVE'), slot(6, 2, '. Replay')])),
        [[0, 1]]
    );
    assert.deepEqual(
        indexes(
            merge([slot(1, 1, '. Game 1'), slot(6, 2, '. Game 1. Replay')])
        ),
        [[0, 1]]
    );
});

test('another LIVE creates a boundary even on the same day and channel', () => {
    const shows = [
        slot(0, 1, ' LIVE'),
        slot(3, 2),
        slot(6, 1, ' LIVE'),
        slot(10, 2),
    ];
    assert.deepEqual(indexes(merge(shows)), [
        [0, 1],
        [2, 3],
    ]);
});

test('unrelated intervening guide rows cannot break or invent a replay link', () => {
    assert.deepEqual(indexes(merge([slot(0, 1), slot(3, 2), slot(6, 1)])), [
        [0, 2],
    ]);
    assert.deepEqual(merge([slot(0, 1), slot(3, 2)]), []);
    // Neither origin wins if the channels of one later group point to different slots.
    assert.deepEqual(
        merge([slot(0, 1), slot(3, 2), slot(6, 1), slot(6, 2)]),
        []
    );
});

test('identical listings do not chain into another day or overlap the earlier game', () => {
    assert.deepEqual(indexes(merge([slot(0, 1), slot(12, 1), slot(24, 1)])), [
        [0, 1],
    ]);
    assert.deepEqual(merge([slot(0, 1), slot(1, 1, '. Replay')]), []);
    assert.deepEqual(merge([slot(0, 1), slot(19, 1)]), []);
});

test('conflicting dates, rounds, sports and categories cannot link through an unnumbered row', () => {
    for (const [before, after] of [
        ['. Round 1 LIVE', '. Round 2. Replay'],
        ['. 04.04.2031 LIVE', '. 03.04.2031. Replay'],
        [' LIVE', '. 01.01.2030. Replay'],
        [' LIVE', '. Women. Replay'],
        [' LIVE', '. U19. Replay'],
    ])
        assert.deepEqual(merge([slot(0, 1, before), slot(4, 1, after)]), []);
    assert.deepEqual(
        merge([
            slot(0, 1, ' LIVE'),
            slot(4, 1, '. Replay', 'Hockey: North vs South'),
        ]),
        []
    );
    assert.deepEqual(
        indexes(
            merge([
                slot(0, 1, '. Game 1 LIVE'),
                slot(5, 1),
                slot(9, 1, '. Game 2. Replay'),
            ])
        ),
        [[0, 1]]
    );
});
