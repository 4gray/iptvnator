import { favoriteReferenceKey } from '@iptvnator/shared/interfaces/favorites-sync';
import {
    createRandomId,
    type SourceServerRequest,
    type SourceServerResponse,
} from '@iptvnator/shared/interfaces';
import {
    emptyHistoryRecord,
    projectHistory,
    retainLocalHistory,
    parseHistoryScope,
    parseHistoryOperation,
    assertHistoryState,
    type HistoryScope,
    type HistoryStore,
    type HistoryOperation,
    type HistoryRecord,
    type HistoryResult,
    type HistoryState,
} from '@iptvnator/shared/interfaces/history-sync';
import {
    DEFAULT_PERSONAL_SCOPE,
    scopeRefusalOf,
    type PersonalScope,
} from '@iptvnator/shared/interfaces/profiles';
import { parkHistory } from './history-parked';

type HistoryCommand = Pick<
    HistoryOperation,
    'kind' | 'reference' | 'snapshot'
> & {
    viewedAt?: number;
};

/** An older or identical server state leaves the stored record as it is. */
function replacesHistoryBase(
    { base }: HistoryRecord,
    state: HistoryState
): boolean {
    return (
        state.revision >= base.revision &&
        JSON.stringify(state) !== JSON.stringify(base)
    );
}

export interface HistoryOptions {
    instanceId: string;
    deviceId: string;
    consent(): string | null;
    active(scope?: HistoryScope): boolean;
    request(value: SourceServerRequest): Promise<SourceServerResponse>;
    changed(): void;
    contexts?: HistoryScope[];
    /** Latest durable contexts for deletion cleanup, including another tab's sources. */
    storedContexts?(): HistoryScope[];
    remember(contexts: HistoryScope[]): void;
    /** Clear this captured instance/profile cache after a confirmed deletion, even when retired. */
    forgetDeletedProfile?(): void;
    /** Whose history this client reads and writes; fixed for the client's life. */
    scope?: PersonalScope;
}
export class HistorySyncClient {
    readonly contexts = new Map<string, HistoryScope>();
    private readonly reads = new Map<string, number>();
    private readonly sending = new Map<string, Promise<void>>();
    private readonly writes = new Map<string, Promise<void>>();
    /** Server reads this renderer has shown; another tab may share the store. */
    private readonly observed = new Map<string, string>();
    readonly personalScope: PersonalScope;
    constructor(
        readonly store: HistoryStore,
        readonly options: HistoryOptions
    ) {
        this.personalScope = options.scope ?? DEFAULT_PERSONAL_SCOPE;
        for (const scope of options.contexts ?? [])
            this.contexts.set(scope.sourceId, parseHistoryScope(scope));
    }
    private rememberContexts(): void {
        this.options.remember(
            [...this.contexts.keys()].sort().map((id) => this.contexts.get(id)!)
        );
    }
    current(scope?: HistoryScope): void {
        if (
            !this.options.active(scope) ||
            (scope &&
                this.contexts.get(scope.sourceId)?.sourceIncarnation !==
                    scope.sourceIncarnation)
        )
            throw new Error('History scope superseded');
    }
    async refresh(sourceId: string): Promise<HistoryScope> {
        const generation = this.options.consent();
        if (!generation) throw new Error('History consent disabled');
        const sequence = (this.reads.get(sourceId) ?? 0) + 1;
        this.reads.set(sourceId, sequence);
        const response = await this.options.request({
            operation: 'history-read',
            id: sourceId,
            ...(this.personalScope === DEFAULT_PERSONAL_SCOPE
                ? {}
                : { scope: this.personalScope }),
        });
        if (
            scopeRefusalOf(response.status, response.body) === 'profile_missing'
        ) {
            await this.dropProfileQueues();
            throw new Error('History unavailable');
        }
        this.current();
        if (
            this.options.consent() !== generation ||
            this.reads.get(sourceId) !== sequence
        )
            throw new Error('History refresh superseded');
        if (response.status !== 200) {
            if (
                [404, 409].includes(response.status) &&
                scopeRefusalOf(response.status, response.body) !==
                    'profiles_disabled'
            ) {
                this.contexts.delete(sourceId);
                this.rememberContexts();
            }
            throw new Error(
                response.status >= 500
                    ? 'History offline'
                    : 'History unavailable'
            );
        }
        const body = response.body as {
            scope: HistoryScope;
            state: HistoryState;
        };
        const scope = parseHistoryScope(body.scope);
        assertHistoryState(body.state);
        if (
            scope.sourceId !== sourceId ||
            scope.instanceId !== this.options.instanceId ||
            (scope.personalScope ?? DEFAULT_PERSONAL_SCOPE) !==
                this.personalScope
        )
            throw new Error('History response scope mismatch');
        // A poll that returns what this renderer already saw changes nothing
        // on screen. Compared per client, not against the store: another
        // window sharing it may have mirrored the change first.
        const seen = JSON.stringify([scope, body.state]);
        let changed = this.observed.get(sourceId) !== seen;
        this.contexts.set(sourceId, scope);
        this.rememberContexts();
        const assertOwner = (): void => {
            this.current(scope);
            if (this.options.consent() !== generation)
                throw new Error('History consent changed');
        };
        // An idle poll only reads: committing rewrites the whole record.
        const stored = await this.store.read(scope);
        assertOwner();
        if (!stored || replacesHistoryBase(stored, body.state))
            await this.store.mutate(scope, (current) => {
                assertOwner();
                if (current && !replacesHistoryBase(current, body.state))
                    return current;
                changed = true;
                return {
                    ...(current ?? emptyHistoryRecord()),
                    base: body.state,
                };
            });
        this.observed.set(sourceId, seen);
        if (changed) this.options.changed();
        return scope;
    }
    async scope(sourceId: string): Promise<HistoryScope> {
        // Previously verified scopes permit offline writes; unknown sources stay local in the raw store.
        const cached = this.contexts.get(sourceId);
        this.current(cached);
        if (cached) return cached;
        return this.refresh(sourceId);
    }
    async state(sourceId: string) {
        const scope = this.contexts.get(sourceId);
        this.current(scope);
        if (!scope) return null;
        const record = await this.store.read(scope);
        this.current(scope);
        return {
            ...projectHistory(record ?? emptyHistoryRecord()),
            hideArchive: record?.hideArchive,
        };
    }
    async command(
        sourceId: string,
        input: HistoryCommand,
        localOnly = false
    ): Promise<void> {
        const generation = localOnly ? null : this.options.consent();
        const captured = this.contexts.get(sourceId);
        const next = (this.writes.get(sourceId) ?? Promise.resolve())
            .catch(() => undefined)
            .then(() => {
                this.current(captured);
                return this.commitCommand(sourceId, input, generation);
            });
        this.writes.set(sourceId, next);
        try {
            await next;
        } finally {
            if (this.writes.get(sourceId) === next)
                this.writes.delete(sourceId);
        }
    }
    private async commitCommand(
        sourceId: string,
        input: HistoryCommand,
        generation: string | null
    ): Promise<void> {
        const scope = await this.scope(sourceId);
        this.current(scope);
        const operationId = createRandomId();
        await this.store.mutate(scope, (current) => {
            this.current(scope);
            const record = current ?? emptyHistoryRecord();
            const previous =
                input.kind === 'touch'
                    ? [...record.pending]
                          .reverse()
                          .find(
                              ({ operation }) =>
                                  operation.deviceId ===
                                      this.options.deviceId &&
                                  (operation.kind === 'clear' ||
                                      (operation.kind === 'remove' &&
                                          operation.reference &&
                                          input.reference &&
                                          favoriteReferenceKey(
                                              operation.reference
                                          ) ===
                                              favoriteReferenceKey(
                                                  input.reference
                                              )))
                          )?.operation
                    : undefined;
            const operation = parseHistoryOperation({
                ...input,
                operationId,
                deviceId: this.options.deviceId,
                baseRevision: record.base.revision,
                viewedAt: input.viewedAt ?? Date.now(),
                ...(previous?.deviceId === this.options.deviceId
                    ? { after: previous.operationId }
                    : {}),
            });
            if (
                operation.reference &&
                operation.reference.provider !== scope.provider
            )
                throw new Error('History provider mismatch');
            record.archive = retainLocalHistory(
                record.archive ?? [],
                operation
            );
            if (!generation || this.options.consent() !== generation) {
                if (operation.kind === 'clear')
                    return {
                        ...record,
                        hideArchive: true,
                        local: projectHistory(record).items.map((item) => ({
                            ...operation,
                            kind: 'remove',
                            reference: item.reference,
                        })),
                    };
                return {
                    ...record,
                    local: retainLocalHistory(record.local, operation),
                };
            }
            return {
                ...record,
                ...(operation.kind === 'clear' ? { hideArchive: true } : {}),
                pending: [
                    ...record.pending,
                    { consent: generation, operation },
                ],
                local:
                    input.kind === 'clear'
                        ? []
                        : record.local.filter(
                              (op) =>
                                  op.kind === 'clear' ||
                                  JSON.stringify(op.reference) !==
                                      JSON.stringify(operation.reference)
                          ),
            };
        });
        this.options.changed();
        // Network failures never change the successful local commit into a failed history action.
        void this.flush(sourceId).catch(() => undefined);
    }
    flush(sourceId: string): Promise<void> {
        const active = this.sending.get(sourceId);
        if (active) return active;
        const task = this.deliver(sourceId).finally(() =>
            this.sending.delete(sourceId)
        );
        this.sending.set(sourceId, task);
        return task;
    }
    private async deliver(sourceId: string): Promise<void> {
        const generation = this.options.consent();
        const scope = this.contexts.get(sourceId);
        if (!generation || !scope) return;
        for (;;) {
            this.current(scope);
            if (generation !== this.options.consent()) return;
            const record = await this.store.read(scope);
            this.current(scope);
            if (generation !== this.options.consent()) return;
            const head = record?.pending[0];
            if (!head || head.consent !== generation) return;
            const response = await this.options.request({
                operation: 'history-apply',
                history: { scope, operation: head.operation },
            });
            if (
                scopeRefusalOf(response.status, response.body) ===
                'profile_missing'
            ) {
                await this.dropProfileQueues();
                return;
            }
            this.current(scope);
            if (generation !== this.options.consent()) return;
            if (response.status !== 200)
                throw new Error('History delivery failed');
            const result = response.body as HistoryResult;
            assertHistoryState(result.state);
            if (typeof result.applied !== 'boolean')
                throw new Error('Invalid history receipt');
            await this.store.mutate(scope, (current) => {
                this.current(scope);
                if (generation !== this.options.consent()) return current!;
                if (!current)
                    throw new Error('History acknowledgement missing');
                const found = current.pending.find(
                    (p) =>
                        p.operation.operationId === head.operation.operationId
                );
                if (!found) return current;
                const same = (op: HistoryOperation) =>
                    op.kind === 'clear' ||
                    (op.reference &&
                        head.operation.reference &&
                        favoriteReferenceKey(op.reference) ===
                            favoriteReferenceKey(head.operation.reference));
                const later =
                    current.pending
                        .slice(current.pending.indexOf(found) + 1)
                        .some((p) => same(p.operation)) ||
                    current.local.some(same);

                return {
                    ...current,
                    base:
                        result.state.revision >= current.base.revision
                            ? result.state
                            : current.base,
                    pending: current.pending.filter(
                        (p) =>
                            p.operation.operationId !==
                            head.operation.operationId
                    ),
                    local:
                        result.applied || later
                            ? current.local
                            : [head.operation, ...current.local].reduce(
                                  retainLocalHistory,
                                  [] as HistoryOperation[]
                              ),
                };
            });
            this.options.changed();
        }
    }
    private async dropProfileQueues(): Promise<void> {
        for (const scope of [
            ...this.contexts.values(),
            ...(this.options.storedContexts?.() ?? []),
        ]) {
            if (
                scope.instanceId === this.options.instanceId &&
                (scope.personalScope ?? DEFAULT_PERSONAL_SCOPE) ===
                    this.personalScope
            )
                await this.store.mutate(scope, (current) => ({
                    ...(current ?? emptyHistoryRecord()),
                    pending: [],
                }));
        }
        this.contexts.clear();
        if (this.options.forgetDeletedProfile)
            this.options.forgetDeletedProfile();
        else this.rememberContexts();
        this.options.changed();
    }
    parked(sourceId: string, send: boolean): Promise<void> {
        return parkHistory(this, sourceId, send);
    }
}
