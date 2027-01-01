import { useEffect, useRef, useState } from 'preact/hooks';
import {
    lastUpdatedLabel,
    syncStatusLabel,
    type Kind,
    type ProviderClient,
} from '@iptvnator/tv/util';

/** Pages whose grid shows one whole list. */
const LIST_VIEWS = ['movies', 'series', 'live'];

/**
 * When the list behind a page was downloaded, whether a newer one is coming
 * or failed, and Update now. Paged providers such as Stalker show nothing.
 */
export function useCatalogSync(
    client: ProviderClient | undefined,
    view: string,
    kind: Kind,
    /** Reloads the shown grid if its list was replaced; see useCatalog. */
    reload: () => void
) {
    const [, changed] = useState(0);
    // Each page's button follows its own press: one pressed on Movies stays
    // busy there, and Series can still be updated meanwhile.
    const [pending, setPending] = useState<{
        client?: ProviderClient;
        kinds: readonly Kind[];
    }>({ kinds: [] });
    const latest = useRef(client);
    latest.current = client;
    useEffect(
        () => client?.watch?.(() => changed((value) => value + 1)),
        [client]
    );
    const sync = LIST_VIEWS.includes(view) ? client?.sync?.(kind) : undefined;
    if (!client?.update || !sync) return undefined;
    // A press while a list downloads joins that download and shows it once it lands.
    const busy = pending.client === client && pending.kinds.includes(kind);
    return {
        updated:
            client.serverBrowsing && !sync.savedAt
                ? 'Server catalogue'
                : lastUpdatedLabel(sync.savedAt),
        status:
            client.serverBrowsing && sync.state === 'current'
                ? 'Browse on server'
                : syncStatusLabel(sync),
        failed: sync.state === 'failed',
        busy,
        update: () => {
            if (busy || !client.update) return;
            setPending((current) => ({
                client,
                kinds: [
                    ...(current.client === client ? current.kinds : []),
                    kind,
                ],
            }));
            void client
                .update(kind)
                .then(() => {
                    if (latest.current === client) reload();
                })
                .finally(() =>
                    setPending((current) =>
                        current.client === client
                            ? {
                                  client,
                                  kinds: current.kinds.filter(
                                      (pressed) => pressed !== kind
                                  ),
                              }
                            : current
                    )
                );
        },
    };
}
