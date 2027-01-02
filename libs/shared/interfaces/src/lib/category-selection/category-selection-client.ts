import type {
    CategorySelectionAddress,
    CategorySelectionPatch,
    CategorySelectionSnapshot,
} from './category-selection.contract';
import {
    categorySelectionAddressKey,
    parseCategorySelectionAddress,
    parseCategorySelectionPatch,
    parseCategorySelectionSnapshot,
} from './category-selection.parse';
import { categorySelectionFenceKey } from './category-selection-resolver';

/** Typed transport only; the platform adapter owns authenticated HTTP/IPC routing. */
export type CategorySelectionRequest =
    | { operation: 'read'; address: CategorySelectionAddress }
    | {
          operation: 'patch';
          address: CategorySelectionAddress;
          ifMatch: string;
          patch: CategorySelectionPatch;
      };

export interface CategorySelectionResponse {
    status: number;
    etag?: string | null;
    body?: unknown;
}

export type CategorySelectionTransport = (
    request: CategorySelectionRequest,
    signal?: AbortSignal
) => Promise<CategorySelectionResponse>;

export class CategorySelectionSupersededError extends Error {}

/** Caller must deliberately refresh/review before retrying a conflicting edit. */
export class CategorySelectionConflictError extends Error {
    constructor(readonly status: number) {
        super(
            'Category selection changed. Refresh and review before trying again.'
        );
    }
}

/**
 * One active source/section/profile view. No persistent outbox or optimistic
 * mutation: only a caller's explicit patch can write. Re-activate even an
 * identical address after another profile/session to retire late work.
 */
export class CategorySelectionClient {
    private address?: CategorySelectionAddress;
    private accepted?: CategorySelectionSnapshot;
    private generation = 0;

    constructor(private readonly transport: CategorySelectionTransport) {}

    activate(address: CategorySelectionAddress): void {
        const verified = parseCategorySelectionAddress(address);
        this.invalidate();
        this.address = verified;
    }

    invalidate(): void {
        this.generation++;
        this.address = undefined;
        this.accepted = undefined;
    }

    get snapshot(): CategorySelectionSnapshot | undefined {
        // Return a freshly parsed value so a caller cannot mutate internal state.
        return this.accepted && parseCategorySelectionSnapshot(this.accepted);
    }

    async read(signal?: AbortSignal): Promise<CategorySelectionSnapshot> {
        const address = this.address;
        if (!address)
            return Promise.reject(new CategorySelectionSupersededError());
        return this.execute({ operation: 'read', address }, signal);
    }

    /** The accepted snapshot the user actually saw, not a substituted latest ETag. */
    async patch(
        base: CategorySelectionSnapshot,
        edit: CategorySelectionPatch,
        signal?: AbortSignal
    ): Promise<CategorySelectionSnapshot> {
        const address = this.address;
        if (!address || !this.accepted)
            return Promise.reject(new CategorySelectionSupersededError());
        const snapshot = parseCategorySelectionSnapshot(base, address);
        if (
            categorySelectionFenceKey(snapshot) !==
            categorySelectionFenceKey(this.accepted)
        )
            return Promise.reject(new CategorySelectionConflictError(412));
        const patch = parseCategorySelectionPatch(edit, address);
        if (patch.sourceIncarnation !== address.sourceIncarnation)
            return Promise.reject(new CategorySelectionSupersededError());
        return this.execute(
            { operation: 'patch', address, ifMatch: snapshot.etag, patch },
            signal
        );
    }

    private async execute(
        request: CategorySelectionRequest,
        signal?: AbortSignal
    ): Promise<CategorySelectionSnapshot> {
        if (signal?.aborted) throw new CategorySelectionSupersededError();
        const generation = ++this.generation;
        const expectedAddress = parseCategorySelectionAddress(request.address);
        const addressKey = categorySelectionAddressKey(expectedAddress);
        const assertCurrent = () => {
            if (
                signal?.aborted ||
                generation !== this.generation ||
                !this.address ||
                addressKey !== categorySelectionAddressKey(this.address)
            )
                throw new CategorySelectionSupersededError();
        };
        let response: CategorySelectionResponse;
        try {
            response = await this.transport(
                {
                    ...request,
                    address: parseCategorySelectionAddress(expectedAddress),
                },
                signal
            );
        } catch (error) {
            assertCurrent();
            throw error;
        }
        assertCurrent();
        if (response.status === 409 || response.status === 412) {
            this.accepted = undefined;
            throw new CategorySelectionConflictError(response.status);
        }
        if (response.status !== 200)
            throw new Error('Category selection is unavailable.');
        const next = parseCategorySelectionSnapshot(
            response.body,
            expectedAddress
        );
        if (response.etag !== next.etag)
            throw new Error('Category selection ETag mismatch.');
        const previous = this.accepted;
        if (
            previous &&
            (next.baseline.revision < previous.baseline.revision ||
                (next.overrides?.revision ?? 0) <
                    (previous.overrides?.revision ?? 0))
        )
            throw new Error('Category selection revision regressed.');
        this.accepted = next;
        return parseCategorySelectionSnapshot(next);
    }
}
