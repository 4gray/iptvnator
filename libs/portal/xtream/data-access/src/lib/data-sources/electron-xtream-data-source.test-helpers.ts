import { TestBed } from '@angular/core/testing';
import {
    DatabaseService,
    PlaybackPositionService,
    VodSourcePinService,
    XtreamPendingRestoreService,
} from '@iptvnator/services';
import {
    XtreamApiService,
    XtreamCredentials,
} from '../services/xtream-api.service';
import { ElectronXtreamDataSource } from './electron-xtream-data-source';

/**
 * Shared test setup for ElectronXtreamDataSource specs.
 * Mocks the full DataService/IPC boundary — no real DB is touched.
 */

export const credentials: XtreamCredentials = {
    serverUrl: 'http://localhost:3211',
    username: 'demo',
    password: 'secret',
};

function createDbServiceMock() {
    const appState = new Map<string, string>();
    return {
        readAppState: jest.fn(async (key: string) => ({
            value: appState.get(key) ?? null,
        })),
        setAppState: jest.fn(async (key: string, value: string) => {
            appState.set(key, value);
            return true;
        }),
        getXtreamImportStatus: jest.fn().mockResolvedValue('idle'),
        setXtreamImportStatus: jest.fn().mockResolvedValue(true),
        clearXtreamImportCache: jest.fn().mockResolvedValue(true),
        getPlaylistById: jest.fn().mockResolvedValue(null),
        createPlaylist: jest.fn().mockResolvedValue(undefined),
        updateXtreamPlaylistDetails: jest.fn().mockResolvedValue(undefined),
        deletePlaylist: jest.fn().mockResolvedValue(undefined),
        hasXtreamCategories: jest.fn().mockResolvedValue(false),
        getXtreamCategories: jest.fn().mockResolvedValue([]),
        saveXtreamCategories: jest.fn().mockResolvedValue(undefined),
        recoverXtreamCategoryIds: jest.fn().mockResolvedValue(undefined),
        getAllXtreamCategories: jest.fn().mockResolvedValue([]),
        updateCategoryVisibility: jest.fn().mockResolvedValue(true),
        hasXtreamContent: jest.fn().mockResolvedValue(false),
        getXtreamContent: jest.fn().mockResolvedValue([]),
        getXtreamContentHead: jest.fn().mockResolvedValue([]),
        saveXtreamContent: jest.fn().mockResolvedValue(0),
        searchXtreamContent: jest.fn().mockResolvedValue([]),
        getFavorites: jest.fn().mockResolvedValue([]),
        addToFavorites: jest.fn().mockResolvedValue(true),
        addToFavoritesOrThrow: jest.fn().mockResolvedValue(undefined),
        removeFromFavorites: jest.fn().mockResolvedValue(true),
        isFavorite: jest.fn().mockResolvedValue(false),
        getRecentItems: jest.fn().mockResolvedValue([]),
        getRecentItemsOrThrow: jest.fn().mockResolvedValue([]),
        addRecentItem: jest.fn().mockResolvedValue(undefined),
        removeRecentItem: jest.fn().mockResolvedValue(undefined),
        clearPlaylistRecentItems: jest.fn().mockResolvedValue(undefined),
        getContentByXtreamId: jest.fn().mockResolvedValue(null),
        setContentMetadataIfMissing: jest.fn().mockResolvedValue(undefined),
        setXtreamPlaylistServerTimezone: jest.fn().mockResolvedValue(true),
        deleteXtreamPlaylistContent: jest.fn().mockResolvedValue({
            hiddenCategories: [],
            favorites: [],
            recentlyViewed: [],
        }),
        restoreXtreamFavoriteSnapshots: jest.fn().mockResolvedValue(undefined),
        restoreXtreamUserData: jest.fn().mockResolvedValue({
            success: true,
            resolvedHistory: [],
        }),
    };
}

function createVodSourcePinServiceMock() {
    return {
        listForPlaylist: jest.fn().mockResolvedValue([]),
        replaceForPlaylist: jest.fn().mockResolvedValue(true),
        set: jest.fn().mockResolvedValue(true),
    };
}

function createPlaybackServiceMock() {
    return {
        savePlaybackPosition: jest.fn().mockResolvedValue(undefined),
        getPlaybackPosition: jest.fn().mockResolvedValue(null),
        getSeriesPlaybackPositions: jest.fn().mockResolvedValue([]),
        getRecentPlaybackPositions: jest.fn().mockResolvedValue([]),
        getAllPlaybackPositions: jest.fn().mockResolvedValue([]),
        getAllPlaybackPositionsOrThrow: jest.fn().mockResolvedValue([]),
        clearPlaybackPosition: jest.fn().mockResolvedValue(undefined),
        clearAllPlaybackPositions: jest.fn().mockResolvedValue(undefined),
        replaceAllPlaybackPositions: jest.fn().mockResolvedValue(undefined),
        assertSupportsAtomicReplacement: jest.fn(),
        savePlaybackPositionsBatch: jest.fn().mockResolvedValue(undefined),
        clearPlaybackPositionsBatch: jest.fn().mockResolvedValue(undefined),
    };
}

function createPendingRestoreServiceMock() {
    return {
        get: jest.fn().mockReturnValue(null),
    };
}

function createApiServiceMock() {
    return {
        getCategories: jest.fn().mockResolvedValue([]),
        getStreams: jest.fn().mockResolvedValue([]),
    };
}

export interface ElectronXtreamDataSourceHarness {
    dataSource: ElectronXtreamDataSource;
    dbService: ReturnType<typeof createDbServiceMock>;
    playbackService: ReturnType<typeof createPlaybackServiceMock>;
    vodSourcePinService: ReturnType<typeof createVodSourcePinServiceMock>;
    pendingRestoreService: ReturnType<typeof createPendingRestoreServiceMock>;
    apiService: ReturnType<typeof createApiServiceMock>;
}

export function setupElectronXtreamDataSource(): ElectronXtreamDataSourceHarness {
    const dbService = createDbServiceMock();
    const playbackService = createPlaybackServiceMock();
    const vodSourcePinService = createVodSourcePinServiceMock();
    const pendingRestoreService = createPendingRestoreServiceMock();
    const apiService = createApiServiceMock();

    TestBed.configureTestingModule({
        providers: [
            ElectronXtreamDataSource,
            { provide: DatabaseService, useValue: dbService },
            { provide: PlaybackPositionService, useValue: playbackService },
            {
                provide: VodSourcePinService,
                useValue: vodSourcePinService,
            },
            {
                provide: XtreamPendingRestoreService,
                useValue: pendingRestoreService,
            },
            { provide: XtreamApiService, useValue: apiService },
        ],
    });

    return {
        dataSource: TestBed.inject(ElectronXtreamDataSource),
        dbService,
        playbackService,
        vodSourcePinService,
        pendingRestoreService,
        apiService,
    };
}
