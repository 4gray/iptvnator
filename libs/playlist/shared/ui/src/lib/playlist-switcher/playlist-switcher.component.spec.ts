import {
    ChangeDetectionStrategy,
    Component,
    input,
    output,
    signal,
} from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import {
    type SourcePlaybackStatus,
    SourcePlaybackStatusService,
} from '@iptvnator/playback/data-access';
import { SourceStatusService } from '@iptvnator/portal/shared/data-access';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { PlaylistSwitcherOpenService } from './playlist-switcher-open.service';
import { PlaylistSwitcherPanelComponent } from './playlist-switcher-panel.component';
import { PlaylistSwitcherComponent } from './playlist-switcher.component';

@Component({
    selector: 'app-playlist-switcher-panel',
    template: '<input class="stub-search" />',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
class StubPanelComponent {
    readonly libraryActive = input(false);
    readonly closeRequested = output<void>();
    readonly playlistSelected = output<string>();
    readonly addPlaylistRequested = output<void>();
    readonly accountInfoRequested = output<PlaylistMeta>();
}

const URL_NAMED = {
    _id: 'url-named',
    title: 'get.php?username=joe&password=hunter2&type=m3u_plus',
    url: 'http://biggie.test:8080/get.php?username=joe&password=hunter2&type=m3u_plus',
    count: 3220,
    importDate: '',
    autoRefresh: false,
} as PlaylistMeta;

describe('PlaylistSwitcherComponent', () => {
    let fixture: ComponentFixture<PlaylistSwitcherComponent>;
    let active: ReturnType<typeof signal<PlaylistMeta | null>>;

    const trigger = () =>
        (fixture.nativeElement as HTMLElement).querySelector(
            '[data-test-id="playlist-switcher-trigger"]'
        ) as HTMLButtonElement;
    const panel = () => document.querySelector('app-playlist-switcher-panel');
    /** The panel is a deferred block: it renders once its chunk resolved. */
    const panelLoaded = async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
    };

    beforeEach(() => {
        active = signal<PlaylistMeta | null>(URL_NAMED);
        TestBed.configureTestingModule({
            imports: [
                PlaylistSwitcherComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: PlaylistContextFacade,
                    useValue: {
                        resolvedPlaylistId: signal('url-named'),
                        activePlaylist: active,
                    },
                },
                {
                    provide: SourceStatusService,
                    useValue: { statusOf: () => ({ reachability: 'ok' }) },
                },
            ],
        });
        TestBed.overrideComponent(PlaylistSwitcherComponent, {
            remove: { imports: [PlaylistSwitcherPanelComponent] },
            add: { imports: [StubPanelComponent] },
        });
        fixture = TestBed.createComponent(PlaylistSwitcherComponent);
        fixture.componentRef.setInput('currentTitle', '');
        fixture.componentRef.setInput('subtitle', '3 sources');
        fixture.detectChanges();
    });

    afterEach(() => fixture.destroy());

    it('names the Library instead of the last source while it is open', () => {
        fixture.componentRef.setInput('libraryActive', true);
        fixture.detectChanges();
        expect(trigger().querySelector('.name')?.textContent?.trim()).toBe(
            'SETTINGS.LABS.LIBRARY'
        );
        expect(trigger().querySelector('app-source-tile')).toBeNull();
    });

    it('names the active source by its host, never by a credential URL', () => {
        expect(trigger().querySelector('.name')?.textContent?.trim()).toBe(
            'biggie.test:8080'
        );
        expect(
            trigger().querySelector('.channels-count')?.textContent
        ).toContain('M3U · HOME.PLAYLISTS.CHANNELS_COUNT');
        expect(trigger().textContent).not.toMatch(/hunter2|password=/);
        expect(trigger().querySelector('.source-tile__dot')).not.toBeNull();
        expect(trigger().getAttribute('aria-keyshortcuts')).toBe(
            'Meta+P Control+P'
        );
    });

    it('shows only the active Xtream player result and clears it on teardown', () => {
        const account = {
            ...URL_NAMED,
            url: undefined,
            serverUrl: 'https://portal.test',
        };
        const report = signal<SourcePlaybackStatus | null>({
            playlistId: account._id,
            result: 'failed',
        });
        TestBed.runInInjectionContext(() =>
            TestBed.inject(SourcePlaybackStatusService).track(report)
        );
        const subtitle = () => {
            fixture.detectChanges();
            return trigger().querySelector('.channels-count')?.textContent;
        };
        expect(subtitle()).toContain('M3U');
        active.set(account);
        expect(subtitle()).toContain('SOURCE_HEALTH.PLAYBACK_FAILED');
        fixture.componentRef.setInput('libraryActive', true);
        expect(subtitle()).toContain('LIBRARY.SWITCHER_NOTE');
        expect(
            trigger()
                .querySelector('.channels-count')
                ?.getAttribute('data-playback')
        ).toBeNull();
        fixture.componentRef.setInput('libraryActive', false);
        active.set({ ...account, _id: 'other' });
        expect(subtitle()).toContain('Xtream');
        active.set(account);
        report.set({ playlistId: account._id, result: 'started' });
        expect(subtitle()).toContain('SOURCE_HEALTH.PLAYING');
        report.set(null);
        expect(subtitle()).toContain('Xtream');
    });

    it('scopes a successful check to the account only for Xtream', () => {
        const statusLabel = () =>
            trigger()
                .querySelector('.source-tile__dot')
                ?.getAttribute('aria-label');
        expect(statusLabel()).toBe(
            'SOURCE_HEALTH.REASON.available · SOURCE_HEALTH.M3U_SCOPE'
        );

        const account = {
            ...URL_NAMED,
            title: 'Test account',
            url: undefined,
        };
        active.set({
            ...account,
            serverUrl: 'https://portal.test',
        });
        fixture.detectChanges();
        expect(statusLabel()).toBe('SOURCE_HEALTH.XTREAM_ACCOUNT_ACTIVE');

        active.set({
            ...account,
            portalUrl: 'https://portal.test',
            macAddress: '02:00:00:00:00:01',
        });
        fixture.detectChanges();
        expect(statusLabel()).toBe('SOURCE_HEALTH.REASON.available');
    });

    it('shows the source count when no source is active', () => {
        active.set(null);
        fixture.detectChanges();
        expect(trigger().querySelector('.channels-count')?.textContent).toBe(
            '3 sources'
        );
    });

    it('opens the popover in an overlay and closes it on Escape, back on the trigger', async () => {
        trigger().click();
        await panelLoaded();
        expect(panel()).not.toBeNull();
        expect(trigger().getAttribute('aria-expanded')).toBe('true');
        expect(trigger().classList).toContain('is-open');

        document.body.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
        );
        fixture.detectChanges();
        expect(panel()).toBeNull();
        expect(document.activeElement).toBe(trigger());
    });

    it('refits the open popover when the window shrinks', () => {
        const height = Object.getOwnPropertyDescriptor(window, 'innerHeight');
        const setHeight = (value: number) =>
            Object.defineProperty(window, 'innerHeight', {
                configurable: true,
                value,
            });
        try {
            setHeight(900);
            trigger().click();
            fixture.detectChanges();
            const opened = fixture.componentInstance.maxHeight();

            setHeight(600);
            window.dispatchEvent(new Event('resize'));
            expect(fixture.componentInstance.maxHeight()).not.toBe(opened);
            expect(
                parseInt(fixture.componentInstance.maxHeight() ?? '', 10)
            ).toBeLessThanOrEqual(600);
        } finally {
            if (height) Object.defineProperty(window, 'innerHeight', height);
        }
    });

    it('opens on a ⌘P / Ctrl+P request while it is on screen', async () => {
        const switcherOpen = TestBed.inject(PlaylistSwitcherOpenService);
        expect(switcherOpen.available).toBe(true);
        switcherOpen.request();
        await panelLoaded();
        expect(panel()).not.toBeNull();

        fixture.destroy();
        expect(switcherOpen.available).toBe(false);
    });
});
