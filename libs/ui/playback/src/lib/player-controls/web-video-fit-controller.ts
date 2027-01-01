import { effect, signal, untracked } from '@angular/core';
import type { PlayerVideoFitStore } from '@iptvnator/services/player-video-fit';
import { applyVideoFit, type VideoFitMode } from './video-fit';

/** Owns fit for one web engine, including Tech replacement and standard PiP. */
export class WebVideoFitController {
    readonly mode = signal<VideoFitMode>('original');
    private store?: PlayerVideoFitStore;
    private video: HTMLVideoElement | null = null;
    private restore: (() => void) | null = null;
    private readonly sync = () => this.apply();

    /** Connect from the host injection context, for shared and vendor controls. */
    connect(store: PlayerVideoFitStore): void {
        this.store = store;
        this.update(untracked(store.mode));
        effect(() => {
            const mode = store.mode();
            untracked(() => this.update(mode));
        });
    }

    select(mode: VideoFitMode): void {
        this.store?.select(mode);
        this.update(mode);
    }

    private update(mode: VideoFitMode): void {
        if (this.mode() === mode) return;
        this.mode.set(mode);
        this.apply();
    }

    attach(video: HTMLVideoElement): void {
        this.detach();
        this.video = video;
        video.addEventListener('enterpictureinpicture', this.sync);
        video.addEventListener('leavepictureinpicture', this.sync);
        this.apply();
    }

    detach(): void {
        this.restore?.();
        this.restore = null;
        this.video?.removeEventListener('enterpictureinpicture', this.sync);
        this.video?.removeEventListener('leavepictureinpicture', this.sync);
        this.video = null;
    }

    private apply(): void {
        this.restore?.();
        this.restore = null;
        const video = this.video;
        if (!video) return;
        const inPip = video.ownerDocument.pictureInPictureElement === video;
        this.restore = applyVideoFit(video, inPip ? 'original' : this.mode());
    }
}
