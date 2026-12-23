// Synthetic teams, channels and schedules only.
import assert from 'node:assert/strict';
import { sportsGuideData } from './guide-data';
import { dayWindow, memoryDb } from './sports.test-helpers';
import { matchCards } from './cards';
import { broadcastFor } from './coverage';

const range = dayWindow('2031-04-04', 1);
function sample(): any {
    const db = memoryDb();
    db.exec(`CREATE TABLE epg_channel_sources(channel_id TEXT,source_url TEXT,display_name TEXT);
        CREATE TABLE epg_programs(channel_id TEXT,source_url TEXT,start TEXT,stop TEXT,title TEXT,category TEXT,description TEXT)`);
    const channel = db.prepare(
        'INSERT INTO epg_channel_sources VALUES (?,?,?)'
    );
    const programme = db.prepare(
        'INSERT INTO epg_programs VALUES (?,?,?,?,?,?,?)'
    );
    const stamp = (mins) =>
        new Date(range.from.getTime() + mins * 60000).toISOString();
    const input = [
        [
            'https://one.example/guide?token=fake-abc',
            'Arena <svg onload="sample()">',
        ],
        ['http://two.example/guide', 'Ocean'],
        ['file:///guide.xml', 'File-only'],
        ['/tmp/example.xml', 'Path-only'],
        ['ftp://three.example/guide', 'FTP-only'],
    ];
    for (const [i, [url, name]] of input.entries()) {
        const key = 'private-key-' + i;
        channel.run(key, url, name);
        function row(min, len, title, description = ''): any {
            programme.run(
                key,
                url,
                stamp(min),
                len ? stamp(min + len) : '',
                title,
                null,
                description
            );
        }
        for (let j = 0; j < 10; j++) row(20 * j + i, 15, 'Other');
        if (i === 0) {
            row(
                600,
                120,
                'Футбол. Риф — Порт Вега. Прямая трансляция',
                'http://hidden.example/data token=fake-abc <script>sample()</script>'
            );
            row(760, 100, 'Футбол. Кубок маяков LIVE');
            row(950, 90, 'Футбол. Риф — Порт Вега. Повтор');
            row(1100, 80, 'Vega vs Moon');
        } else if (i === 1) {
            row(610, 0, 'Football', 'Port Vega vs Rif');
            row(725, 12, 'Next');
        } else {
            row(615, 120, 'Football: Port Vega vs Rif');
            row(1100, 80, 'Football: Vega vs Moon');
        }
    }
    return db;
}

test('only imported HTTP(S) guides contribute to matches, inferred sport and grid comparisons', () => {
    const data = sportsGuideData(sample(), range);
    assert.equal(data.rows, 26);
    assert.equal(data.sources, 2);
    assert.equal(data.channels, 2);
    assert.equal(data.events.length, 3);
    const match = data.events.find((e) => e.diverse);
    assert.equal(match.count, 2);
    assert.equal(match.title, 'Риф — Порт Вега');
    assert.equal(match.spread, 10);
    assert.equal(match.sources, 2);
    assert.equal(match.live, true);
    assert.equal(match.rows[1].field, 'description');
    assert.equal(match.rows[1].inferred, true);
    assert.equal(match.rows[1].stop - match.rows[1].start, 115 * 60000);
    assert.ok(data.events.some((e) => e.archive && !e.live));
    const missed = data.events.find((e) => e.missed);
    assert.ok(missed.live);
    assert.doesNotMatch(
        JSON.stringify(data),
        /fake-abc|private-key|\.example|File-only|Path-only|FTP-only|Moon/
    );
    assert.equal(match.rows[1].description, 'Port Vega vs Rif');
});

test('a borrowed sport uses matching earlier titles only in the profile and keeps unrelated guide data private', () => {
    const db = sample();
    const add = db.prepare(`INSERT INTO epg_programs
      SELECT channel_id, source_url, ?, ?, ?, '', '' FROM epg_channel_sources WHERE channel_id=?`);
    const stamp = (minutes) =>
        new Date(+range.from + minutes * 60000).toISOString();
    for (const [i, name] of [
        'Caluna',
        'Stoneridge',
        'Newford',
        'Marford',
    ].entries()) {
        const at = 400 - [0, 7, 4, 2][i] * 1440;
        const title = `${name} vs Northport`;
        add.run(
            stamp(at),
            stamp(at + 120),
            'Football. ' + title,
            'private-key-0'
        );
        add.run(stamp(at), stamp(at + 120), title, 'private-key-1');
    }
    // This channel has no direct sport in the selected window.
    db.exec("DELETE FROM epg_programs WHERE title='Football'");
    const data = sportsGuideData(db, range);
    const [prediction] = data.profiles;
    assert.equal(prediction.broadcast.reason, 'channelWeeklyParallel');
    assert.equal(prediction.broadcast.count, 3);
    const row = data.events[prediction.index].rows[prediction.row];
    assert.ok(row.borrowed);
    assert.equal(row.broadcast.state, 'unknown');
    assert.doesNotMatch(
        JSON.stringify(data),
        /private-key|fake-abc|Stoneridge|Newford|Marford/
    );
});

test('a selected replay has a full schedule but cannot inherit an excluded LIVE badge or vote', () => {
    const data = sportsGuideData(sample(), range);
    const slots = data.events
        .filter((e) => !e.missed)
        .map((e) => ({ ...e, air: broadcastFor(e, '', 'all') }));
    const [live, replay] = slots;
    const [card] = matchCards([replay], data);
    assert.equal(card.air.state, 'replay');
    assert.equal(card.focus.id, replay.id);
    assert.equal(card.included, 1);
    assert.deepEqual(
        card.parts.map((p) => p.inScope),
        [false, true]
    );
    assert.equal(card.count, 2);
    assert.notEqual(card.id, live.id);
    assert.notEqual(card.id, replay.id);
    assert.equal(matchCards(slots, data)[0].id, card.id);
    assert.equal(matchCards(slots, data)[0].included, 2);
    assert.equal(matchCards(slots, data)[0].air.state, 'live');
    assert.equal(matchCards([], data).length, 0);
    assert.equal(card.parts.length, 2);
    assert.equal(card.rows.length, 3);
    assert.doesNotMatch(JSON.stringify(card), /private-key|fake-abc/);
});
test('an unchanged group has a stable review ID and loses it when a channel changes', () => {
    const db = sample();
    const match = () =>
        sportsGuideData(db, range).events.find((e) => e.diverse);
    const id = match().id;
    assert.match(id, /^[a-f0-9]{32}$/);
    assert.equal(match().id, id);
    db.exec(
        "UPDATE epg_channel_sources SET display_name='Wave' WHERE display_name='Ocean'"
    );
    assert.notEqual(match().id, id);
});
