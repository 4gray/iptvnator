import {
    commitFavoriteResult,
    loggedProviderGateway,
    mergeFavoriteSource,
    pendingFavorites,
    resolveFavoriteEntries,
    type ServerFavorites,
    type NativeFavoriteView,
} from '@iptvnator/tv/data-access';
import type { FavoriteSourceContext } from '@iptvnator/shared/interfaces/favorites-sync';
import type { Source, UserData } from '@iptvnator/tv/util';

type Options = {
    server: ServerFavorites;
    start: UserData;
    signal: AbortSignal;
    deliveryOnly: boolean;
    native?: { view: NativeFavoriteView; readOnly: boolean };
    current: () => UserData;
    owns: (start: UserData, signal: AbortSignal, source?: Source) => boolean;
    contextFor: (
        server: ServerFavorites,
        start: UserData,
        source: Source,
        signal: AbortSignal,
        requireFresh?: boolean
    ) => Promise<FavoriteSourceContext>;
    update: (change: (data: UserData) => UserData) => Promise<void>;
};
async function refreshSource(options: Options, source: Source) {
    const {
        server,
        start,
        signal,
        deliveryOnly,
        native,
        current,
        owns,
        contextFor,
        update,
    } = options;
    const id = source.libraryId;
    if (!id || !owns(start, signal, source)) return false;
    if (
        deliveryOnly &&
        !pendingFavorites(current()).some(
            ({ entry }) => entry.address.sourceId === id
        )
    )
        return false;
    const context = native?.readOnly
        ? await server.context(id, signal, source)
        : await contextFor(server, start, source, signal, deliveryOnly);
    if (!owns(start, signal, source)) return false;
    if (deliveryOnly) return true;
    const entries = await server.listAll(id, signal);
    if (!owns(start, signal, source)) return false;
    const media = await resolveFavoriteEntries(
        source,
        entries,
        loggedProviderGateway(start, source),
        signal,
        current().favorites
    );
    if (!native?.readOnly) {
        try {
            await update((d) =>
                owns(start, signal, source)
                    ? mergeFavoriteSource(d, source, context, entries, media)
                    : d
            );
            return owns(start, signal, source);
        } catch (failure) {
            // A newer base for a pending operation may exceed the budget
            // even after migration succeeded. Keep this pull read-only.
            if (
                !native ||
                !(failure instanceof DOMException) ||
                failure.name !== 'QuotaExceededError'
            )
                throw failure;
            native.readOnly = true;
        }
    }
    await native.view.refreshVerified(source, context, entries, media, () =>
        owns(start, signal, source)
    );
    return owns(start, signal, source);
}

/** Verify source authority before any queued delivery; during playback native
 * server mode needs only the pending intent's source context, not a bulk list. */
export async function runSharedFavoriteSync(options: Options) {
    const { server, start, signal, current, owns, update } = options;
    let failed = false;
    const verified = new Set<string>();
    for (const source of start.sources) {
        try {
            if (source.libraryId && (await refreshSource(options, source)))
                verified.add(source.libraryId);
        } catch {
            failed = true;
        }
    }
    while (!options.native?.readOnly && owns(start, signal)) {
        const next = pendingFavorites(current()).find(({ entry }) =>
            verified.has(entry.address.sourceId)
        );
        if (!next) break;
        const head = next.entry.record.pending[0];
        const result = await server.apply(head.address, head.operation, signal);
        await update((d) =>
            owns(start, signal)
                ? commitFavoriteResult(
                      d,
                      next.key,
                      head.operation.operationId,
                      result
                  ).data
                : d
        );
    }
    return failed;
}

/** Keep delivery disabled for the rest of a pull after a native quota error.
 * The next pull can retry the migration or pending base update. */
export async function runFavoriteRefresh(
    options: Options,
    native?: NativeFavoriteView
) {
    const attempt = native && {
        view: native,
        readOnly: !(await native.prepareRead()),
    };
    const failed =
        attempt?.readOnly && options.deliveryOnly
            ? false
            : await runSharedFavoriteSync({ ...options, native: attempt });
    return { failed, readOnly: !!attempt?.readOnly };
}
