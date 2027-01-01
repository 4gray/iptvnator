import { inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { ParentalLockService } from '../parental-lock/parental-lock.service';
import { SettingsStore } from '../settings-store.service';
import { ChannelFramesService } from './channel-frames.service';

const DAY_MS = 24 * 60 * 60 * 1000;

/** ES2020 `Intl.RelativeTimeFormat`; the web app's type lib stops at ES2018. */
type RelativeTimeFormatConstructor = new (
    locale: string,
    options: { numeric: 'auto' | 'always' }
) => { format(value: number, unit: 'day'): string };

/** A watched channel's kept frame, as a view shows it. */
export interface ShownChannelFrame {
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
 * Looks up a channel's kept frame for display. Reactive: call it inside a
 * computed or a template so a frame saved or cleared later shows up at once.
 * Returns nothing while the Labs switch is off, and nothing from a source
 * with any locked category while the parental lock is closed: frames are
 * kept by channel name, and recents, favourites and the player do not all
 * carry a category the lock can be checked against.
 */
export function injectChannelFrame(): (
    playlistId: string | null | undefined,
    title: string | null | undefined
) => ShownChannelFrame | null {
    const settings = inject(SettingsStore);
    const frames = inject(ChannelFramesService);
    const translate = inject(TranslateService);
    const parentalLock = inject(ParentalLockService, { optional: true });
    return (playlistId, title) => {
        if (settings.channelFramesLab?.() !== true) return null;
        if (parentalLock?.active?.() === true) {
            if (parentalLock.withholdsEverything()) return null;
            const locks = playlistId ? parentalLock.locksFor(playlistId) : null;
            if (
                locks &&
                locks.xtream.length + locks.stalker.length + locks.m3u.length >
                    0
            )
                return null;
        }
        const frame = frames.frameFor(playlistId, title);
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
