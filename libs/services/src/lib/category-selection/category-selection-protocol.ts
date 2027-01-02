import {
    type CategorySelectionProvider,
    type CategorySelectionSection,
    type CategorySelectionSnapshot,
    parseCategorySelectionSnapshot,
} from '@iptvnator/shared/interfaces/category-selection';
import type { PersonalScope } from '@iptvnator/shared/interfaces/profiles';
import type { SourceServerResponse } from '@iptvnator/shared/interfaces';
import {
    activePersonalScope,
    capturePersonalScopeGuard,
} from '../profiles/active-scope';
import {
    sourceConnection,
    sourceVerificationEpoch,
} from '../source-sync/source-connection';

export interface CategorySelectionTarget {
    readonly sourceId: string;
    readonly provider: CategorySelectionProvider;
    readonly section: CategorySelectionSection;
}

/** Pure wire/owner checks shared by the selection cache's read and write paths. */
export function categorySelectionKey(
    target: CategorySelectionTarget,
    scope: PersonalScope
): string {
    return JSON.stringify([
        sourceConnection()?.instanceId,
        target.sourceId,
        target.provider,
        target.section,
        scope,
    ]);
}

export function captureCategorySelectionOwner(
    target: CategorySelectionTarget,
    scope: PersonalScope,
    supports: (sourceId: string) => boolean
): () => void {
    const connection = sourceConnection();
    const epoch = sourceVerificationEpoch();
    const requireScope = capturePersonalScopeGuard();
    return () => {
        requireScope();
        if (
            !connection ||
            connection !== sourceConnection() ||
            epoch !== sourceVerificationEpoch() ||
            scope !== activePersonalScope() ||
            !supports(target.sourceId)
        ) {
            throw new Error('Category selection owner changed');
        }
    };
}

export function parseSelectionResponse(
    response: SourceServerResponse,
    target: CategorySelectionTarget,
    scope: PersonalScope,
    expectedIncarnation?: string
): CategorySelectionSnapshot {
    if (response.status !== 200)
        throw new Error(
            `Category selection request failed (${response.status})`
        );
    const result = parseCategorySelectionSnapshot(response.body);
    const address = result.address;
    if (
        address.instanceId !== sourceConnection()?.instanceId ||
        address.sourceId !== target.sourceId ||
        address.provider !== target.provider ||
        address.section !== target.section ||
        address.scope !== scope ||
        (expectedIncarnation &&
            address.sourceIncarnation !== expectedIncarnation) ||
        response.etag !== result.etag
    )
        throw new Error('Category selection identity changed');
    return result;
}

export function selectionSourceIncarnation(
    context: SourceServerResponse,
    target: CategorySelectionTarget
): string {
    const identity = context.body as
        | {
              sourceId?: unknown;
              provider?: unknown;
              sourceIncarnation?: unknown;
          }
        | undefined;
    if (
        context.status !== 200 ||
        identity?.sourceId !== target.sourceId ||
        identity.provider !== target.provider ||
        typeof identity.sourceIncarnation !== 'string' ||
        !identity.sourceIncarnation
    )
        throw new Error('Category selection source is unavailable');
    return identity.sourceIncarnation;
}

export function requireSelectionRevision(
    previous: CategorySelectionSnapshot | undefined,
    snapshot: CategorySelectionSnapshot
): void {
    if (
        previous?.address.sourceIncarnation ===
            snapshot.address.sourceIncarnation &&
        (snapshot.baseline.revision < previous.baseline.revision ||
            (snapshot.overrides?.revision ?? 0) <
                (previous.overrides?.revision ?? 0))
    )
        throw new Error('Category selection revision regressed');
}
