import {
    StalkerAuthApi,
    buildStalkerEndpointCandidates,
    classifyStalkerProbeResponse,
} from '@iptvnator/portal/stalker/client';
import {
    isFullStalkerPortalPlaylist,
    isStalkerAuthFailureResponse,
    normalizeStalkerMacAddress,
} from '@iptvnator/shared/interfaces';
import { Source } from '@iptvnator/tv/util';
import { ProviderRequestError, ProviderTransport } from './transport';
export type StalkerRequests = Pick<StalkerSession, 'request'>;
export class StalkerSessionError extends Error {}
export class StalkerUnsupportedMethodError extends Error {}
/** One source, one serialized repair. Credentials never leave this configured backend. */
export class StalkerSession {
    generation = 0;
    private repairAttempts = 0;
    private repair?: Promise<void>;
    private watchdog?: ReturnType<typeof setInterval>;
    private livePreparation?: Promise<void>;
    private liveInitialized = false;
    private lifetime = new AbortController();
    private auth: StalkerAuthApi;
    constructor(
        readonly source: Source,
        private readonly transport: ProviderTransport,
        private readonly save: (source: Source) => Promise<void>
    ) {
        this.auth = new StalkerAuthApi(
            {
                sendIpcEvent: async <T>(
                    _type: string,
                    payload?: unknown
                ): Promise<T> => {
                    const p = payload as {
                        url: string;
                        token?: string;
                        params: Record<string, string>;
                    };
                    return this.raw(
                        p.params,
                        this.authSignal,
                        p.url,
                        p.token
                    ) as Promise<T>;
                },
            },
            {
                error() {
                    /* UI reports a redacted failure; no raw credentials in logs. */
                },
            }
        );
    }
    private authSignal = this.lifetime.signal;
    raw(
        params: Record<string, string | number>,
        signal: AbortSignal,
        endpoint = this.source.endpoint ?? this.source.url,
        token = this.source.token
    ) {
        return this.transport.request(
            this.source,
            'stalker',
            {
                ...params,
                macAddress: this.source.macAddress ?? '',
                ...(this.source.serialNumber
                    ? { serialNumber: this.source.serialNumber }
                    : {}),
                ...(token ? { token } : {}),
            },
            signal,
            endpoint
        );
    }
    async discover(signal: AbortSignal) {
        // Normalize at source entry only. An existing account identity is never rewritten on read.
        if (!normalizeStalkerMacAddress(this.source.macAddress))
            throw new Error('Enter a valid MAC address.');
        if (this.source.endpoint && this.source.full !== undefined) {
            if (
                isFullStalkerPortalPlaylist({
                    isFullStalkerPortal: this.source.full,
                })
            )
                await this.authenticate(signal);
            return this.source;
        }
        for (const endpoint of buildStalkerEndpointCandidates(
            this.source.url
        )) {
            if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
            let classification;
            try {
                classification = classifyStalkerProbeResponse(
                    await this.raw(
                        {
                            action: 'get_genres',
                            type: 'itv',
                            skipConnectionGuard: 'true',
                        },
                        signal,
                        endpoint,
                        ''
                    )
                );
            } catch {
                if (signal.aborted)
                    throw new DOMException('Aborted', 'AbortError');
                continue;
            }
            if (classification === 'not-a-portal') continue;
            this.source.endpoint = endpoint;
            this.source.full = classification === 'auth-required';
            if (this.source.full) await this.authenticate(signal);
            await this.save({ ...this.source });
            return this.source;
        }
        throw new Error(
            'No Stalker endpoint answered. Check the portal address and backend access.'
        );
    }
    private async authenticate(signal: AbortSignal) {
        this.authSignal = signal;
        const result = await this.auth.authenticate(
            this.source.endpoint ?? this.source.url,
            this.source.macAddress ?? '',
            this.source,
            {
                storedToken: this.source.token,
                skipProfileWhenReused: true,
                signal,
                credentials: this.source,
            }
        );
        if (signal.aborted || this.lifetime.signal.aborted)
            throw new DOMException('Aborted', 'AbortError');
        this.source.token = result.token;
        this.generation++;
        await this.save({ ...this.source });
        if (this.watchdog) clearInterval(this.watchdog);
        this.watchdog = undefined;
        this.liveInitialized = false;
    }
    private async prepareLive(
        signal: AbortSignal,
        repairBudget: number | false = this.repairBudgetStart
    ): Promise<void> {
        if (!this.source.full) return;
        if (!this.livePreparation) {
            this.livePreparation = this.pingLive(
                this.liveInitialized ? '0' : '1',
                this.lifetime.signal,
                repairBudget
            )
                .then((ok) => {
                    if (!ok || this.lifetime.signal.aborted) return;
                    this.liveInitialized = true;
                    if (!this.watchdog)
                        this.watchdog = setInterval(() => {
                            void this.prepareLive(this.lifetime.signal).catch(
                                () => undefined
                            );
                        }, 25000);
                })
                .finally(() => {
                    this.livePreparation = undefined;
                });
        }
        await this.livePreparation;
        if (signal.aborted || this.lifetime.signal.aborted)
            throw new DOMException('Aborted', 'AbortError');
    }
    private async pingLive(
        init: '0' | '1',
        signal: AbortSignal,
        repairBudget: number | false
    ): Promise<boolean> {
        const token = this.source.token;
        try {
            await this.request(
                {
                    type: 'watchdog',
                    action: 'get_events',
                    event_active_id: '0',
                    cur_play_type: '0',
                    init,
                },
                signal,
                undefined,
                repairBudget
            );
            if (init === '0' && token !== this.source.token)
                return this.pingLive('1', signal, false);
            return true;
        } catch {
            // Compatible portals may not implement watchdog; playback remains authoritative.
            return false;
        }
    }

    private get repairBudgetStart() {
        return this.repairAttempts - (this.repair ? 1 : 0);
    }

    private canStartOrJoinRepair(budget: number | false) {
        return (
            budget !== false &&
            (this.repairAttempts === budget ||
                (!!this.repair && this.repairAttempts === budget + 1))
        );
    }

    async request(
        params: Record<string, string | number>,
        signal: AbortSignal,
        afterRepair?: () => Promise<unknown>,
        repairBudget: number | false = this.repairBudgetStart
    ): Promise<unknown> {
        if (signal.aborted || this.lifetime.signal.aborted)
            throw new DOMException('Aborted', 'AbortError');
        const liveLink =
            params.type === 'itv' && params.action === 'create_link';
        const generation = this.generation;
        if (liveLink) await this.prepareLive(signal, repairBudget);
        if (afterRepair && generation !== this.generation) return afterRepair();
        const couldRepair = this.canStartOrJoinRepair(repairBudget);
        const failedToken = this.source.token;
        let result;
        try {
            result = await this.raw(params, signal);
        } catch (error) {
            if (
                error instanceof ProviderRequestError &&
                error.upstream &&
                [401, 403].includes(error.status)
            )
                result = 'Authorization failed.';
            else throw error;
        }
        if (isStalkerAuthFailureResponse(result)) {
            if (
                repairBudget !== false &&
                couldRepair &&
                this.repairAttempts <= repairBudget + 1 &&
                generation !== this.generation
            )
                return afterRepair
                    ? afterRepair()
                    : this.request(params, signal, undefined, false);
            if (!this.canStartOrJoinRepair(repairBudget))
                throw new StalkerSessionError(
                    'Stalker rejected the repaired playback session.'
                );
            if (this.source.token && this.source.token !== failedToken)
                return afterRepair
                    ? afterRepair()
                    : this.request(params, signal, undefined, false);
            if (!this.repair)
                this.repair = (async () => {
                    this.repairAttempts++;
                    this.source.token = undefined;
                    this.source.full = true;
                    await this.authenticate(this.lifetime.signal);
                })().finally(() => {
                    this.repair = undefined;
                });
            try {
                await this.repair;
            } catch (failure) {
                if (
                    signal.aborted ||
                    this.lifetime.signal.aborted ||
                    (failure as Error)?.name === 'AbortError'
                )
                    throw failure;
                throw new StalkerSessionError(
                    'Stalker could not repair the session. Check account access and retry.'
                );
            }
            if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
            if (afterRepair) return afterRepair();
            return this.request(params, signal, undefined, false);
        }
        const js = (result as { js?: { error?: unknown } })?.js;
        if (js && typeof js === 'object' && js.error) {
            if (
                typeof js.error === 'string' &&
                /^method (?:is )?not supported[.!]?$/i.test(js.error.trim())
            )
                throw new StalkerUnsupportedMethodError(
                    'Stalker could not complete this request.'
                );
            throw new Error('Stalker could not complete this request.');
        }
        return result;
    }
    playbackRequests(): StalkerRequests {
        const repairBudget = this.repairBudgetStart;
        return {
            request: (params, signal, afterRepair) =>
                this.request(params, signal, afterRepair, repairBudget),
        };
    }
    dispose() {
        this.lifetime.abort();
        if (this.watchdog) clearInterval(this.watchdog);
    }
}
