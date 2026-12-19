import { signal } from '@angular/core';
import { applyVideoFit, videoFitModes, type VideoFitMode } from './video-fit';

/** Owns fit for one web engine, including Tech replacement and standard PiP. */
export class WebVideoFitController {
    readonly mode = signal<VideoFitMode>('original');
    private owner: HTMLElement | null = null;
    private video: HTMLVideoElement | null = null;
    private restore: (() => void) | null = null;
    private readonly sync = () => this.apply();

    setOwner(owner: HTMLElement | null): void {
        if (owner === this.owner) return;
        this.owner = owner;
        this.mode.set(
            owner ? (videoFitModes.get(owner) ?? 'original') : 'original'
        );
        this.apply();
    }

    select(mode: VideoFitMode): void {
        this.mode.set(mode);
        if (this.owner) videoFitModes.set(this.owner, mode);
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
