import {
    DEFAULT_PICTURE_ADJUSTMENTS,
    clampPictureAdjustment,
    isDefaultPictureAdjustments,
    normalizePictureAdjustments,
    pictureAdjustmentsToMpvOptions,
    readPictureAdjustmentsFromExtraOptions,
} from './picture-adjustments.util';

describe('picture adjustments', () => {
    it('clamps to mpv integers between -100 and 100', () => {
        expect(clampPictureAdjustment(12.6)).toBe(13);
        expect(clampPictureAdjustment(-250)).toBe(-100);
        expect(clampPictureAdjustment(250)).toBe(100);
        expect(clampPictureAdjustment('-7')).toBe(-7);
        expect(Object.is(clampPictureAdjustment(-0.2), -0)).toBe(false);
        expect(clampPictureAdjustment(Number.NaN)).toBe(0);
        expect(clampPictureAdjustment('abc')).toBe(0);
        expect(clampPictureAdjustment(undefined)).toBe(0);
    });

    it('normalizes untrusted input to all five keys', () => {
        expect(
            normalizePictureAdjustments({
                brightness: 10,
                contrast: '5',
                gamma: 300,
                extra: 1,
            })
        ).toEqual({
            brightness: 10,
            contrast: 5,
            saturation: 0,
            gamma: 100,
            hue: 0,
        });
        expect(normalizePictureAdjustments(null)).toEqual(
            DEFAULT_PICTURE_ADJUSTMENTS
        );
        expect(isDefaultPictureAdjustments(DEFAULT_PICTURE_ADJUSTMENTS)).toBe(
            true
        );
        expect(
            isDefaultPictureAdjustments({
                ...DEFAULT_PICTURE_ADJUSTMENTS,
                hue: 1,
            })
        ).toBe(false);
    });

    it('emits all five keys as session options so the sliders win', () => {
        expect(
            pictureAdjustmentsToMpvOptions({
                ...DEFAULT_PICTURE_ADJUSTMENTS,
                contrast: 12,
            })
        ).toEqual([
            'brightness=0',
            'contrast=12',
            'saturation=0',
            'gamma=0',
            'hue=0',
        ]);
    });

    it('reads picture lines from extra options, later lines winning', () => {
        expect(
            readPictureAdjustmentsFromExtraOptions(
                'network-timeout=15\n--contrast=10\r\nbrightness = -5\ncontrast=12\nhue=abc'
            )
        ).toEqual({
            brightness: -5,
            contrast: 12,
            saturation: 0,
            gamma: 0,
            hue: 0,
        });
        expect(readPictureAdjustmentsFromExtraOptions('hwdec=auto')).toBeNull();
        expect(readPictureAdjustmentsFromExtraOptions('')).toBeNull();
        expect(readPictureAdjustmentsFromExtraOptions(undefined)).toBeNull();
    });
});
