import { TestBed } from '@angular/core/testing';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    DatabaseService,
    RuntimeCapabilitiesService,
    USER_DATA_STORAGE,
} from '@iptvnator/services';
import { NotificationService } from '@iptvnator/services/notifications';
import { CategoryActionTarget } from './category-quick-hide-handler';
import { XtreamCategoryQuickHide } from './xtream-category-quick-hide';

const VISIBILITY_KEY = 'xtream-category-visibility:test-playlist';

describe('XtreamCategoryQuickHide', () => {
    let handler: XtreamCategoryQuickHide;

    const dbService = {
        updateCategoryVisibility: jest.fn(),
        getAllXtreamCategories: jest.fn(),
    };

    const runtime = { supportsXtreamSqliteDataSource: true };

    const storage = {
        getItem: jest.fn<string | null, [string]>(),
        setItem: jest.fn(),
        removeItem: jest.fn(),
    };

    const xtreamStore = {
        selectedCategoryId: jest.fn<number | null, []>(),
        setSelectedCategory: jest.fn(),
        reloadCategories: jest.fn(),
        reloadCachedContent: jest.fn(),
    };

    const notifications = { error: jest.fn() };

    /** A desktop rail row: `id` is the database key, `xtream_id` the provider's. */
    const dbTarget: CategoryActionTarget = {
        provider: 'xtreams',
        playlistId: 'test-playlist',
        section: 'vod',
        item: {
            id: 7,
            xtream_id: 42,
            name: 'Sports',
        },
    };

    /** A PWA rail row: the provider id arrives as `category_id`. */
    const providerTarget: CategoryActionTarget = {
        provider: 'xtreams',
        playlistId: 'test-playlist',
        section: 'vod',
        item: {
            category_id: 42,
            category_name: 'Sports',
        },
    };

    beforeEach(() => {
        jest.resetAllMocks();

        runtime.supportsXtreamSqliteDataSource = true;
        dbService.updateCategoryVisibility.mockResolvedValue(true);
        dbService.getAllXtreamCategories.mockResolvedValue([]);
        storage.getItem.mockReturnValue(null);
        xtreamStore.selectedCategoryId.mockReturnValue(null);
        xtreamStore.reloadCategories.mockResolvedValue(undefined);
        xtreamStore.reloadCachedContent.mockResolvedValue(undefined);

        TestBed.configureTestingModule({
            providers: [
                XtreamCategoryQuickHide,
                { provide: DatabaseService, useValue: dbService },
                { provide: RuntimeCapabilitiesService, useValue: runtime },
                { provide: USER_DATA_STORAGE, useValue: storage },
                { provide: XtreamStore, useValue: xtreamStore },
                { provide: NotificationService, useValue: notifications },
            ],
        });

        handler = TestBed.inject(XtreamCategoryQuickHide);
    });

    describe('on the desktop', () => {
        it('hides the row by its database key and journals the choice', async () => {
            expect(await handler.hide(dbTarget)).toBe(true);

            expect(dbService.updateCategoryVisibility).toHaveBeenCalledWith(
                [7],
                true,
                true
            );
            expect(dbService.getAllXtreamCategories).not.toHaveBeenCalled();
            expect(xtreamStore.reloadCategories).toHaveBeenCalled();
            // The content cache only exists in the PWA.
            expect(xtreamStore.reloadCachedContent).not.toHaveBeenCalled();
        });

        it('restores the row it hid', async () => {
            expect(await handler.restore(dbTarget)).toBe(true);

            expect(dbService.updateCategoryVisibility).toHaveBeenCalledWith(
                [7],
                false,
                true
            );
        });

        it('reads the database key back when the row carries no provider id', async () => {
            dbService.getAllXtreamCategories.mockResolvedValue([
                { id: 3, xtream_id: 99 },
                { id: 11, xtream_id: 42 },
            ]);

            expect(await handler.hide(providerTarget)).toBe(true);

            expect(dbService.getAllXtreamCategories).toHaveBeenCalledWith(
                'test-playlist',
                'movies'
            );
            expect(dbService.updateCategoryVisibility).toHaveBeenCalledWith(
                [11],
                true,
                true
            );
        });

        it('reports a refused write and changes nothing', async () => {
            dbService.updateCategoryVisibility.mockResolvedValue(false);

            expect(await handler.hide(dbTarget)).toBe(false);

            expect(notifications.error).toHaveBeenCalledWith(
                'XTREAM.CATEGORY_MANAGEMENT.SAVE_FAILED'
            );
            expect(xtreamStore.reloadCategories).not.toHaveBeenCalled();
        });

        it('reports a row that cannot be found', async () => {
            dbService.getAllXtreamCategories.mockResolvedValue([
                { id: 3, xtream_id: 99 },
            ]);

            expect(await handler.hide(providerTarget)).toBe(false);

            expect(dbService.updateCategoryVisibility).not.toHaveBeenCalled();
            expect(notifications.error).toHaveBeenCalledWith(
                'XTREAM.CATEGORY_MANAGEMENT.SAVE_FAILED'
            );
        });
    });

    describe('in the PWA', () => {
        beforeEach(() => {
            runtime.supportsXtreamSqliteDataSource = false;
        });

        it('writes the provider id under the stored category type', async () => {
            expect(await handler.hide(providerTarget)).toBe(true);

            expect(storage.setItem).toHaveBeenCalledWith(
                VISIBILITY_KEY,
                JSON.stringify({
                    version: 1,
                    // `movies`, not the request's `vod`: the stored journal
                    // and the database column share one vocabulary.
                    categories: [
                        { categoryType: 'movies', xtreamId: 42, hidden: true },
                    ],
                })
            );
            expect(dbService.updateCategoryVisibility).not.toHaveBeenCalled();
            expect(xtreamStore.reloadCachedContent).toHaveBeenCalled();
        });

        it('drops the entry again on restore', async () => {
            storage.getItem.mockReturnValue(
                JSON.stringify({
                    version: 1,
                    categories: [
                        { categoryType: 'movies', xtreamId: 42, hidden: true },
                    ],
                })
            );

            expect(await handler.restore(providerTarget)).toBe(true);

            expect(storage.removeItem).toHaveBeenCalledWith(VISIBILITY_KEY);
        });

        it('keeps the other categories a user already hid', async () => {
            storage.getItem.mockReturnValue(
                JSON.stringify({
                    version: 1,
                    categories: [
                        { categoryType: 'live', xtreamId: 8, hidden: true },
                    ],
                })
            );

            expect(await handler.hide(providerTarget)).toBe(true);

            expect(storage.setItem).toHaveBeenCalledWith(
                VISIBILITY_KEY,
                JSON.stringify({
                    version: 1,
                    categories: [
                        { categoryType: 'live', xtreamId: 8, hidden: true },
                        { categoryType: 'movies', xtreamId: 42, hidden: true },
                    ],
                })
            );
        });

        it('reports storage that refuses the write', async () => {
            storage.setItem.mockImplementation(() => {
                throw new Error('storage is full');
            });

            expect(await handler.hide(providerTarget)).toBe(false);

            expect(notifications.error).toHaveBeenCalledWith(
                'XTREAM.CATEGORY_MANAGEMENT.SAVE_FAILED'
            );
            expect(xtreamStore.reloadCategories).not.toHaveBeenCalled();
        });
    });

    describe('the selection it leaves behind', () => {
        it('falls back to "All" when it hid the category on screen', async () => {
            xtreamStore.selectedCategoryId.mockReturnValue(7);

            await handler.hide(dbTarget);

            expect(xtreamStore.setSelectedCategory).toHaveBeenCalledWith(null);
        });

        it('keeps a selection that is a different category', async () => {
            xtreamStore.selectedCategoryId.mockReturnValue(8);

            await handler.hide(dbTarget);

            expect(xtreamStore.setSelectedCategory).not.toHaveBeenCalled();
        });

        it('leaves the selection alone on restore', async () => {
            xtreamStore.selectedCategoryId.mockReturnValue(7);

            await handler.restore(dbTarget);

            expect(xtreamStore.setSelectedCategory).not.toHaveBeenCalled();
        });
    });

    describe('targets it refuses', () => {
        it('refuses another provider', async () => {
            expect(
                await handler.hide({ ...dbTarget, provider: 'stalker' })
            ).toBe(false);
            expect(dbService.updateCategoryVisibility).not.toHaveBeenCalled();
        });

        it('refuses a section with no category type', async () => {
            expect(await handler.hide({ ...dbTarget, section: 'radio' })).toBe(
                false
            );
            expect(dbService.updateCategoryVisibility).not.toHaveBeenCalled();
        });

        it('refuses a row with no usable provider id', async () => {
            expect(
                await handler.hide({
                    ...dbTarget,
                    item: { name: 'Sports' },
                })
            ).toBe(false);
            expect(dbService.updateCategoryVisibility).not.toHaveBeenCalled();
            expect(notifications.error).not.toHaveBeenCalled();
        });
    });
});
