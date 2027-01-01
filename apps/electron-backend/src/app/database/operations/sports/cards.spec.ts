// Synthetic teams, channels and schedules only.
import assert from 'node:assert/strict';
import { cardStart, matchCards, sameResults, watchCards } from './cards';
import { broadcastFor } from './coverage';

function airing(state, start = 0, playlist = 'M3U 1', via = 'id'): any {
    return {
        start,
        stop: start + 100,
        broadcast: { state, reason: 'title' },
        source: 1,
        channel: 'Wind <test>',
        title: 'Football: Bay vs Hill',
        matches: playlist ? [{ playlist, via, name: 'Arena' }] : [],
    };
}
function event(id, ...rows): any {
    return {
        id,
        rows,
        count: 1,
        sport: 'soccer',
        title: 'Bay — Hill',
        sources: 1,
        spread: 0,
    };
}

test('one vote per match, including likely evidence, with unknown ahead of replay', () => {
    const cards = [
        event('a', airing('replay'), airing('likelyLive'), airing('live')),
        event('b', airing('likelyLive'), airing('unknown')),
        event('c', airing('likelyReplay'), airing('replay')),
        event('d', airing('replay')),
        event('e', airing('unknown'), airing('replay')),
    ];
    const { results, totals, marked, recorded } = watchCards(
        cards,
        '',
        'exact',
        20
    );
    assert.deepEqual(totals, { live: 2, replay: 2, unknown: 1, unmatched: 0 });
    assert.deepEqual(
        results.map((c) => c.watch),
        ['live', 'live', 'replay', 'replay', 'unknown']
    );
    assert.equal(marked, 1);
    assert.equal(recorded, 1);
});

test('only manual and exact channels from the chosen playlist supply LIVE evidence', () => {
    const cards = [
        event(
            'a',
            airing('live', 0, 'M3U 2', 'manual'),
            airing('likelyReplay', 500)
        ),
        event(
            'b',
            airing('live', 0, 'M3U 1', 'name'),
            airing('unknown', 0, '')
        ),
    ];
    const all = watchCards(cards, '', 'all', 0);
    assert.deepEqual(all.totals, {
        live: 1,
        replay: 0,
        unknown: 0,
        unmatched: 1,
    });
    const { results, totals } = watchCards(cards, 'M3U 1', 'all', 0);
    assert.deepEqual(totals, { live: 0, replay: 1, unknown: 0, unmatched: 1 });
    assert.equal(cardStart(results[0]), 500);
    assert.equal(results[1].watch, 'unmatched');
});

test('a linked extra showing qualifies for the match verdict only on mapped channels', () => {
    const live = event(
        'a',
        airing('live', 0, ''),
        airing('likelyLive', 5, 'M3U 2')
    );
    const replay = event('b', airing('likelyReplay', 500));
    const events = [live, replay];
    const fixtures = [
        {
            id: 'fixture',
            count: 2,
            parts: [{ index: 0 }, { index: 1, reason: 'earlierLive' }],
        },
    ];
    const cards = matchCards(
        [{ ...replay, air: broadcastFor(replay, '', 'exact', 0) }],
        { events, fixtures }
    );
    const [card] = watchCards(cards, '', 'exact', 0).results;
    assert.equal(card.air.state, 'likelyLive');
    assert.equal(cardStart(card), 5);
    assert.equal(card.included, 1);
    assert.equal(card.parts[0].inScope, false);
    assert.equal(card.parts[0].air.state, 'likelyLive');
    assert.equal(
        watchCards(cards, '', 'remaining', 105).results[0].parts[0].ended,
        true
    );
    assert.equal(
        watchCards(cards, 'M3U 1', 'exact', 0).results[0].watch,
        'replay'
    );
    assert.equal(
        watchCards(cards, '', 'remaining', 105).results[0].watch,
        'replay'
    );
});

test('time filters remove finished LIVE options without removing future repeats or retaining expired matches', () => {
    const cards = [
        event('a', airing('live'), airing('likelyReplay', 200)),
        event('b', airing('unknown')),
    ];
    const check = (mode, now) => watchCards(cards, '', mode, now).results;
    const before = check('remaining', 99);
    assert.deepEqual(
        before.map((c) => c.watch),
        ['live', 'unknown']
    );
    assert.ok(sameResults(before, check('remaining', 99)));
    assert.equal(check('remaining', 100)[0].watch, 'replay');
    assert.equal(check('remaining', 100).length, 1);
    assert.equal(check('remaining', 300).length, 0);
    assert.equal(check('now', 100).length, 0);
    assert.equal(check('now', 200)[0].watch, 'replay');
    assert.equal(check('later', 100)[0].watch, 'replay');
    assert.equal(check('past', 100)[0].watch, 'live');
    assert.equal(check('exact', 300)[0].watch, 'live');
    assert.ok(!sameResults(check('now', 200), check('exact', 200)));
});

test('the refinement filter counts only changed match decisions in the selected playlist and time range', () => {
    const improved = (state) => {
        const row = airing(state);
        row.broadcast = {
            state,
            refined: true,
            reason: state === 'likelyLive' ? 'threeGrids' : 'repeatRun',
        };
        return row;
    };
    const cards = [
        event('a', improved('likelyLive'), airing('replay', 200)),
        event('b', improved('likelyReplay'), airing('replay')),
        event('c', improved('likelyReplay'), airing('unknown')),
        event('d', improved('likelyLive'), airing('live', 0, 'M3U 2')),
        event('e', airing('live')),
    ];
    const result = watchCards(cards, '', 'exact', 0, true);
    assert.equal(result.refinedCount, 2);
    assert.deepEqual(
        result.results.map((c) => c.id),
        ['a', 'b']
    );
    assert.deepEqual(result.totals, {
        live: 1,
        replay: 1,
        unknown: 0,
        unmatched: 0,
    });
    assert.equal(watchCards(cards, 'M3U 1', 'exact', 0, true).refinedCount, 3);
    assert.equal(watchCards(cards, '', 'remaining', 100, true).refinedCount, 0);
    assert.ok(
        result.results[0].air.rows.some(
            (r) => r.broadcast.reason === 'threeGrids'
        )
    );
});
