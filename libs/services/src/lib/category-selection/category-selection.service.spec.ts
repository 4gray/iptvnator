import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import {
    CATEGORY_SELECTION_CAPABILITY,
    type CategorySelectionSnapshot,
} from '@iptvnator/shared/interfaces/category-selection';
import { setActivePersonalScope } from '../profiles/active-scope';
import { requestSourceServer } from '../source-sync/source-api';
import { sourceConnection } from '../source-sync/source-connection';
import { SourceSyncService } from '../source-sync/source-sync.service';
import {
    CategorySelectionService,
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
        lastSync: signal(0),
        changes,
    };
    let client: CategorySelectionService;
    const request = requestSourceServer as jest.Mock;

    beforeEach(() => {
        jest.clearAllMocks();
        setActivePersonalScope('shared');
        source.lastSync.set(0);
        source.state.set('connected');
        (sourceConnection as jest.Mock).mockReturnValue({
            instanceId: 'server-a',
            apiUrl: 'https://example.test',
        });
        TestBed.configureTestingModule({
            providers: [{ provide: SourceSyncService, useValue: source }],
        });
        client = TestBed.inject(CategorySelectionService);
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

    it('uses the shared server baseline for every named profile, even at revision zero', () => {
        expect(categorySelectionUsesServer(fresh)).toBe(false);
        expect(
            categorySelectionUsesServer({
                ...fresh,
                address: {
                    ...fresh.address,
                    scope: 'profile:00000000-0000-4000-8000-000000000001',
                },
                overrides: { revision: 0, choices: [] },
            })
        ).toBe(true);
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
