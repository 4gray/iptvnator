import { TvSelect } from '@iptvnator/tv/ui';
export type ProfileSyncChoice = 'all' | 'local';

declare const __TV_SERVER_CLIENT_ENABLED__: boolean;

export const serverProfileSyncEnabled = () =>
    typeof __TV_SERVER_CLIENT_ENABLED__ !== 'undefined' &&
    __TV_SERVER_CLIENT_ENABLED__;

export function ServerProfileSyncChoice({
    choice,
    change,
}: {
    choice: ProfileSyncChoice;
    change: (choice: ProfileSyncChoice) => void;
}) {
    if (!serverProfileSyncEnabled()) return null;
    return (
        <section aria-label="Server profile synchronization">
            <h3>Viewing data for this server</h3>
            <p class="muted">
                Sync favorites, viewing progress and history in both directions
                for each authorized profile when you choose it. Each profile
                keeps its own data; locked profiles still require their PIN. New
                all-profile connections also prepare Continue Watching before
                choosing an eligible adult profile without a PIN. This can be
                turned off in Library settings. Existing TV-only data is not
                uploaded unless you explicitly choose to upload it.
            </p>
            <TvSelect
                label="Profile synchronization"
                focusKey="library:personal-sync"
                value={choice}
                options={[
                    { value: 'all', label: 'Sync all authorized profiles' },
                    {
                        value: 'local',
                        label: 'Keep viewing data on this TV only',
                    },
                ]}
                onChange={(value) => change(value === 'all' ? 'all' : 'local')}
            />
        </section>
    );
}
