import { inject, Injectable } from '@angular/core';
import { RuntimeCapabilitiesService } from './runtime-capabilities.service';
import { SettingsStore } from './settings-store.service';

/** The guide's default "no catch-up" notice (the provider has none). */
export const SCHEDULE_ONLY_NOTICE_KEY = 'EPG.TIMELINE.SCHEDULE_ONLY_NOTICE';
/** The guide notice when the provider has catch-up but the web version keeps it off. */
export const WEB_CATCHUP_OFF_NOTICE_KEY = 'EPG.TIMELINE.WEB_CATCHUP_OFF_NOTICE';

/**
 * Whether Xtream catch-up (archive playback, copy and download from the
 * guide) is offered right now. Desktop always offers it; the web version
 * (browser PWA and self-hosted Docker) only after the experimental
 * `webXtreamCatchUp` setting is turned on.
 */
@Injectable({ providedIn: 'root' })
export class ProviderCatchUpService {
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly settings = inject(SettingsStore);

    /**
     * A plain method rather than a computed: the runtime flags are not
     * signals, and the settings signal read here still makes any calling
     * computed or template react to the switch.
     */
    enabled(): boolean {
        if (this.runtime.supportsProviderCatchUp) return true;
        return (
            this.runtime.isPwa === true &&
            this.settings.webXtreamCatchUp?.() === true
        );
    }

    /**
     * True when only the web version's switch keeps catch-up off, so the
     * guide can say so instead of blaming the provider.
     */
    offInWebVersion(): boolean {
        return this.runtime.isPwa === true && !this.enabled();
    }

    /**
     * Translation key for the guide's "no catch-up" notice of a channel:
     * when the provider has an archive for it and only the web version's
     * switch keeps it off, the notice points to the experimental setting.
     */
    archiveNoticeKey(channelHasArchive: boolean): string {
        return channelHasArchive && this.offInWebVersion()
            ? WEB_CATCHUP_OFF_NOTICE_KEY
            : SCHEDULE_ONLY_NOTICE_KEY;
    }
}
