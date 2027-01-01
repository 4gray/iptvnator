import {
    libraryCredentialKey,
    retireAccessRenewal,
    validateAccess,
} from './cloudflare-access-session';
import {
    initialData,
    LatestRequest,
    type UserData,
    type Progress,
    type LibrarySettings,
    type TvAccessSession,
    type ProfilePersonalState,
} from '@iptvnator/tv/util';
import {
    DEFAULT_PROFILE_ID,
    type ServerProfile,
} from '@iptvnator/shared/interfaces/profiles';
import { ServerLibrary } from './library';
import type { UserDataStorage } from './storage';
import { markUserDataOwner } from './profile-runtime-owner';
import { favoriteContextKey } from './favorites-scope';
import { applyCheckpoint, checkpointFingerprint } from './playback-journal';

type Storage = Pick<UserDataStorage, 'read' | 'write'> &
    Partial<Pick<UserDataStorage, 'readProfileState' | 'updateProfileState'>>;
type NamedSession = {
    profile: ServerProfile;
    state: ProfilePersonalState;
};

function sameDevice(a: TvAccessSession, b: TvAccessSession) {
    return (
        a.deviceKey === b.deviceKey &&
        a.origin === b.origin &&
        a.instanceId === b.instanceId
    );
}

function sameSession(a: TvAccessSession, b: TvAccessSession) {
    return (
        sameDevice(a, b) &&
        a.refreshToken === b.refreshToken &&
        a.accessToken === b.accessToken &&
        a.provider === b.provider &&
        a.clientId === b.clientId
    );
}

function personal(data: UserData): ProfilePersonalState {
    return {
        ...local(data),
        favoritesMode: data.favoritesMode,
        favoritesConsent: data.favoritesConsent,
        activityReadConsent: data.activityReadConsent,
        historyReadConsent: data.historyReadConsent,
        sharedFavorites: data.sharedFavorites,
        sharedFavoriteContexts: data.sharedFavoriteContexts,
    };
}
function local(
    data: Pick<
        UserData,
        'favorites' | 'favoriteScope' | 'history' | 'positions'
    >
) {
    return {
        favorites: data.favorites,
        favoriteScope: data.favoriteScope,
        history: data.history,
        positions: data.positions,
    };
}
function mergePersonalChanges(
    state: ProfilePersonalState,
    before: ProfilePersonalState,
    viewing: ProfilePersonalState
): ProfilePersonalState {
    const next = { ...state };
    for (const key of Object.keys(viewing) as (keyof ProfilePersonalState)[]) {
        if (viewing[key] !== before[key])
            Object.assign(next, { [key]: viewing[key] });
    }
    return next;
}
const personalKeys = new Set(Object.keys(personal(initialData())));
function sameConnection(
    a: LibrarySettings | undefined,
    b: LibrarySettings | undefined
) {
    return (
        !!a &&
        !!b &&
        a.url === b.url &&
        a.instanceId === b.instanceId &&
        libraryCredentialKey(a) === libraryCredentialKey(b)
    );
}
/** Legacy PR8 context keys are safe only within this validated named partition.
 * Normalize them to scoped keys, preferring an already revalidated scoped row. */
function namedContexts(named: NamedSession, instanceId: string) {
    const contexts: UserData['sharedFavoriteContexts'] = {};
    for (const [key, context] of Object.entries(
        named.state.sharedFavoriteContexts
    )) {
        const scoped = favoriteContextKey(
            instanceId,
            context.sourceId,
            named.profile.scope
        );
        if (!contexts[scoped] || key === scoped) contexts[scoped] = context;
    }
    return contexts;
}
function projection(data: UserData, named?: NamedSession): UserData {
    if (!named || !data.library) return { ...data };
    return {
        ...data,
        ...named.state,
        activityReadConsent: named.state.activityReadConsent,
        historyReadConsent: named.state.historyReadConsent,
        sharedFavoriteContexts: namedContexts(named, data.library.instanceId),
    };
}
function differs(a: object, b: object, keys: string[]) {
    const left = a as Record<string, unknown>;
    const right = b as Record<string, unknown>;
    return keys.some((key) => left[key] !== right[key]);
}
const stale = () => new Error('This profile session is no longer active.');

/** Serializes edits and verified scope changes; publishes only committed state. */
export class UserDataRepository {
    data = initialData();
    private defaultData = this.data;
    private named?: NamedSession;
    private loaded = false;
    private pending = Promise.resolve();
    private selection = new LatestRequest();
    private session = 0;
    private marker = {};
    constructor(
        private storage: Storage,
        private changed: (data: UserData) => void
    ) {}
    get owner() {
        return this.session;
    }
    owns(owner: number) {
        return this.loaded && owner === this.session;
    }
    get isNamedProfile() {
        return !!this.named;
    }
    get activeProfile() {
        return this.named?.profile;
    }

    async load() {
        if (this.named)
            throw new Error('Return to Default before reloading TV data.');
        this.defaultData = await this.storage.read();
        this.loaded = true;
        this.publish();
    }
    private publish() {
        this.data = markUserDataOwner(
            projection(this.defaultData, this.named),
            this.marker,
            this.named?.profile.scope
        );
        this.changed(this.data);
    }
    private transition(named?: NamedSession) {
        this.named = named;
        this.session++;
        this.marker = {};
        this.publish();
    }
    private enqueue<T>(run: () => Promise<T>): Promise<T> {
        const operation = this.pending.then(run);
        this.pending = operation.then(
            () => undefined,
            () => undefined
        );
        return operation;
    }
    /** OAuth rotation is a global device credential update, not a profile change. */
    renewCloudflare(previous: TvAccessSession, next: TvAccessSession) {
        return this.replaceCloudflare(previous, next, false);
    }
    /** Only the explicit verified same-device OAuth recovery flow calls this. */
    reauthorizeCloudflare(
        previous: TvAccessSession,
        next: TvAccessSession,
        signal: AbortSignal
    ) {
        return this.replaceCloudflare(previous, next, true, signal);
    }
    private replaceCloudflare(
        previous: TvAccessSession,
        next: TvAccessSession,
        reauthorizing: boolean,
        signal?: AbortSignal
    ) {
        return this.enqueue(async () => {
            const library = this.defaultData.library;
            const current = library?.access;
            if (
                !this.loaded ||
                signal?.aborted ||
                !library ||
                !current ||
                !sameSession(current, previous) ||
                !sameDevice(current, next) ||
                (!reauthorizing &&
                    (next.provider !== current.provider ||
                        next.clientId !== current.clientId)) ||
                (reauthorizing && next.expiresAt <= Date.now())
            )
                throw stale();
            validateAccess(next, library.url, library.instanceId);
            const updated = {
                ...this.defaultData,
                library: { ...library, access: next },
            };
            this.defaultData = (await this.storage.write(updated)) ?? updated;
            if (reauthorizing) retireAccessRenewal(previous, next);
            this.publish();
        });
    }
    async activateProfile(
        id: string,
        pin: string,
        signal: AbortSignal,
        checkpoint: () => unknown,
        retire: () => void = () => undefined
    ) {
        if (!this.loaded || signal.aborted) throw stale();
        const library = this.defaultData.library;
        const readProfile = this.storage.readProfileState?.bind(this.storage);
        if (!library || !readProfile)
            throw new Error(
                'Connect the server library before choosing a profile.'
            );
        const owner = this.owner;
        const job = this.selection.start();
        const cancel = () => job.abort();
        signal.addEventListener('abort', cancel);
        const check = () => {
            if (
                !this.selection.owns(job) ||
                signal.aborted ||
                !this.owns(owner) ||
                !sameConnection(library, this.defaultData.library)
            )
                throw stale();
        };
        try {
            const client = new ServerLibrary(
                library.url,
                library.token,
                library.instanceId,
                library.access
            );
            const profile = await client.selectProfile(id, pin, job.signal);
            check();
            // Commit the old player checkpoint before switching its owner.
            await checkpoint();
            check();
            await this.enqueue(async () => {
                check();
                const state =
                    profile.id === DEFAULT_PROFILE_ID
                        ? undefined
                        : await readProfile(library, profile);
                check();
                retire();
                this.transition(state ? { profile, state } : undefined);
            });
        } finally {
            signal.removeEventListener('abort', cancel);
        }
    }
    async returnToDefault(
        checkpoint: () => unknown,
        retire: () => void = () => undefined,
        verify?: () => Promise<void>,
        signal?: AbortSignal
    ) {
        if (signal?.aborted) throw stale();
        this.selection.cancel();
        if (!this.named) return;
        const owner = this.owner;
        const library = this.defaultData.library;
        const job = this.selection.start();
        const check = () => {
            if (
                signal?.aborted ||
                !this.owns(owner) ||
                !this.selection.owns(job) ||
                !sameConnection(library, this.defaultData.library)
            )
                throw stale();
        };
        await checkpoint();
        check();
        // Verification can renew Access and must await the serialized durable
        // credential write; never hold that queue while making network requests.
        await verify?.();
        check();
        await this.enqueue(async () => {
            check();
            retire();
            this.transition();
        });
    }
    /** Callbacks capture owner before starting async work; old timers/retries fail closed. */
    update(
        change: (data: UserData) => UserData,
        owner = this.owner,
        progress?: Progress
    ) {
        if (!this.loaded)
            return Promise.reject(
                new Error('Load saved TV data before making changes.')
            );
        return this.enqueue(async () => {
            if (!this.owns(owner)) throw stale();
            const next = change(this.data);
            if (next === this.data) return;
            const source =
                progress &&
                this.data.sources.find((s) => s.id === progress.item.sourceId);
            const checkpoint =
                progress && source
                    ? { progress, fingerprint: checkpointFingerprint(source) }
                    : undefined;
            if (!this.named) {
                this.defaultData =
                    (await this.storage.write(next, checkpoint)) ?? next;
            } else {
                await this.updateNamed(next, this.named, checkpoint);
            }
            this.publish();
        });
    }
    private async updateNamed(
        next: UserData,
        named: NamedSession,
        checkpoint?: { progress: Progress; fingerprint: string }
    ) {
        const before = this.data;
        const library = this.defaultData.library;
        if (!library || !sameConnection(library, next.library))
            throw new Error(
                'Return to Default before changing the library connection.'
            );
        const viewing = personal(next);
        const localChanged = differs(
            viewing,
            personal(before),
            Object.keys(viewing)
        );
        const globalChanged = differs(
            next,
            before,
            [...new Set([...Object.keys(next), ...Object.keys(before)])].filter(
                (key) => !personalKeys.has(key)
            )
        );
        // Until the two-part global/source mutation is implemented, refuse it
        // atomically rather than committing one half or deleting Default data.
        if (localChanged && globalChanged)
            throw new Error(
                'Return to Default to change sources and viewing data together.'
            );
        if (localChanged) {
            if (!this.storage.updateProfileState) throw stale();
            named.state = await this.storage.updateProfileState(
                library,
                named.profile,
                (state) =>
                    checkpoint
                        ? applyCheckpoint(state, checkpoint.progress)
                        : mergePersonalChanges(
                              state,
                              personal(before),
                              viewing
                          ),
                checkpoint
            );
        } else if (globalChanged) {
            const settings = { ...next, ...personal(this.defaultData) };
            this.defaultData = (await this.storage.write(settings)) ?? settings;
        }
    }
}
