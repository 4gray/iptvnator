import type { Mock } from 'vitest';
import { signal } from '@angular/core';
import { type PlayerPictureAdjustments } from '@iptvnator/shared/interfaces';
import { DEFAULT_PICTURE_ADJUSTMENTS } from '@iptvnator/shared/interfaces/picture-adjustments';
import { EmbeddedMpvPictureSettings } from './embedded-mpv-picture-settings';

function picture(
    partial: Partial<PlayerPictureAdjustments>
): PlayerPictureAdjustments {
    return { ...DEFAULT_PICTURE_ADJUSTMENTS, ...partial };
}

describe('EmbeddedMpvPictureSettings', () => {
    let resolveCall: (() => void) | null;
    let target: { setPictureAdjustments: Mock };
    const values = signal(DEFAULT_PICTURE_ADJUSTMENTS);

    beforeEach(() => {
        resolveCall = null;
        values.set(DEFAULT_PICTURE_ADJUSTMENTS);
        target = {
            setPictureAdjustments: vi.fn(
                () =>
                    new Promise<void>((resolve) => {
                        resolveCall = resolve;
                    })
            ),
        };
    });

    async function settle(): Promise<void> {
        resolveCall?.();
        resolveCall = null;
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
    }

    it('sends the current defaults to a new session, which may have started with older values', () => {
        const settings = new EmbeddedMpvPictureSettings(target, { values });
        settings.sync('s1', DEFAULT_PICTURE_ADJUSTMENTS, true);
        expect(target.setPictureAdjustments).toHaveBeenCalledWith(
            DEFAULT_PICTURE_ADJUSTMENTS
        );
    });

    it('re-sends a non-default picture to a new session', () => {
        const settings = new EmbeddedMpvPictureSettings(target, { values });
        settings.sync('s1', picture({ contrast: 10 }), true);
        expect(target.setPictureAdjustments).toHaveBeenCalledWith(
            picture({ contrast: 10 })
        );
    });

    it('keeps one call in flight and sends only the latest value after it', async () => {
        const settings = new EmbeddedMpvPictureSettings(target, { values });
        settings.sync('s1', DEFAULT_PICTURE_ADJUSTMENTS, true);
        settings.sync('s1', picture({ brightness: 1 }), true);
        settings.sync('s1', picture({ brightness: 2 }), true);
        values.set(picture({ brightness: 3 }));
        settings.sync('s1', picture({ brightness: 3 }), true);
        expect(target.setPictureAdjustments).toHaveBeenCalledTimes(1);

        await settle();
        expect(target.setPictureAdjustments).toHaveBeenCalledTimes(2);
        expect(target.setPictureAdjustments).toHaveBeenLastCalledWith(
            picture({ brightness: 3 })
        );

        await settle();
        expect(target.setPictureAdjustments).toHaveBeenCalledTimes(2);
    });

    it('does nothing while the engine lacks support or no session runs', () => {
        const settings = new EmbeddedMpvPictureSettings(target, { values });
        settings.sync(null, picture({ gamma: 5 }), true);
        settings.sync('s1', picture({ gamma: 5 }), false);
        expect(target.setPictureAdjustments).not.toHaveBeenCalled();
    });
});
