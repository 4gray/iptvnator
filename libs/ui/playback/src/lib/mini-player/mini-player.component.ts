import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    effect,
    ElementRef,
    inject,
    signal,
    untracked,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import {
    createInlinePlaybackPositionWriter,
    PORTAL_PLAYBACK_POSITIONS,
} from '@iptvnator/portal/shared/util';
import type {
    PlaybackPositionUpdate,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { FLOATING_WINDOW, FloatingWindowPosition } from '../floating-window';
import {
    readLastAudibleVolume,
    readStoredVolume,
} from '../player-controls/controls-format.utils';
import { WebPlayerViewComponent } from '../web-player-view/web-player-view.component';
import { MINI_PLAYER_HOST } from './mini-player-action';
import {
    readMiniPlayerPlacement,
    writeMiniPlayerPlacement,
} from './mini-player-placement';
import { MiniPlayerService } from './mini-player.service';

/** Pointer travel, in pixels, up to which a press and release is a click. */
const CLICK_SLOP_PX = 4;

/**
 * The floating window of the mini player. The workspace shell renders it
 * while `MiniPlayerService.session()` holds a stream.
 */
@Component({
    selector: 'app-mini-player',
    templateUrl: './mini-player.component.html',
    styleUrl: './mini-player.component.scss',
    imports: [
        FLOATING_WINDOW,
        MatIconModule,
        MatTooltipModule,
        TranslatePipe,
        WebPlayerViewComponent,
    ],
    providers: [{ provide: MINI_PLAYER_HOST, useValue: true }],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MiniPlayerComponent {
    protected readonly service = inject(MiniPlayerService);
    private readonly host: HTMLElement = inject(ElementRef).nativeElement;
    private readonly positions = inject(PORTAL_PLAYBACK_POSITIONS, {
        optional: true,
    });

    readonly session = this.service.session;
    readonly placement = new FloatingWindowPosition();
    readonly paused = signal(false);
    readonly muted = signal(false);
    /** Second the window has played to; goes back with the user. */
    private reached: number | null = null;
    /** The level the page player last stored, re-read for every stream. */
    readonly volume = computed(() => (this.session(), readStoredVolume()));
    /** 0..1 of a movie or episode; null for live and before the first report. */
    readonly progress = signal<number | null>(null);
    /**
     * Pause and mute need something to act on: the `<video>` of a web engine
     * or the running Embedded MPV session.
     */
    readonly hasControls = signal(false);

    private readonly playback = computed<ResolvedPortalPlayback | null>(
        () => this.session()?.playback ?? null
    );
    private readonly writer = createInlinePlaybackPositionWriter({
        playback: this.playback,
        save: (playlistId, position) =>
            void this.positions
                ?.savePlaybackPosition(playlistId, position)
                .catch(() => undefined),
    });
    /** Where the pointer went down: a click that ends a drag is not a click. */
    private pressedAt = { x: 0, y: 0 };

    constructor() {
        const measure = () =>
            this.placement.measure(
                {
                    left: 0,
                    top: 0,
                    width: window.innerWidth,
                    height: window.innerHeight,
                },
                { width: window.innerWidth, height: window.innerHeight },
                false
            );
        measure();
        const saved = readMiniPlayerPlacement();
        this.placement.preferredWidth.set(saved?.width ?? 320);
        this.placement.point.set(saved?.point ?? { x: 1, y: 1 });
        window.addEventListener('resize', measure);
        inject(DestroyRef).onDestroy(() => {
            window.removeEventListener('resize', measure);
            this.writer.flush();
        });

        effect(() => {
            const point = this.placement.point();
            const width = this.placement.preferredWidth();
            if (this.placement.dragging() || this.placement.resizing()) return;
            untracked(() => writeMiniPlayerPlacement({ point, width }));
        });
        // The shortcut asks from outside; the first run is not a request.
        let answered = this.service.returnRequests();
        effect(() => {
            const asked = this.service.returnRequests();
            if (asked === answered) return;
            answered = asked;
            untracked(() => this.expand());
        });
        // Another stream in the window starts its own progress.
        effect(() => {
            if (!this.session()) return;
            untracked(() => {
                this.reached = null;
                this.writer.reset();
                this.progress.set(null);
                this.paused.set(false);
                // A stream muted on the page arrives silent.
                this.muted.set(this.volume() === 0);
                this.hasControls.set(false);
            });
        });
    }

    onTimeUpdate(update: PlaybackPositionUpdate): void {
        const session = this.session();
        if (!session) return;
        this.hasControls.set(
            this.video() !== null || this.mpvSession() !== null
        );
        if (session.isLive) return;
        if (Number.isFinite(update.currentTime))
            this.reached = update.currentTime;
        this.writer.handleTimeUpdate(update);
        if (update.duration > 0)
            this.progress.set(
                Math.min(1, Math.max(0, update.currentTime / update.duration))
            );
    }

    onPointerDown(event: PointerEvent): void {
        this.pressedAt = { x: event.clientX, y: event.clientY };
    }

    /** A plain click on the picture goes back to the page. */
    onSurfaceClick(event: MouseEvent): void {
        const moved =
            Math.abs(event.clientX - this.pressedAt.x) +
            Math.abs(event.clientY - this.pressedAt.y);
        if (
            moved > CLICK_SLOP_PX ||
            (event.target as Element).closest('button')
        )
            return;
        this.expand();
    }

    expand(): void {
        this.writer.flush();
        void this.service.expand(this.reached ?? undefined);
    }

    close(): void {
        this.writer.flush();
        this.service.close();
    }

    /** The next episode, on request or when this one has ended. */
    async next(closeWithoutOne = false): Promise<void> {
        const session = this.session();
        this.writer.flush();
        const advanced = await this.service.advance(closeWithoutOne);
        // Nothing follows the last episode: the window has nothing to show.
        if (!advanced && closeWithoutOne && this.session() === session)
            this.service.close();
    }

    togglePaused(): void {
        const mpv = this.mpvSession();
        if (mpv) {
            // Set at once, so a second quick click asks for the opposite.
            const next = !this.paused();
            this.paused.set(next);
            void window.electron
                ?.setEmbeddedMpvPaused(mpv, next)
                .catch(() => this.paused.set(!next));
            return;
        }
        const video = this.video();
        if (!video) return;
        if (video.paused) void video.play().catch(() => undefined);
        else video.pause();
        this.paused.set(video.paused);
    }

    toggleMuted(): void {
        const mpv = this.mpvSession();
        if (mpv) {
            // Only this session goes silent: the stored level is the page's.
            const next = !this.muted();
            const level = next
                ? 0
                : this.volume() || readLastAudibleVolume() || 0.5;
            this.muted.set(next);
            void window.electron
                ?.setEmbeddedMpvVolume(mpv, level)
                .catch(() => this.muted.set(!next));
            return;
        }
        const video = this.video();
        if (!video) return;
        const silent = video.muted || video.volume === 0;
        video.muted = !silent;
        // Muted on the page means volume zero: bring an audible level back.
        if (silent && video.volume === 0)
            video.volume = readLastAudibleVolume() || 0.5;
        this.muted.set(!silent);
    }

    /** Id of the Embedded MPV session whose picture the window shows. */
    private mpvSession(): string | null {
        return (
            this.host
                .querySelector('canvas[data-embedded-mpv-frame]')
                ?.getAttribute('data-session-id') ?? null
        );
    }

    private video(): HTMLVideoElement | null {
        return this.host.querySelector('video');
    }
}
