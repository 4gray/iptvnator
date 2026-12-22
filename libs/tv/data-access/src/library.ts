import type {
    HistoryScope,
    HistoryOperation,
} from '@iptvnator/shared/interfaces/history-sync';
import { HISTORY_SYNC_CAPABILITY } from '@iptvnator/shared/interfaces/history-sync';
import { ACTIVITY_SYNC_CAPABILITY } from '@iptvnator/shared/interfaces/activity-sync';
import type {
    Playlist,
    ServerInstanceInfo,
} from '@iptvnator/shared/interfaces';
import {
    DEFAULT_PROFILE_ID,
    DEFAULT_PERSONAL_SCOPE,
    parsePersonalScope,
    type PersonalScope,
    PROFILE_LIMIT,
    PROFILES_CAPABILITY,
    parseServerProfileList,
    parseUnlockResponse,
    type ServerProfile,
    type ServerProfileList,
} from '@iptvnator/shared/interfaces/profiles';
import type { Source, LibrarySettings } from '@iptvnator/tv/util';
import { backendUrl } from './backend';
import { HistoryRefusal, preserveRefusal } from './history-scope-refusal';
import {
    librarySource,
    sameLibrarySource,
    sourceDocument,
} from './library-sources';

type LibraryInit = RequestInit & {
    readEtag?: (v: string | null) => void;
};
export class LibraryError extends Error {}
export class ServerLibrary {
    readonly url: string;
    constructor(
        url: string,
        private token: string,
        protected expectedInstance = ''
    ) {
        try {
            this.url = backendUrl(url);
        } catch {
            throw new LibraryError(
                'Enter a valid HTTP or HTTPS library URL without embedded credentials.'
            );
        }
    }
    private async request(
        path: string,
        signal: AbortSignal,
        init: LibraryInit = {},
        publicRequest = false,
        namedHistory = false,
        timeout = 15000
    ) {
        const controller = new AbortController();
        const cancel = () => controller.abort();
        signal.addEventListener('abort', cancel);
        if (signal.aborted) cancel();
        const timer = setTimeout(cancel, timeout);
        try {
            const response = await fetch(`${this.url}/v1${path}`, {
                ...init,
                signal: controller.signal,
                cache: 'no-store',
                redirect: 'error',
                headers: {
                    ...(!publicRequest && this.token
                        ? { Authorization: `Bearer ${this.token}` }
                        : {}),
                    ...init.headers,
                },
            });
            if (!response.ok) {
                if (namedHistory) await preserveRefusal(response);
                throw new LibraryError(
                    response.status === 401
                        ? 'Server access denied. Check the library access token.'
                        : response.status === 412
                          ? 'This source already exists. Refresh the library before trying again.'
                          : 'The server library request failed. Your saved library is unchanged.'
                );
            }
            init.readEtag?.(response.headers.get('etag'));
            return await response.json();
        } catch (error) {
            if (
                error instanceof LibraryError ||
                error instanceof HistoryRefusal
            )
                throw error;
            throw new LibraryError(
                'Server library unavailable. Check its address, network and allowed TV origin. Saved sources remain available.'
            );
        } finally {
            clearTimeout(timer);
            signal.removeEventListener('abort', cancel);
        }
    }
    async identify(signal: AbortSignal): Promise<string> {
        return (await this.inspect(signal)).instanceId;
    }

    protected async inspect(signal: AbortSignal) {
        // Never send a saved token or write before verifying the public instance identity.
        const info = await this.request(
            '/instance',
            signal,
            { credentials: 'omit' },
            true
        );
        if (
            info?.service !== 'iptvnator' ||
            info.apiVersion !== 1 ||
            info.storage !== 'server' ||
            typeof info.instanceId !== 'string' ||
            !info.instanceId ||
            !['none', 'token'].includes(info.auth)
        )
            throw new LibraryError(
                'This server does not offer a compatible shared library.'
            );
        if (this.expectedInstance && info.instanceId !== this.expectedInstance)
            throw new LibraryError(
                'The server library has changed. Connect again to confirm the new library.'
            );
        this.expectedInstance = info.instanceId;
        return info as ServerInstanceInfo & { instanceId: string };
    }

    protected requireProfileRequest(signal: AbortSignal) {
        if (signal.aborted)
            throw new LibraryError('Profile request cancelled.');
        if (!this.expectedInstance)
            throw new LibraryError(
                'Connect the server library before using its profiles.'
            );
    }

    private async identifyProfiles(signal: AbortSignal) {
        this.requireProfileRequest(signal);
        const info = await this.inspect(signal);
        this.requireProfileRequest(signal);
        if (
            !Array.isArray(info.capabilities) ||
            !info.capabilities.includes(PROFILES_CAPABILITY)
        )
            return false;
        if (info.auth === 'token' && !this.token)
            throw new LibraryError(
                'Server access denied. Check the library access token.'
            );
        return true;
    }

    protected async profileRequest(
        path: string,
        signal: AbortSignal,
        init: LibraryInit = {},
        namedHistory = false,
        timeout = 15000
    ) {
        this.requireProfileRequest(signal);
        const result: unknown = await this.request(
            path,
            signal,
            {
                ...init,
                credentials: 'omit',
                headers: {
                    ...init.headers,
                    'x-iptvnator-instance-id': this.expectedInstance,
                },
            },
            false,
            namedHistory,
            timeout
        );
        this.requireProfileRequest(signal);
        return result;
    }

    /** Older libraries omit this capability. A disabled household still returns its list. */
    async listProfiles(
        signal: AbortSignal
    ): Promise<ServerProfileList | undefined> {
        if (!(await this.identifyProfiles(signal))) return undefined;
        const list = parseServerProfileList(
            await this.profileRequest('/profiles', signal)
        );
        if (
            !list ||
            list.profiles.length > PROFILE_LIMIT ||
            list.profiles.some(
                (profile) =>
                    profile.kids &&
                    (profile.id === DEFAULT_PROFILE_ID || profile.hasPin)
            )
        )
            throw new LibraryError('Invalid server profile list.');
        return list;
    }

    /**
     * Verify an adult profile choice using the existing household PIN light lock.
     * This does NOT activate a scope or authorize any personal data reads/writes.
     * The caller must still own the same library/selection when committing the choice.
     */
    async selectProfile(
        id: string,
        pin: string,
        signal: AbortSignal
    ): Promise<ServerProfile> {
        const list = await this.listProfiles(signal);
        const profile = list?.profiles.find((item) => item.id === id);
        if (!list?.enabled || !profile || profile.kids)
            throw new LibraryError('This profile is not available on this TV.');
        this.requireProfileRequest(signal);
        if (!profile.hasPin) return profile;
        if (!/^[0-9]{4,8}$/.test(pin))
            throw new LibraryError('Enter the profile PIN (4 to 8 digits).');
        if (!(await this.identifyProfiles(signal)))
            throw new LibraryError('Server profiles are no longer available.');
        const result = await this.profileRequest(
            `/profiles/${encodeURIComponent(id)}/unlock`,
            signal,
            {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ pin }),
            }
        );
        if (!parseUnlockResponse(result))
            throw new LibraryError('Profile unlock failed.');
        // Never publish a selection after the household changed during the PIN request.
        const current = await this.listProfiles(signal);
        if (!current?.enabled || current.revision !== list.revision)
            throw new LibraryError('Server profiles changed. Choose again.');
        this.requireProfileRequest(signal);
        const selected = current.profiles.find((item) => item.id === id);
        if (
            !selected ||
            selected.kids ||
            !selected.hasPin ||
            selected.scope !== profile.scope
        )
            throw new LibraryError('Server profiles changed. Choose again.');
        return selected;
    }
    protected async supports(capability: string, signal: AbortSignal) {
        this.requireProfileRequest(signal);
        const info = await this.inspect(signal);
        this.requireProfileRequest(signal);
        const capabilities = info.capabilities;
        return Array.isArray(capabilities) && capabilities.includes(capability);
    }
    supportsActivity(signal: AbortSignal) {
        return this.supports(ACTIVITY_SYNC_CAPABILITY, signal);
    }
    supportsHistory(signal: AbortSignal) {
        return this.supports(HISTORY_SYNC_CAPABILITY, signal);
    }
    historyContext(sourceId: string, signal: AbortSignal) {
        return this.profileRequest(
            '/favorites/sources/' + encodeURIComponent(sourceId),
            signal
        );
    }
    historyState(sourceId: string, scope: PersonalScope, signal: AbortSignal) {
        const verified = parsePersonalScope(scope);
        const query =
            verified === DEFAULT_PERSONAL_SCOPE
                ? ''
                : '?scope=' + encodeURIComponent(verified);
        return this.profileRequest(
            '/history/sources/' + encodeURIComponent(sourceId) + query,
            signal,
            {},
            verified !== DEFAULT_PERSONAL_SCOPE
        );
    }

    historyApply(
        scope: HistoryScope,
        operation: HistoryOperation,
        signal: AbortSignal
    ) {
        return this.profileRequest(
            '/history/operations',
            signal,
            {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ scope, operation }),
            },
            scope.personalScope !== undefined &&
                scope.personalScope !== DEFAULT_PERSONAL_SCOPE
        );
    }

    async activitySource(sourceId: string, signal: AbortSignal) {
        const document = (await this.profileRequest(
            '/playlists/' + encodeURIComponent(sourceId),
            signal
        )) as Playlist;
        return librarySource(document, this.expectedInstance);
    }

    activityContext(sourceId: string, signal: AbortSignal) {
        return this.profileRequest(
            '/activity/sources/' + encodeURIComponent(sourceId),
            signal
        );
    }

    activityPage(
        sourceId: string,
        scope: PersonalScope,
        signal: AbortSignal,
        cursor?: string
    ) {
        const verified = parsePersonalScope(scope);
        const query = [
            ...(verified === DEFAULT_PERSONAL_SCOPE
                ? []
                : ['scope=' + encodeURIComponent(verified)]),
            ...(cursor ? ['cursor=' + encodeURIComponent(cursor)] : []),
        ].join('&');
        return this.profileRequest(
            '/activity/sources/' +
                encodeURIComponent(sourceId) +
                '/items' +
                (query ? '?' + query : ''),
            signal
        );
    }

    async read(
        signal: AbortSignal
    ): Promise<{ settings: LibrarySettings; sources: Source[] }> {
        const instanceId = await this.identify(signal);
        const documents: unknown = await this.request(
            '/playlists?view=meta',
            signal
        );
        if (!Array.isArray(documents))
            throw new LibraryError(
                'Invalid server library response. Saved sources are unchanged.'
            );
        const ids = new Set<string>();
        const sources: Source[] = [];
        for (let document of documents as Playlist[]) {
            if (
                !document ||
                typeof document._id !== 'string' ||
                ids.has(document._id)
            )
                throw new LibraryError(
                    'Invalid source identities in the server library.'
                );
            ids.add(document._id);
            // File/pasted M3Us need their stored payload; URL M3Us use the provider parser.
            if (!document.serverUrl && !document.macAddress && !document.url)
                document = await this.request(
                    `/playlists/${encodeURIComponent(document._id)}`,
                    signal
                );
            try {
                sources.push(librarySource(document, instanceId));
            } catch {
                throw new LibraryError(
                    'A server source is incomplete or unsupported. Saved sources are unchanged.'
                );
            }
        }
        return {
            settings: {
                url: this.url,
                token: this.token,
                instanceId,
                lastSync: 0,
                originals: {},
            },
            sources,
        };
    }
    async upload(source: Source, signal: AbortSignal) {
        const current = await this.read(signal);
        // Existing server data wins; never overwrite a library, favorites or history.
        const match = current.sources.find(
            (s) =>
                sameLibrarySource(s, source) ||
                (s.libraryId === source.id &&
                    source.m3uItems !== undefined &&
                    JSON.stringify(s.m3uItems) ===
                        JSON.stringify(source.m3uItems))
        );
        if (!match && current.sources.some((s) => s.libraryId === source.id))
            throw new LibraryError(
                'A different server source already uses this ID. No source was overwritten.'
            );
        if (!match) {
            await this.identify(signal);
            await this.request(
                `/playlists/${encodeURIComponent(source.id)}`,
                signal,
                {
                    method: 'PUT',
                    headers: {
                        'Content-Type': 'application/json',
                        'If-None-Match': '*',
                    },
                    body: JSON.stringify(sourceDocument(source)),
                }
            );
        }
        return this.read(signal);
    }
}
