import type { Source, UserData } from '@iptvnator/tv/util';
import { activityReadEnabled, sameActivitySource } from './activity-projection';
import { sameVerifiedSyncConnection } from './server-profile-sync';
import { validResumePrefetchGrant } from './resume-prefetch-grant';
import {
    readResumeSourceEtag,
    type ResumeSourceReader,
} from './activity-resume-preview';

/** Only the current active linked source, under an explicit verified all-profile
 * grant. Never inspect inactive personal state or request its activity. */
export function warmableResumeSource(data: UserData) {
    return validResumePrefetchGrant(data.library)
        ? data.sources.find(
              (source) =>
                  source.id === data.activeId &&
                  source.libraryId &&
                  source.provider === 'xtream'
          )
        : undefined;
}

/** A one-use, volatile document ETag read; no authorization/capability result is retained. */
export class ResumeSourceWarmup {
    private readonly controller = new AbortController();
    private readonly result: Promise<string | undefined>;
    private claimed = false;
    constructor(
        private readonly started: UserData,
        private readonly source: Source,
        client: ResumeSourceReader
    ) {
        this.result = readResumeSourceEtag(
            client,
            source,
            this.controller.signal
        ).catch(() => undefined);
    }
    discard() {
        this.controller.abort();
    }
    private matches(data: UserData, source: Source) {
        const current = validResumePrefetchGrant(data.library);
        return (
            !this.controller.signal.aborted &&
            !!current &&
            current.generation ===
                validResumePrefetchGrant(this.started.library)?.generation &&
            sameVerifiedSyncConnection(this.started.library, data.library) &&
            sameActivitySource(this.started, source) &&
            sameActivitySource(data, this.source)
        );
    }
    canRetry(
        data: UserData,
        source: Source,
        scope: string,
        signal: AbortSignal
    ) {
        return (
            !signal.aborted &&
            activityReadEnabled(data) &&
            data.activityReadConsent?.scope === scope &&
            this.matches(data, source)
        );
    }
    async take(current: () => UserData, source: Source, signal: AbortSignal) {
        if (this.claimed || source.id !== this.source.id) return;
        this.claimed = true;
        if (
            signal.aborted ||
            !activityReadEnabled(current()) ||
            !this.matches(current(), source)
        ) {
            this.discard();
            return;
        }
        const cancel = () => this.discard();
        signal.addEventListener('abort', cancel);
        try {
            const etag = await this.result;
            return !signal.aborted &&
                activityReadEnabled(current()) &&
                this.matches(current(), source)
                ? etag
                : undefined;
        } finally {
            signal.removeEventListener('abort', cancel);
        }
    }
}
