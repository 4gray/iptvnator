import { DEFAULT_PICTURE_ADJUSTMENTS } from '@iptvnator/shared/interfaces/picture-adjustments';
import {
    PICTURE_FILTER_ID,
    WebVideoPictureController,
    toPictureFilterParams,
} from './web-video-picture-filter';

describe('web video picture filter', () => {
    afterEach(() => {
        document.getElementById(PICTURE_FILTER_ID)?.closest('svg')?.remove();
    });

    it('maps mpv equalizer values onto filter parameters', () => {
        expect(toPictureFilterParams(DEFAULT_PICTURE_ADJUSTMENTS)).toEqual({
            hueDegrees: 0,
            saturation: 1,
            slope: 1,
            intercept: 0,
            gammaExponent: 1,
        });
        const params = toPictureFilterParams({
            brightness: 10,
            contrast: 50,
            saturation: -100,
            gamma: 100,
            hue: -50,
        });
        expect(params.hueDegrees).toBe(-90);
        expect(params.saturation).toBe(0);
        expect(params.slope).toBe(1.5);
        expect(params.intercept).toBeCloseTo(-0.15);
        expect(params.gammaExponent).toBeCloseTo(1 / 8);
    });

    it('points the video at one shared filter and restores its own filter', () => {
        const video = document.createElement('video');
        video.style.setProperty('filter', 'blur(1px)');
        const controller = new WebVideoPictureController();
        controller.attach(video, { ...DEFAULT_PICTURE_ADJUSTMENTS, hue: 10 });

        // jsdom 31 serializes url() with quotes, as browsers do.
        expect(
            video.style.getPropertyValue('filter').replace(/["']/g, '')
        ).toBe(`url(#${PICTURE_FILTER_ID})`);
        const filter = document.getElementById(PICTURE_FILTER_ID);
        expect(filter?.children).toHaveLength(4);
        expect(filter?.children[0].getAttribute('values')).toBe('18');

        controller.apply(DEFAULT_PICTURE_ADJUSTMENTS);
        expect(video.style.getPropertyValue('filter')).toBe('blur(1px)');

        controller.apply({ ...DEFAULT_PICTURE_ADJUSTMENTS, gamma: 10 });
        controller.detach();
        expect(video.style.getPropertyValue('filter')).toBe('blur(1px)');
        expect(document.querySelectorAll(`#${PICTURE_FILTER_ID}`)).toHaveLength(
            1
        );
    });
});
