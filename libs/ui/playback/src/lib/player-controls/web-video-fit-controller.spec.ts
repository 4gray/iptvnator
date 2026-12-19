import { TestBed } from '@angular/core/testing';
import { PlayerVideoFitStore } from '@iptvnator/services/player-video-fit';
import { WebVideoFitController } from './web-video-fit-controller';

describe('WebVideoFitController', () => {
    afterEach(() => localStorage.removeItem('playerVideoFit'));

    function connectedFit() {
        const fit = new WebVideoFitController();
        TestBed.runInInjectionContext(() =>
            fit.connect(TestBed.inject(PlayerVideoFitStore))
        );
        return fit;
    }

    it('preserves initial inline styles, applies choices and restores Fit exactly', () => {
        const fit = new WebVideoFitController();
        const video = document.createElement('video');
        video.style.setProperty('width', '73%', 'important');
        video.style.objectFit = 'contain';
        const original = video.style.cssText;
        fit.attach(video);
        expect(fit.mode()).toBe('original');
        expect(video.style.cssText).toBe(original);
        fit.select('crop');
        expect(video.style.objectFit).toBe('cover');
        fit.select('stretch');
        expect(video.style.objectFit).toBe('fill');
        fit.select('original');
        expect(video.style.cssText).toBe(original);
        fit.detach();
    });

    it('restores the main choice on another player and follows a reset', () => {
        const first = connectedFit();
        first.select('crop');
        const replacement = connectedFit();
        const video = document.createElement('video');
        replacement.attach(video);
        expect(replacement.mode()).toBe('crop');
        expect(video.style.objectFit).toBe('cover');
        first.select('original');
        TestBed.tick();
        expect(replacement.mode()).toBe('original');
        expect(video.style.objectFit).toBe('');
        replacement.detach();
    });

    it('restores styles in PiP, reapplies on return, and cleans up replaced elements', () => {
        const fit = connectedFit();
        const video = document.createElement('video');
        fit.attach(video);
        fit.select('stretch');
        Object.defineProperty(document, 'pictureInPictureElement', {
            configurable: true,
            value: video,
        });
        video.dispatchEvent(new Event('enterpictureinpicture'));
        expect(video.style.objectFit).toBe('');
        expect(fit.mode()).toBe('stretch');
        expect(localStorage.getItem('playerVideoFit')).toBe('stretch');
        Object.defineProperty(document, 'pictureInPictureElement', {
            configurable: true,
            value: null,
        });
        video.dispatchEvent(new Event('leavepictureinpicture'));
        expect(video.style.objectFit).toBe('fill');
        const replacement = document.createElement('video');
        fit.attach(replacement);
        expect(video.style.objectFit).toBe('');
        expect(replacement.style.objectFit).toBe('fill');
        fit.detach();
        expect(replacement.style.cssText).toBe('');
        Reflect.deleteProperty(document, 'pictureInPictureElement');
    });
});
