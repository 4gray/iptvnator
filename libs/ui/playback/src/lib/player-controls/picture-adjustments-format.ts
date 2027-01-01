import type { PlayerPictureAdjustments } from '@iptvnator/shared/interfaces';
import { PICTURE_ADJUSTMENT_KEYS } from '@iptvnator/shared/interfaces/picture-adjustments';

/** "+12", "−8" (typographic minus) or "0". */
export function formatPictureValue(value: number): string {
    if (value > 0) return `+${value}`;
    if (value < 0) return `−${Math.abs(value)}`;
    return '0';
}

/** Changed values in display order, for a one-line summary. */
export function changedPictureEntries(
    values: PlayerPictureAdjustments
): { key: keyof PlayerPictureAdjustments; value: string }[] {
    return PICTURE_ADJUSTMENT_KEYS.filter((key) => values[key] !== 0).map(
        (key) => ({ key, value: formatPictureValue(values[key]) })
    );
}
