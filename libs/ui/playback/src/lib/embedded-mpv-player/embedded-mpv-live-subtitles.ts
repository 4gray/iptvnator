import {
    DestroyRef,
    ElementRef,
    Injector,
    computed,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import type { PlayerTrack } from '../player-controls/player-controls.model';
import type { WebVideoControlsOptions } from '../player-controls/web-video-controls.adapter';
import { LiveSubtitleTrack } from '../live-subtitles/live-subtitle-track';
import { LiveSubtitlesService } from '../live-subtitles/live-subtitles.service';
import { EmbeddedMpvLiveSubtitleFeed } from './embedded-mpv-live-subtitle-feed';
import type { EmbeddedMpvSessionController } from './embedded-mpv-session-controller';

interface EmbeddedMpvLiveSubtitlesContext {
    readonly controller: Pick<
        EmbeddedMpvSessionController,
        'session' | 'support'
    >;
    isLive(): boolean;
    selectEngineTrack(id: number): void;
}

/**
 * The live subtitles entry in the subtitle list of Embedded MPV. Only the
 * frame-copy engine has it: its picture is a canvas the lines can be drawn
 * over, and its helper can read the sound ahead of playback. Create it in an
 * injection context of the player component.
 */
export class EmbeddedMpvLiveSubtitles {
    private readonly host = inject<ElementRef<HTMLElement>>(ElementRef, {
        optional: true,
    });
    private readonly injector = inject(Injector);
    private readonly changes = signal(0);
    private readonly entry = signal<WebVideoControlsOptions | null>(null);
    private readonly track = new LiveSubtitleTrack(() =>
        this.changes.update((count) => count + 1)
    );
    private feed: EmbeddedMpvLiveSubtitleFeed | null = null;

    /** The entry while the lab is on, as a list to append to mpv's own. */
    readonly tracks = computed<PlayerTrack[]>(() => {
        this.changes();
        return this.entry()?.getSubtitleTracks?.() ?? [];
    });

    constructor(private readonly context: EmbeddedMpvLiveSubtitlesContext) {
        const { controller } = context;
        const sessionId = computed(() =>
            controller.support()?.capabilities?.audioAhead
                ? (controller.session()?.id ?? null)
                : null
        );
        effect(() => {
            const id = sessionId();
            untracked(() => this.bind(id));
        });
        const audioTrack = computed(
            () => controller.session()?.selectedAudioTrackId ?? null
        );
        effect(() => {
            audioTrack();
            // What is read ahead is the sound of the selected track.
            untracked(() => this.feed?.restart());
        });
        inject(DestroyRef).onDestroy(() => this.track.release());
    }

    /** Whether a subtitle shows: one of mpv's own tracks or the live entry. */
    subtitlesEnabled(engineTrackId: number | null | undefined): boolean {
        return (
            (engineTrackId ?? -1) >= 0 ||
            this.tracks().some((track) => track.selected)
        );
    }

    /** Takes a pick from the subtitle list, mpv's own tracks included. */
    select(id: number): void {
        const entry = this.entry();
        if (entry) {
            void entry.setSubtitleTrack?.(id);
        } else {
            this.context.selectEngineTrack(id);
        }
    }

    private bind(sessionId: string | null): void {
        this.track.release();
        this.feed = null;
        this.entry.set(null);
        const canvas = this.host?.nativeElement.querySelector<HTMLElement>(
            'canvas[data-embedded-mpv-frame]'
        );
        if (!sessionId || !canvas) {
            return;
        }
        // Created on demand: the other engine never needs it.
        this.track.setPort(this.injector.get(LiveSubtitlesService));
        this.entry.set(
            this.track.bindFeed(
                canvas,
                {
                    setSubtitleTrack: (id) =>
                        this.context.selectEngineTrack(id),
                    isLive: () => this.context.isLive(),
                },
                () =>
                    (this.feed = new EmbeddedMpvLiveSubtitleFeed(
                        sessionId,
                        window.electron,
                        () => this.context.controller.session()?.volume ?? 1
                    ))
            )
        );
    }
}
