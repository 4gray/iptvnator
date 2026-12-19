import { WebVideoFitController } from './web-video-fit-controller';

describe('WebVideoFitController', () => {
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

    it('remembers a choice across engine remounts without affecting another owner', () => {
        const owner = document.createElement('div');
        const first = new WebVideoFitController();
        first.setOwner(owner);
        first.select('crop');
        const replacement = new WebVideoFitController();
        replacement.setOwner(owner);
        const video = document.createElement('video');
        replacement.attach(video);
        expect(replacement.mode()).toBe('crop');
        expect(video.style.objectFit).toBe('cover');
        replacement.setOwner(document.createElement('div'));
        expect(replacement.mode()).toBe('original');
        expect(video.style.objectFit).toBe('');
        replacement.setOwner(null);
        expect(replacement.mode()).toBe('original');
        replacement.detach();
    });

    it('restores styles in PiP, reapplies on return, and cleans up replaced elements', () => {
        const fit = new WebVideoFitController();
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
