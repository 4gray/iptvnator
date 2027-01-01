// Synthetic teams, channels and schedules only.
import assert from 'node:assert/strict';
import {
    channelSignal,
    detect,
    groupMatches,
    resolveUnknownSports,
} from './match';
import { gridIndex, gridRelation, hasDifferentGrid } from './measure';

const start = Date.parse('2031-04-04T19:15Z');
const minute = 60_000;
const fixture = 'Футбол. Лига маяков. «Порт Вега» — «Риф»';
function get(title, extra: any = {}): any {
    return detect({ title, start, stop: start + 120 * minute, ...extra });
}
function hit(title, offset = 0, duration = 120): any {
    const item = get(title);
    assert.ok(item.key);
    return {
        ...item,
        title,
        start: start + offset * minute,
        stop: start + (offset + duration) * minute,
    };
}

test('matches home/away order, transliteration, diacritics and typography', () => {
    const a = get(fixture);
    assert.equal(a.sport, 'soccer');
    assert.equal(a.pair, 'portvega/rif');
    for (const name of [
        'Football: Rif vs. Port Véga LIVE',
        'Футбол. Риф (Берег) – Порт Вега. Тур 2',
        'Футбол: Порт Вега - Риф',
        'Футбол. Серия А. Порт Вега - Риф',
        '⚽ Fußball: FC Port Vega gegen Rif',
    ]) {
        assert.equal(get(name).key, a.key);
    }
});
test('category, channel, or short description can supply a missing signal', () => {
    const category = 'Баскетбол';
    const expected = get('Баскетбол. Вега — Полюс');
    assert.equal(get('Вега — Полюс', { category }).key, expected.key);
    assert.equal(
        get('Вега — Полюс', { channelSport: channelSignal('Basketball HD') })
            .key,
        expected.key
    );
    const fromDesc = get('Баскетбол. Тур 12', {
        description: 'Полюс - Вега. Арена',
    });
    assert.equal(fromDesc.key, expected.key);
    assert.equal(fromDesc.field, 'description');
    assert.equal(
        get('Лига', { category, description: 'Обзор. Вега — Полюс' }).skip,
        'noPair'
    );
});
test('rejects editorial coverage, non-sports, incomplete and ambiguous pairings', () => {
    for (const title of [
        'Новости футбола. Порт Вега — Риф',
        'Теннис. Обзор: Порт Вега — Риф',
        'Football: Highlights. Port Vega v Rif',
        'Вега - Риф',
        'Футбол. Тур 13',
        'Баскетбол. Полюс — Полюс',
        'Футбол. Вега - Полюс - Риф',
        'Футбол. Финал - Прямая трансляция',
        'Хоккей. 2029 — 2030',
        'Кино. Вега — Полюс',
    ]) {
        assert.ok(get(title).skip, title);
    }
    assert.equal(get(fixture, { stop: start + 12 * minute }).skip, 'duration');
    assert.equal(get(fixture, { stop: start - 1 }).skip, 'duration');
});
test('different sports, variants and divisions stay separate', () => {
    const titles = [
        'Футбол',
        'Футбол. Женщины',
        'Футбол. U19',
        'Футбол. U21',
        'Футзал',
        'Хоккей',
        'Волейбол',
        'Баскетбол',
        'Баскетбол 3x3',
        'Теннис',
        'Настольный теннис',
        'Гандбол',
        'Регби',
        'Американский футбол',
        'Водное поло',
        'Бейсбол',
    ];
    const rows = titles.map((s) => hit(s + '. Вега — Полюс'));
    assert.equal(groupMatches(rows).length, titles.length);
});
test('separates replays and dated listings without asserting live by default', () => {
    const unmarked = hit(fixture);
    const live = hit(fixture + '. Прямая трансляция');
    const repeat = hit(fixture + '. Повтор');
    const old = hit(fixture + ' (01.04.2031)');
    assert.deepEqual(
        [unmarked.kind, live.kind, repeat.kind, old.kind],
        ['unspecified', 'markedLive', 'repeat', 'olderDate']
    );
    assert.equal(groupMatches([live, repeat, old, unmarked]).length, 3);
});
test('cluster has a bounded spread and pairwise intersection even across midnight', () => {
    const a = hit(fixture, 250),
        b = hit(fixture, 280),
        c = hit(fixture, 310);
    assert.deepEqual(groupMatches([c, b, a]), [[a, b], [c]]);
    assert.equal(groupMatches([a, b], 10).length, 2);
    assert.equal(
        groupMatches([hit(fixture, 0, 40), hit(fixture, 30, 40)]).length,
        2
    );
    assert.equal(groupMatches([hit(fixture), hit(fixture, 24 * 60)]).length, 2);
});

function channel(ref, source, name, offset = 0): any {
    const slots = new Map(
        Array.from({ length: 10 }, (_, i) => [
            i + offset,
            { stop: i + offset + 1 },
        ])
    );
    return { ref, source, name, channel: ref, slots };
}
test('distinguishes schedule copies, sparse schedules and independent grids', () => {
    const a = channel(1, 1, 'north'),
        b = channel(2, 2, 'north'),
        c = channel(3, 2, 'west', 2),
        d = channel(4, 2, 'south', 6);
    assert.equal(gridRelation(a.slots, b.slots), 'equal');
    assert.equal(gridRelation(a.slots, c.slots), 'similar');
    assert.equal(gridRelation(a.slots, new Map()), 'sparse');
    const rows = [a, b, c, d].map((ch, i) => ({
        ...hit(i === 3 ? 'Football. Rif vs Port Vega' : fixture, i * 5),
        ch,
    }));
    const grid = gridIndex();
    assert.equal(hasDifferentGrid([rows[0], rows[0]], grid), false);
    assert.equal(hasDifferentGrid(rows.slice(0, 2), grid), false);
    assert.equal(hasDifferentGrid(rows.slice(0, 3), grid), false);
    assert.equal(
        hasDifferentGrid(rows, grid, (x, y) => x.ch.source !== y.ch.source),
        true
    );
    assert.equal(
        hasDifferentGrid(
            rows,
            grid,
            (x, y) => x.title === y.title && x.start === y.start
        ),
        false
    );
});
test('sport inference needs the same two participants and an unambiguous independent anchor', () => {
    const soccer = { ...hit(fixture), ch: channel(1, 1, 'north') };
    const hockey = {
        ...hit('Хоккей. Риф — Порт Вега'),
        ch: channel(2, 2, 'west'),
    };
    const unknown = {
        ...get('Rif vs Port Vega', { allowUnknown: true }),
        start: start + 10 * minute,
        ch: channel(3, 2, 'south'),
    };
    const [resolved] = resolveUnknownSports([soccer], [unknown]);
    assert.equal(resolved.key, soccer.key);
    assert.equal(resolved.borrowed, true);
    assert.deepEqual(resolveUnknownSports([soccer, hockey], [unknown]), []);
    assert.deepEqual(
        resolveUnknownSports([soccer], [{ ...unknown, ch: soccer.ch }]),
        []
    );
    assert.deepEqual(
        resolveUnknownSports(
            [soccer],
            [{ ...unknown, start: start + 11 * minute }]
        ),
        []
    );
    assert.deepEqual(
        resolveUnknownSports([resolved], [{ ...unknown, ch: soccer.ch }]),
        []
    );
    assert.deepEqual(
        resolveUnknownSports(
            [soccer],
            [{ ...unknown, ...get('Rif vs Vega', { allowUnknown: true }) }]
        ),
        []
    );
});

test('groups a pre-game studio slot with the game it ends with', () => {
    const game = 'Football. Rif vs Port Vega';
    assert.equal(groupMatches([hit(game, -45, 165), hit(game)]).length, 1);
    assert.equal(groupMatches([hit(game, -45, 120), hit(game)]).length, 2);
});
