import assert from 'node:assert/strict';
import { UserDataRepository, UserDataStorage } from '@iptvnator/tv/data-access';
import {
    profileScope,
    type ServerProfile,
} from '@iptvnator/shared/interfaces/profiles';
import { fakeIndexedDb } from './fake-idb';
import { liveItem, sharedData } from './favorites-fixture';

export const aId = '11111111-2222-4333-8444-555555555555';
export const bId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const defaultProfile: ServerProfile = {
    id: 'default',
    scope: 'shared',
    name: 'Household',
    colour: '#123456',
    kids: false,
    hasPin: false,
    sortOrder: 0,
};
export const a: ServerProfile = {
    ...defaultProfile,
    id: aId,
    scope: profileScope(aId),
    name: 'Robin',
    sortOrder: 1,
    hasPin: true,
};
export const b: ServerProfile = {
    ...a,
    id: bId,
    scope: profileScope(bId),
    name: 'Taylor',
    sortOrder: 2,
    hasPin: false,
};
const info = {
    service: 'iptvnator',
    apiVersion: 1,
    instanceId: 'inst-1',
    storage: 'server',
    auth: 'token',
    capabilities: ['profiles-v1'],
};
const list = { enabled: true, revision: 1, profiles: [defaultProfile, a, b] };
export const media = (title: string) => ({ ...liveItem, title });
export const signal = () => new AbortController().signal;

export function server(
    t: Parameters<typeof fakeIndexedDb>[0],
    unlock?: () => Promise<Response>,
    capabilities = info.capabilities
) {
    const original = globalThis.fetch;
    globalThis.fetch = async (input) => {
        const path = new URL(String(input)).pathname;
        if (path.endsWith('/instance'))
            return Response.json({ ...info, capabilities });
        if (path.endsWith('/profiles')) return Response.json(list);
        if (path.endsWith('/unlock'))
            return unlock ? unlock() : Response.json({ unlocked: true });
        throw Error('Unexpected profile request');
    };
    t.after(() => {
        globalThis.fetch = original;
    });
}
export async function setup(t: Parameters<typeof fakeIndexedDb>[0]) {
    const db = fakeIndexedDb(t);
    const storage = new UserDataStorage();
    const base = sharedData();
    assert.ok(base.library);
    const library = { ...base.library, token: 'synthetic-token' };
    const data = { ...base, favorites: [media('Default')], library };
    await storage.write(data);
    const repo = new UserDataRepository(storage, () => undefined);
    await repo.load();
    return { storage, repo, db, library };
}
