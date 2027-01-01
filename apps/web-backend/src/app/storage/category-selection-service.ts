import { createHash } from 'node:crypto';
import {
    parseCategorySelectionAddress,
    parseCategorySelectionPatch,
    applyCategorySelectionChanges,
    CATEGORY_SELECTION_MAX_CHOICES,
    parseCategorySelectionSnapshot,
    type CategorySelectionAddress,
    type CategorySelectionBaseline,
    type CategorySelectionOverrides,
    type CategorySelectionPatch,
    type CategorySelectionSection,
    type CategorySelectionSnapshot,
} from '@iptvnator/shared/interfaces/category-selection';
import {
    DEFAULT_PERSONAL_SCOPE,
    type PersonalScope,
} from '@iptvnator/shared/interfaces/profiles';
import { ServerFavoriteService } from './favorites-service';
import { requireProfileScope } from './profile-scope-guard';
import type { ServerStorage } from './server-storage';
import { StorageRequestError } from './storage-route-errors';
import {
    CategorySelectionRepository,
    type StoredCategorySelection,
} from './category-selection-repository';

const MAX_CHOICES_BYTES = 1024 * 1024;

/** Source category selection is a household preference. Existing profile PINs
 * are a client-side light lock; the household access guard, not these choices,
 * remains the server's security boundary. */
export class ServerCategorySelection {
    private readonly contexts: ServerFavoriteService;
    private readonly repository: CategorySelectionRepository;

    constructor(private readonly storage: ServerStorage) {
        this.contexts = new ServerFavoriteService(storage);
        this.repository = new CategorySelectionRepository(
            storage.database.sqlite
        );
    }

    private sourceContext(sourceId: string) {
        try {
            return this.contexts.context(sourceId);
        } catch (error) {
            // Fingerprinting runs before the catalogue validates legacy URLs.
            if ((error as NodeJS.ErrnoException)?.code !== 'ERR_INVALID_URL')
                throw error;
            throw new StorageRequestError(
                400,
                'unsupported_catalogue',
                'Invalid source URL.'
            );
        }
    }

    private address(
        sourceId: string,
        section: CategorySelectionSection,
        scope: PersonalScope
    ): CategorySelectionAddress {
        requireProfileScope(this.storage, scope);
        const context = this.sourceContext(sourceId);
        try {
            return parseCategorySelectionAddress({
                ...context,
                instanceId: this.storage.database.instanceId,
                section,
                scope,
            });
        } catch {
            throw new StorageRequestError(
                400,
                'invalid_category_selection',
                'Unsupported category section or source.'
            );
        }
    }

    snapshot(
        sourceId: string,
        section: CategorySelectionSection,
        scope: PersonalScope
    ): CategorySelectionSnapshot {
        const address = this.address(sourceId, section, scope);
        const baseline = this.baseline(address);
        const stored =
            scope === DEFAULT_PERSONAL_SCOPE
                ? null
                : this.repository.read(address);
        const overrides: CategorySelectionOverrides | null =
            scope === DEFAULT_PERSONAL_SCOPE
                ? null
                : {
                      revision: stored?.revision ?? 0,
                      choices: stored?.choices ?? [],
                  };
        // Include the named-profile household revision: disable/re-enable or
        // profile change cannot revive a stale edit. Persisted row revisions
        // are monotonic even when a later edit returns to the old value.
        const tag = createHash('sha256')
            .update(
                JSON.stringify([
                    address,
                    baseline.revision,
                    overrides?.revision ?? 0,
                    overrides ? this.storage.profiles.household.revision() : 0,
                ])
            )
            .digest('hex');
        return parseCategorySelectionSnapshot({
            version: 1,
            address,
            baseline,
            overrides,
            etag: `"category-selection-v1-${tag}"`,
        });
    }

    private baseline(
        address: CategorySelectionAddress
    ): CategorySelectionBaseline {
        const stored = this.repository.read({
            ...address,
            scope: DEFAULT_PERSONAL_SCOPE,
        });
        return {
            revision: stored?.revision ?? 0,
            defaultEnabled: stored?.defaultEnabled ?? true,
            choices: stored?.choices ?? [],
        };
    }

    patch(
        sourceId: string,
        section: CategorySelectionSection,
        scope: PersonalScope,
        input: unknown,
        etag: string | undefined
    ): CategorySelectionSnapshot {
        return this.storage.database.transaction(() => {
            const current = this.snapshot(sourceId, section, scope);
            let patch: CategorySelectionPatch;
            try {
                patch = parseCategorySelectionPatch(input, current.address);
            } catch {
                throw new StorageRequestError(
                    400,
                    'invalid_category_selection',
                    'Invalid category selection edit.'
                );
            }
            if (patch.sourceIncarnation !== current.address.sourceIncarnation)
                throw new StorageRequestError(
                    409,
                    'source_changed',
                    'Verify the current stored source before editing categories.'
                );
            if (!etag)
                throw new StorageRequestError(
                    428,
                    'revision_required',
                    'A category-selection revision is required.'
                );
            if (etag !== current.etag)
                throw new StorageRequestError(
                    412,
                    'category_selection_conflict',
                    'Category selections changed. Refresh and retry.'
                );
            const value = updatedSelection(current, patch);
            if (value) this.repository.write(current.address, value);
            return this.snapshot(sourceId, section, scope);
        });
    }
}

function updatedSelection(
    current: CategorySelectionSnapshot,
    patch: CategorySelectionPatch
): StoredCategorySelection | null {
    const previous = current.overrides ?? current.baseline;
    const next = applyCategorySelectionChanges(previous.choices, patch.changes);
    if (
        next.length > CATEGORY_SELECTION_MAX_CHOICES ||
        Buffer.byteLength(JSON.stringify(next)) > MAX_CHOICES_BYTES
    )
        throw new StorageRequestError(
            400,
            'invalid_category_selection',
            'Too many explicit category choices.'
        );
    const choices = new Map(
        next.map((choice) => [choice.categoryId, choice.enabled])
    );
    const defaultEnabled = current.overrides
        ? null
        : (patch.defaultEnabled ?? current.baseline.defaultEnabled);
    const previousDefault = current.overrides
        ? null
        : current.baseline.defaultEnabled;
    if (
        previous.revision > 0 &&
        defaultEnabled === previousDefault &&
        choices.size === previous.choices.length &&
        previous.choices.every(
            (choice) => choices.get(choice.categoryId) === choice.enabled
        )
    )
        return null;
    return { revision: previous.revision + 1, defaultEnabled, choices: next };
}
