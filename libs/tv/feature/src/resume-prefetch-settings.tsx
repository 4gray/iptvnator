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
    const active = tv.repo.current?.activeProfile;
    if (tv.namedProfile && (!active || active.kids)) return null;
    const available = sync?.choice === 'all' && sync.verified;
    if (!available)
        return (
            <section aria-label="Home startup prefetch">
                <h3>Prepare Continue Watching before profile selection</h3>
                <p class="muted">
                    Requires a verified server connection with all-profile
                    synchronization. Return to Default to set up library
                    synchronization.
                </p>
            </section>
        );
    async function toggle() {
        setBusy(true);
        setError('');
        try {
            await tv.update((data) => {
                if (
                    !data.library ||
                    validProfileSyncGrant(data.library)?.generation !==
                        sync?.generation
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
                On this TV only, prepare the first visible page for eligible
                adult profiles without a PIN. Personal viewing progress is not
                shown until that profile is selected. Profiles with a PIN, kids
                profiles and profiles using local progress are never prefetched.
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
