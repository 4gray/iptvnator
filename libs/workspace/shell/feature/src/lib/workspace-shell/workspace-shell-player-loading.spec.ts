import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NavigationEnd, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { SettingsStore } from '@iptvnator/services';
import { VideoPlayer } from '@iptvnator/shared/interfaces';
import { EmbeddedMpvOverlayVisibilityService } from '@iptvnator/ui/playback/embedded-mpv-player';
import { loadWebPlaybackEngine } from '@iptvnator/ui/playback/web-engines';
import { WorkspaceShellContextDrawerService } from '@iptvnator/workspace/shell/util';
import { WorkspaceKeyboardShortcutsService } from '../workspace-keyboard-shortcuts/workspace-keyboard-shortcuts.service';
import { WorkspaceShellFacade } from './services/workspace-shell.facade';
import { WorkspaceShellComponent } from './workspace-shell.component';

const mockLoadM3u = jest.fn(() => ({}));

jest.mock('@iptvnator/ui/playback/web-engines', () => ({
    loadWebPlaybackEngine: jest.fn(() => Promise.resolve()),
}));
jest.mock('@iptvnator/playlist/m3u/feature-player', () => mockLoadM3u());

it('warms the M3U route and the current player after a source becomes available', async () => {
    const hasNoPlaylists = signal(true);
    const player = signal(VideoPlayer.VideoJs);
    const events = new Subject<NavigationEnd>();
    TestBed.configureTestingModule({
        imports: [WorkspaceShellComponent],
        providers: [
            { provide: Router, useValue: { events, navigated: false } },
            { provide: SettingsStore, useValue: { player } },
            { provide: EmbeddedMpvOverlayVisibilityService, useValue: {} },
        ],
    }).overrideComponent(WorkspaceShellComponent, {
        set: {
            template: '',
            imports: [],
            providers: [
                WorkspaceShellContextDrawerService,
                { provide: WorkspaceKeyboardShortcutsService, useValue: {} },
                {
                    provide: WorkspaceShellFacade,
                    useValue: {
                        hasNoPlaylists,
                        showContextPanel: signal(true),
                    },
                },
            ],
        },
    });

    jest.useFakeTimers();
    try {
        const fixture = TestBed.createComponent(WorkspaceShellComponent);
        fixture.detectChanges();
        events.next(new NavigationEnd(1, '/', '/workspace/dashboard'));
        await jest.runOnlyPendingTimersAsync();
        expect(loadWebPlaybackEngine).not.toHaveBeenCalled();
        expect(mockLoadM3u).not.toHaveBeenCalled();

        hasNoPlaylists.set(false);
        fixture.detectChanges();
        player.set(VideoPlayer.Html5Player);
        await jest.runOnlyPendingTimersAsync();
        expect(loadWebPlaybackEngine).toHaveBeenCalledTimes(1);
        expect(loadWebPlaybackEngine).toHaveBeenCalledWith(
            VideoPlayer.Html5Player
        );
        expect(mockLoadM3u).toHaveBeenCalledTimes(1);
    } finally {
        jest.useRealTimers();
    }
});
