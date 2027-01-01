import { inject, Injectable } from '@angular/core';
import { copyTextToClipboard } from '@iptvnator/services/clipboard-copy';
import { NotificationService } from '@iptvnator/services/notifications';

/**
 * "Copy stream URL" of the channel menu, for every source type: an M3U row
 * has its address, an Xtream list builds it, a Stalker list asks the portal
 * for a link. A source that cannot give an address reports that instead.
 */
@Injectable({ providedIn: 'root' })
export class ChannelStreamUrlCopier {
    private readonly notifications = inject(NotificationService);

    async copy(
        url: string | null | undefined | Promise<string | null | undefined>
    ): Promise<void> {
        try {
            const value = (await url)?.trim();
            if (!value) {
                throw new Error('The channel has no stream address');
            }
            await copyTextToClipboard(value);
            this.notifications.success('PORTALS.STREAM_URL_COPIED');
        } catch {
            this.notifications.error('DOWNLOADS.URL_COPY_FAILED');
        }
    }
}
