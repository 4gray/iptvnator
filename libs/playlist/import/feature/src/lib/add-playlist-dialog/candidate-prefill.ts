import type { PlaylistType } from '@iptvnator/playlist/shared/ui';
import type { ProviderImportCandidate } from '@iptvnator/shared/interfaces';
import type { StalkerPortalImportComponent } from '../stalker-portal-import/stalker-portal-import.component';
import type { TextImportComponent } from '../text-import/text-import.component';
import type { UrlUploadComponent } from '../url-upload/url-upload.component';
import type { UrlXtreamSuggestion } from '../url-upload/url-xtream-suggestion';
import type { XtreamCodeImportComponent } from '../xtream-code-import/xtream-code-import.component';

/** The import form a detected source prefills. */
export const METHOD_BY_CANDIDATE_KIND: Record<
    ProviderImportCandidate['kind'],
    PlaylistType
> = {
    xtream: 'xtream',
    stalker: 'stalker',
    'm3u-url': 'url',
    'm3u-text': 'text',
};

export interface ImportFormChildren {
    url: () => UrlUploadComponent | undefined;
    xtream: () => XtreamCodeImportComponent | undefined;
    stalker: () => StalkerPortalImportComponent | undefined;
    text: () => TextImportComponent | undefined;
}

/**
 * Writes a detected source into its import form. Returns false while that
 * form does not exist yet, so the caller can try again once it has mounted.
 */
export function prefillFromCandidate(
    candidate: UrlXtreamSuggestion,
    children: ImportFormChildren
): boolean {
    switch (candidate.kind) {
        case 'm3u-url': {
            const child = children.url();
            if (!child) return false;
            child.form.patchValue({
                playlistUrl: candidate.url ?? '',
                playlistName: candidate.suggestedTitle ?? '',
            });
            return true;
        }
        case 'm3u-text': {
            const child = children.text();
            if (!child) return false;
            child.textForm.patchValue({ text: candidate.text ?? '' });
            return true;
        }
        case 'xtream': {
            const child = children.xtream();
            if (!child) return false;
            child.form.patchValue(xtreamValues(candidate));
            return true;
        }
        case 'stalker': {
            const child = children.stalker();
            if (!child) return false;
            child.form.patchValue(stalkerValues(candidate));
            return true;
        }
    }
}

function xtreamValues(candidate: UrlXtreamSuggestion) {
    return {
        title: candidate.suggestedTitle ?? '',
        serverUrl: candidate.serverUrl ?? '',
        username: candidate.username ?? '',
        password: candidate.password ?? '',
        ...(candidate.userAgent ? { userAgent: candidate.userAgent } : {}),
    };
}

function stalkerValues(candidate: UrlXtreamSuggestion) {
    return {
        title: candidate.suggestedTitle ?? '',
        portalUrl: candidate.portalUrl ?? '',
        macAddress: candidate.macAddress ?? '',
        serialNumber: candidate.serialNumber ?? '',
        deviceId1: candidate.deviceId1 ?? '',
        deviceId2: candidate.deviceId2 ?? '',
        signature1: candidate.signature1 ?? '',
        signature2: candidate.signature2 ?? '',
        username: candidate.username ?? '',
        password: candidate.password ?? '',
    };
}
