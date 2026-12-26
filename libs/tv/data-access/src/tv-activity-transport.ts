import type {
    SourceServerRequest,
    SourceServerResponse,
} from '@iptvnator/shared/interfaces';
import { sourceRequestRoute } from '@iptvnator/shared/interfaces/source-request-route';
import {
    parseActivityAddress,
    parseActivityOperation,
    type ActivityApplyResult,
    type ActivityListResponse,
    type ActivitySourceContext,
    type ActivityState,
} from '@iptvnator/shared/interfaces/activity-sync';
import {
    DEFAULT_PERSONAL_SCOPE,
    parsePersonalScope,
} from '@iptvnator/shared/interfaces/profiles';
import type { ActivityReadConsent, Source, UserData } from '@iptvnator/tv/util';
import { sameActivitySource } from './activity-projection';
import { sameLibrarySource } from './library-sources';
import { ServerLibrary } from './library';
import { accessFor } from './cloudflare-access-session';
import { libraryFetch } from './native-library-fetch';
import {
    ACTIVITY_PAGE_SIZE,
    MAX_ACTIVITY_ENTRIES,
    MAX_ACTIVITY_PAGES,
    validateActivityState,
    verifyActivityContext,
    verifyActivityEntry,
} from './server-activity';

type ContextBinding = NonNullable<ActivityReadConsent['contexts']>[number];

export class TvActivityTransport {
    private readonly server: ServerLibrary;
    private readonly bindings = new Map<string, ContextBinding>();
    private readonly counts = new Map<string, number>();
    private readonly pages = new Map<string, number>();
    readonly completeLists = new Set<string>();
    constructor(
        private readonly started: UserData,
        private readonly current: () => UserData,
        private readonly owns: () => boolean,
        private readonly signal: AbortSignal
    ) {
        const library = started.library!;
        this.server = new ServerLibrary(
            library.url,
            library.token,
            library.instanceId,
            library.access
        );
        for (const value of started.activityReadConsent?.contexts ?? []) {
            const source = started.sources.find(
                (s) =>
                    s.id === value.localId &&
                    s.libraryId === value.sourceId &&
                    s.provider === 'xtream'
            );
            if (source) this.bindings.set(value.sourceId, value);
        }
    }
    contexts(): ActivitySourceContext[] {
        return this.contextBindings().map((binding) => ({
            sourceId: binding.sourceId,
            sourceIncarnation: binding.sourceIncarnation,
            provider: 'xtream',
        }));
    }
    contextBindings(): ContextBinding[] {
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
            throw new Error('Activity owner changed.');
    }
    private source(id: string): Source {
        this.check();
        const source = this.current().sources.find(
            (s) => s.libraryId === id && s.provider === 'xtream'
        );
        if (!source) throw new Error('Activity source unavailable.');
        return source;
    }
    private context(source: Source): ActivitySourceContext {
        const binding = this.bindings.get(source.libraryId!);
        if (!binding || binding.localId !== source.id)
            throw new Error('Activity context unavailable.');
        return {
            sourceId: binding.sourceId,
            sourceIncarnation: binding.sourceIncarnation,
            provider: 'xtream',
        };
    }
    private async verifySource(source: Source) {
        this.check();
        if (!(await this.server.supportsActivity(this.signal)))
            throw new Error('Server activity unavailable.');
        const first = verifyActivityContext(
            await this.server.activityContext(source.libraryId!, this.signal),
            source
        );
        const remote = await this.server.activitySource(
            source.libraryId!,
            this.signal
        );
        if (
            remote.libraryId !== source.libraryId ||
            !sameLibrarySource(source, remote) ||
            remote.password !== source.password
        )
            throw new Error('Activity source changed.');
        const final = verifyActivityContext(
            await this.server.activityContext(source.libraryId!, this.signal),
            source
        );
        this.check();
        if (
            final.sourceIncarnation !== first.sourceIncarnation ||
            !sameActivitySource(this.current(), source)
        )
            throw new Error('Activity source changed.');
        this.bindings.set(source.libraryId!, {
            localId: source.id,
            sourceId: first.sourceId,
            sourceIncarnation: first.sourceIncarnation,
        });
        return first;
    }
    async request(request: SourceServerRequest): Promise<SourceServerResponse> {
        this.check();
        if (request.operation === 'activity-context') {
            const source = this.source(request.id!);
            this.completeLists.delete(source.libraryId!);
            return { status: 200, body: await this.verifySource(source) };
        }
        if (request.operation === 'activity-list') return this.list(request);
        if (
            request.operation === 'activity-apply' ||
            request.operation === 'activity-read'
        )
            return this.exchange(request);
        throw new Error('Unsupported activity operation.');
    }
    private async list(
        request: SourceServerRequest
    ): Promise<SourceServerResponse> {
        const source = this.source(request.id!);
        const scope = parsePersonalScope(
            this.started.activityReadConsent!.scope
        );
        if ((request.scope ?? DEFAULT_PERSONAL_SCOPE) !== scope)
            throw new Error('Activity scope mismatch.');
        const context = this.context(source);
        const pages =
            (request.cursor ? (this.pages.get(source.libraryId!) ?? 0) : 0) + 1;
        if (pages > MAX_ACTIVITY_PAGES)
            throw new Error('Activity page limit exceeded.');
        this.pages.set(source.libraryId!, pages);
        const page = (await this.server.activityPage(
            source.libraryId!,
            scope,
            this.signal,
            request.cursor
        )) as ActivityListResponse;
        this.check();
        if (
            !Array.isArray(page?.entries) ||
            page.entries.length > ACTIVITY_PAGE_SIZE
        )
            throw new Error('Invalid activity list.');
        const count =
            (request.cursor ? (this.counts.get(source.libraryId!) ?? 0) : 0) +
            page.entries.length;
        if (count > MAX_ACTIVITY_ENTRIES)
            throw new Error('Activity list exceeds limit.');
        this.counts.set(source.libraryId!, count);
        const entries = page.entries.map((entry) =>
            verifyActivityEntry(
                entry,
                scope,
                this.started.library!.instanceId,
                context
            )
        );
        if (
            page.cursor !== undefined &&
            (page.entries.length === 0 ||
                typeof page.cursor !== 'string' ||
                !page.cursor ||
                page.cursor.length > 65536)
        )
            throw new Error('Invalid activity cursor.');
        this.check();
        if (!page.cursor) {
            const current = verifyActivityContext(
                await this.server.activityContext(
                    source.libraryId!,
                    this.signal
                ),
                source
            );
            if (
                current.sourceIncarnation !== context.sourceIncarnation ||
                !sameActivitySource(this.current(), source)
            )
                throw new Error('Activity source changed.');
            this.check();
            this.completeLists.add(source.libraryId!);
        }
        return { status: 200, body: { entries, cursor: page.cursor } };
    }
    private async exchange(
        request: SourceServerRequest
    ): Promise<SourceServerResponse> {
        const address = parseActivityAddress(request.activity?.address);
        const source = this.source(address.sourceId);
        const context = this.context(source);
        if (
            address.scope !== this.started.activityReadConsent!.scope ||
            address.instanceId !== this.started.library!.instanceId ||
            address.sourceIncarnation !== context.sourceIncarnation ||
            address.content.provider !== context.provider
        )
            throw new Error('Activity address changed.');
        const operation =
            request.operation === 'activity-apply'
                ? parseActivityOperation(request.activity?.operation)
                : undefined;
        if (operation && operation.deviceId !== this.started.activityDeviceId)
            throw new Error('Activity device identity changed.');
        const route = sourceRequestRoute(request);
        const controller = new AbortController();
        const cancel = () => controller.abort();
        this.signal.addEventListener('abort', cancel);
        const timer = setTimeout(cancel, 15000);
        try {
            this.check();
            const library = this.started.library!;
            const access =
                library.access &&
                (await accessFor(
                    library.access,
                    this.server.url,
                    library.instanceId,
                    controller.signal
                ));
            this.check();
            const response = await libraryFetch(
                this.server.url,
                route.path,
                library.instanceId,
                {
                    method: route.method,
                    signal: controller.signal,
                    credentials: 'omit',
                    cache: 'no-store',
                    redirect: 'error',
                    headers: {
                        ...(access
                            ? {
                                  Authorization: 'Bearer ' + access.accessToken,
                                  'x-iptvnator-device-key': access.deviceKey,
                              }
                            : this.started.library!.token
                              ? {
                                    Authorization:
                                        'Bearer ' + this.started.library!.token,
                                }
                              : {}),
                        'Content-Type': 'application/json',
                        'x-iptvnator-instance-id':
                            this.started.library!.instanceId,
                    },
                    body: JSON.stringify({
                        address,
                        ...(operation ? { operation } : {}),
                    }),
                }
            );
            const body: unknown = await response.json();
            this.check();
            if (!sameActivitySource(this.current(), source))
                throw new Error('Activity source changed.');
            if (response.ok) {
                if (operation) {
                    const result = body as ActivityApplyResult;
                    if (
                        !result ||
                        !['applied', 'conflict'].includes(result.status)
                    )
                        throw new Error('Invalid activity receipt.');
                    validateActivityState(result.state);
                } else validateActivityState(body as ActivityState);
            }
            return { status: response.status, body };
        } finally {
            clearTimeout(timer);
            this.signal.removeEventListener('abort', cancel);
        }
    }
}
