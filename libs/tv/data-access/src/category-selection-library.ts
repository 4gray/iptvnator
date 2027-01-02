import {
    CATEGORY_SELECTION_CAPABILITY,
    parseCategorySelectionSnapshot,
    parseCategorySelectionPatch,
    type CategorySelectionAddress,
    type CategorySelectionPatch,
    type CategorySelectionSnapshot,
} from '@iptvnator/shared/interfaces/category-selection';
import type { PersonalScope } from '@iptvnator/shared/interfaces/profiles';
import type { Source } from '@iptvnator/tv/util';
import { ServerCatalogueLibrary } from './server-catalogue-library';
import { sameLibrarySource } from './library-sources';

export type CategorySection = CategorySelectionAddress['section'];
const sourceFields = [
    'provider',
    'password',
    'macAddress',
    'serialNumber',
    'deviceId1',
    'deviceId2',
    'signature1',
    'signature2',
    'userAgent',
    'referrer',
    'origin',
] as const;

export class CategorySelectionLibrary extends ServerCatalogueLibrary {
    supportsSelection(signal: AbortSignal) {
        return this.supports(CATEGORY_SELECTION_CAPABILITY, signal);
    }

    /** Never readdress saved preferences to a replaced provider account. */
    async verifySource(
        source: Source,
        signal: AbortSignal,
        coalesceRead = false
    ) {
        if (!source.libraryId) throw new Error('Source is not linked.');
        const remote = await this.catalogueSource(
            source.libraryId,
            signal,
            coalesceRead && source.provider === 'xtream'
        );
        const sameFile =
            source.provider === 'm3u' &&
            !source.url &&
            !remote.source.url &&
            !!source.m3uItems &&
            !!remote.source.m3uItems &&
            JSON.stringify(source.m3uItems) ===
                JSON.stringify(remote.source.m3uItems);
        if (
            signal.aborted ||
            remote.source.libraryId !== source.libraryId ||
            (!sameLibrarySource(source, remote.source) && !sameFile) ||
            sourceFields.some((field) => source[field] !== remote.source[field])
        )
            throw new Error('Source changed. Refresh the linked library.');
        return remote.etag;
    }

    private path(
        sourceId: string,
        section: CategorySection,
        scope: PersonalScope
    ) {
        return (
            '/playlists/' +
            encodeURIComponent(sourceId) +
            '/category-selection?section=' +
            encodeURIComponent(section) +
            '&scope=' +
            encodeURIComponent(scope)
        );
    }

    private validate(
        value: unknown,
        source: Source,
        section: CategorySection,
        scope: PersonalScope
    ) {
        const result = parseCategorySelectionSnapshot(value);
        if (
            result.address.sourceId !== source.libraryId ||
            result.address.instanceId !== this.expectedInstance ||
            result.address.provider !== source.provider ||
            result.address.section !== section ||
            result.address.scope !== scope
        )
            throw new Error(
                'Category preferences belong to a different source or profile.'
            );
        return result;
    }

    async selection(
        source: Source,
        section: CategorySection,
        scope: PersonalScope,
        signal: AbortSignal
    ) {
        let etag: string | null = null;
        const value = await this.profileRequest(
            this.path(source.libraryId!, section, scope),
            signal,
            {
                readEtag: (value) => {
                    etag = value;
                },
            }
        );
        const next = this.validate(value, source, section, scope);
        if (etag !== next.etag)
            throw new Error('Category selection ETag mismatch.');
        return next;
    }

    async saveSelection(
        source: Source,
        current: CategorySelectionSnapshot,
        changes: CategorySelectionPatch['changes'],
        signal: AbortSignal,
        defaultEnabled?: boolean
    ) {
        // A draft may outlive the server or capability checked when it opened.
        if (!(await this.supportsSelection(signal)))
            throw new Error('Category selections are unavailable.');
        const etag = await this.verifySource(source, signal);
        this.validate(
            current,
            source,
            current.address.section,
            current.address.scope
        );
        const patch = parseCategorySelectionPatch(
            {
                sourceIncarnation: current.address.sourceIncarnation,
                changes,
                ...(defaultEnabled === undefined ? {} : { defaultEnabled }),
            },
            current.address
        );
        let responseEtag: string | null = null;
        const result = await this.profileRequest(
            this.path(
                source.libraryId!,
                current.address.section,
                current.address.scope
            ),
            signal,
            {
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/json',
                    'If-Match': current.etag,
                },
                body: JSON.stringify(patch),
                readEtag: (value) => {
                    responseEtag = value;
                },
            }
        );
        const next = this.validate(
            result,
            source,
            current.address.section,
            current.address.scope
        );
        if (
            responseEtag !== next.etag ||
            next.address.sourceIncarnation !==
                current.address.sourceIncarnation ||
            (await this.verifySource(source, signal)) !== etag
        )
            throw new Error('Source changed during category preference save.');
        return next;
    }
}
