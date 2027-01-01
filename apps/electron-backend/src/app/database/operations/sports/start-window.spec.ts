import Database from 'better-sqlite3';
import { startWindowSql, startWindowValues } from './start-window';

describe('start window', () => {
    it('cuts stored UTC exactly and leaves other spellings to the caller', () => {
        const db = new Database(':memory:');
        db.exec('CREATE TABLE p (start TEXT)');
        const add = db.prepare('INSERT INTO p VALUES (?)');
        for (const start of [
            '2031-04-03T23:59:00.000Z',
            '2031-04-04T00:00:00.000Z',
            '2031-04-04T23:59:00.000Z',
            '2031-04-05T00:00:00.000Z',
            // 23:00 UTC on 4 April, written with the provider's offset.
            '2031-04-05T02:00:00+03:00',
            '2031-04-09T00:00:00+03:00',
        ])
            add.run(start);
        const from = Date.parse('2031-04-04T00:00:00Z');
        const rows = db
            .prepare(`SELECT start FROM p WHERE ${startWindowSql('start')}`)
            .pluck()
            .all(...startWindowValues(from, from + 86_400_000));
        db.close();
        expect(rows).toEqual([
            '2031-04-04T00:00:00.000Z',
            '2031-04-04T23:59:00.000Z',
            '2031-04-05T02:00:00+03:00',
        ]);
    });
});
