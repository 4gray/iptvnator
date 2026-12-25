import { Component, Signal, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { OnlineSkipEpisode } from '@iptvnator/shared/interfaces';
import { PLAYER_SKIP_EPISODE } from '../player-controls';
import { PortalInlineSkipEpisodeDirective } from './portal-inline-skip-episode.directive';
import type { SeriesEpisodeMetadata } from './series-playback-navigation';

@Component({
    selector: 'app-portal-inline-player',
    template: '',
})
class PlayerStubComponent {
    readonly episode =
        inject<Signal<OnlineSkipEpisode | null>>(PLAYER_SKIP_EPISODE);
}

@Component({
    imports: [PlayerStubComponent, PortalInlineSkipEpisodeDirective],
    template: `<app-portal-inline-player
        [seriesTmdbId]="tmdbId()"
        [episodeMetadata]="metadata()"
    />`,
})
class HostComponent {
    readonly tmdbId = signal<number | null>(9001);
    readonly metadata = signal<SeriesEpisodeMetadata | null>({
        label: 'S02E03',
        seasonNumber: 2,
        episodeNumber: 3,
    });
}

describe('PortalInlineSkipEpisodeDirective', () => {
    function create() {
        const fixture = TestBed.createComponent(HostComponent);
        fixture.detectChanges();
        const player = fixture.debugElement.children[0]
            .componentInstance as PlayerStubComponent;
        return { fixture, host: fixture.componentInstance, player };
    }

    it('names the episode for the player inside', () => {
        const { player } = create();

        expect(player.episode()).toEqual({
            tmdbId: 9001,
            seasonNumber: 2,
            episodeNumber: 3,
        });
    });

    it('names nothing without a TMDB match or an episode', () => {
        const { fixture, host, player } = create();

        host.tmdbId.set(null);
        fixture.detectChanges();
        expect(player.episode()).toBeNull();

        host.tmdbId.set(9001);
        host.metadata.set(null);
        fixture.detectChanges();
        expect(player.episode()).toBeNull();
    });

    it('names nothing when the season is only an internal coordinate', () => {
        const { fixture, host, player } = create();

        host.metadata.set({
            label: 'E03',
            seasonNumber: 1,
            episodeNumber: 3,
            seasonUnknown: true,
        });
        fixture.detectChanges();

        expect(player.episode()).toBeNull();
    });
});
