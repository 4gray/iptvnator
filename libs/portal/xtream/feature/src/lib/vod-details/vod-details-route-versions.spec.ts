import { ComponentFixture, TestBed } from '@angular/core/testing';
import type { WritableSignal } from '@angular/core';
import type { VodSourceDescriptor } from '@iptvnator/shared/interfaces';
import { VodDetailsPlaybackService } from './vod-details-playback.service';
import { VodDetailsRouteComponent } from './vod-details-route.component';
import {
    configureVodDetailsRouteTestBed,
    createVodDetailsRouteStubs,
    resetVodDetailsRouteStubs,
    silenceRouteLogging,
} from './vod-details-route.harness';

const copy = (
    playlistId: string,
    contentId: number,
    quality: string,
    isPinned = false
): VodSourceDescriptor => ({
    id: `${playlistId}:xtream:${contentId}`,
    playlistId,
    playlistName: playlistId,
    portalType: 'xtream',
    contentId,
    rawTitle: `Example ${quality}`,
    matchConfidence: 'exact',
    year: null,
    quality: { value: quality, provenance: 'parsed' },
    isActive: contentId === 1,
    isPinned,
    isTried: false,
    probe: { status: 'idle' },
});

/** The button beside Play and the copy the page speaks of. */
describe('VodDetailsRouteComponent, version button', () => {
    let fixture: ComponentFixture<VodDetailsRouteComponent>;
    let restoreLogging: (() => void) | undefined;
    const stubs = createVodDetailsRouteStubs();
    let publish: (sources: VodSourceDescriptor[]) => void;

    beforeEach(async () => {
        restoreLogging = silenceRouteLogging();
        resetVodDetailsRouteStubs(stubs);
        await configureVodDetailsRouteTestBed(stubs);
        fixture = TestBed.createComponent(VodDetailsRouteComponent);
        stubs.currentPlaylist.set({ id: 'playlist-1' });
        const { multiSource } = fixture.componentInstance;
        // Discovery is worker-backed; the published list is what counts here.
        publish = (sources) =>
            (
                multiSource as unknown as {
                    _sources: WritableSignal<VodSourceDescriptor[]>;
                }
            )._sources.set(sources);
    });

    afterEach(() => restoreLogging?.());

    it('needs a second copy in the playlist Play uses', () => {
        publish([copy('playlist-1', 1, 'HD'), copy('playlist-2', 2, 'HD')]);
        expect(fixture.componentInstance.versions()).toBeNull();
    });

    it('counts that playlist only and follows a pin to another version', () => {
        const hd = copy('playlist-1', 1, 'HD');
        const other = copy('playlist-2', 3, 'HD');
        publish([hd, copy('playlist-1', 2, '2160p'), other]);
        expect(fixture.componentInstance.versions()?.count).toBe(2);

        publish([hd, copy('playlist-1', 2, '2160p', true), other]);
        expect(fixture.componentInstance.versions()).toEqual({
            count: 2,
            quality: { value: '2160p', provenance: 'parsed' },
        });
    });

    it('speaks of the copy Play starts, and of the one in the player', () => {
        const route = copy('playlist-1', 650020, 'HD');
        const other = copy('playlist-2', 1, '2160p');
        const { currentSource } = fixture.componentInstance;

        // Selected earlier, but its player is closed: Play starts the route.
        publish([route, other]);
        expect(currentSource()?.id).toBe(route.id);

        publish([route, { ...other, isActive: false, isPinned: true }]);
        expect(currentSource()?.id).toBe(other.id);

        fixture.debugElement.injector
            .get(VodDetailsPlaybackService)
            .inlinePlayback.set({
                streamUrl: 'http://example.com/movie.mkv',
                title: 'Example',
            });
        publish([
            { ...route, isActive: true },
            { ...other, isActive: false, isPinned: true },
        ]);
        expect(currentSource()?.id).toBe(route.id);
    });
});
