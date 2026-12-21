import type { Injector } from '@angular/core';
import {
    EpgRuntimeBridgeService,
    EpgService,
} from '@iptvnator/epg/data-access';
import { EpgSourceSettingsService } from '@iptvnator/services';
import { createDevLogger } from '@iptvnator/shared/interfaces';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('EPG');

const debugStartupEpg = createDevLogger('AppComponent');

/** Startup refresh uses the configured source revision captured before loading. */
export async function refreshStartupEpg(
    injector: Injector,
    urls: string[],
    revision: number
): Promise<void> {
    const epgSources = injector.get(EpgSourceSettingsService);
    const epgService = injector.get(EpgService);
    const epgBridge = injector.get(EpgRuntimeBridgeService);
    const fetchCurrentSources = async (sources: string[]) => {
        await epgSources.waitForReconciliation();
        epgService.fetchEpg(epgSources.retainCurrentSources(sources, revision));
    };
    if (!epgBridge.supportsSourceFreshness) {
        await fetchCurrentSources(urls);
        return;
    }

    try {
        const result = await epgBridge.checkFreshness(urls, 12);

        if (!result) {
            await fetchCurrentSources(urls);
            return;
        }

        if (result.freshUrls.length > 0) {
            // Fresh sources are not news: no toast, only the debug log.
            debugStartupEpg(
                `EPG: ${result.freshUrls.length} source(s) already fresh, skipping fetch`
            );
        }

        if (result.staleUrls.length > 0) {
            debugStartupEpg(
                `EPG: Fetching ${result.staleUrls.length} stale source(s)`
            );
            await fetchCurrentSources(result.staleUrls);
        }
    } catch (error) {
        logger.error('Error checking EPG freshness, fetching all:', error);
        // Fallback: fetch all URLs if freshness check fails
        await fetchCurrentSources(urls);
    }
}
