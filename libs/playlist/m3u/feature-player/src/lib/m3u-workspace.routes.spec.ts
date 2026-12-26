import { fileURLToPath } from 'node:url';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    ActivatedRouteSnapshot,
    provideRouter,
    Router,
    withComponentInputBinding,
} from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Store } from '@ngrx/store';
import { of } from 'rxjs';
import { ChannelActions } from '@iptvnator/m3u-state';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { PlaylistsService } from '@iptvnator/services';

@Component({ selector: 'app-video-player', template: '' })
class VideoPlayerStubComponent {}

@Component({ selector: 'app-m3u-collection-route', template: '' })
class M3uCollectionRouteStubComponent {}

@Component({ selector: 'app-sources-stub', template: '' })
class SourcesStubComponent {}

// Resolved to paths: Jest looks up a relative name from the setup file.
const modulePath = (relative: string) =>
    fileURLToPath(new URL(relative, import.meta.url));

jest.unstable_mockModule(
    modulePath('./video-player/video-player.component.ts'),
    () => ({ VideoPlayerComponent: VideoPlayerStubComponent })
);
jest.unstable_mockModule(
    modulePath('./m3u-collection-route/m3u-collection-route.component.ts'),
    () => ({ M3uCollectionRouteComponent: M3uCollectionRouteStubComponent })
);

const SOURCES = '/workspace/sources';
const A = '/workspace/playlists/a';
const B = '/workspace/playlists/b';

function routeContext(url: string) {
    const match = url.match(/^\/workspace\/playlists\/([^/?]+)\/([^/?]+)/);
    return {
        inWorkspace: true,
        playlistId: match?.[1] ?? null,
        provider: match ? 'playlists' : null,
        section: match?.[2] ?? null,
    };
}

/**
 * Angular keeps the injector of a route that was left, and with it the session
 * that keeps listening to navigations. A second session would read the whole
 * playlist again on every later opening.
 */
describe('createM3uWorkspaceRoutes', () => {
    const playlistsService = {
        getPlaylist: jest.fn((id: string) =>
            of({ _id: id, playlist: { items: [] } })
        ),
    };
    const store = {
        dispatch: jest.fn(),
        select: jest.fn(() => of({})),
        selectSignal: jest.fn(() => () => ({})),
    };
    let harness: RouterTestingHarness;

    /** Opens a URL and returns what that navigation alone caused. */
    async function visit(url: string) {
        playlistsService.getPlaylist.mockClear();
        store.dispatch.mockClear();
        await harness.navigateByUrl(url);
        return {
            reads: playlistsService.getPlaylist.mock.calls.length,
            resets: store.dispatch.mock.calls.filter(
                ([action]) =>
                    action.type === ChannelActions.resetActiveChannel.type
            ).length,
        };
    }

    function activeRoute(): ActivatedRouteSnapshot {
        let route = TestBed.inject(Router).routerState.snapshot.root;
        while (route.firstChild) route = route.firstChild;
        return route;
    }

    beforeEach(async () => {
        const { createM3uWorkspaceRoutes } =
            await import('./m3u-workspace.routes');
        TestBed.configureTestingModule({
            providers: [
                provideRouter(
                    [
                        {
                            path: 'workspace',
                            children: [
                                {
                                    path: 'sources',
                                    component: SourcesStubComponent,
                                },
                                {
                                    path: 'playlists/:id',
                                    loadChildren: () =>
                                        createM3uWorkspaceRoutes(),
                                },
                            ],
                        },
                    ],
                    withComponentInputBinding()
                ),
                {
                    provide: PlaylistContextFacade,
                    useValue: { syncFromUrl: routeContext },
                },
                { provide: PlaylistsService, useValue: playlistsService },
                { provide: Store, useValue: store },
            ],
        });
        harness = await RouterTestingHarness.create();
    });

    it('reads a playlist once per opening, whichever M3U routes were visited', async () => {
        const reads: [string, number][] = [];
        for (const url of [
            `${A}/all`,
            `${A}/favorites`,
            `${A}/recent`,
            `${A}/all`,
            `${A}/groups`,
            `${B}/all`,
            SOURCES,
            B,
        ]) {
            reads.push([url, (await visit(url)).reads]);
        }

        expect(reads).toEqual([
            [`${A}/all`, 1],
            [`${A}/favorites`, 0],
            [`${A}/recent`, 0],
            [`${A}/all`, 1],
            [`${A}/groups`, 0],
            [`${B}/all`, 1],
            [SOURCES, 0],
            [B, 1],
        ]);
    });

    it('resets the active channel once when favorites open from sources', async () => {
        await visit(`${A}/all`);
        await visit(SOURCES);

        expect((await visit(`${A}/favorites`)).resets).toBe(1);
    });

    it('opens the channel list for a playlist URL without a view', async () => {
        await visit(A);

        expect(TestBed.inject(Router).url).toBe(`${A}/all`);
        expect(activeRoute().component).toBe(VideoPlayerStubComponent);
        expect(activeRoute().params).toEqual({ id: 'a', view: 'all' });
    });

    it.each(['favorites', 'recent'])(
        'gives the %s collection its playlist id, mode and scope',
        async (mode) => {
            await visit(`${A}/${mode}`);

            expect(activeRoute().component).toBe(
                M3uCollectionRouteStubComponent
            );
            expect(activeRoute().params).toEqual({ id: 'a' });
            expect(activeRoute().data).toEqual({
                mode,
                portalType: 'm3u',
                defaultScope: 'playlist',
            });
        }
    );
});
