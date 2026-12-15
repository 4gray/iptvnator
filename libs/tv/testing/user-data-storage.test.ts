import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UserDataStorage } from '@iptvnator/tv/data-access';
import { initialData, type UserData } from '@iptvnator/tv/util';
import { settle } from './catalog-fixtures';
import { fakeIndexedDb, type FakeIndexedDb } from './fake-idb';

const until = async (done: () => boolean) => {
    for (let i = 0; i < 200 && !done(); i++) await settle();
    assert.ok(done(), 'timed out');
};
const full = () => new DOMException('The disk is full.', 'QuotaExceededError');
const savedActiveId = (db: FakeIndexedDb) =>
    (
        db.records('state').get(JSON.stringify('user'))?.value as
            { data: UserData } | undefined
    )?.data.activeId;

// Browsers abort a commit over the quota, or fail its request first.
for (const [how, fromRequest] of [
    ['its commit', false],
    ['its request', true],
] as const)
    test(`a save whose ${how} finds the TV full removes the stored lists and saves once more`, async (t) => {
        const db = fakeIndexedDb(t);
        let freed = 0;
        const storage = new UserDataStorage(async () => {
            freed++;
            return true;
        });
        db.hold = (transaction) => transaction.mode === 'readwrite' && !freed;
        const saving = storage.write({ ...initialData(), activeId: 'kept' });
        await until(() => db.held.length === 1);
        db.release(full(), fromRequest);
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

test('a save that put() refuses at once deletes no stored lists', async (t) => {
    const db = fakeIndexedDb(t);
    let freed = 0;
    const storage = new UserDataStorage(async () => {
        freed++;
        return true;
    });
    // Browsers never report a full TV this way; the e2e save failures do.
    db.throwOnPut = full();
    await assert.rejects(
        storage.write({ ...initialData(), activeId: 'lost' }),
        /Local save failed/
    );
    assert.equal(freed, 0);
});
