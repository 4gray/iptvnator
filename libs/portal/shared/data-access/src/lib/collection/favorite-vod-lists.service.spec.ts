import { TestBed } from '@angular/core/testing';
import {
    RuntimeCapabilitiesService,
    USER_DATA_STORAGE,
} from '@iptvnator/services';
import { setActivePersonalScope } from '@iptvnator/services/profiles';
import type { PersonalScope } from '@iptvnator/shared/interfaces/profiles';
import type { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { FavoriteChannelMembershipEvents } from '@iptvnator/services/favorites-events';
import { FavoriteFolderNameError } from './favorite-channel-folders.document';
import {
    changedTitleKey,
    parseVodListDocument,
    vodListKey,
} from './favorite-vod-lists.document';
import { FavoriteVodListsService } from './favorite-vod-lists.service';

const listKey = 'global-favorite-vod-lists-v1';
const movie = {
    uid: 'xtream::source-one::movie:21',
    contentType: 'movie',
    name: 'Synthetic movie',
    sourceType: 'xtream',
    playlistId: 'source-one',
    playlistName: 'Synthetic source',
    xtreamId: 21,
} satisfies UnifiedCollectionItem;
const series: UnifiedCollectionItem = {
    ...movie,
    uid: 'stalker::source-two::series-7',
    contentType: 'series',
    name: 'Synthetic series',
    sourceType: 'stalker',
    playlistId: 'source-two',
    xtreamId: undefined,
    stalkerId: 'series-7',
};
const channel: UnifiedCollectionItem = {
    ...movie,
    uid: 'xtream::source-one::live:3',
    contentType: 'live',
};

describe('favorite movie and series list keys', () => {
    it('keys Xtream and Stalker titles by provider id and refuses channels and M3U', () => {
        expect(vodListKey(movie)).toBe(
            JSON.stringify(['xtream', 'source-one', 'movie', '21'])
        );
        expect(vodListKey(series)).toBe(
            JSON.stringify(['stalker', 'source-two', 'series', 'series-7'])
        );
        // A Stalker snapshot wins over the row id, like the detail page's
        // removal event.
        expect(
            vodListKey({
                ...series,
                stalkerId: 'row-3',
                stalkerItem: { id: '7', category_id: 'vod' },
            })
        ).toBe(JSON.stringify(['stalker', 'source-two', 'movie', '7']));
        // Regular, embedded and lazy series with one id stay distinct.
        const regular = vodListKey({
            ...series,
            stalkerItem: { id: '9', category_id: 'series' },
        });
        const embedded = vodListKey({
            ...series,
            stalkerItem: { id: '9', category_id: 'series', series: [1] },
        });
        const lazy = vodListKey({
            ...series,
            stalkerItem: { id: '9', category_id: 'series', is_series: 1 },
        });
        expect(new Set([regular, embedded, lazy]).size).toBe(3);
        expect(embedded).toBe(
            changedTitleKey({
                sourceType: 'stalker',
                playlistId: 'source-two',
                contentType: 'series',
                stalkerId: '9',
                stalkerMode: 'embedded',
            })
        );
        expect(regular).toBe(
            changedTitleKey({
                sourceType: 'stalker',
                playlistId: 'source-two',
                contentType: 'series',
                stalkerId: '9',
                stalkerMode: 'regular',
            })
        );
        expect(vodListKey(channel)).toBeNull();
        expect(vodListKey({ ...movie, sourceType: 'm3u' })).toBeNull();
        expect(vodListKey({ ...movie, xtreamId: undefined })).toBeNull();
    });

    it('rejects documents that are not version 1 lists with id memberships', () => {
        expect(parseVodListDocument(null).lists).toEqual([]);
        for (const raw of [
            '{"version":2,"lists":[],"memberships":{}}',
            '{"version":1,"lists":[{"id":1}],"memberships":{}}',
            '{"version":1,"lists":[],"memberships":[]}',
            '{"version":1,"lists":[],"memberships":{"a":"list"}}',
        ]) {
            expect(() => parseVodListDocument(raw)).toThrow();
        }
    });
});

describe.each(['browser', 'electron'])(
    'favorite movie and series lists (%s)',
    (runtime) => {
        const originalElectron = window.electron;
        const originalLocks = Object.getOwnPropertyDescriptor(
            navigator,
            'locks'
        );
        let documents: Map<string, string>;
        let rejectWrite: boolean;
        const requestLock = jest.fn(
            (_key: string, operation: () => Promise<unknown>) => operation()
        );

        function open() {
            TestBed.resetTestingModule();
            const read = (key: string) => documents.get(key) ?? null;
            const set = (key: string, value: string) => {
                if (rejectWrite) throw new Error('Synthetic write failure');
                documents.set(key, value);
            };
            window.electron = {
                dbGetAppState: async (key: string) => read(key),
                dbSetAppState: async (key: string, value: string) => {
                    if (rejectWrite) return { success: false };
                    set(key, value);
                    return { success: true };
                },
            } as Window['electron'];
            TestBed.configureTestingModule({
                providers: [
                    {
                        provide: RuntimeCapabilitiesService,
                        useValue: {
                            supportsAppStateStorage: runtime === 'electron',
                        },
                    },
                    {
                        provide: USER_DATA_STORAGE,
                        useValue: { getItem: read, setItem: set },
                    },
                ],
            });
            return TestBed.inject(FavoriteVodListsService);
        }

        const stored = () => JSON.parse(documents.get(listKey) ?? 'null');

        beforeEach(() => {
            Object.defineProperty(navigator, 'locks', {
                configurable: true,
                value: { request: requestLock },
            });
            documents = new Map();
            rejectWrite = false;
            requestLock.mockClear();
        });

        afterEach(() => {
            TestBed.resetTestingModule();
            window.electron = originalElectron;
            if (originalLocks) {
                Object.defineProperty(navigator, 'locks', originalLocks);
            } else {
                Reflect.deleteProperty(navigator, 'locks');
            }
        });

        it('keeps a title in several lists and removes a list from every membership', async () => {
            const service = open();
            await service.load();
            expect(service.lists()).toEqual([]);
            expect(documents.size).toBe(0);

            const later = await service.create('Watch later', [movie]);
            const weekend = await service.create('Weekend');
            await service.setMember([movie, series], weekend, true);
            expect(service.listsOf(movie)).toEqual([later, weekend]);
            expect(service.listsOf(series)).toEqual([weekend]);
            expect(service.countIn(weekend)).toBe(2);

            await service.setMember([movie], later, false);
            expect(service.listsOf(movie)).toEqual([weekend]);

            await service.remove(weekend);
            expect(service.lists()).toEqual([
                { id: later, name: 'Watch later' },
            ]);
            expect(service.listsOf(movie)).toEqual([]);
            // Empty memberships are not kept in the document.
            expect(stored().memberships).toEqual({});
            expect(requestLock).toHaveBeenCalledWith(
                listKey,
                expect.any(Function)
            );

            // A new service reads the same document back.
            const reopened = open();
            await reopened.load();
            expect(reopened.lists()).toEqual(service.lists());
        });

        it('validates names like folders and renames without touching memberships', async () => {
            const service = open();
            await service.load();
            const id = await service.create('Weekend', [movie]);
            await expect(service.create(' weekend ')).rejects.toEqual(
                new FavoriteFolderNameError('duplicate')
            );
            await expect(service.create('   ')).rejects.toEqual(
                new FavoriteFolderNameError('blank')
            );
            await service.rename(id, 'Saturday');
            expect(service.lists()).toEqual([{ id, name: 'Saturday' }]);
            expect(service.listsOf(movie)).toEqual([id]);
            await expect(
                service.setMember([movie], 'missing-list', true)
            ).rejects.toThrow('Favorite list no longer exists');
            await expect(
                service.setMember([channel], id, true)
            ).rejects.toThrow('Missing favorite identity');
        });

        it('forgets titles that left favorites and writes nothing when they had no list', async () => {
            const service = open();
            await service.load();
            const id = await service.create('Weekend', [movie, series]);
            const before = documents.get(listKey);

            await service.forget([channel]);
            await service.forget([{ ...movie, xtreamId: 99 }]);
            expect(documents.get(listKey)).toBe(before);

            await service.forget([movie]);
            expect(service.listsOf(movie)).toEqual([]);
            expect(service.listsOf(series)).toEqual([id]);
        });

        it('forgets a title removed from favorites outside the Favorites page', async () => {
            const service = open();
            await service.load();
            const id = await service.create('Weekend', [movie, series]);
            const events = TestBed.inject(FavoriteChannelMembershipEvents);

            // A channel with the same provider id is not a title.
            events.notify({
                sourceType: 'xtream',
                playlistId: 'source-one',
                xtreamId: 21,
            });
            await new Promise((resolve) => setTimeout(resolve));
            expect(service.listsOf(movie)).toEqual([id]);

            events.notify({
                sourceType: 'xtream',
                playlistId: 'source-one',
                contentType: 'movie',
                xtreamId: 21,
            });
            events.notify({
                sourceType: 'stalker',
                playlistId: 'source-two',
                contentType: 'series',
                stalkerId: 'series-7',
            });
            await service.load();
            await new Promise((resolve) => setTimeout(resolve));
            expect(service.listsOf(movie)).toEqual([]);
            expect(service.listsOf(series)).toEqual([]);
            expect(service.lists()).toEqual([{ id, name: 'Weekend' }]);
        });

        it('keeps the confirmed document when a write fails', async () => {
            const service = open();
            await service.load();
            const id = await service.create('Weekend');
            rejectWrite = true;
            await expect(
                service.setMember([movie], id, true)
            ).rejects.toThrow();
            expect(service.listsOf(movie)).toEqual([]);
            rejectWrite = false;
            await service.setMember([movie], id, true);
            expect(service.listsOf(movie)).toEqual([id]);
        });

        describe('household profiles', () => {
            const scope: PersonalScope =
                'profile:11111111-1111-4111-8111-111111111111';
            afterEach(() => setActivePersonalScope('shared'));

            it('gives each profile its own lists and never writes the household document', async () => {
                const service = open();
                await service.load();
                const household = await service.create('Household', [movie]);
                const householdDocument = documents.get(listKey);

                setActivePersonalScope(scope);
                window.dispatchEvent(new Event('iptvnator-profile-switched'));
                await service.load();
                expect(service.lists()).toEqual([]);
                expect(service.listsOf(movie)).toEqual([]);

                const own = await service.create('Mine', [movie]);
                expect(service.listsOf(movie)).toEqual([own]);
                expect(documents.get(listKey)).toBe(householdDocument);
                expect(documents.has(`${listKey}:${scope}`)).toBe(true);

                setActivePersonalScope('shared');
                window.dispatchEvent(new Event('iptvnator-profile-switched'));
                await service.load();
                expect(service.listsOf(movie)).toEqual([household]);
            });

            it('keeps a write begun under one profile out of the next profile', async () => {
                const service = open();
                await service.load();
                const pending = service.create('Late list');
                setActivePersonalScope(scope);
                window.dispatchEvent(new Event('iptvnator-profile-switched'));
                await pending;
                await service.load();
                expect(service.lists()).toEqual([]);
                expect(documents.has(`${listKey}:${scope}`)).toBe(false);
            });
        });
    }
);
