// Synthetic teams, channels and schedules only.
import assert from 'node:assert/strict';
import { prepare } from './broadcast';
import { fixtureView } from './fixtures';
import { detect } from './match';
import { timeConflicts } from './time-conflicts';
import { reviewSchedule, matchCards, watchCards, cardStart } from './cards';
import { broadcastFor } from './coverage';

const hour = 3600000;
const start = +new Date(2032, 4, 18, 13);
const kickoff = start + 2.5 * hour;
function row(ref, at, name = 'Valley', live = false, span = 2): any {
    const title = `★ Football. ${name} vs Oakfield`;
    const programme = {
        title,
        category: live ? 'LIVE' : '',
        description: '',
        start: at,
        stop: at + span * hour,
    };
    const ch = {
        ref,
        channel: ref,
        source: (ref % 2) + 1,
        name: 'grid' + ref,
        display: 'Channel <' + ref + '>',
        slots: new Map(),
    };
    const r: any = { ...detect(programme), ...programme, ch };
    prepare(r);
    r.broadcast ??= { state: 'unknown', reason: 'insufficient' };
    return r;
}
function sample(): any {
    const early = [row(1, start), row(2, start)];
    const live = row(3, kickoff, 'Valley', true);
    const later = [live, row(4, kickoff), row(5, kickoff), row(6, kickoff)];
    const previous = [];
    for (const [i, team] of [
        'Sunrise',
        'Lakeside',
        'Eastport',
        'Hillside',
    ].entries()) {
        const at = start - (2 + 24 * i) * hour;
        previous.push(
            row(1, at, team),
            row(2, at, team),
            row(3, at, team, true)
        );
    }
    for (const r of early)
        for (let i = -5; i < 4; i++) {
            const t = start + i * 2 * hour;
            r.ch.slots.set(t, {
                listing: i ? 'Programme ' + i : r.title,
                stop: t + 2 * hour,
            });
        }
    const alternate = row(3, start, 'Bluffs', true, 2.5);
    const context = [...previous, alternate];
    const groups = [early, later.slice(0, 2), later.slice(2)];
    const events = groups.map((g, index) => ({
        id: 'item' + index,
        title: g[0].title,
        sport: 'soccer',
        count: g.length,
        spread: 0,
        rows: g.map((r) => ({
            start: r.start,
            stop: r.stop,
            title: r.title,
            channel: r.ch.display,
            source: r.ch.source,
            broadcast: r.broadcast,
            matches: [
                {
                    name: 'Network',
                    playlist: index ? 'other' : 'early',
                    via: 'id',
                },
            ],
        })),
    }));
    const f = fixtureView(
        [
            { index: 1, member: 0 },
            { index: 2, member: 1 },
        ],
        later,
        events
    );
    const signals = early.map((_, row) => ({
        index: 0,
        row,
        broadcast: {
            reason: 'laterKickoff',
            state: 'unknown',
            signal: true,
            count: 30,
        },
    }));
    const lookup = () => timeConflicts(groups, context, events, [f], signals);
    return {
        early,
        live,
        later,
        previous,
        alternate,
        context,
        lookup,
        events,
        signals,
        f,
    };
}

test('identical daily grids and independent starts link the disputed programme without double counting simulcasts', () => {
    const s = sample();
    const [link] = s.lookup();
    assert.equal(link.at, kickoff);
    assert.equal(link.identical, 9);
    assert.equal(link.aligned, 4);
    assert.equal(link.compared, 4);
    assert.equal(link.previous, start - 2 * hour);
    assert.equal(link.channels, 4);
    assert.notEqual(link.id, s.f.id);
    assert.doesNotMatch(JSON.stringify(link), /Programme|Valley|Channel/);
    s.early[1].ch.slots.get(start + 2 * hour).listing = 'Different programme';
    assert.deepEqual(s.lookup(), []);
});

test('no association for a systematic offset, a missing neighbour or a mismatched feed', () => {
    for (const edit of [
        (s) =>
            s.previous
                .filter((r) => r.ch.ref === 3)
                .forEach((r) => {
                    r.start += 2.5 * hour;
                    r.stop += 2.5 * hour;
                }),
        (s) =>
            s.previous
                .filter((r) => r.ch.ref === 1)
                .forEach((r) => {
                    r.start += hour;
                    r.stop += hour;
                }),
        (s) => (s.previous[2].start += hour),
        (s) => s.early[0].ch.slots.delete(start),
        (s) => (s.early[0].ch.source = s.early[1].ch.source),
        (s) => (s.early[1].inferred = true),
        (s) => (s.alternate.broadcast.state = 'unknown'),
        (s) => (s.alternate.inferred = true),
        (s) => s.later.forEach((r) => (r.ch.source = 1)),
        (s) => s.context.push(row(7, kickoff + hour, 'Valley', true)),
        (s) => s.context.push(row(8, start)),
        (s) => (s.live.sign.date = '13.05.2032'),
    ]) {
        const s = sample();
        s.early.forEach((r) => (r.sign.date = '18.05.2032'));
        edit(s);
        assert.deepEqual(s.lookup(), [], String(edit));
    }
});

test('inferred live ends require measured support and earlier slots never supply a playable channel', () => {
    const s = sample();
    s.alternate.inferred = s.live.inferred = true;
    s.context.push(row(4, start, 'Bluffs', false, 2.5));
    const data = {
        events: s.events,
        fixtures: [],
        aliasFixtures: [s.f],
        signals: s.signals,
        timing: s.lookup(),
    };
    assert.equal(data.timing.length, 1);
    const before = reviewSchedule(data, true, false, true, true, false);
    const guide = reviewSchedule(data, true, false, true, true, true);
    const slots = guide.events.map((e) => ({
        ...e,
        air: broadcastFor(e, '', 'all'),
    }));
    assert.equal(matchCards(slots, before).length, 2);
    const cards = matchCards(slots, guide);
    assert.equal(cards.length, 1);
    const [card] = cards;
    assert.equal(card.rows.length, 4);
    assert.equal(card.count, 4);
    assert.equal(card.dispute.event.rows[0].start, start);
    assert.equal(card.dispute.event.rows[0].broadcast.state, 'unknown');
    assert.equal(card.parts.length, 2);
    const option = (playlist, mode = 'exact', at = start) =>
        watchCards(cards, playlist, mode, at).results[0];
    assert.equal(option('').watch, 'live');
    assert.equal(cardStart(option('')), kickoff);
    assert.equal(option('early').watch, 'unknown');
    assert.equal(option('early').air.best, undefined);
    assert.equal(option('', 'now').watch, 'unknown');
    assert.equal(option('', 'now', kickoff).watch, 'live');
    assert.equal(option('').dispute.aligned, 4);
    assert.equal(option('').dispute.compared, 4);
    assert.equal(matchCards([slots[0]], guide)[0].id, slots[0].id);
    assert.equal(guide.events[0].id, data.events[0].id);
    assert.equal(data.aliasFixtures[0].dispute, undefined);
    assert.equal(
        reviewSchedule(data, true, false, true, false, true).fixtures[0]
            .dispute,
        undefined
    );
});
