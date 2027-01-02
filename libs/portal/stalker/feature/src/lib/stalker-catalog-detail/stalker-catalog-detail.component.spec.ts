import { setActivePersonalScope } from '@iptvnator/services/profiles/active-scope';
import { Location } from '@angular/common';
import {
    Component,
    input,
    output,
    signal,
    ChangeDetectionStrategy,
} from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import {
    PORTAL_EXTERNAL_PLAYBACK,
    PORTAL_PLAYBACK_POSITIONS,
    PORTAL_PLAYER,
} from '@iptvnator/portal/shared/util';
import {
    PlaybackPositionRuntimeBridgeService,
    PlaylistsService,
} from '@iptvnator/services';
import { DownloadsService } from '@iptvnator/services/downloads';
import { VodDetailsComponent } from '@iptvnator/ui/playback';
import { EMPTY, of } from 'rxjs';
import { buildStalkerSelectedVodItem } from '@iptvnator/portal/stalker/data-access';
import { StalkerCatalogFacadeService } from '../stalker-catalog-facade.service';
import { StalkerDetailSimilar } from '../stalker-detail-similar';
import { StalkerVodSources } from '../stalker-vod-sources/stalker-vod-sources.service';
import { StalkerSeriesViewComponent } from '../stalker-series-view/stalker-series-view.component';
import { StalkerCatalogDetailComponent } from './stalker-catalog-detail.component';
import { createPlaybackSessionKey } from '@iptvnator/playback/util';

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });
    return { promise, reject, resolve };
}

@Component({
    selector: 'app-vod-details',
    changeDetection: ChangeDetectionStrategy.Eager,
    template: '',
})
class StubVodDetailsComponent {
    readonly playbackSessionKey = input.required<string>();
    readonly item = input.required<unknown>();
    readonly providerOnly = input(false);
    readonly isFavorite = input(false);
    readonly playbackPosition = input<number | null>(null);
    readonly playbackDurationSeconds = input<number | null>(null);
    readonly sourceLabel = input<string | null>(null);
    readonly inlinePlayback = input<unknown>(null);
    readonly externalPlayback = input<unknown>(null);
    readonly isWatched = input(false);
    readonly watchedToggleBusy = input(false);
    readonly watchedToggleReady = input(true);
    readonly playbackStartPending = input(false);
    readonly playClicked = output<unknown>();
    readonly resumeClicked = output<unknown>();
    readonly favoriteToggled = output<unknown>();
    readonly watchedToggled = output<{ item: unknown; watched: boolean }>();
    readonly downloadRequested = output<unknown>();
    readonly backClicked = output<void>();
    readonly inlineTimeUpdated = output<unknown>();
    readonly inlinePlaybackClosed = output<void>();
    readonly externalPlayRequested = output<unknown>();
    readonly resetProgressRequested = output<unknown>();
    readonly streamUrlCopied = output<void>();
    readonly inlineExternalFallbackRequested = output<unknown>();
}

@Component({
    selector: 'app-stalker-series-view',
    changeDetection: ChangeDetectionStrategy.Eager,
    template: '',
})
class StubStalkerSeriesViewComponent {
    readonly vodWithSeries = input<unknown>(null);
    readonly providerOnly = input(false);
}

describe('StalkerCatalogDetailComponent provider presentation', () => {
    let fixture: ComponentFixture<StalkerCatalogDetailComponent>;
    const resolveVodPlayback = jest.fn();
    const portalPlayer = {
        isEmbeddedPlayer: jest.fn(() => true),
        openResolvedPlayback: jest.fn(),
        openExternalPlayback: jest.fn(),
    };
    const contentType = signal<'vod' | 'series'>('vod');
    const catalogPlaylist = signal({ id: 'stalker-1' });
    const snackBar = { open: jest.fn() };
    const refreshPositions = jest.fn().mockResolvedValue(undefined);
    const applyPlaybackPosition = jest.fn();
    const getPlaybackPosition = jest.fn().mockResolvedValue(null);
    const savePlaybackPositionOrThrow = jest.fn().mockResolvedValue(undefined);
    const routerMock = {
        navigateByUrl: jest.fn(),
        lastSuccessfulNavigation: jest.fn((): { id: number } | null => null),
    };
    const saveCatalogSimilarReturn = jest.fn(() => false);
    let bindSimilar: jest.SpyInstance;
    const locationMock = { back: jest.fn() };
    const originalHistoryState = window.history.state;
    const selectedItem = signal<unknown>({
        id: '42',
        cmd: '/media/42',
        info: { name: 'Portal movie' },
    });

    beforeEach(async () => {
        contentType.set('vod');
        selectedItem.set({
            id: '42',
            cmd: '/media/42',
            info: { name: 'Portal movie' },
        });
        resolveVodPlayback.mockReset();
        portalPlayer.isEmbeddedPlayer.mockReturnValue(true);
        catalogPlaylist.set({ id: 'stalker-1' });
        snackBar.open.mockReset();
        refreshPositions.mockClear();
        applyPlaybackPosition.mockClear();
        getPlaybackPosition.mockReset().mockResolvedValue(null);
        savePlaybackPositionOrThrow.mockClear().mockResolvedValue(undefined);
        routerMock.navigateByUrl.mockReset();
        routerMock.lastSuccessfulNavigation.mockReset().mockReturnValue(null);
        saveCatalogSimilarReturn.mockReset().mockReturnValue(false);
        bindSimilar = jest.spyOn(StalkerDetailSimilar.prototype, 'bind');
        locationMock.back.mockReset();

        await TestBed.configureTestingModule({
            imports: [StalkerCatalogDetailComponent],
            providers: [
                {
                    provide: StalkerCatalogFacadeService,
                    useValue: {
                        contentType,
                        selectedItem,
                        playlist: catalogPlaylist,
                        clearSelectedItem: jest.fn(),
                        resolveVodPlayback,
                        refreshPositions,
                        applyPlaybackPosition,
                        saveCatalogSimilarReturn,
                    },
                },
                {
                    provide: PORTAL_PLAYBACK_POSITIONS,
                    useValue: {
                        getPlaybackPosition,
                        savePlaybackPosition: jest.fn(),
                        savePlaybackPositionOrThrow,
                        clearPlaybackPositionOrThrow: jest
                            .fn()
                            .mockResolvedValue(undefined),
                    },
                },
                {
                    provide: PORTAL_PLAYER,
                    useValue: portalPlayer,
                },
                {
                    provide: PORTAL_EXTERNAL_PLAYBACK,
                    useValue: { activeSession: signal(null) },
                },
                {
                    provide: PlaybackPositionRuntimeBridgeService,
                    useValue: { onPlaybackPositionUpdate: jest.fn() },
                },
                {
                    provide: PlaylistsService,
                    useValue: { getPortalFavorites: jest.fn(() => of([])) },
                },
                { provide: DownloadsService, useValue: {} },
                { provide: Router, useValue: routerMock },
                { provide: Location, useValue: locationMock },
                { provide: MatSnackBar, useValue: snackBar },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
                        onLangChange: EMPTY,
                        onTranslationChange: EMPTY,
                        onDefaultLangChange: EMPTY,
                    },
                },
            ],
        })
            .overrideComponent(StalkerCatalogDetailComponent, {
                remove: {
                    imports: [StalkerSeriesViewComponent, VodDetailsComponent],
                },
                add: {
                    imports: [
                        StubStalkerSeriesViewComponent,
                        StubVodDetailsComponent,
                    ],
                },
            })
            .compileComponents();
        fixture = TestBed.createComponent(StalkerCatalogDetailComponent);
    });

    afterEach(() => {
        fixture.destroy();
        bindSimilar.mockRestore();
        window.history.replaceState(originalHistoryState, '');
    });

    it('adds the catalog return id only when there is a snapshot to restore', () => {
        const [bindings] = bindSimilar.mock.calls[0] as Parameters<
            StalkerDetailSimilar['bind']
        >;
        const origin = {
            playlistId: 'stalker-1',
            catalog: 'vod',
            item: { id: '42' },
        } as const;
        expect(bindings.origin?.(origin)).toEqual(origin);
        expect(saveCatalogSimilarReturn).not.toHaveBeenCalled();

        routerMock.lastSuccessfulNavigation.mockReturnValue({ id: 14 });
        saveCatalogSimilarReturn.mockReturnValue(true);
        expect(bindings.origin?.(origin)).toEqual({
            ...origin,
            catalogReturnId: 14,
        });
        expect(saveCatalogSimilarReturn).toHaveBeenCalledWith(14);
    });

    it('passes provider-only mode to the matching regular VOD', async () => {
        fixture.componentRef.setInput('providerOnly', true);
        await fixture.whenStable();

        const child = fixture.debugElement.query(
            By.directive(StubVodDetailsComponent)
        ).componentInstance as StubVodDetailsComponent;
        expect(fixture.componentInstance.providerOnly()).toBe(true);
        expect(child.providerOnly()).toBe(true);
        expect(child.playbackSessionKey()).toBe(
            createPlaybackSessionKey({
                kind: 'vod',
                sourceId: 'stalker-1',
                contentId: '42',
            })
        );
    });

    it('marks the open movie watched from the child toggle and refreshes catalog badges', async () => {
        await fixture.whenStable();
        const child = fixture.debugElement.query(
            By.directive(StubVodDetailsComponent)
        ).componentInstance as StubVodDetailsComponent;
        expect(child.isWatched()).toBe(false);

        child.watchedToggled.emit({ item: child.item(), watched: true });
        await fixture.whenStable();
        fixture.detectChanges();

        expect(savePlaybackPositionOrThrow).toHaveBeenCalledWith(
            'stalker-1',
            expect.objectContaining({ contentXtreamId: 42, contentType: 'vod' })
        );
        expect(refreshPositions).toHaveBeenCalledWith('stalker-1');
        expect(child.isWatched()).toBe(true);
        expect(snackBar.open).toHaveBeenCalledWith(
            'XTREAM.MOVIE_MARKED_WATCHED',
            undefined,
            expect.anything()
        );
    });

    it('blocks the toggle until the initial position read lands, then honours it', async () => {
        let resolveRead!: (value: null) => void;
        getPlaybackPosition.mockReturnValueOnce(
            new Promise<null>((resolve) => {
                resolveRead = resolve;
            })
        );
        fixture.detectChanges();
        await fixture.whenStable();
        const child = fixture.debugElement.query(
            By.directive(StubVodDetailsComponent)
        ).componentInstance as StubVodDetailsComponent;
        expect(child.watchedToggleReady()).toBe(false);

        // Before the row is known the direction would be a guess: refused.
        child.watchedToggled.emit({ item: child.item(), watched: true });
        await fixture.whenStable();
        expect(savePlaybackPositionOrThrow).not.toHaveBeenCalled();

        resolveRead(null);
        await fixture.whenStable();
        fixture.detectChanges();
        expect(child.watchedToggleReady()).toBe(true);

        child.watchedToggled.emit({ item: child.item(), watched: true });
        await fixture.whenStable();
        fixture.detectChanges();
        expect(savePlaybackPositionOrThrow).toHaveBeenCalledTimes(1);
        expect(child.isWatched()).toBe(true);
    });

    it('keeps provider-only presentation disabled for a regular VOD open', async () => {
        selectedItem.set({
            id: '99',
            cmd: '/media/99',
            info: { name: 'Another movie' },
        });
        await fixture.whenStable();

        const child = fixture.debugElement.query(
            By.directive(StubVodDetailsComponent)
        ).componentInstance as StubVodDetailsComponent;
        expect(fixture.componentInstance.providerOnly()).toBe(false);
        expect(child.providerOnly()).toBe(false);
        expect(child.playbackSessionKey()).toBe(
            createPlaybackSessionKey({
                kind: 'vod',
                sourceId: 'stalker-1',
                contentId: '99',
            })
        );
    });

    it.each([
        ['embedded VOD series', 'vod', { id: '42', series: [1] }],
        ['Ministra VOD series', 'vod', { id: '42', is_series: '1' }],
        ['regular series', 'series', { id: '42' }],
    ] as const)(
        'passes provider-only mode to %s',
        async (_label, type, item) => {
            fixture.componentRef.setInput('providerOnly', true);
            contentType.set(type);
            selectedItem.set({
                ...item,
                cmd: '/media/42',
                info: { name: 'Portal series' },
            });
            await fixture.whenStable();

            const child = fixture.debugElement.query(
                By.directive(StubStalkerSeriesViewComponent)
            ).componentInstance as StubStalkerSeriesViewComponent;
            expect(child.providerOnly()).toBe(true);
        }
    );

    it('blocks the watched toggle while a Play is still resolving', async () => {
        let resolve!: (value: { streamUrl: string }) => void;
        resolveVodPlayback.mockReturnValueOnce(
            new Promise((resolvePromise) => {
                resolve = resolvePromise;
            })
        );
        fixture.detectChanges();
        await fixture.whenStable();
        const child = fixture.debugElement.query(
            By.directive(StubVodDetailsComponent)
        ).componentInstance as StubVodDetailsComponent;
        expect(child.playbackStartPending()).toBe(false);

        fixture.componentInstance.onVodPlay({
            type: 'stalker',
            cmd: '/media/42',
            data: selectedItem(),
        } as never);
        fixture.detectChanges();
        expect(child.playbackStartPending()).toBe(true);
        expect(fixture.componentInstance.watchedToggle.enabled()).toBe(false);

        // A toggle in this window is refused, so nothing is written.
        child.watchedToggled.emit({ item: child.item(), watched: true });
        await fixture.whenStable();
        expect(savePlaybackPositionOrThrow).not.toHaveBeenCalled();

        resolve({ streamUrl: 'https://portal.example/movie.mpg' });
        await fixture.whenStable();
        fixture.detectChanges();
        expect(child.playbackStartPending()).toBe(false);
    });

    it.each([false, true])(
        'retires the catalog player and gate on profile switch (resolving=%s)',
        async (resolving) => {
            let finish!: (value: { streamUrl: string }) => void;
            resolveVodPlayback.mockReturnValueOnce(
                new Promise((resolve) => (finish = resolve))
            );
            fixture.detectChanges();
            await fixture.whenStable();
            const component = fixture.componentInstance;
            if (resolving)
                component.onVodPlay({
                    type: 'stalker',
                    cmd: '/media/42',
                    data: selectedItem(),
                } as never);
            else
                component.inlinePlayback.set({
                    streamUrl: 'https://media.example.test/movie',
                    title: 'Synthetic movie',
                });
            setActivePersonalScope(
                'profile:11111111-1111-4111-8111-111111111111'
            );
            window.dispatchEvent(new Event('iptvnator-profile-switched'));
            try {
                expect(component.playbackStartPending()).toBe(false);
                expect(component.inlinePlayback()).toBeNull();
            } finally {
                finish({ streamUrl: 'https://media.example.test/old' });
                await fixture.whenStable();
                setActivePersonalScope('shared');
            }
        }
    );

    it('does not carry a pending start over to the next selected movie', async () => {
        let resolve!: (value: { streamUrl: string }) => void;
        resolveVodPlayback.mockReturnValueOnce(
            new Promise((resolvePromise) => {
                resolve = resolvePromise;
            })
        );
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.componentInstance.onVodPlay({
            type: 'stalker',
            cmd: '/media/42',
            data: selectedItem(),
        } as never);
        fixture.detectChanges();
        expect(fixture.componentInstance.playbackStartPending()).toBe(true);

        selectedItem.set({
            id: '99',
            cmd: '/media/99',
            info: { name: 'Replacement movie' },
        });
        fixture.detectChanges();
        expect(fixture.componentInstance.playbackStartPending()).toBe(false);

        resolve({ streamUrl: 'https://stale.example/movie.mpg' });
        await fixture.whenStable();
        expect(fixture.componentInstance.playbackStartPending()).toBe(false);
    });

    it('does not hold a reopened movie with a start its earlier visit left pending', async () => {
        const original = selectedItem();
        let resolve: (value: unknown) => void = () => undefined;
        resolveVodPlayback.mockReturnValueOnce(
            new Promise((resolvePromise) => {
                resolve = resolvePromise;
            })
        );
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.componentInstance.onVodPlay({
            type: 'stalker',
            cmd: '/media/42',
            data: original,
        } as never);
        fixture.detectChanges();
        expect(fixture.componentInstance.playbackStartPending()).toBe(true);

        // Back out to another movie while the portal request hangs, then
        // reopen the first one: its Play must not wait for that request.
        selectedItem.set({
            id: '99',
            cmd: '/media/99',
            info: { name: 'Replacement movie' },
        });
        fixture.detectChanges();
        selectedItem.set(original);
        fixture.detectChanges();
        expect(fixture.componentInstance.playbackStartPending()).toBe(false);

        resolve({ streamUrl: 'https://stale.example/movie.mpg' });
        await fixture.whenStable();
        expect(fixture.componentInstance.playbackStartPending()).toBe(false);
    });

    it('does not mount a VOD resolution after the catalog owner changes', async () => {
        let resolve!: (value: { streamUrl: string }) => void;
        resolveVodPlayback.mockReturnValueOnce(
            new Promise((resolvePromise) => {
                resolve = resolvePromise;
            })
        );
        fixture.detectChanges();
        fixture.componentInstance.onVodPlay({
            type: 'stalker',
            cmd: '/media/42',
            data: selectedItem(),
        } as never);

        selectedItem.set({
            id: '99',
            cmd: '/media/99',
            info: { name: 'Replacement movie' },
        });
        fixture.detectChanges();
        resolve({ streamUrl: 'https://stale.example/movie.mpg' });
        await fixture.whenStable();

        expect(fixture.componentInstance.inlinePlayback()).toBeNull();
    });

    it('clears committed VOD playback when the playlist changes with the same provider id', async () => {
        const playback = { streamUrl: 'https://a.example/movie.mpg' };
        resolveVodPlayback.mockResolvedValue(playback);
        fixture.detectChanges();
        fixture.componentInstance.onVodPlay(
            fixture.componentInstance.vodDetailsItem()!
        );
        await fixture.whenStable();
        expect(fixture.componentInstance.inlinePlayback()).toBe(playback);

        catalogPlaylist.set({ id: 'stalker-2' });
        fixture.detectChanges();
        await fixture.whenStable();

        expect(fixture.componentInstance.inlinePlayback()).toBeNull();
        expect(fixture.componentInstance.playbackSessionKey()).toBe(
            createPlaybackSessionKey({
                kind: 'vod',
                sourceId: 'stalker-2',
                contentId: '42',
            })
        );
    });

    it('does not mount a pending VOD resolution after only the playlist owner changes', async () => {
        const pending = deferred<{ streamUrl: string }>();
        resolveVodPlayback.mockReturnValue(pending.promise);
        fixture.detectChanges();
        fixture.componentInstance.onVodPlay(
            fixture.componentInstance.vodDetailsItem()!
        );

        catalogPlaylist.set({ id: 'stalker-2' });
        fixture.detectChanges();
        pending.resolve({ streamUrl: 'https://stale.example/movie.mpg' });
        await fixture.whenStable();

        expect(fixture.componentInstance.inlinePlayback()).toBeNull();
    });

    it('suppresses a pending VOD error after the playlist owner changes', async () => {
        const pending = deferred<{ streamUrl: string }>();
        resolveVodPlayback.mockReturnValue(pending.promise);
        fixture.detectChanges();
        fixture.componentInstance.onVodPlay(
            fixture.componentInstance.vodDetailsItem()!
        );

        catalogPlaylist.set({ id: 'stalker-2' });
        fixture.detectChanges();
        pending.reject(new Error('stale playlist failure'));
        await fixture.whenStable();

        expect(fixture.componentInstance.inlinePlayback()).toBeNull();
        expect(snackBar.open).not.toHaveBeenCalled();
    });

    it('preserves committed playback across a same-owner item refresh', async () => {
        const playback = { streamUrl: 'https://a.example/movie.mpg' };
        resolveVodPlayback.mockResolvedValue(playback);
        fixture.detectChanges();
        fixture.componentInstance.onVodPlay(
            fixture.componentInstance.vodDetailsItem()!
        );
        await fixture.whenStable();

        selectedItem.set({
            ...(selectedItem() as Record<string, unknown>),
            screenshot_uri: 'refreshed.jpg',
        });
        fixture.detectChanges();
        await fixture.whenStable();

        expect(fixture.componentInstance.inlinePlayback()).toBe(playback);
    });

    it('steps back through history for a collection handoff', () => {
        // The collection's tab, scope and open inline detail live only on the
        // previous history entry; re-navigating would drop them.
        window.history.replaceState(
            {
                stalkerReturnTo: '/workspace/global-favorites',
                stalkerReturnByHistory: '42',
            },
            ''
        );
        fixture.detectChanges();

        fixture.componentInstance.onVodBack();

        expect(locationMock.back).toHaveBeenCalledTimes(1);
        expect(routerMock.navigateByUrl).not.toHaveBeenCalled();
    });

    it('still re-navigates for a plain stalkerReturnTo handoff', () => {
        window.history.replaceState(
            { stalkerReturnTo: '/workspace/dashboard' },
            ''
        );
        fixture.detectChanges();

        fixture.componentInstance.onVodBack();

        expect(routerMock.navigateByUrl).toHaveBeenCalledWith(
            '/workspace/dashboard'
        );
        expect(locationMock.back).not.toHaveBeenCalled();
    });

    it('does not navigate when no return target is present', () => {
        window.history.replaceState({}, '');
        fixture.detectChanges();

        fixture.componentInstance.onVodBack();

        expect(routerMock.navigateByUrl).not.toHaveBeenCalled();
        expect(locationMock.back).not.toHaveBeenCalled();
    });

    it('retires the return contract so a forward-replay cannot fire it again', () => {
        window.history.replaceState(
            {
                stalkerReturnTo: '/workspace/global-favorites',
                stalkerReturnByHistory: '42',
            },
            ''
        );
        fixture.detectChanges();

        fixture.componentInstance.onVodBack();

        expect(locationMock.back).toHaveBeenCalledTimes(1);
        expect(window.history.state?.stalkerReturnByHistory).toBeUndefined();
        expect(window.history.state?.stalkerReturnTo).toBeUndefined();
    });

    it('matches a selection whose id came from stream_id', () => {
        // buildStalkerSelectedVodItem() derives `id` from `id ?? stream_id`,
        // so that is the only shape the opened detail can report here.
        selectedItem.set(
            buildStalkerSelectedVodItem({
                stream_id: '42',
                cmd: '/media/42',
            } as never)
        );
        window.history.replaceState(
            {
                stalkerReturnTo: '/workspace/global-favorites',
                stalkerReturnByHistory: '42',
            },
            ''
        );
        fixture.detectChanges();

        fixture.componentInstance.onVodBack();

        expect(locationMock.back).toHaveBeenCalledTimes(1);
    });

    it('ignores a marker left over from an earlier handoff on this entry', () => {
        // The return keys outlive the handoff, and a Stalker detail opens in
        // place — so a later title on the same entry must just close.
        selectedItem.set({
            id: '77',
            cmd: '/media/77',
            info: { name: 'A later title' },
        });
        window.history.replaceState(
            {
                stalkerReturnTo: '/workspace/global-favorites',
                stalkerReturnByHistory: '42',
            },
            ''
        );
        fixture.detectChanges();

        fixture.componentInstance.onVodBack();

        expect(locationMock.back).not.toHaveBeenCalled();
        expect(routerMock.navigateByUrl).not.toHaveBeenCalled();
    });
    it('shares accepted inline completion updates with the catalog before returning from detail', () => {
        fixture.detectChanges();
        fixture.componentInstance.inlinePlayback.set({
            streamUrl: 'https://example.test/movie.webm',
            title: 'Inline completion',
            contentInfo: {
                playlistId: 'stalker-1',
                contentXtreamId: 42,
                contentType: 'vod',
            },
        });
        fixture.componentInstance.handleInlineTimeUpdate({
            currentTime: 95,
            duration: 100,
        });
        expect(applyPlaybackPosition).toHaveBeenCalledWith(
            expect.objectContaining({
                playlistId: 'stalker-1',
                contentXtreamId: 42,
                contentType: 'vod',
                positionSeconds: 95,
                durationSeconds: 100,
            })
        );
        fixture.componentInstance.onVodBack();
        expect(fixture.componentInstance.inlinePlayback()).toBeNull();
    });

    it('plays a copy from another source without taking its position over', async () => {
        const bind = jest.spyOn(StalkerVodSources.prototype, 'bind');
        fixture.destroy();
        fixture = TestBed.createComponent(StalkerCatalogDetailComponent);
        const [host] = bind.mock.calls[0];
        bind.mockRestore();
        await fixture.whenStable();
        expect(host.playlist()).toMatchObject({ id: 'stalker-1' });

        const copy = {
            streamUrl: 'https://other.example.test/movie.webm',
            title: 'Portal movie',
            contentInfo: {
                playlistId: 'other',
                contentXtreamId: 7,
                contentType: 'vod' as const,
            },
        };
        host.mount(copy);
        expect(fixture.componentInstance.inlinePlayback()).toBe(copy);
        fixture.componentInstance.handleInlineTimeUpdate({
            currentTime: 95,
            duration: 100,
        });
        expect(applyPlaybackPosition).not.toHaveBeenCalled();
        expect(host.position()).toBeNull();

        host.closeInlinePlayer();
        expect(fixture.componentInstance.inlinePlayback()).toBeNull();
        const pending = host.beginStart();
        expect(pending.isCurrent()).toBe(true);
        pending.settle();
    });
});
