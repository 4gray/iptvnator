import { inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { ChannelFramesService, SettingsStore } from '@iptvnator/services';
import type { PortalActivityItem } from '@iptvnator/shared/interfaces';

const DAY_MS = 24 * 60 * 60 * 1000;

/** ES2020 `Intl.RelativeTimeFormat`; the web app's type lib stops at ES2018. */
type RelativeTimeFormatConstructor = new (
    locale: string,
    options: { numeric: 'auto' | 'always' }
) => { format(value: number, unit: 'day'): string };

/** A watched channel's cover frame, as the dashboard shows it. */
export interface DashboardChannelFrame {
    readonly url: string;
    /** "today, 21:48" / "yesterday, 21:48" / "3 days ago". */
    readonly capturedLabel: string;
}

/**
 * "today, 21:48", "yesterday, 21:48", "3 days ago": localised by the
 * browser's `Intl`, so no translation keys per language are needed.
 */
export function formatChannelFrameAge(
    capturedAt: number,
    now: number,
    locale: string
): string {
    const startOfDay = (time: number) => {
        const date = new Date(time);
        date.setHours(0, 0, 0, 0);
        return date.getTime();
    };
    const days = Math.round(
        (startOfDay(now) - startOfDay(capturedAt)) / DAY_MS
    );
    let relative: string;
    let time: string;
    try {
        const RelativeTimeFormat = (
            Intl as unknown as {
                RelativeTimeFormat: RelativeTimeFormatConstructor;
            }
        ).RelativeTimeFormat;
        relative = new RelativeTimeFormat(locale, {
            numeric: 'auto',
        }).format(-Math.max(0, days), 'day');
        time = new Intl.DateTimeFormat(locale, {
            hour: '2-digit',
            minute: '2-digit',
        }).format(capturedAt);
    } catch {
        relative = `${Math.max(0, days)}d`;
        time = new Date(capturedAt).toTimeString().slice(0, 5);
    }
    return days <= 1 ? `${relative}, ${time}` : relative;
}

/**
 * Reads the stored frames for live dashboard items (see the player's
 * `startChannelFrameCapture`). Reactive: call it inside a computed so a
 * frame saved or cleared while the dashboard is open shows up at once.
 */
export function injectDashboardChannelFrames(): (
    item: Pick<PortalActivityItem, 'type' | 'playlist_id' | 'title'>
) => DashboardChannelFrame | null {
    const settings = inject(SettingsStore);
    const frames = inject(ChannelFramesService);
    const translate = inject(TranslateService);
    return (item) => {
        if (item.type !== 'live') return null;
        if (settings.channelFrameCovers?.() === false) return null;
        const frame = frames.frameFor(item.playlist_id, item.title);
        if (!frame) return null;
        const locale = translate.currentLang || translate.defaultLang || 'en';
        return {
            url: frame.url,
            capturedLabel: formatChannelFrameAge(
                frame.capturedAt,
                Date.now(),
                locale
            ),
        };
    };
}
