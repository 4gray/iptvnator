import { expect, type Page } from '@playwright/test';
import { tvOrigins } from '../ports';
import { readNamedState } from './profile-picker-storage';
import { prepareLiveMedia } from './live-media';
import { nav, start, xtream, stalker, backend, fillTvField } from './helpers';
import {
    identity,
    initialData,
    type Media,
    type ProfilePersonalState,
    type Progress,
    type Source,
} from '@iptvnator/tv/util';
import {
    profileScope,
    type ServerProfile,
} from '@iptvnator/shared/interfaces/profiles';

export const server = tvOrigins.library;
const instanceId = 'synthetic-profile-library';
export const token = 'synthetic-tv-profile-token';
const aId = '11111111-2222-4333-8444-555555555555';
const bId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const childId = 'cccccccc-dddd-4eee-8fff-000000000000';
export const household: ServerProfile = {
    id: 'default',
    scope: 'shared',
    name: 'Household',
    colour: '#536782',
    kids: false,
    hasPin: false,
    sortOrder: 0,
};
export const a: ServerProfile = {
    ...household,
    id: aId,
    scope: profileScope(aId),
    name: 'Robin',
    colour: '#567d65',
    emoji: '⭐',
    hasPin: true,
    sortOrder: 1,
};
export const b: ServerProfile = {
    ...household,
    id: bId,
    scope: profileScope(bId),
    name: 'Taylor',
    colour: '#8562a5',
    sortOrder: 2,
};
const child: ServerProfile = {
    ...household,
    id: childId,
    scope: profileScope(childId),
    name: 'Kids',
    kids: true,
    sortOrder: 3,
};
export const source: Source = {
    id: 'synthetic-tv-source',
    name: 'Demo source',
    provider: 'xtream',
    url: xtream,
    username: 'user1',
    password: 'pass1',
};
export const item = (title: string): Media => ({
    id: identity(source, 'movie', '101'),
    sourceId: source.id,
    providerId: '101',
    kind: 'movie',
    title,
    raw: {},
});
export const progress = (title: string, seconds: number): Progress => ({
    item: item(title),
    seconds,
    duration: 100,
    updated: Date.now(),
});
export const state = (
    title: string,
    seconds: number
): ProfilePersonalState => ({
    favorites: [item(title)],
    favoriteScope: 'all',
    favoritesMode: 'local',
    favoritesConsent: '',
    sharedFavorites: {},
    sharedFavoriteContexts: {},
    history: [progress(title, seconds)],
    positions: { [item(title).id]: progress(title, seconds) },
});
export const key = (profile: ServerProfile) =>
    JSON.stringify([
        'profile-personal-state',
        server,
        instanceId,
        profile.scope,
    ]);

export async function seed(
    page: Page,
    supported = true,
    options: {
        protectedDefault?: boolean;
        enabled?: boolean;
        unavailable?: boolean;
        shared?: boolean;
        stalker?: boolean;
        marketing?: boolean;
    } = {}
) {
    await start(page);
    let profileReads = 0;
    let favoriteCalls = 0;
    let unlockCalls = 0;
    await page.route(server + '/v1/instance', (route) =>
        route.fulfill({
            json: {
                service: 'iptvnator',
                apiVersion: 1,
                storage: 'server',
                instanceId,
                auth: 'token',
                capabilities: supported ? ['profiles-v1'] : [],
            },
        })
    );
    await page.route(server + '/v1/profiles', async (route) => {
        profileReads++;
        if (options.unavailable)
            return route.fulfill({ status: 503, body: 'offline' });
        expect(route.request().headers().authorization).toBe('Bearer ' + token);
        expect(route.request().headers()['x-iptvnator-instance-id']).toBe(
            instanceId
        );
        await route.fulfill({
            json: {
                enabled: options.enabled !== false,
                revision: 1,
                profiles: [
                    { ...household, hasPin: !!options.protectedDefault },
                    a,
                    b,
                    child,
                ],
            },
        });
    });
    await page.route(server + '/v1/profiles/*/unlock', async (route) => {
        unlockCalls++;
        expect(route.request().headers().authorization).toBe('Bearer ' + token);
        const { pin } = route.request().postDataJSON();
        await route.fulfill(
            pin === '1234'
                ? { json: { unlocked: true } }
                : { status: 403, json: { code: 'wrong_pin' } }
        );
    });
    await page.route(server + '/v1/playlists?view=meta', (route) =>
        route.fulfill({
            json: options.shared
                ? [
                      {
                          _id: 'linked-profile-source',
                          title: source.name,
                          importDate: '',
                          lastUsage: '',
                          autoRefresh: false,
                          count: 0,
                          serverUrl: xtream,
                          username: source.username,
                          password: source.password,
                      },
                  ]
                : [],
        })
    );
    await page.route(server + '/v1/favorites/**', (route) => {
        favoriteCalls++;
        return route.fulfill({
            status: 403,
            body: 'unexpected profile favorite request',
        });
    });
    const defaults = {
        ...initialData(),
        ...state('Default private title', 33),
        ...(options.shared
            ? {
                  favoritesMode: 'shared' as const,
                  favoritesConsent: 'default-consent',
                  favoritesDeviceId: 'synthetic-tv',
              }
            : {}),
        sources: [
            options.shared
                ? { ...source, libraryId: 'linked-profile-source' }
                : options.stalker
                  ? {
                        ...source,
                        provider: 'stalker' as const,
                        url: stalker + '/server/load.php',
                        macAddress: '00:1a:79:00:00:03',
                    }
                  : options.marketing
                    ? {
                          ...source,
                          username: 'marketing',
                          password: 'marketing',
                      }
                    : source,
        ],
        activeId: source.id,
        backend,
        library: { url: server, token, instanceId, lastSync: 1, originals: {} },
    };
    await page.evaluate(
        async ({ defaults, records }) => {
            await new Promise<void>((resolve, reject) => {
                const req = indexedDB.open('iptvnator-tv-user-data', 1);
                req.onupgradeneeded = () =>
                    req.result.createObjectStore('state');
                req.onerror = () => reject(req.error);
                req.onsuccess = () => {
                    const db = req.result;
                    const tx = db.transaction('state', 'readwrite');
                    const store = tx.objectStore('state');
                    store.put({ version: 1, data: defaults }, 'user');
                    for (const entry of records)
                        store.put(
                            {
                                version: 1,
                                binding: entry.key,
                                data: entry.data,
                            },
                            entry.key
                        );
                    tx.oncomplete = () => {
                        db.close();
                        resolve();
                    };
                    tx.onabort = () => reject(tx.error);
                };
            });
        },
        {
            defaults,
            records: [
                { key: key(a), data: state('Robin private title', 12) },
                { key: key(b), data: state('Taylor private title', 56) },
            ],
        }
    );
    await page.reload();
    return {
        profileReads: () => profileReads,
        favoriteCalls: () => favoriteCalls,
        unlockCalls: () => unlockCalls,
    };
}

export async function picker(page: Page) {
    const dialog = page.getByRole('dialog', { name: "Who's watching?" });
    await expect(dialog).toBeVisible();
    return dialog;
}
