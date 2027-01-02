import type { XtreamCataloguePage } from '@iptvnator/shared/interfaces';
import { text, type CategoryProjection } from '@iptvnator/tv/util';
import { ProviderUnavailableError } from './gateway';
import {
    LibraryError,
    LibraryTransportError,
    isTransientLibraryError,
} from './library-error';
import type { ServerCatalogueLibrary } from './server-catalogue-library';
export const unavailable = () =>
    new ProviderUnavailableError(
        'Server browsing is unavailable. Reconnect the library or choose Use this TV in Settings.',
        false
    );

export async function supportedSelection(
    library: ServerCatalogueLibrary,
    selection: CategoryProjection | undefined,
    signal: AbortSignal
) {
    if (selection && (await library.supportsCategorySelectionCatalogue(signal)))
        return selection;
    if (selection?.restricted)
        throw new ProviderUnavailableError(
            'Server category selection is not supported yet. Choose Use this TV in Settings or update the server.',
            false
        );
    return undefined;
}
/** An exact saved parent has no search text, even if its old title is long. */
export function catalogueTerms(query: string, savedSeriesId?: string) {
    if (savedSeriesId) return { ids: [savedSeriesId], q: '' };
    if (query.length > 200)
        throw new ProviderUnavailableError(
            'Search must be 200 characters or fewer.',
            false
        );
    return { q: query };
}

export function selectionPageMatches(
    page: XtreamCataloguePage,
    selection?: CategoryProjection
) {
    return (
        !selection ||
        (page.categorySelectionEtag === selection.etag &&
            page.categories.every((c) => selection.allows(c.id)) &&
            page.items.every((r) => selection.allows(text(r.category_id))))
    );
}

export function catalogueFailure(
    error: unknown,
    signal: AbortSignal,
    selection?: CategoryProjection
) {
    if (signal.aborted || error instanceof ProviderUnavailableError)
        return error;
    if (isTransientLibraryError(error))
        return new LibraryTransportError(
            unavailable().message,
            error instanceof LibraryError ? error.status : undefined
        );
    if (selection && error instanceof LibraryError && error.status === 412) {
        selection.onConflict?.();
        return new ProviderUnavailableError(
            'Category selections changed. Refreshing preferences.',
            false
        );
    }
    return unavailable();
}
