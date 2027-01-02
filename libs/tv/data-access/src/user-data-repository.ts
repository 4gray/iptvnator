import {
    retireAccessRenewal,
    validateAccess,
} from './cloudflare-access-session';
import {
    initialData,
    LatestRequest,
    type UserData,
    type LibrarySettings,
    type Progress,
    type TvAccessSession,
} from '@iptvnator/tv/util';
import {
    DEFAULT_PROFILE_ID,
    DEFAULT_PERSONAL_SCOPE,
} from '@iptvnator/shared/interfaces/profiles';
import { ServerLibrary } from './library';
import { takePrefetchSelection } from './prefetch-profile-list';
import type { UserDataStorage } from './storage';
import { markUserDataOwner } from './profile-runtime-owner';
import { checkpointFingerprint } from './playback-journal';
import {
    applyProfileSync,
    ensureProfileSyncDevices,
    retainPersonalSyncOverrides,
    validProfileSyncGrant,
} from './server-profile-sync';

type Storage = Pick<UserDataStorage, 'read' | 'write'> &
    Partial<Pick<UserDataStorage, 'readProfileState' | 'updateProfileState'>>;
import {
    sameDevice,
    sameSession,
    personal,
    namedEdit,
    sameConnection,
    visibleProfileData,
    preserveDormantSync,
    withFreshCapabilities,
    type NamedSession,
    initializeNamedSync,
} from './profile-repository-projection';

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
    private defaultAuthorized?: LibrarySettings;
    constructor(
        private storage: Storage,
        private changed: (data: UserData) => void,
        private readonly serverClient = false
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
        this.defaultAuthorized = undefined;
        this.loaded = true;
        this.publish();
    }
    private publish() {
        const current = visibleProfileData(
            this.defaultData,
            this.named,
            this.serverClient,
            this.defaultAuthorized
        );
        this.data = markUserDataOwner(
            current,
            this.marker,
            this.named?.profile.scope
        );
        this.changed(this.data);
    }
    private async persistVerifiedDefaultSync(
        library: LibrarySettings | undefined,
        verified: boolean
    ) {
        if (
            !this.serverClient ||
            !library ||
            !sameConnection(library, this.defaultData.library)
        )
            return;
        const current = withFreshCapabilities(this.defaultData, verified);
        const prepared = applyProfileSync(
            ensureProfileSyncDevices(current),
            DEFAULT_PERSONAL_SCOPE
        );
        if (prepared !== this.defaultData)
            this.defaultData = (await this.storage.write(prepared)) ?? prepared;
    }

    /** Called after successful discovery says Default is available without PIN,
     * or by explicit verified Default selection. No inactive profile writes. */
    confirmDefaultSync(
        library: LibrarySettings,
        signal: AbortSignal,
        verified: boolean
    ) {
        const owner = this.owner;
        return this.enqueue(async () => {
            if (
                signal.aborted ||
                !this.owns(owner) ||
                this.named ||
                !sameConnection(library, this.defaultData.library)
            )
                throw stale();
            await this.persistVerifiedDefaultSync(library, verified);
            if (signal.aborted || !this.owns(owner)) throw stale();
            this.defaultAuthorized = library;
            this.publish();
        });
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
            const profile = await client.selectProfile(
                id,
                pin,
                job.signal,
                this.serverClient && library.profileSync?.choice === 'all'
            );
            const verified = client.supportsPersonalSync(library.instanceId);
            const prefetchSelection = verified
                ? takePrefetchSelection(profile)
                : undefined;
            check();
            // Commit the old player checkpoint before switching its owner.
            await checkpoint();
            check();
            await this.enqueue(async () => {
                check();
                let state =
                    profile.id === DEFAULT_PROFILE_ID
                        ? undefined
                        : await readProfile(library, profile);
                check();
                // Only the exact successful selection may initialize its
                // partition. Read-only/local overrides remain per profile.
                if (state && this.serverClient) {
                    const next = withFreshCapabilities(
                        this.defaultData,
                        verified
                    );
                    if (next !== this.defaultData) {
                        this.defaultData =
                            (await this.storage.write(next)) ?? next;
                        this.publish();
                        check();
                    }
                    state = await initializeNamedSync(
                        this.storage,
                        library,
                        this.defaultData,
                        { profile, state },
                        check
                    );
                    check();
                }
                if (!state) {
                    await this.persistVerifiedDefaultSync(library, verified);
                    check();
                }
                retire();
                this.defaultAuthorized = state ? undefined : library;
                this.transition(state ? { profile, state } : undefined);
            });
            return prefetchSelection;
        } finally {
            signal.removeEventListener('abort', cancel);
        }
    }
    async returnToDefault(
        checkpoint: () => unknown,
        retire: () => void = () => undefined,
        verify?: () => Promise<void | boolean>,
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
        const verified = await verify?.();
        check();
        await this.enqueue(async () => {
            check();
            await this.persistVerifiedDefaultSync(library, verified === true);
            check();
            retire();
            this.defaultAuthorized = library;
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
            let next = change(this.data);
            if (next === this.data) return;
            if (this.serverClient) {
                next = retainPersonalSyncOverrides(this.data, next);
                if (!this.named) {
                    if (!sameConnection(this.defaultAuthorized, next.library))
                        this.defaultAuthorized = undefined;
                    next = ensureProfileSyncDevices(next);
                    if (this.defaultAuthorized)
                        next = applyProfileSync(next, DEFAULT_PERSONAL_SCOPE);
                    else
                        next = preserveDormantSync(
                            this.defaultData,
                            this.data,
                            next
                        );
                }
            }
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
        const library = this.defaultData.library;
        if (!library || !sameConnection(library, next.library))
            throw new Error(
                'Return to Default before changing the library connection.'
            );
        const edit = namedEdit(this.data, next, checkpoint?.progress);
        if (typeof edit === 'function') {
            if (!this.storage.updateProfileState) throw stale();
            named.state = await this.storage.updateProfileState(
                library,
                named.profile,
                edit,
                checkpoint
            );
        } else if (edit === 'global') {
            const previousGrant = validProfileSyncGrant(
                this.defaultData.library
            );
            const settings = { ...next, ...personal(this.defaultData) };
            this.defaultData = (await this.storage.write(settings)) ?? settings;
            const grant = validProfileSyncGrant(this.defaultData.library);
            if (
                this.serverClient &&
                (previousGrant?.generation !== grant?.generation ||
                    previousGrant?.verified !== grant?.verified)
            ) {
                // Global grant retirement is durable before a new personal
                // generation is attempted. Publish the fail-closed view first.
                this.publish();
                const defaults = ensureProfileSyncDevices(this.defaultData);
                if (defaults !== this.defaultData)
                    this.defaultData =
                        (await this.storage.write(defaults)) ?? defaults;
                named.state = await initializeNamedSync(
                    this.storage,
                    library,
                    this.defaultData,
                    named
                );
            }
        }
    }
}
