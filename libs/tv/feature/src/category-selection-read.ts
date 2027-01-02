import {
    categorySelectionFenceKey,
    type CategorySelectionSnapshot,
} from '@iptvnator/shared/interfaces/category-selection';
import type { PersonalScope } from '@iptvnator/shared/interfaces/profiles';
import {
    type CategorySelectionLibrary,
    isTransientLibraryError,
} from '@iptvnator/tv/data-access';
import type { Source } from '@iptvnator/tv/util';

export type Section = CategorySelectionSnapshot['address']['section'];
export type Snapshots = Partial<Record<Section, CategorySelectionSnapshot>>;
export const sections = (source: Source): Section[] =>
    source.provider === 'm3u' ? ['live'] : ['live', 'movie', 'series'];

export async function readSelections(
    server: CategorySelectionLibrary,
    source: Source,
    scope: PersonalScope,
    signal: AbortSignal,
    known?: Snapshots
): Promise<Snapshots> {
    const previouslyVerified =
        known && Object.values(known)[0]?.address.sourceIncarnation;
    const before = previouslyVerified
        ? undefined
        : await server.verifySource(source, signal, true);
    const snapshots: Snapshots = {};
    // At most three independent section requests. Check all settled witnesses
    // even if a transient failure races a changed or refused sibling.
    const results = await Promise.all(
        sections(source).map(async (section) => {
            try {
                return {
                    section,
                    snapshot: await server.selection(
                        source,
                        section,
                        scope,
                        signal
                    ),
                } as const;
            } catch (error) {
                return { error } as const;
            }
        })
    );
    const failures: unknown[] = [];
    for (const result of results) {
        if ('error' in result) failures.push(result.error);
        else snapshots[result.section] = result.snapshot;
    }
    if (failures.length) {
        if (
            known &&
            Object.entries(snapshots).some(
                ([section, next]) =>
                    !known[section as Section] ||
                    categorySelectionFenceKey(known[section as Section]!) !==
                        categorySelectionFenceKey(next)
            )
        )
            throw new Error('Category selections changed during refresh.');
        // Any non-transient failure blocks rather than falling back to stale.
        for (const error of failures)
            if (!isTransientLibraryError(error)) throw error;
        throw failures[0];
    }
    const incarnations = new Set(
        Object.values(snapshots).map((s) => s.address.sourceIncarnation)
    );
    if (incarnations.size !== 1) throw new Error('Source changed.');
    const incarnation = Object.values(snapshots)[0]?.address.sourceIncarnation;
    // An unchanged verified source incarnation does not need to download the
    // entire linked M3U document again during every periodic preference read.
    if (previouslyVerified === incarnation) return snapshots;
    if (previouslyVerified)
        throw new Error('Source incarnation changed. Refresh the library.');
    if ((await server.verifySource(source, signal)) !== before)
        throw new Error('Source changed.');
    return snapshots;
}
