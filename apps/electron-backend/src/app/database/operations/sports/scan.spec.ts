// Synthetic teams, channels and schedules only.
import assert from 'node:assert/strict';
import { scan } from './scan';
import { memoryDb } from './sports.test-helpers';

const from = new Date('2031-04-04T00:00:00.000Z');
const to = new Date('2031-04-05T00:00:00.000Z');

function database(): any {
    const db = memoryDb();
    db.exec(`CREATE TABLE epg_channel_sources(channel_id TEXT, source_url TEXT, display_name TEXT);
    CREATE TABLE epg_programs(channel_id TEXT, source_url TEXT, start TEXT, stop TEXT,title TEXT,category TEXT,description TEXT);
    INSERT INTO epg_channel_sources VALUES ('same','https://one.example','Signal HD'),('same','https://two.example','Signal SD'),('other','https://two.example','Comet');`);
    const insert = db.prepare(
        'INSERT INTO epg_programs VALUES (?,?,?,?,?,?,?)'
    );
    const match = 'Football: Port Vega vs Rif';
    function row(id, src, begin, end, title = match): any {
        insert.run(
            id,
            'https://' + src + '.example',
            new Date(begin + 'Z').toISOString(),
            end ? new Date(end + 'Z').toISOString() : '',
            title,
            null,
            null
        );
    }
    row('same', 'one', '2031-04-04T23:00', null);
    row('same', 'two', '2031-04-04T23:05', '2031-04-05T01:00');
    row(
        'other',
        'two',
        '2031-04-04T23:10',
        '2031-04-05T01:00',
        'Футбол. Риф — Порт Вега'
    );
    row('same', 'one', '2031-04-05T01:00', null, 'Next show');
    row('other', 'two', '2031-04-04T01:00', null);
    return db;
}

test('later untyped copies outside the selection are evidence only and cannot introduce channels or change the grid', () => {
    const db = database();
    db.exec(`INSERT INTO epg_channel_sources VALUES ('coast','https://three.example','Coast');
        INSERT INTO epg_programs VALUES
        ('coast','https://three.example','2031-04-05T23:00:00.000Z','2031-04-06T01:00:00.000Z','Port Vega vs Rif','',''),
        ('coast','https://three.example','2031-04-06T04:00:00.000Z','2031-04-06T06:00:00.000Z','Willow vs Bay','',''),
        ('coast','https://three.example','2031-04-06T15:00:00.000Z','2031-04-06T17:00:00.000Z','Port Vega vs Rif','','');`);
    const result = scan(db, from, to, { linksOnly: true, review: true });
    assert.equal(result.hints.length, 1);
    assert.equal(result.hints[0].sport, undefined);
    assert.equal(result.hints[0].ch.slots.size, 0);
    assert.equal(result.hints[0].ch.contextStarts, undefined);
    assert.equal(result.stats.sources, 2);
    assert.equal(result.stats.rows, 4);
    assert.equal(db.inTransaction, false);
});

test('next start stays source-scoped, crosses midnight, and never repairs a long gap', () => {
    const { stats, hits } = scan(database(), from, to);
    assert.equal(stats.rows, 4);
    assert.equal(stats.missingStop, 2);
    assert.equal(stats.inferred, 1);
    assert.equal(stats.invalid, 1);
    assert.equal(hits.length, 3);
    assert.equal(hits.filter((h) => h.inferred).length, 1);
    assert.equal(new Set(hits.map((h) => h.ch.source)).size, 2);
});

test('rows stored with a provider offset are selected by their instant, not their text', () => {
    const db = database();
    db.exec(`INSERT INTO epg_programs VALUES
        ('other','https://two.example','2031-04-05T01:30:00+03:00','2031-04-05T03:30:00+03:00','Football: Willow vs Bay',NULL,NULL),
        ('other','https://two.example','2031-04-04T22:30:00-03:00','2031-04-05T00:30:00-03:00','Football: Cedar vs Dune',NULL,NULL)`);
    const { hits } = scan(db, from, to);
    const titles = hits.map((h) => h.title);
    assert.ok(titles.includes('Football: Willow vs Bay'));
    assert.ok(!titles.includes('Football: Cedar vs Dune'));
});
