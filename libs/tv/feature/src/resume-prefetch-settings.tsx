import { useState } from 'preact/hooks';
import {
    chooseResumePrefetch,
    ResumeArtworkReferenceCache,
    validProfileSyncGrant,
    validResumePrefetchGrant,
} from '@iptvnator/tv/data-access';
import type { TvModel } from './use-tv';

/** Device-only startup preference within verified all-profile synchronization. */
export function ResumePrefetchSettings({ tv }: { tv: TvModel }) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const sync = validProfileSyncGrant(tv.data.library);
    const enabled = !!validResumePrefetchGrant(tv.data.library);
    if (tv.namedProfile || sync?.choice !== 'all' || !sync.verified)
        return null;
    async function toggle() {
        setBusy(true);
        setError('');
        try {
            await tv.update((data) => {
                if (
                    !data.library ||
                    validProfileSyncGrant(data.library)?.generation !==
                        sync?.generation ||
                    !!validResumePrefetchGrant(data.library) !== enabled
                )
                    throw new Error('Server pairing changed.');
                return {
                    ...data,
                    library: chooseResumePrefetch(data.library, !enabled),
                };
            });
            if (enabled) new ResumeArtworkReferenceCache().clear();
        } catch {
            setError('Could not save the startup preference.');
        } finally {
            setBusy(false);
        }
    }
    return (
        <section aria-label="Home startup prefetch">
            <h3>Prepare Continue Watching before profile selection</h3>
            <p class="muted">
                On this TV only, preload the first page for adult profiles that
                sync progress and have no PIN. Kids profiles and local-only
                progress are excluded. Progress appears after profile selection.
                This TV keeps cover links between launches and deletes them when
                you turn off prefetch.
            </p>
            <button
                type="button"
                data-focus="library:resume-prefetch"
                aria-pressed={enabled}
                disabled={busy || !!tv.playing}
                onClick={() => void toggle()}
            >
                {enabled
                    ? 'Turn startup prefetch off'
                    : 'Allow startup prefetch on this TV'}
            </button>
            {error && <p role="alert">{error}</p>}
        </section>
    );
}
