import {
    CdkConnectedOverlay,
    CdkOverlayOrigin,
    ConnectedPosition,
} from '@angular/cdk/overlay';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    ElementRef,
    inject,
    input,
    output,
    signal,
    viewChild,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { TranslateService } from '@ngx-translate/core';
import { normalizeDateLocale } from '@iptvnator/pipes';
import { SourcePlaybackStatusService } from '@iptvnator/playback/data-access';
import { SourceStatusService } from '@iptvnator/portal/shared/data-access';
import {
    PlaylistContextFacade,
    sourceDisplayName,
    sourceMetaParts,
} from '@iptvnator/playlist/shared/util';
import { getAndroidShellControls } from '@iptvnator/services/android-shell-controls';
import { injectTranslationTick } from '@iptvnator/services/translation-tick';
import {
    PlaylistMeta,
    resolvePlaylistSourceKind,
} from '@iptvnator/shared/interfaces';
import { SourceTileComponent } from '../source-row/source-tile.component';
import { PlaylistSwitcherOpenService } from './playlist-switcher-open.service';
import { PlaylistSwitcherPanelComponent } from './playlist-switcher-panel.component';

/** Below the trigger's left edge, 8px down; above it when there is no room. */
const POSITIONS: ConnectedPosition[] = [
    {
        originX: 'start',
        originY: 'bottom',
        overlayX: 'start',
        overlayY: 'top',
        offsetY: 8,
    },
    {
        originX: 'start',
        originY: 'top',
        overlayX: 'start',
        overlayY: 'bottom',
        offsetY: -8,
    },
];
/**
 * The pane gets its size before the deferred panel renders. The overlay
 * measures the pane when it opens, and an empty pane has no area: every
 * position "fits", so nothing was pushed back and the panel ran past the
 * right edge on a phone. The template also gives the pane a 1px minimum
 * height for the same reason.
 */
const PANE_WIDTH = 'min(440px, calc(100vw - 16px))';
/** The popover keeps this far from the window's bottom edge. */
const VIEWPORT_MARGIN = 12;

/**
 * The toolbar playlist switcher: a trigger showing the active source and a
 * popover (`app-playlist-switcher-panel`) in a CDK overlay, so row menus
 * open above it rather than inside its scrolling list. Opens on click and
 * on ⌘P / Ctrl+P; Escape closes it and returns focus to the trigger.
 */
@Component({
    selector: 'app-playlist-switcher',
    imports: [
        CdkConnectedOverlay,
        CdkOverlayOrigin,
        MatIcon,
        PlaylistSwitcherPanelComponent,
        SourceTileComponent,
    ],
    templateUrl: './playlist-switcher.component.html',
    styleUrls: ['./playlist-switcher.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: { '(window:resize)': 'onWindowResize()' },
})
export class PlaylistSwitcherComponent {
    private readonly playlistContext = inject(PlaylistContextFacade);
    private readonly handheld = !!getAndroidShellControls();
    private readonly statusService = inject(SourceStatusService);
    private readonly playbackStatus = inject(SourcePlaybackStatusService);
    private readonly translate = inject(TranslateService);
    private readonly languageTick = injectTranslationTick();
    private readonly trigger =
        viewChild.required<ElementRef<HTMLButtonElement>>('trigger');

    readonly currentTitle = input.required<string>();
    /** Shown under the name while no source is active ("3 sources"). */
    readonly subtitle = input<string>('');
    /** The Library is open: every source together, none of them current. */
    readonly libraryActive = input(false);
    readonly playlistSelected = output<string>();
    readonly accountInfoForPlaylistRequested = output<PlaylistMeta>();
    readonly addPlaylistRequested = output<void>();

    readonly positions = POSITIONS;
    readonly paneWidth = PANE_WIDTH;
    readonly isOpen = signal(false);
    readonly maxHeight = signal<string | null>(null);
    readonly activePlaylistId = this.playlistContext.resolvedPlaylistId;
    readonly activePlaylist = this.playlistContext.activePlaylist;

    /** The active source's name; never its URL or a credential. */
    readonly displayTitle = computed(() => {
        this.languageTick();
        if (this.libraryActive()) {
            return this.translate.instant('SETTINGS.LABS.LIBRARY');
        }
        if (!this.activePlaylistId()) {
            return this.translate.instant(
                this.handheld && this.playlistContext.playlists().length === 0
                    ? 'HOME.PLAYLISTS.NO_SOURCES_YET'
                    : 'HOME.PLAYLISTS.SELECT_PLAYLIST'
            );
        }
        const active = this.activePlaylist();
        return (
            (active ? sourceDisplayName(active) : this.currentTitle()) ||
            this.translate.instant('HOME.PLAYLISTS.UNTITLED_PLAYLIST')
        );
    });
    readonly streamResult = computed(() => {
        if (this.libraryActive()) return undefined;
        const active = this.activePlaylist();
        return active && resolvePlaylistSourceKind(active) === 'xtream'
            ? this.playbackStatus.statusOf(active._id)
            : undefined;
    });
    /** Keep the account dot independent of the current stream's result. */
    readonly triggerSubtitle = computed(() => {
        this.languageTick();
        if (this.libraryActive()) {
            return this.translate.instant('LIBRARY.SWITCHER_NOTE');
        }
        const active = this.activePlaylist();
        if (!active) {
            return this.handheld &&
                this.playlistContext.playlists().length === 0
                ? ''
                : this.subtitle();
        }
        const result = this.streamResult();
        if (result) {
            return this.translate.instant(
                result === 'failed'
                    ? 'SOURCE_HEALTH.PLAYBACK_FAILED'
                    : 'SOURCE_HEALTH.PLAYING'
            );
        }
        return sourceMetaParts(
            active,
            {
                translate: (key, params) => this.translate.instant(key, params),
                locale: normalizeDateLocale(
                    this.translate.currentLang || this.translate.defaultLang
                ),
                now: Date.now(),
            },
            true
        )
            .filter((part) => part.kind === 'type' || part.kind === 'channels')
            .map((part) => part.text)
            .join(' · ');
    });
    readonly activeStatus = computed(() => {
        const active = this.activePlaylist();
        return active ? this.statusService.statusOf(active) : null;
    });

    constructor() {
        const openService = inject(PlaylistSwitcherOpenService);
        const unregister = openService.register();
        const requests = openService.openRequests.subscribe(() => this.open());
        inject(DestroyRef).onDestroy(() => {
            unregister();
            requests.unsubscribe();
        });
    }

    toggle(): void {
        if (this.isOpen()) {
            this.close();
        } else {
            this.open();
        }
    }

    open(): void {
        this.fitToViewport();
        this.isOpen.set(true);
    }

    /** A window resized while the popover is open refits it. */
    onWindowResize(): void {
        if (this.isOpen()) {
            this.fitToViewport();
        }
    }

    /** Caps the popover to the room below the trigger; only its list scrolls. */
    private fitToViewport(): void {
        const bottom =
            this.trigger().nativeElement.getBoundingClientRect().bottom;
        this.maxHeight.set(
            `${Math.max(240, window.innerHeight - bottom - 8 - VIEWPORT_MARGIN)}px`
        );
    }

    /** Closes the popover; focus goes back to the trigger. */
    close(): void {
        if (!this.isOpen()) {
            return;
        }
        this.isOpen.set(false);
        this.trigger().nativeElement.focus();
    }

    onOverlayKeydown(event: KeyboardEvent): void {
        if (event.key === 'Escape') {
            event.preventDefault();
            this.close();
        }
    }
}
