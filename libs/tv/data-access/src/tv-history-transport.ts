import {
    historyScopeKey,
    parseHistoryScope,
    assertHistoryState,
    parseHistoryOperation,
    type HistoryScope,
    type HistoryResult,
} from '@iptvnator/shared/interfaces/history-sync';
import {
    DEFAULT_PERSONAL_SCOPE,
    parsePersonalScope,
} from '@iptvnator/shared/interfaces/profiles';
import type {
    SourceServerRequest,
    SourceServerResponse,
} from '@iptvnator/shared/interfaces';
import type { HistoryReadConsent, Source, UserData } from '@iptvnator/tv/util';
import { sameActivitySource } from './activity-projection';
import { ServerLibrary } from './library';
import { HistoryRefusal } from './history-scope-refusal';
import { readVerifiedServerHistory } from './server-history';

type Binding = NonNullable<HistoryReadConsent['contexts']>[number];
export class TvHistoryTransport {
    private server: ServerLibrary;
    private bindings = new Map<string, Binding>();
    readonly scope;
    private consent;
    constructor(
        private started: UserData,
        private current: () => UserData,
        private owns: () => boolean,
        private signal: AbortSignal
    ) {
        this.consent = started.historyReadConsent!;
        this.scope = parsePersonalScope(this.consent.scope);
        const library = started.library!;
        this.server = new ServerLibrary(
            library.url,
            library.token,
            library.instanceId,
            library.access
        );
        for (const binding of this.consent.contexts ?? []) {
            if (
                started.sources.some(
                    (source) =>
                        source.id === binding.localId &&
                        source.libraryId === binding.sourceId &&
                        source.provider === 'xtream'
                )
            )
                this.bindings.set(binding.sourceId, binding);
        }
    }
    contexts(): HistoryScope[] {
        return this.contextBindings().map((binding) =>
            parseHistoryScope({
                ...binding,
                instanceId: this.consent.instanceId,
                personalScope: this.scope,
                provider: 'xtream',
            })
        );
    }
    contextBindings(): Binding[] {
        return [...this.bindings.values()].filter((binding) =>
            this.current().sources.some(
                (source) =>
                    source.id === binding.localId &&
                    source.libraryId === binding.sourceId &&
                    source.provider === 'xtream'
            )
        );
    }
    hasContext(source: Source) {
        return (
            this.owns() &&
            sameActivitySource(this.current(), source) &&
            this.bindings.get(source.libraryId ?? '')?.localId === source.id
        );
    }
    private check() {
        if (!this.owns() || this.signal.aborted)
            throw new Error('History owner changed.');
    }
    private source(id: string) {
        this.check();
        const source = this.current().sources.find(
            (s) => s.libraryId === id && s.provider === 'xtream'
        );
        if (!source) throw new Error('History source unavailable.');
        return source;
    }
    private async verified(source: Source, coalesceRead = false) {
        const result = await readVerifiedServerHistory(
            this.server,
            source,
            this.consent.instanceId,
            this.scope,
            this.signal,
            coalesceRead
        );
        this.check();
        if (!sameActivitySource(this.current(), source))
            throw new Error('History source changed.');
        return result;
    }
    async request(request: SourceServerRequest): Promise<SourceServerResponse> {
        try {
            return await this.send(request);
        } catch (error) {
            if (error instanceof HistoryRefusal)
                return { status: 409, body: { code: error.code } };
            throw error;
        }
    }

    private async send(
        request: SourceServerRequest
    ): Promise<SourceServerResponse> {
        this.check();
        if (request.operation === 'history-read' && request.id) {
            if ((request.scope ?? DEFAULT_PERSONAL_SCOPE) !== this.scope)
                throw new Error('History scope mismatch.');
            const source = this.source(request.id);
            const result = await this.verified(source, true);
            this.bindings.set(source.libraryId!, {
                localId: source.id,
                sourceId: source.libraryId!,
                sourceIncarnation: result.scope.sourceIncarnation,
            });
            return { status: 200, body: result };
        }
        if (request.operation !== 'history-apply' || !request.history)
            throw new Error('Invalid history request.');
        const scope = parseHistoryScope(request.history.scope),
            operation = parseHistoryOperation(request.history.operation);
        const source = this.source(scope.sourceId);
        if (
            !this.hasContext(source) ||
            scope.instanceId !== this.consent.instanceId ||
            (scope.personalScope ?? DEFAULT_PERSONAL_SCOPE) !== this.scope ||
            scope.provider !== 'xtream' ||
            operation.deviceId !== this.started.historyDeviceId ||
            (operation.reference &&
                operation.reference.provider !== scope.provider)
        )
            throw new Error('History mutation scope mismatch.');
        const verified = await this.verified(source);
        if (historyScopeKey(verified.scope) !== historyScopeKey(scope))
            throw new Error('History source changed.');
        const result = (await this.server.historyApply(
            scope,
            operation,
            this.signal
        )) as HistoryResult;
        this.check();
        if (!sameActivitySource(this.current(), source))
            throw new Error('History source changed.');
        assertHistoryState(result.state);
        if (
            typeof result.applied !== 'boolean' ||
            result.state.items.length > 10000 ||
            result.state.items.some(
                (item) => item.reference.provider !== scope.provider
            )
        )
            throw new Error('Invalid history receipt.');
        return { status: 200, body: result };
    }
}
