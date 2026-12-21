import { setActivePersonalScope } from '@iptvnator/services/profiles/active-scope';
import { syncChangeFlag } from './sync-change-flag';
import type { IXtreamDataSource } from '@iptvnator/portal/xtream/data-access';
import type {
    FavoriteEntry,
    FavoriteLocalStore,
} from '@iptvnator/shared/interfaces/favorites-sync';
import { favoritesConsentKey } from './favorites-consent';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import type {
    Playlist,
    SourceServerResponse,
} from '@iptvnator/shared/interfaces';
import type { RuntimeCapabilitiesService } from '@iptvnator/services';
import { prepareSourceConnection } from '@iptvnator/services/source-sync/connection';
import {
    IndexedDbFavoriteLocalStore,
    FavoriteSupersededError,
    retireFavoriteSourceContext,
    observeFavoriteSourceRetirement,
} from '@iptvnator/services/favorites-sync';
import { createFavoritesRuntimeClient } from './favorites-runtime-client';
import { FavoritesSyncRuntime } from './favorites-sync-runtime';

beforeEach(() => {
    jest.spyOn(
        IndexedDbFavoriteLocalStore.prototype,
        'serialize'
    ).mockImplementation(async (change) => change());
});

afterEach(async () => {
    setActivePersonalScope('shared');
    jest.restoreAllMocks();
    localStorage.clear();
    await prepareSourceConnection();
});

it('keeps a reverified same-incarnation context across a delayed notice and offline restart', async () => {
    const instanceId = 'synthetic-same-instance';
    const source = {
        sourceId: 'synthetic-source',
        sourceIncarnation: 'same',
        provider: 'xtream' as const,
    };
    localStorage.setItem(
        'iptvnator:source-server',
        JSON.stringify({ apiUrl: 'https://synthetic.test/api', instanceId })
    );
    await prepareSourceConnection();
    const key = `iptvnator-server:${instanceId}:favorites-contexts-v1`;
    const consentKey = `iptvnator-server:${instanceId}:favorites-consent-v1`;
    const consent = {
        enabled: true,
        generation: 'g',
        deviceId: 'synthetic-device',
    };
    localStorage.setItem(consentKey, JSON.stringify(consent));
    localStorage.setItem(key, JSON.stringify([source]));
    retireFavoriteSourceContext(instanceId, source.sourceId);
    const notice = localStorage.getItem(`${key}:retired`)!;
    const capabilities = {
        isElectron: true,
        supportsFavoritesStorage: true,
        supportsXtreamSqliteDataSource: true,
    } as RuntimeCapabilitiesService;
    const locks = {
        active: () => false,
        withholdsEverything: () => false,
        version: () => 0,
    };
    const create = () =>
        createFavoritesRuntimeClient(
            capabilities,
            async () => ({ _id: source.sourceId }) as Playlist,
            jest.fn(),
            locks
        ).client;
    const verified = create();
    jest.spyOn(verified.options, 'request').mockResolvedValue({
        status: 200,
        body: source,
    });
    await verified.context(source.sourceId);
    retireFavoriteSourceContext(instanceId, 'synthetic-other');
    const renewed = create();
    jest.spyOn(renewed.options, 'request').mockResolvedValue({
        status: 200,
        body: {
            ...source,
            sourceId: 'synthetic-other',
            sourceIncarnation: 'other',
        },
    });
    await renewed.context('synthetic-other');
    const stop = observeFavoriteSourceRetirement(() => renewed);
    try {
        window.dispatchEvent(
            new StorageEvent('storage', {
                key: `${key}:retired`,
                newValue: notice,
            })
        );
        expect(renewed.contexts.get(source.sourceId)).toEqual(source);
        localStorage.setItem(
            consentKey,
            JSON.stringify({ ...consent, enabled: false })
        );
        expect(create().contexts.get(source.sourceId)).toEqual(source);
    } finally {
        stop();
    }
});

it('rejects context responses started before retirement and renews the runtime before disabled local edits', async () => {
    const instanceId = 'synthetic-instance';
    localStorage.setItem(
        'iptvnator:source-server',
        JSON.stringify({ apiUrl: 'https://synthetic.test/api', instanceId })
    );
    await prepareSourceConnection();
    const consentKey = `iptvnator-server:${instanceId}:favorites-consent-v1`;
    const consent = {
        enabled: true,
        generation: 'g',
        deviceId: 'synthetic-device',
    };
    localStorage.setItem(consentKey, JSON.stringify(consent));
    localStorage.setItem(
        `iptvnator-server:${instanceId}:favorites-contexts-v1`,
        JSON.stringify([
            {
                sourceId: 'synthetic-source',
                sourceIncarnation: 'old',
                provider: 'xtream',
            },
        ])
    );
    const capabilities = {
        isElectron: true,
        supportsFavoritesStorage: true,
        supportsXtreamSqliteDataSource: true,
    } as RuntimeCapabilitiesService;
    const locks = {
        active: () => false,
        withholdsEverything: () => false,
        version: () => 0,
    };
    const playlist = { _id: 'synthetic-source' } as Playlist;
    const { client } = createFavoritesRuntimeClient(
        capabilities,
        async () => playlist,
        jest.fn(),
        locks
    );
    let finish!: (response: SourceServerResponse) => void;
    const response = new Promise<SourceServerResponse>(
        (resolve) => (finish = resolve)
    );
    jest.spyOn(client.options, 'request').mockImplementation(() => response);
    const pending = client.context(playlist._id);
    retireFavoriteSourceContext(instanceId, playlist._id);
    finish({
        status: 200,
        body: {
            sourceId: playlist._id,
            sourceIncarnation: 'old',
            provider: 'xtream',
        },
    });
    await expect(pending).rejects.toBeInstanceOf(FavoriteSupersededError);
    expect(client.options.profileActive?.()).toBe(false);
    expect(() =>
        client.options.remember([
            {
                sourceId: playlist._id,
                sourceIncarnation: 'old',
                provider: 'xtream',
            },
        ])
    ).toThrow('Favorite profile changed');
    expect(
        JSON.parse(
            localStorage.getItem(
                `iptvnator-server:${instanceId}:favorites-contexts-v1`
            )!
        )
    ).toEqual([]);
    localStorage.setItem(
        consentKey,
        JSON.stringify({ ...consent, enabled: false })
    );
    const runtime = Object.create(
        FavoritesSyncRuntime.prototype
    ) as FavoritesSyncRuntime;
    Object.assign(runtime, {
        client,
        capabilities,
        locks,
        sourceNames: new Map(),
        changes: syncChangeFlag('synthetic-favorites-changed'),
        error: signal(false),
        playlists: { getPlaylistById: () => of(playlist) },
    });
    expect(
        await runtime.invoke({} as never, 'supportsPortableFavorites', [
            playlist._id,
        ])
    ).toBe(false);
});

it('rejects a retired disabled-sync Xtream edit after an A-Default-A round trip', async () => {
    const instanceId = 'synthetic-aba-instance';
    const sourceId = 'synthetic-aba-source';
    localStorage.setItem(
        'iptvnator:source-server',
        JSON.stringify({ apiUrl: 'https://synthetic.test/api', instanceId })
    );
    await prepareSourceConnection();
    setActivePersonalScope('profile:11111111-1111-4111-8111-111111111111');
    localStorage.setItem(
        favoritesConsentKey()!,
        JSON.stringify({
            enabled: false,
            generation: 'synthetic-generation',
            deviceId: 'synthetic-device',
        })
    );
    localStorage.setItem(
        `iptvnator-server:${instanceId}:favorites-contexts-v1`,
        JSON.stringify([
            { sourceId, sourceIncarnation: 'first', provider: 'xtream' },
        ])
    );
    const capabilities = {
        isElectron: true,
        supportsFavoritesStorage: true,
        supportsXtreamSqliteDataSource: true,
    } as RuntimeCapabilitiesService;
    const locks = {
        active: () => false,
        withholdsEverything: () => false,
        version: () => 0,
    };
    let saved: FavoriteEntry | undefined;
    const writes = jest.fn();
    const store: FavoriteLocalStore = {
        pending: async () => [],
        read: async () => saved?.record ?? null,
        entries: async () => (saved ? [saved] : []),
        mutate: async (address, update) => {
            const record = update(saved?.record ?? null);
            saved = { address, record };
            writes(record);
            return record;
        },
    };
    const create = () => {
        const value = createFavoritesRuntimeClient(
            capabilities,
            async () => ({ _id: sourceId }) as Playlist,
            jest.fn(),
            locks
        );
        Object.assign(value.client, { store });
        return value;
    };
    const old = create();
    let finish!: (value: unknown) => void;
    let started!: () => void;
    const resolving = new Promise<void>((resolve) => (started = resolve));
    const raw = {
        getContentByXtreamId: jest.fn(() => {
            started();
            return new Promise((resolve) => (finish = resolve));
        }),
    } as unknown as IXtreamDataSource;
    const pending = old.xtreamAdapter.invoke(raw, 'addFavorite', [
        { id: 42, providerId: 42, type: 'movie' },
        sourceId,
    ]);
    await resolving;
    setActivePersonalScope('shared');
    setActivePersonalScope('profile:11111111-1111-4111-8111-111111111111');
    const incoming = create();
    await incoming.client.setLocal(
        sourceId,
        { provider: 'xtream', kind: 'movie', id: '42' },
        false
    );
    finish({ id: 42, xtream_id: 42, type: 'movie', title: 'Synthetic movie' });
    await expect(pending).rejects.toBeInstanceOf(FavoriteSupersededError);
    expect(old.client.options.profileActive?.()).toBe(false);
    expect(incoming.client.options.profileActive?.()).toBe(true);
    expect(writes).toHaveBeenCalledTimes(1);
    expect(saved?.record.local?.member).toBe(false);
});

it('persists and shares an unverified namespace, binds it on recovery and retires it before source reuse', async () => {
    const instanceId = 'synthetic-offline-instance';
    const sourceId = 'synthetic-offline-source';
    localStorage.setItem(
        'iptvnator:source-server',
        JSON.stringify({
            apiUrl: 'https://synthetic.test/api',
            instanceId,
        })
    );
    await prepareSourceConnection();
    localStorage.setItem(
        `iptvnator-server:${instanceId}:favorites-consent-v1`,
        JSON.stringify({
            enabled: true,
            generation: 'synthetic-consent',
            deviceId: 'synthetic-device',
        })
    );
    const create = () =>
        createFavoritesRuntimeClient(
            {
                isElectron: true,
                supportsFavoritesStorage: true,
                supportsXtreamSqliteDataSource: true,
            } as RuntimeCapabilitiesService,
            async () => ({ _id: sourceId }) as Playlist,
            jest.fn(),
            {
                active: () => false,
                withholdsEverything: () => false,
                version: () => 0,
            }
        ).client;
    const first = create();
    const sibling = create();
    for (const client of [first, sibling])
        jest.spyOn(client.options, 'request').mockRejectedValue(
            new Error(
                "Error invoking remote method 'SOURCE_SYNC:REQUEST': Error: SOURCE_SYNC.OFFLINE"
            )
        );
    const [a, b] = await Promise.all([
        first.prepareSource(sourceId, 'xtream'),
        sibling.prepareSource(sourceId, 'xtream'),
    ]);
    expect(a).toEqual(b);
    expect(a.unverified).toBe(true);
    const restarted = create();
    expect(restarted.contexts.get(sourceId)).toEqual(a);
    jest.spyOn(restarted.options, 'request').mockResolvedValue({
        status: 200,
        body: {
            sourceId,
            sourceIncarnation: 'synthetic-server-incarnation',
            provider: 'xtream',
        },
    });
    const bound = await restarted.context(sourceId);
    expect(bound).toEqual({
        sourceId,
        sourceIncarnation: a.sourceIncarnation,
        provider: 'xtream',
        serverIncarnation: 'synthetic-server-incarnation',
    });
    expect(create().contexts.get(sourceId)).toEqual(bound);
    retireFavoriteSourceContext(instanceId, sourceId);
    expect(create().contexts.has(sourceId)).toBe(false);
    await expect(restarted.context(sourceId)).rejects.toThrow(
        FavoriteSupersededError
    );
});
