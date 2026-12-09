import { setActivePersonalScope } from '@iptvnator/services/profiles/active-scope';
import { TestBed } from '@angular/core/testing';
import { Store } from '@ngrx/store';
import { StalkerCollectionMetadataService } from '@iptvnator/portal/stalker/data-access';
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
import type { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import {
    DatabaseService,
    PlaylistsService,
    RuntimeCapabilitiesService,
    SourceActivityService,
} from '@iptvnator/services';
import { HISTORY_PLAYLIST_BRIDGE } from '@iptvnator/services/history-events';
import { UnifiedRecentDataService } from './unified-recent-data.service';

const sourceId = 'synthetic-source';
const channel: UnifiedCollectionItem = {
    uid: 'xtream::synthetic-source::live:42',
    name: 'Synthetic channel',
    sourceType: 'xtream',
    contentType: 'live',
    playlistId: sourceId,
    playlistName: 'Synthetic source',
    xtreamId: 42,
    contentId: 502,
};

function setup(syncActive: boolean, portable: boolean) {
    const db = {
        addRecentItem: jest.fn(),
        deferLiveHistory: jest.fn().mockResolvedValue(true),
        getContentByXtreamId: jest.fn().mockResolvedValue(null),
        removeRecentItemsBatch: jest.fn().mockResolvedValue(true),
    };
    const xtream = {
        addRecentItem: jest.fn(),
        getContentByXtreamId: jest.fn().mockResolvedValue(null),
        supportsPortableHistory: jest.fn().mockResolvedValue(portable),
    };
    TestBed.configureTestingModule({
        providers: [
            { provide: DatabaseService, useValue: db },
            {
                provide: HISTORY_PLAYLIST_BRIDGE,
                useValue: { active: () => syncActive },
            },
            { provide: PlaylistsService, useValue: {} },
            {
                provide: RuntimeCapabilitiesService,
                useValue: {
                    supportsPortalActivityStorage: true,
                    supportsXtreamSqliteDataSource: true,
                    supportsXtreamStartupRefresh: true,
                },
            },
            { provide: StalkerCollectionMetadataService, useValue: {} },
            { provide: Store, useValue: {} },
            { provide: XTREAM_DATA_SOURCE, useValue: xtream },
        ],
    });
    return {
        db,
        xtream,
        activity: TestBed.inject(SourceActivityService),
        service: TestBed.inject(UnifiedRecentDataService),
    };
}

it.each([
    {
        syncActive: false,
        portable: false,
        categoryId: 900,
        providerCategory: 900,
    },
    {
        syncActive: true,
        portable: false,
        categoryId: 50,
        providerCategory: undefined,
    },
    {
        syncActive: true,
        portable: false,
        categoryId: undefined,
        providerCategory: undefined,
    },
    {
        syncActive: true,
        portable: true,
        categoryId: undefined,
        providerCategory: undefined,
    },
])(
    'retains a live confirmation after the catalog omits the row ($syncActive, $portable)',
    async ({ syncActive, portable, categoryId, providerCategory }) => {
        const { db, xtream, activity, service } = setup(syncActive, portable);
        const item = {
            ...channel,
            categoryId,
            xtreamCategoryRowId:
                providerCategory === undefined ? undefined : 50,
        };
        const release = activity.begin([sourceId]);
        const pending = service.recordPlayback(item);
        try {
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(db.deferLiveHistory).not.toHaveBeenCalled();
            expect(db.getContentByXtreamId).not.toHaveBeenCalled();
            expect(xtream.getContentByXtreamId).not.toHaveBeenCalled();
        } finally {
            release();
        }

        const recorded = await pending;
        expect(recorded.viewedAt).toEqual(expect.any(String));
        expect(db.addRecentItem).not.toHaveBeenCalled();
        if (portable) {
            expect(db.deferLiveHistory).not.toHaveBeenCalled();
            expect(xtream.addRecentItem).toHaveBeenCalledWith(
                { id: 42, type: 'live', providerId: 42 },
                sourceId,
                undefined,
                expect.objectContaining({ title: channel.name }),
                recorded.viewedAt
            );
        } else {
            expect(xtream.addRecentItem).not.toHaveBeenCalled();
            expect(db.deferLiveHistory).toHaveBeenCalledWith(sourceId, {
                xtreamId: 42,
                viewedAt: recorded.viewedAt,
                liveCategoryXtreamId: providerCategory,
                categoryRowId: providerCategory === undefined ? categoryId : 50,
            });
        }
    }
);

it('keeps a profile away from household deferred live history for playback and removal', async () => {
    const { db, service } = setup(true, false);
    try {
        setActivePersonalScope('profile:11111111-1111-4111-8111-111111111111');
        await expect(service.recordPlayback(channel)).resolves.toBe(channel);
        await expect(service.removeRecentItem(channel)).resolves.toBe(false);
        await expect(service.removeRecentItemsBatch([channel])).resolves.toBe(
            false
        );
        expect(db.deferLiveHistory).not.toHaveBeenCalled();
        expect(db.removeRecentItemsBatch).not.toHaveBeenCalled();
    } finally {
        setActivePersonalScope('shared');
    }
});

it('leaves the displayed watch time unchanged when SQLite cannot retain it', async () => {
    const { db, service } = setup(false, false);
    db.deferLiveHistory.mockResolvedValue(false);
    await expect(service.recordPlayback(channel)).resolves.toBe(channel);
});

it('removes omitted native rows by provider identity even when another source enables sync', async () => {
    const { db, service } = setup(true, false);
    await expect(service.removeRecentItem(channel)).resolves.toBe(true);
    expect(db.removeRecentItemsBatch).toHaveBeenCalledWith([
        { playlistId: sourceId, liveXtreamId: 42 },
    ]);

    const other = { ...channel, xtreamId: 43 };
    await expect(
        service.removeRecentItemsBatch([channel, other])
    ).resolves.toBe(true);
    expect(db.removeRecentItemsBatch).toHaveBeenCalledTimes(2);
    expect(db.removeRecentItemsBatch).toHaveBeenLastCalledWith([
        { playlistId: sourceId, liveXtreamId: 42 },
        { playlistId: sourceId, liveXtreamId: 43 },
    ]);
});

it.each([false, true])(
    'removes the deferred copy even when the live row exists (global sync active: %s)',
    async (syncActive) => {
        const { db, xtream, service } = setup(syncActive, false);
        db.getContentByXtreamId.mockResolvedValue({ id: 503 });
        xtream.getContentByXtreamId.mockResolvedValue({ id: 503 });
        await expect(service.removeRecentItem(channel)).resolves.toBe(true);
        expect(db.removeRecentItemsBatch).toHaveBeenCalledWith([
            { playlistId: sourceId, liveXtreamId: 42 },
        ]);
    }
);
