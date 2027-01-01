// Synthetic teams, channels and schedules only.
import assert from 'node:assert/strict';
import { sportsGuideData } from './guide-data';
import { dayWindow, memoryDb } from './sports.test-helpers';
import type { SportsCatalogOptions } from './sports.types';
import { availability, coverage } from './coverage';

const range = dayWindow('2031-04-04', 1);
const alpha = 'https://alpha.example/guide';
const beta = 'https://beta.example/guide';
const addr = 'https://stream.example/private-stream';
function fixture(): any {
    const db = memoryDb();
    db.exec(`CREATE TABLE epg_channel_sources(channel_id TEXT,source_url TEXT,display_name TEXT);
        CREATE TABLE epg_channel_names(channel_id TEXT,source_url TEXT,display_name TEXT);
        CREATE TABLE epg_channel_mappings(channel_key TEXT,epg_channel_id TEXT);
        CREATE TABLE epg_programs(channel_id TEXT,source_url TEXT,start TEXT,stop TEXT,title TEXT,category TEXT,description TEXT);
        CREATE TABLE playlists(id TEXT PRIMARY KEY,type TEXT,position INTEGER,epg_urls TEXT,disabled_epg_urls TEXT,payload TEXT,serverUrl TEXT,username TEXT,password TEXT);
        CREATE TABLE playlist_payloads(playlist_id TEXT,payload TEXT);
        CREATE TABLE playlist_document_meta(playlist_id TEXT,meta TEXT);
        CREATE TABLE categories(id INTEGER,playlist_id TEXT,type TEXT,hidden INTEGER,locked INTEGER,xtream_id INTEGER);
        CREATE TABLE content(category_id INTEGER,title TEXT,epg_channel_id TEXT,xtream_id INTEGER,type TEXT,direct_source TEXT);
        INSERT INTO playlists(id,type) VALUES ('owner-a','m3u-url'),('owner-b','m3u-text'),('provider-a','xtream'),('provider-b','xtream'),('portal','stalker');`);
    const stamp = (mins) =>
        new Date(range.from.getTime() + mins * 60000).toISOString();
    const insert = db.prepare(
        'INSERT INTO epg_programs VALUES(?,?,?,?,?,NULL,NULL)'
    );
    for (const [i, [key, source, name]] of [
        ['shared', alpha, 'Ocean'],
        ['shared', beta, 'Tides'],
        ['other', alpha, 'Wind'],
        ['third', alpha, 'Sun'],
    ].entries()) {
        db.prepare('INSERT INTO epg_channel_sources VALUES(?,?,?)').run(
            key,
            source,
            name
        );
        for (let j = 0; j < 9; j++)
            insert.run(
                key,
                source,
                stamp(10 * j + i),
                stamp(10 * j + 8 + i),
                'Filler'
            );
        insert.run(
            key,
            source,
            stamp(600 + i * 4),
            stamp(720 + i * 5),
            'Football: North vs South LIVE'
        );
    }
    db.prepare('INSERT INTO epg_channel_names VALUES(?,?,?)').run(
        'third',
        alpha,
        'Sun Solar'
    );
    db.prepare('UPDATE playlists SET epg_urls=? WHERE id=?').run(
        JSON.stringify([alpha]),
        'owner-a'
    );
    return {
        db,
        read: (options: SportsCatalogOptions = {}) =>
            sportsGuideData(db, range, options),
    };
}
let nextItem = 0;
function stream(name, id, extra: any = {}): any {
    return { id: 'item-' + ++nextItem, name, url: addr, tvg: { id }, ...extra };
}
test('M3U source scopes, overrides and visibility control exact coverage without changing review identity', () => {
    nextItem = 0;
    const { db, read } = fixture();
    const original = read().events[0];
    db.prepare('INSERT INTO playlist_payloads VALUES(?,?)').run(
        'owner-a',
        JSON.stringify({
            playlist: {
                items: [
                    stream('First <img>', 'shared'),
                    stream('First <img>', 'shared'),
                    stream('Radio', 'other', { radio: 'true' }),
                    stream('No address', 'other', { url: '' }),
                    stream('Hidden', 'other', {
                        group: { title: 'Hidden group' },
                    }),
                    stream('Mapped', 'legacy'),
                    stream('Old override', 'other'),
                    stream('Alias', '', { tvg: { name: 'Sun Solar HD' } }),
                ],
            },
        })
    );
    db.prepare('INSERT INTO playlist_document_meta VALUES(?,?)').run(
        'owner-a',
        JSON.stringify({ hiddenGroupTitles: ['Hidden group'] })
    );
    db.prepare('UPDATE playlists SET payload=? WHERE id=?').run(
        JSON.stringify({
            items: [
                stream('Not unique', 'shared'),
                stream('Disabled', 'third'),
            ],
        }),
        'owner-b'
    );
    db.prepare('UPDATE playlists SET disabled_epg_urls=? WHERE id=?').run(
        JSON.stringify([alpha]),
        'owner-b'
    );
    db.exec(
        "INSERT INTO epg_channel_mappings VALUES ('legacy','third'),('other','unavailable')"
    );
    const data = read();
    const event = data.events[0];
    assert.equal(event.diverse, true);
    assert.equal(original.id, event.id);
    const [a, b, c, d] = event.rows;
    assert.deepEqual(a.matches, [
        { name: 'First <img>', playlist: 'owner-a', via: 'id', item: 'item-1' },
    ]);
    assert.deepEqual(
        b.matches.map((m) => m.name),
        ['Not unique']
    );
    assert.deepEqual(c.matches, []);
    assert.deepEqual(
        d.matches.map((m) => m.via),
        ['manual', 'name']
    );
    assert.doesNotMatch(
        JSON.stringify(data),
        /private-stream|\.example|legacy|Hidden group/
    );
    assert.equal(db.inTransaction, false);
    db.exec("UPDATE playlists SET disabled_epg_urls=NULL WHERE id='owner-b'");
    const unscoped = read().events[0];
    assert.deepEqual(unscoped.rows[1].matches, []);
    assert.equal(unscoped.rows[0].matches.length, 1);
});
test('Xtream uses eligible live streams and provider-scoped overrides, rejecting ambiguous aliases', () => {
    const { db, read } = fixture();
    db.exec(`UPDATE playlists SET serverUrl='https://portal.example',username='private-user',password='private-pass' WHERE id='provider-a';
        INSERT INTO categories(id,playlist_id,type,hidden,locked) VALUES(1,'provider-a','live',0,0),(2,'provider-b','live',0,0),(3,'provider-a','live',0,1),(4,'provider-a','live',1,0);
        INSERT INTO epg_channel_mappings VALUES ('xtream:provider-a:10','other');
        INSERT INTO content VALUES(1,'Mapped','third',10,'live',NULL),(2,'Direct','third',10,'live','https://stream.example/direct'),
        (1,'Movie','third',11,'movie',NULL),(1,'Zero','other',0,'live',NULL),(3,'Restricted','other',12,'live',NULL),
        (4,'Hidden','other',13,'live',NULL),(2,'No account','other',14,'live',NULL),(1,'Sun Solar FHD',NULL,15,'live',NULL),
        (1,'Sun Solar +1',NULL,16,'live',NULL),(1,'Duplicate','shared',17,'live',NULL);`);
    const data = read();
    const [a, b, c, d] = data.events[0].rows;
    assert.equal(data.catalog.stalker, 1);
    assert.deepEqual(a.matches, []);
    assert.deepEqual(b.matches, []);
    assert.deepEqual(c.matches, [
        { playlist: 'provider-a', name: 'Mapped', via: 'manual', item: '10' },
    ]);
    assert.deepEqual(
        d.matches.map((m) => [m.name, m.via]),
        [
            ['Direct', 'id'],
            ['Sun Solar FHD', 'name'],
        ]
    );
    assert.doesNotMatch(
        JSON.stringify(data),
        /private-user|private-pass|\.example/
    );
    db.prepare(
        "INSERT INTO epg_channel_names VALUES('other',?,'Sun Solar')"
    ).run(alpha);
    assert.equal(read().events[0].rows[3].matches.length, 1);
});
test('parental lock state, locked M3U groups and an unreadable lock store withhold channels', () => {
    nextItem = 0;
    const { db, read } = fixture();
    db.exec(`UPDATE playlists SET serverUrl='https://portal.example',username='private-user',password='private-pass' WHERE id='provider-a';
        INSERT INTO categories(id,playlist_id,type,hidden,locked) VALUES(3,'provider-a','live',0,1);
        INSERT INTO content VALUES(3,'Restricted','other',12,'live',NULL);`);
    db.prepare('UPDATE playlists SET payload=? WHERE id=?').run(
        JSON.stringify({
            items: [stream('Kids', 'third', { group: { title: 'Family' } })],
        }),
        'owner-b'
    );
    const names = (options) =>
        read(options)
            .events[0].rows.flatMap((r) => r.matches)
            .map((m) => m.name)
            .sort();
    // A missing state withholds, as a newly added surface must.
    assert.deepEqual(names({}), ['Kids']);
    assert.deepEqual(names({ lockActive: true }), ['Kids']);
    assert.deepEqual(names({ lockActive: false }), ['Kids', 'Restricted']);
    assert.deepEqual(
        names({
            lockActive: true,
            lockedM3uGroups: { 'owner-b': ['Family'] },
        }),
        []
    );
    assert.deepEqual(
        names({
            lockActive: true,
            lockedM3uGroups: { 'owner-a': ['Family'] },
        }),
        ['Kids']
    );
    assert.deepEqual(names({ lockActive: false, withhold: true }), []);
    assert.deepEqual(read({ withhold: true }).catalog.lists, []);
});
test('coverage counts each event once and uses only exact, in-scope slots for time boundaries', () => {
    const id = { playlist: 'M3U 1', via: 'id' },
        manual = { playlist: 'M3U 2', via: 'manual' },
        hint = { playlist: 'Xtream 1', via: 'name' };
    const slot = (start, stop, ...matches) => ({ start, stop, matches });
    const e = {
        rows: [slot(0, 10, id, id), slot(5, 15, manual), slot(5, 20, hint)],
    };
    const events = [e, { rows: [slot(7, 12, hint)] }, { rows: [slot(0, 20)] }];
    assert.deepEqual(coverage(events, '', 5).totals, {
        all: 3,
        exact: 1,
        now: 1,
        later: 0,
        past: 0,
        suggested: 1,
        missing: 1,
    });
    assert.deepEqual(coverage(events, '', 5).byPlaylist.get('M3U 1'), {
        exact: 1,
        suggested: 0,
    });
    assert.deepEqual(availability(e, '', 5), { state: 'now', count: 2 });
    assert.equal(availability(e, 'M3U 1', 10).state, 'past');
    assert.equal(availability(e, 'M3U 2', 4).state, 'later');
    assert.equal(availability(e, '', 15).state, 'past');
    assert.equal(availability(e, 'Xtream 1', 10).state, 'suggested');
});

test('channels the user hid match no guide channel', () => {
    nextItem = 0;
    const { db, read } = fixture();
    const kept = stream('Kept', 'shared');
    const hidden = stream('Hidden one', 'shared');
    const save = (channelVisibility) =>
        db
            .prepare('UPDATE playlists SET payload=? WHERE id=?')
            .run(
                JSON.stringify({ items: [kept, hidden], channelVisibility }),
                'owner-a'
            );
    const names = () =>
        read()
            .events.flatMap((event) => event.rows)
            .flatMap((row) => row.matches.map((match) => match.name));
    save(undefined);
    assert.deepEqual(names(), ['Kept', 'Hidden one']);
    save({
        version: 1,
        entries: {
            [`${addr}\nHidden one`]: { hidden: true, at: 1 },
        },
        rules: [],
        onlySelected: [],
    });
    assert.deepEqual(names(), ['Kept']);
});
