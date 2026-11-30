import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UserDataStorage } from '@iptvnator/tv/data-access';
import { initialData, type UserData } from '@iptvnator/tv/util';
import { settle } from './catalog-fixtures';
import { fakeIndexedDb, type FakeDatabase } from './fake-idb';

const until = async (done: () => boolean) => {
    for (let i = 0; i < 200 && !done(); i++) await settle();
    assert.ok(done(), 'timed out');
};
const full = () => new DOMException('The disk is full.', 'QuotaExceededError');
const savedActiveId = (db: FakeDatabase) =>
    (
        db.records('state').get(JSON.stringify('user'))?.value as
            { data: UserData } | undefined
    )?.data.activeId;

test('a save that finds the TV full removes the stored lists and saves once more', async (t) => {
    const db = fakeIndexedDb(t);
    let freed = 0;
    const storage = new UserDataStorage(async () => {
        freed++;
        return true;
    });
    // The first save of the changed sources meets a full TV.
    db.hold = (transaction) => transaction.mode === 'readwrite' && !freed;
    const saving = storage.write({ ...initialData(), activeId: 'kept' });
    await until(() => db.held.length === 1);
    db.release(full());
    await saving;
    assert.equal(freed, 1, 'room was made once');
    assert.equal(savedActiveId(db), 'kept', 'the change is saved');
});

for (const [why, error, made] of [
    ['no room could be made', full(), false],
    [
        'the failure is not about space',
        new DOMException('Broken.', 'UnknownError'),
        true,
    ],
] as const)
    test(`a save still fails with its advice when ${why}`, async (t) => {
        const db = fakeIndexedDb(t);
        let freed = 0;
        const storage = new UserDataStorage(async () => {
            freed++;
            return made;
        });
        db.hold = (transaction) => transaction.mode === 'readwrite';
        const saving = storage.write({ ...initialData(), activeId: 'lost' });
        await until(() => db.held.length === 1);
        db.release(error);
        await assert.rejects(saving, /Local save failed/);
        assert.equal(freed, error.name === 'QuotaExceededError' ? 1 : 0);
        assert.equal(savedActiveId(db), undefined, 'nothing is saved');
    });
