import assert from 'node:assert/strict';
import { initialData, type UserData } from '@iptvnator/tv/util';
import {
    UserDataStorage,
    UserDataRepository,
    chooseProfileSync,
} from '@iptvnator/tv/data-access';
import { fakeIndexedDb } from './fake-idb';
import { media, signal } from './profile-runtime-fixture';
import { source } from './favorites-fixture';
export const library = {
    url: 'http://library.example/api',
    instanceId: 'inst-1',
    token: 'paired-device-owner-a',
    lastSync: 0,
    originals: {},
};
export const local = (): UserData => ({
    ...initialData(),
    library,
    sources: [source],
    favorites: [media('Local favorite')],
});
export function requiredLibrary(data: UserData) {
    assert.ok(data.library);
    return data.library;
}
export const synced = () => ({
    ...local(),
    library: chooseProfileSync(library, 'all', true),
});
export const capabilities = [
    'profiles-v1',
    'favorites-v1',
    'activity-v1',
    'history-v1',
];

export async function setup(
    t: Parameters<typeof fakeIndexedDb>[0],
    data: UserData,
    serverClient = true
) {
    fakeIndexedDb(t);
    const storage = new UserDataStorage();
    await storage.write(data);
    const repo = new UserDataRepository(storage, () => undefined, serverClient);
    await repo.load();
    if (serverClient && data.library)
        await repo.confirmDefaultSync(data.library, signal(), true);
    return { storage, repo };
}
