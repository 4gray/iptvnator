// Synthetic teams, channels and schedules only.
import assert from 'node:assert/strict';
import { classifyBroadcasts } from './broadcast';
import { sportsGuideData } from './guide-data';
import { broadcastFor } from './coverage';
import { dayWindow, memoryDb } from './sports.test-helpers';

const hour = 3600000;
function slot(ref, at, extras: any = {}): any {
    const start = at * hour;
    const times = Array.from(
        { length: 15 },
        (_, i) => (i - 8) * hour + ref * 60000
    );
    return {
        start,
        stop: start + 2 * hour,
        key: 'soccer|north/south|class|airing|',
        title: 'Football: North vs South',
        kind: 'unspecified',
        category: '',
        description: '',
        ch: {
            ref,
            channel: ref,
            source: ref,
            name: 'channel' + ref,
            display: 'Station ' + ref,
            earliest: -48 * hour,
            slots: new Map(times.map((t) => [t, {}])),
        },
        ...extras,
    };
}
const marked = { kind: 'markedLive', title: 'Football: North vs South LIVE' };

test('explicit tags, recording markers, older dates and contradictory fields remain distinct', () => {
    const cases = [
        [{ ...marked }, 'live'],
        [{ title: 'Футбол. Північ — Південь. Пряма трансляція' }, 'live'],
        [{ category: 'LIVE' }, 'live'],
        [{ description: 'Прямая трансляция. Финал.' }, 'live'],
        [{ description: 'Watch a live interview later.' }, 'unknown'],
        [{ ...marked, category: 'Replay' }, 'unknown'],
        [
            { kind: 'repeat', title: 'Football: North vs South RE-LIVE' },
            'replay',
        ],
        [{ description: 'В записи.' }, 'replay'],
        [{ kind: 'olderDate' }, 'likelyReplay'],
    ];
    for (const [extras, state] of cases) {
        const row = slot(1, 0, extras);
        classifyBroadcasts([[row]], []);
        assert.equal(row.broadcast.state, state);
    }
});

test('a simultaneous live channel is evidence, not an explicit label on the other channel', () => {
    const anchor = slot(1, 0, marked),
        other = slot(2, 0.25),
        late = slot(3, 0.5);
    classifyBroadcasts([[anchor, other, late]], []);
    assert.equal(other.broadcast.state, 'likelyLive');
    assert.equal(other.broadcast.reason, 'parallel');
    assert.equal(other.broadcast.at, 0);
    assert.equal(late.broadcast.state, 'unknown');
    classifyBroadcasts([[anchor, other]], [slot(2, -4)]);
    assert.equal(other.broadcast.reason, 'conflict');
});

test('a recent prior LIVE or an exact earlier slot supports a probable replay, never a verified replay', () => {
    const first = slot(1, 1, marked);
    const later = slot(2, 6);
    classifyBroadcasts([[later]], [first]);
    assert.equal(later.broadcast.state, 'likelyReplay');
    assert.equal(later.broadcast.reason, 'earlierLive');
    classifyBroadcasts([[later]], [slot(2, 2)]);
    assert.equal(later.broadcast.reason, 'sameListing');
    for (const old of [
        slot(1, -48, marked),
        slot(1, 5, marked),
        slot(1, 1, { ...marked, key: 'other' }),
        slot(2, -30),
    ]) {
        classifyBroadcasts([[later]], [old]);
        assert.equal(later.broadcast.state, 'unknown');
    }
    const secondRound = slot(2, 6, {
        title: 'Football. Round 2. North vs South',
    });
    classifyBroadcasts(
        [[secondRound]],
        [
            slot(1, 1, {
                ...marked,
                title: 'Football. Round 1. North vs South LIVE',
            }),
        ]
    );
    assert.equal(secondRound.broadcast.state, 'unknown');
});

test('without a live marker, independent schedules and an identical later slot are both needed', () => {
    const east = slot(1, 0),
        west = slot(2, 0.1, { title: 'Football: South vs North' }),
        rerun = slot(1, 5);
    classifyBroadcasts([[east, west]], []);
    assert.equal(east.broadcast.state, 'unknown');
    classifyBroadcasts([[east, west]], [rerun]);
    assert.equal(east.broadcast.reason, 'parallelThenRepeat');
    assert.equal(east.broadcast.at, rerun.start);
    assert.equal(west.broadcast.state, 'unknown');
    west.ch.slots = east.ch.slots;
    classifyBroadcasts([[east, west]], [rerun]);
    assert.equal(east.broadcast.state, 'unknown');
    // Starts outside the UI window can still establish that the grids differ.
    west.ch.slots = new Map();
    west.ch.contextStarts = new Set(slot(2, 0).ch.slots.keys());
    classifyBroadcasts([[east, west]], [rerun]);
    assert.equal(east.broadcast.state, 'likelyLive');
    east.ch.earliest = -2 * hour;
    classifyBroadcasts([[east, west]], [rerun]);
    assert.equal(east.broadcast.state, 'unknown');
});

test('only relevant channels contribute to the selected broadcast type, with conservative replay aggregation', () => {
    const row = (state, playlist, start = 0, via = 'id') => ({
        start,
        stop: start + 60,
        broadcast: { state },
        matches: [{ playlist, via }],
    });
    const event = {
        rows: [
            row('live', 'A', 10),
            row('likelyLive', 'B'),
            row('replay', 'C'),
            row('live', 'B', 0, 'name'),
        ],
    };
    assert.equal(broadcastFor(event, '', 'all', 1).state, 'live');
    assert.equal(broadcastFor(event, '', 'exact', 1).state, 'live');
    assert.equal(broadcastFor(event, '', 'now', 1).state, 'likelyLive');
    assert.equal(broadcastFor(event, 'B', 'exact', 1).state, 'likelyLive');
    assert.equal(broadcastFor(event, 'C', 'exact', 1).state, 'replay');
    const recorded = { rows: [row('replay', 'A'), row('likelyReplay', 'B')] };
    assert.equal(broadcastFor(recorded, '', 'exact', 1).state, 'likelyReplay');
    recorded.rows.push(row('unknown', 'C'));
    assert.equal(broadcastFor(recorded, '', 'exact', 1).state, 'unknown');
});

test('history outside the selected local day supplies evidence without adding events or altering IDs', () => {
    const db = memoryDb();
    db.exec(`CREATE TABLE epg_channel_sources(channel_id TEXT,source_url TEXT,display_name TEXT);
        CREATE TABLE epg_programs(channel_id TEXT,source_url TEXT,start TEXT,stop TEXT,title TEXT,category TEXT,description TEXT);
        INSERT INTO epg_channel_sources VALUES ('one','https://one.example','<b>North</b>'),('two','https://two.example','Ocean')`);
    const range = dayWindow('2031-04-04', 1);
    const stamp = (n) => new Date(+range.from + n * hour).toISOString();
    const insert = db.prepare(
        'INSERT INTO epg_programs VALUES (?,?,?,?,?,NULL,NULL)'
    );
    insert.run(
        'two',
        'https://two.example',
        stamp(2),
        stamp(4),
        'Football: North vs South'
    );
    const before = sportsGuideData(db, range);
    insert.run(
        'one',
        'https://one.example',
        stamp(-3),
        stamp(-1),
        'Football: North vs South LIVE'
    );
    const after = sportsGuideData(db, range);
    assert.equal(after.rows, 1);
    assert.equal(before.events[0].rows[0].broadcast.state, 'unknown');
    const event = after.events[0];
    const evidence = event.rows[0].broadcast;
    assert.equal(evidence.state, 'likelyReplay');
    assert.equal(evidence.at, +range.from - 3 * hour);
    assert.equal(event.id, before.events[0].id);
    assert.equal(evidence.channel, '<b>North</b>');
    assert.equal(db.inTransaction, false);
    db.close();
});

test('repeated numbered listings on the same channel support a whole window without creating a fixture link', () => {
    const numbered = { title: 'Football. Round 7. North vs South' };
    const pair = [slot(1, 0, numbered), slot(2, 0)];
    const links = classifyBroadcasts([pair], [slot(1, -72, numbered)]);
    for (const h of pair) {
        assert.equal(h.broadcast.reason, 'sameEpisode');
        assert.equal(h.broadcast.state, 'likelyReplay');
        assert.equal(h.broadcast.refined, true);
        assert.equal(h.broadcast.at, -72 * hour);
        assert.notEqual(links.get(h)?.broadcast?.state, 'live');
    }
    for (const previous of [
        slot(1, -169, numbered),
        slot(3, -72, numbered),
        slot(1, -72, { title: 'Football. Round 8. North vs South' }),
    ]) {
        classifyBroadcasts([pair], [previous]);
        assert.equal(pair[0].broadcast.state, 'unknown');
    }
    classifyBroadcasts(
        [[pair[0], slot(2, 0, { title: 'Football. Round 8. North vs South' })]],
        [slot(1, -72, numbered)]
    );
    assert.equal(pair[0].broadcast.state, 'unknown');
});

test('a full-length slot after a shorter cut needs more than a matching title', () => {
    const longer = slot(1, 0, { stop: 3 * hour });
    classifyBroadcasts([[longer]], [slot(1, -15)]);
    assert.equal(longer.broadcast.reason, 'longerSlot');
    assert.equal(longer.broadcast.state, 'unknown');
    classifyBroadcasts([[longer]], [slot(1, -15, marked)]);
    assert.equal(longer.broadcast.reason, 'earlierLive');
    classifyBroadcasts(
        [[longer]],
        [slot(1, -15), slot(2, -15, { stop: -12 * hour })]
    );
    assert.equal(longer.broadcast.reason, 'sameListing');
});

test('one LIVE and three nonoverlapping reruns support a replay, unlike mirrored slots or a second game', () => {
    const group = [slot(1, 0), slot(2, 0)];
    const original = slot(3, -100, marked);
    const copies = [slot(1, -95), slot(4, -72), slot(4, -26)];
    const classify = (history) => {
        classifyBroadcasts([group], history);
        return group[0].broadcast;
    };
    assert.equal(classify([original, ...copies]).reason, 'repeatRun');
    assert.equal(classify([original, ...copies]).at, original.start);
    assert.equal(
        classify([original, copies[0], slot(2, -95), copies[1]]).state,
        'unknown'
    );
    assert.equal(
        classify([original, ...copies, slot(4, -48, marked)]).state,
        'unknown'
    );
    assert.equal(
        classify([original, ...copies, slot(4, 8, marked)]).state,
        'unknown'
    );
    assert.equal(classify(copies).state, 'unknown');
    assert.equal(
        classify([original, slot(4, -95), ...copies.slice(1)]).state,
        'unknown'
    );
});

test('different lengths and independent schedules can support a probable live window, never a live label', () => {
    const first = slot(1, 0),
        second = slot(2, 0, {
            title: 'Football: South vs North',
            stop: 2.25 * hour,
        });
    const third = slot(3, 0);
    const classify = (group, context = []) => {
        classifyBroadcasts([group], context);
        return first.broadcast;
    };
    assert.equal(classify([first, second]).state, 'unknown');
    assert.equal(classify([first, second, third]).reason, 'threeGrids');
    assert.equal(first.broadcast.state, 'likelyLive');
    assert.equal(
        classify([first, second, third], [slot(4, -0.5)]).state,
        'unknown'
    );
    assert.equal(
        classify([first, second, third], [slot(4, 6, marked)]).state,
        'unknown'
    );
    assert.equal(
        classify([first, second, { ...third, borrowed: true }]).state,
        'unknown'
    );
    assert.equal(
        classify([first, second, { ...third, inferred: true }]).state,
        'unknown'
    );
    third.ch.slots = first.ch.slots;
    assert.equal(classify([first, second, third]).state, 'unknown');
    second.start = 0.1 * hour;
    second.stop = 2.4 * hour;
    assert.equal(classify([first, second]).reason, 'staggered');
    second.stop = 2 * hour;
    assert.equal(classify([first, second]).state, 'unknown');
});

test('one feed needs distinct schedules and another identical showing on the original channel', () => {
    const first = slot(1, 0),
        second = slot(2, 0, { title: 'Football: South vs North' });
    second.ch.source = 1;
    const pair = [first, second];
    classifyBroadcasts([pair], []);
    assert.equal(first.broadcast.state, 'unknown');
    classifyBroadcasts([pair], [slot(1, 6)]);
    assert.equal(first.broadcast.reason, 'twoThenRepeat');
    assert.equal(second.broadcast.reason, 'twoThenRepeat');
    classifyBroadcasts([pair], [slot(1, 6, marked)]);
    assert.equal(first.broadcast.state, 'unknown');
    classifyBroadcasts([pair], [slot(1, 6), slot(3, -5, marked)]);
    assert.equal(first.broadcast.reason, 'earlierLive');
});
