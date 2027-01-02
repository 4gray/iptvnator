import { computed, Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import {
    CATEGORY_SELECTION_CAPABILITY,
    type CategorySelectionSnapshot,
    parseCategorySelectionPatch,
    applyCategorySelectionChanges,
} from '@iptvnator/shared/interfaces/category-selection';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import {
    getLinkedCategoryHead,
    globalCategorySearchPolicy,
} from './category-selection-electron';
import { setActivePersonalScope } from '../profiles/active-scope';
import { requestSourceServer } from '../source-sync/source-api';
import {
    invalidateSourceVerification,
    sourceConnection,
    sourceVerificationEpoch,
} from '../source-sync/source-connection';
import {
    rejectSourceInstance,
    rememberLocalCategories,
    verifySourceInstance,
} from '../source-sync/source-authorization';
import { sourceProfileStorageKey } from '../source-sync/source-profile-storage';
import { SourceSyncService } from '../source-sync/source-sync.service';
import {
    CategorySelectionService,
    categoryHeadOwnerStamp,
    categorySelectionClientFor,
    categorySelectionSearchPolicy,
    linkedCategorySelection,
    categorySelectionChanges,
    categorySelectionInitialized,
    categorySelectionUsesServer,
} from './category-selection.service';

jest.mock('../source-sync/source-api', () => ({
    requestSourceServer: jest.fn(),
}));
jest.mock('../source-sync/source-connection', () => ({
    ...jest.requireActual('../source-sync/source-connection'),
    sourceConnection: jest.fn(),
}));

const target = {
    sourceId: 'source-a',
    provider: 'xtream',
    section: 'movie',
} as const;
const fresh: CategorySelectionSnapshot = {
    version: 1,
    address: {
        ...target,
        instanceId: 'server-a',
        sourceIncarnation: 'incarnation-a',
        scope: 'shared',
    },
    baseline: { revision: 0, defaultEnabled: true, choices: [] },
    overrides: null,
    etag: '"fresh-a"',
};
const context = {
    status: 200,
    body: {
        sourceId: 'source-a',
        provider: 'xtream',
        sourceIncarnation: 'incarnation-a',
    },
};
const reply = (snapshot: CategorySelectionSnapshot) => ({
    status: 200,
    body: snapshot,
    etag: snapshot.etag,
});

describe('linked category selection', () => {
    const changes = new Subject<void>();
    const source = {
        sourceIds: signal(new Set(['source-a'])),
        capabilities: signal(new Set([CATEGORY_SELECTION_CAPABILITY])),
        state: signal('connected'),
        lastSync: signal<number | null>(0),
        hasCachedLibrary: true,
        errorKey: signal('SOURCE_SYNC.OFFLINE'),
        connection: { instanceId: 'server-a', apiUrl: 'https://example.test' },
        refresh: jest.fn(),
        changes,
    };
    let client: CategorySelectionService;
    const request = requestSourceServer as jest.Mock;

    const scope = 'profile:11111111-2222-3333-4444-555555555555';
    const initial = {
        ...fresh,
        etag: '"saved-a"',
        baseline: { ...fresh.baseline, revision: 1 },
    };
    const patch = {
        sourceIncarnation: fresh.address.sourceIncarnation,
        changes: [{ categoryId: '01', enabled: false }],
    };
    const prime = async (value: CategorySelectionSnapshot = initial) => {
        request
            .mockResolvedValueOnce(context)
            .mockResolvedValueOnce(reply(value));
        return (await client.read(target))!;
    };

    afterEach(() => setActivePersonalScope('shared'));
    beforeEach(() => {
        request.mockReset();
        source.state.set('connected');
        source.lastSync.set(0);
        source.sourceIds.set(new Set([target.sourceId]));
        source.capabilities.set(new Set([CATEGORY_SELECTION_CAPABILITY]));
        setActivePersonalScope('shared');
        source.refresh.mockReset();
        (sourceConnection as jest.Mock).mockReturnValue(source.connection);
        TestBed.configureTestingModule({
            providers: [{ provide: SourceSyncService, useValue: source }],
        });
        client = TestBed.inject(CategorySelectionService);
    });

    it('keeps an unchanged draft local after checking the editor owner', async () => {
        const snapshot = await prime();
        const unchanged = categorySelectionChanges(snapshot, [
            { categoryId: '01', enabled: true },
        ]);
        await expect(client.save(snapshot, unchanged)).resolves.toEqual(
            snapshot
        );
        expect(request).toHaveBeenCalledTimes(2);
        setActivePersonalScope(scope);
        await expect(client.save(snapshot, unchanged)).rejects.toThrow('stale');
    });

    it.each([409, 412])(
        'drops the refused revision after a %s response',
        async (status) => {
            const snapshot = await prime();
            request.mockResolvedValueOnce({ status });
            await expect(client.save(snapshot, patch)).rejects.toThrow(
                String(status)
            );
            expect(client.peek(target)).toBeUndefined();
            await expect(client.save(snapshot, patch)).rejects.toThrow('stale');
            expect(request).toHaveBeenCalledTimes(3);
        }
    );

    it('retains the editor scope through a save even when the profile switches back', async () => {
        const snapshot = await prime();
        request.mockResolvedValueOnce(reply(initial));
        const saving = client.save(snapshot, patch);
        setActivePersonalScope(scope);
        setActivePersonalScope('shared');
        await expect(saving).rejects.toThrow('profile has changed');
        expect(client.peek(target)).toBeUndefined();
    });

    it('rejects a stale read when an inventory replacement or a write takes precedence', async () => {
        const snapshot = await prime();
        request
            .mockResolvedValueOnce(context)
            .mockResolvedValueOnce(reply(initial))
            .mockResolvedValueOnce(reply(initial));
        const reading = client.read(target, true);
        await Promise.resolve();
        const saving = client.save(snapshot, patch);
        await expect(reading).rejects.toThrow('read superseded');
        await expect(saving).resolves.toEqual(initial);
        request.mockResolvedValueOnce(reply(initial));
        const pending = client.save(snapshot, patch);
        changes.next();
        await expect(pending).rejects.toThrow('update superseded');
        expect(client.peek(target)).toBeUndefined();
    });

    it('retires context requests when the inventory changes before the selection is read', async () => {
        request.mockResolvedValueOnce(context);
        const pending = client.read(target);
        changes.next();
        await expect(pending).rejects.toThrow('read superseded');
        expect(request).toHaveBeenCalledTimes(1);
    });

    it('checks active generation, server epoch and current inventory before reusing reads', async () => {
        expect(client.observe()).toBe('shared');
        request
            .mockResolvedValueOnce(context)
            .mockResolvedValueOnce(reply(initial));
        await expect(
            Promise.all([client.read(target), client.read(target)])
        ).resolves.toEqual([initial, initial]);
        source.state.set('offline');
        expect(await client.read(target)).toEqual(initial);
        expect(request).toHaveBeenCalledTimes(2);
        source.lastSync.set(1);
        await expect(client.read(target)).rejects.toThrow('offline');
        invalidateSourceVerification();
        expect(client.peek(target)).toBeUndefined();
        source.state.set('connected');
        request.mockResolvedValueOnce(context);
        const reading = client.read(target);
        invalidateSourceVerification();
        await expect(reading).rejects.toThrow('owner changed');
        source.capabilities.set(new Set());
        expect(client.peek(target)).toBeUndefined();
        expect(await client.read(target)).toBeUndefined();
    });

    it('rejects unexpected context and mismatched response validators', async () => {
        for (const invalid of [
            { status: 403 },
            { ...context, body: {} },
            { ...context, body: { ...context.body, provider: 'm3u' } },
            { ...context, body: { ...context.body, sourceIncarnation: null } },
            { ...context, body: { ...context.body, sourceIncarnation: '' } },
        ]) {
            request.mockResolvedValueOnce(invalid);
            await expect(client.read(target)).rejects.toThrow('unavailable');
        }
        request
            .mockResolvedValueOnce(context)
            .mockResolvedValueOnce({ ...reply(initial), etag: '"mismatch"' });
        await expect(client.read(target)).rejects.toThrow('identity changed');
        expect(client.peek(target)).toBeUndefined();
    });

    it('keeps sparse profile and shared revisions monotone on independent refreshes', async () => {
        setActivePersonalScope(scope);
        const named: CategorySelectionSnapshot = {
            ...initial,
            address: { ...initial.address, scope },
            overrides: { revision: 2, choices: [] },
        };
        expect(client.observe()).toBe(scope);
        await prime(named);
        for (const stale of [
            { ...named, overrides: { revision: 1, choices: [] } },
            { ...named, baseline: fresh.baseline },
        ]) {
            request
                .mockResolvedValueOnce(context)
                .mockResolvedValueOnce(reply(stale));
            await expect(client.read(target, true)).rejects.toThrow(
                'revision regressed'
            );
        }
        expect(client.peek(target)).toEqual(named);
    });

    it('uses the legacy policy before initialization and ignores unsupported libraries', async () => {
        const injector = TestBed.inject(Injector);
        await prime(fresh);
        expect(await linkedCategorySelection(injector, target)).toBeUndefined();
        expect(await categorySelectionSearchPolicy(injector, [target])).toEqual(
            { categorySelections: [], categorySelectionLegacySources: [target] }
        );
        source.sourceIds.set(new Set());
        expect(
            await categorySelectionSearchPolicy(injector, [target])
        ).toBeUndefined();
        jest.mocked(sourceConnection).mockReturnValue(null);
        expect(categorySelectionClientFor(injector)).toBeUndefined();
        expect(
            await categorySelectionSearchPolicy(injector, [target])
        ).toBeUndefined();
        expect(await linkedCategorySelection(injector, target)).toBeUndefined();
    });

    it('applies all providers for an empty source filter and omits unrelated M3U groups in movie searches', async () => {
        const injector = TestBed.inject(Injector);
        const snapshot = await prime();
        const metas = async () =>
            [
                {
                    _id: target.sourceId,
                    serverUrl: 'https://provider.test',
                    username: 'fixture',
                    password: 'fixture',
                },
                { _id: 'secondary' },
            ] as PlaylistMeta[];
        const policy = {
            categorySelections: [snapshot],
            categorySelectionLegacySources: [],
        };
        expect(
            await globalCategorySearchPolicy(injector, metas, ['movie'], [])
        ).toEqual(policy);
        expect(
            await globalCategorySearchPolicy(injector, metas, ['movie'])
        ).toEqual(policy);
        expect(request).toHaveBeenCalledTimes(2);
    });

    it.each(['context', 'selection'])(
        'does not reuse a removed source after a %s refusal',
        async (operation) => {
            const snapshot = await prime();
            if (operation === 'selection')
                request.mockResolvedValueOnce(context);
            request.mockResolvedValueOnce({ status: 404 });
            await expect(client.read(target, true)).rejects.toThrow();
            expect(client.peek(target)).toBeUndefined();
            await expect(client.save(snapshot, patch)).rejects.toThrow('stale');
        }
    );

    it('rejects a mismatched successful save and keeps the last verified snapshot', async () => {
        const snapshot = await prime();
        request.mockResolvedValueOnce(
            reply({
                ...snapshot,
                address: { ...snapshot.address, sourceId: 'other' },
            })
        );
        await expect(client.save(snapshot, patch)).rejects.toThrow(
            'identity changed'
        );
        expect(client.peek(target)).toEqual(snapshot);
    });

    it('blocks linked browse and search offline until support was discovered', async () => {
        source.lastSync.set(null);
        source.sourceIds.set(new Set());
        source.capabilities.set(new Set());
        source.state.set('offline');
        const injector = TestBed.inject(Injector);
        await expect(
            linkedCategorySelection(injector, target)
        ).rejects.toThrow();
        await expect(
            categorySelectionSearchPolicy(injector, [target])
        ).rejects.toThrow();
        expect(client.supports(target.sourceId)).toBe(false);
        expect(client.mayRequireSelection(target.sourceId)).toBe(true);
        source.lastSync.set(1);
        source.sourceIds.set(new Set([target.sourceId]));
        expect(client.mayRequireSelection(target.sourceId)).toBe(false);
        expect(await linkedCategorySelection(injector, target)).toBeUndefined();
        expect(
            await categorySelectionSearchPolicy(injector, [target])
        ).toBeUndefined();
        jest.mocked(sourceConnection).mockReturnValue({
            ...source.connection,
            instanceId: 'server-b',
        });
        await expect(client.read(target)).rejects.toThrow();
        expect(source.refresh).not.toHaveBeenCalled();
        expect(request).not.toHaveBeenCalled();
    });

    it('reactively retires owner stamps upon verification revocation and profile changes', () => {
        const injector = TestBed.inject(Injector);
        const stamp = computed(() => categoryHeadOwnerStamp(injector));
        const initial = stamp();
        try {
            rejectSourceInstance(403, source.connection);
            expect(stamp()).not.toBe(initial);
            expect(client.mayRequireSelection(target.sourceId)).toBe(true);
            expect(client.supports(target.sourceId)).toBe(false);
            const next = stamp();
            setActivePersonalScope(scope);
            expect(stamp()).not.toBe(next);
            setActivePersonalScope('shared');
            expect(stamp()).not.toBe(next);
        } finally {
            verifySourceInstance(
                {
                    service: 'iptvnator',
                    apiVersion: 1,
                    instanceId: 'server-a',
                    storage: 'server',
                    capabilities: ['sources-v1', CATEGORY_SELECTION_CAPABILITY],
                },
                source.connection
            );
        }
    });

    it('cannot issue a provisional IPC while discovery is unknown, but accepts the verified offline local hint', async () => {
        const injector = TestBed.inject(Injector);
        const original = Object.getOwnPropertyDescriptor(window, 'electron');
        const head = jest.fn().mockResolvedValue([{ id: 37 }]);
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: { dbGetContentHead: head },
        });
        try {
            source.lastSync.set(null);
            source.capabilities.set(new Set());
            source.state.set('offline');
            await expect(
                getLinkedCategoryHead(
                    injector,
                    target.sourceId,
                    'movie',
                    40,
                    () => undefined
                )
            ).rejects.toThrow('support unknown');
            expect(head).not.toHaveBeenCalled();
            rememberLocalCategories(
                source.connection,
                new Set(),
                sourceVerificationEpoch()
            );
            expect(
                await getLinkedCategoryHead(
                    injector,
                    target.sourceId,
                    'movie',
                    40,
                    () => undefined
                )
            ).toEqual([{ id: 37 }]);
            expect(head).toHaveBeenCalledTimes(1);
            expect(head).toHaveBeenCalledWith(target.sourceId, 'movie', 40);
        } finally {
            localStorage.removeItem(
                sourceProfileStorageKey('local-categories-v1')
            );
            if (original) Object.defineProperty(window, 'electron', original);
            else Reflect.deleteProperty(window, 'electron');
        }
    });

    it('rejects a provisional IPC result when the verified category policy changes during the read', async () => {
        const injector = TestBed.inject(Injector);
        const original = Object.getOwnPropertyDescriptor(window, 'electron');
        const snapshot = await prime();
        const head = jest.fn().mockImplementation(async () => {
            source.lastSync.set(2);
            return [{ id: 38 }];
        });
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: { dbGetContentHead: head },
        });
        try {
            expect(
                await getLinkedCategoryHead(
                    injector,
                    target.sourceId,
                    'movie',
                    40,
                    () => undefined
                )
            ).toEqual([]);
            expect(head).toHaveBeenCalledTimes(1);
            expect(head).toHaveBeenCalledWith(
                target.sourceId,
                'movie',
                40,
                snapshot
            );
        } finally {
            if (original) Object.defineProperty(window, 'electron', original);
            else Reflect.deleteProperty(window, 'electron');
        }
    });

    it('keeps a completed edit but rechecks it for a new inventory before previewing', async () => {
        const snapshot = await prime();
        request.mockResolvedValueOnce(reply(initial));
        const saving = client.save(snapshot, patch);
        source.lastSync.set(1);
        await expect(saving).resolves.toEqual(initial);
        expect(client.catalogHeadStamp(target)).toBeNull();
        await prime();
        expect(client.catalogHeadStamp(target)).not.toBeNull();
        expect(request).toHaveBeenCalledTimes(5);
    });

    it('does not authorize a first page with a selection read across an inventory refresh', async () => {
        const original = Object.getOwnPropertyDescriptor(window, 'electron');
        const head = jest.fn().mockResolvedValue([{ id: 39 }]);
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: { dbGetContentHead: head },
        });
        try {
            request
                .mockResolvedValueOnce(context)
                .mockImplementationOnce(() => {
                    // A 304 advances lastSync without emitting changes.
                    source.lastSync.set(1);
                    return Promise.resolve(reply(initial));
                });
            const rows = await getLinkedCategoryHead(
                TestBed.inject(Injector),
                target.sourceId,
                'movie',
                40,
                () => undefined
            );
            expect(head).not.toHaveBeenCalled();
            expect(rows).toEqual([]);
            expect(client.catalogHeadStamp(target)).toBeNull();

            const updated = {
                ...initial,
                etag: '"updated"',
                baseline: {
                    ...initial.baseline,
                    revision: 2,
                    defaultEnabled: false,
                },
            };
            await expect(prime(updated)).resolves.toEqual(updated);
            expect(client.catalogHeadStamp(target)).not.toBeNull();
        } finally {
            if (original) Object.defineProperty(window, 'electron', original);
            else Reflect.deleteProperty(window, 'electron');
        }
    });

    it('waits for the initial inventory before classifying a cached source', async () => {
        source.lastSync.set(null);
        source.sourceIds.set(new Set());
        source.capabilities.set(new Set());
        source.state.set('connecting');
        const pending = prime();
        source.lastSync.set(1);
        source.sourceIds.set(new Set([target.sourceId]));
        source.capabilities.set(new Set([CATEGORY_SELECTION_CAPABILITY]));
        source.state.set('connected');
        await expect(pending).resolves.toEqual(initial);
        expect(source.refresh).toHaveBeenCalledTimes(1);
    });

    it('never applies an inventory wait to a different profile', async () => {
        source.lastSync.set(null);
        source.state.set('connecting');
        const pending = client.read(target);
        setActivePersonalScope(scope);
        source.lastSync.set(1);
        await expect(pending).rejects.toThrow('profile has changed');
        expect(request).not.toHaveBeenCalled();
    });

    it('initializes a named all-enabled draft without pinning a household choice', async () => {
        setActivePersonalScope(scope);
        const snapshot = await prime({
            ...fresh,
            address: { ...fresh.address, scope },
            overrides: { revision: 0, choices: [] },
        });
        expect(() => categorySelectionChanges(snapshot, [])).toThrow();
        const draft = categorySelectionChanges(snapshot, [
            { categoryId: '007', enabled: true },
            { categoryId: '01', enabled: true },
        ]);
        const edit = parseCategorySelectionPatch(draft, snapshot.address);
        expect(edit.changes).toEqual([{ categoryId: '007', enabled: null }]);
        expect(applyCategorySelectionChanges([], edit.changes)).toEqual([]);
        const saved = {
            ...snapshot,
            etag: '"saved-profile"',
            overrides: { revision: 1, choices: [] },
        };
        request.mockResolvedValueOnce(reply(saved));
        await expect(client.save(snapshot, draft)).resolves.toEqual(saved);
        expect(request.mock.calls[2][0]).toMatchObject({
            operation: 'category-selection-update',
            scope,
            categorySelection: { patch: edit },
        });
        expect(
            categorySelectionChanges(saved, [
                { categoryId: '007', enabled: true },
            ]).changes
        ).toEqual([]);
    });

    it('keeps named overrides active when the household is uninitialized', async () => {
        setActivePersonalScope(scope);
        const named: CategorySelectionSnapshot = {
            ...fresh,
            address: { ...fresh.address, scope },
            overrides: {
                revision: 1,
                choices: [{ categoryId: '01', enabled: false }],
            },
        };
        await prime(named);
        expect(
            await linkedCategorySelection(TestBed.inject(Injector), target)
        ).toEqual(named);
        expect(
            categorySelectionChanges(named, [
                { categoryId: '01', enabled: true },
            ])
        ).toEqual({
            sourceIncarnation: 'incarnation-a',
            changes: [{ categoryId: '01', enabled: true }],
        });
    });

    it('preserves local choices before explicit Save and never writes during reads', async () => {
        request
            .mockResolvedValueOnce(context)
            .mockResolvedValueOnce(reply(fresh));
        const snapshot = await client.read(target);
        expect(categorySelectionInitialized(snapshot!)).toBe(false);
        expect(request.mock.calls.map(([call]) => call.operation)).toEqual([
            'favorites-context',
            'category-selection-read',
        ]);
        expect(
            categorySelectionChanges(snapshot!, [
                { categoryId: '1', enabled: false },
                { categoryId: '2', enabled: true },
            ])
        ).toEqual({
            sourceIncarnation: 'incarnation-a',
            defaultEnabled: true,
            changes: [{ categoryId: '1', enabled: false }],
        });
        const saved = {
            ...fresh,
            baseline: {
                revision: 1,
                defaultEnabled: true,
                choices: [{ categoryId: '1', enabled: false }],
            },
            etag: '"saved-a"',
        };
        request.mockResolvedValueOnce(reply(saved));
        await expect(
            client.save(
                snapshot!,
                categorySelectionChanges(snapshot!, [
                    { categoryId: '1', enabled: false },
                ])
            )
        ).resolves.toEqual(saved);
        expect(request.mock.calls[2][0]).toMatchObject({
            operation: 'category-selection-update',
            scope: 'shared',
            revision: fresh.etag,
        });
    });

    it('keeps revision-zero profile browsing and search on the inherited server baseline', async () => {
        const injector = TestBed.inject(Injector);
        expect(categorySelectionUsesServer(fresh)).toBe(false);
        setActivePersonalScope(scope);
        const snapshot = await prime({
            ...fresh,
            address: { ...fresh.address, scope },
            overrides: { revision: 0, choices: [] },
        });
        expect(categorySelectionUsesServer(snapshot)).toBe(true);
        expect(await linkedCategorySelection(injector, target)).toEqual(
            snapshot
        );
        expect(await categorySelectionSearchPolicy(injector, [target])).toEqual(
            {
                categorySelections: [snapshot],
                categorySelectionLegacySources: [],
            }
        );
        expect(request).toHaveBeenCalledTimes(2);
    });

    it('retires provisional catalogue stamps on inventory, revision and profile changes', async () => {
        expect(client.catalogHeadStamp(target)).toBeNull();
        request
            .mockResolvedValueOnce(context)
            .mockResolvedValueOnce(reply(fresh));
        await client.read(target);
        const first = client.catalogHeadStamp(target);
        expect(first).not.toBeNull();
        source.lastSync.set(1);
        expect(client.catalogHeadStamp(target)).toBeNull();
        const updated = {
            ...fresh,
            baseline: { ...fresh.baseline, revision: 1 },
            etag: '"updated"',
        };
        request
            .mockResolvedValueOnce(context)
            .mockResolvedValueOnce(reply(updated));
        await client.read(target);
        expect(client.catalogHeadStamp(target)).not.toBeNull();
        expect(client.catalogHeadStamp(target)).not.toBe(first);
        source.state.set('offline');
        expect(client.catalogHeadStamp(target)).toBeNull();
        source.state.set('connected');
        setActivePersonalScope('profile:00000000-0000-4000-8000-000000000001');
        expect(client.catalogHeadStamp(target)).toBeNull();
        setActivePersonalScope('shared');
        expect(client.catalogHeadStamp(target)).toBeNull();
    });

    it('rejects a category response from a replaced source', async () => {
        request.mockResolvedValueOnce(context).mockResolvedValueOnce(
            reply({
                ...fresh,
                address: {
                    ...fresh.address,
                    sourceIncarnation: 'replacement',
                },
            })
        );
        await expect(client.read(target)).rejects.toThrow('identity changed');
        expect(client.peek(target)).toBeUndefined();
    });

    it('rejects an editor on inventory replacement rather than silently rewriting', async () => {
        request
            .mockResolvedValueOnce(context)
            .mockResolvedValueOnce(reply(fresh));
        const snapshot = await client.read(target);
        changes.next();
        await expect(
            client.save(snapshot!, {
                sourceIncarnation: 'incarnation-a',
                changes: [],
            })
        ).rejects.toThrow('editor is stale');
        expect(request).toHaveBeenCalledTimes(2);
    });
});
