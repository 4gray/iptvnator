import {
    PROVIDER_GATEWAY_TOKEN_REJECTED,
    PROVIDER_REPLY_HEADER,
    XTREAM_CLIENT_USER_AGENT,
} from '@iptvnator/shared/interfaces/provider-gateway';
import { httpUrl, Source } from '@iptvnator/tv/util';
import {
    failureCode,
    PROVIDER_CLIENT_TIMEOUT_MS,
    providerClientTimeout,
    ProviderGateway,
    ProviderRequestError,
    ProviderRoute,
} from './gateway';
/** Provider routes of an IPTVnator backend: a home server or a device service. */
export class ProviderTransport implements ProviderGateway {
    private targets = new Map<string, string>();
    constructor(
        readonly backend: string,
        private readonly accessToken = ''
    ) {
        httpUrl(backend);
    }
    private async json(
        url: string,
        signal: AbortSignal,
        {
            timeoutMs = PROVIDER_CLIENT_TIMEOUT_MS.portal,
            ...init
        }: RequestInit & { timeoutMs?: number } = {}
    ): Promise<unknown> {
        const controller = new AbortController();
        const cancel = () => controller.abort();
        signal.addEventListener('abort', cancel);
        if (signal.aborted) cancel();
        const timer = setTimeout(cancel, timeoutMs);
        try {
            const response = await fetch(url, {
                ...init,
                signal: controller.signal,
                redirect: 'error',
                headers: {
                    ...(this.accessToken
                        ? { Authorization: `Bearer ${this.accessToken}` }
                        : {}),
                    ...init?.headers,
                },
            });
            if (!response.ok) {
                // These answers name their cause: a lost target, a newer
                // token or the gateway's size limit.
                const body = [401, 404, 413].includes(response.status)
                    ? await response.json().catch(() => null)
                    : null;
                throw new ProviderRequestError(
                    response.status,
                    false,
                    body?.message === 'Provider target not found',
                    body?.code === PROVIDER_GATEWAY_TOKEN_REJECTED.code,
                    failureCode(body?.code)
                );
            }
            const value = await response
                .json()
                .catch(async (error: unknown) => {
                    if (controller.signal.aborted) throw error;
                    // A reply that broke off rejects with a TypeError; one that
                    // arrived whole but is not JSON, with a SyntaxError.
                    if (error instanceof SyntaxError)
                        throw new ProviderRequestError(
                            502,
                            true,
                            false,
                            false,
                            'INVALID_REPLY'
                        );
                    const reply = response.headers?.get(PROVIDER_REPLY_HEADER);
                    // Retrying cannot shrink a list the TV service cut at its limit.
                    const cut =
                        !!reply &&
                        (await this.cutForSize(reply, controller.signal));
                    // A cancellation or the deadline during the question stays one.
                    if (controller.signal.aborted)
                        throw new DOMException('Aborted', 'AbortError');
                    if (cut)
                        throw new ProviderRequestError(
                            413,
                            false,
                            false,
                            false,
                            'PROVIDER_RESPONSE_TOO_LARGE'
                        );
                    throw new ProviderRequestError(
                        502,
                        true,
                        false,
                        false,
                        'INTERRUPTED'
                    );
                });
            if (
                value?.type === 'ERROR' ||
                value?.status >= 400 ||
                (value?.message && !('payload' in value))
            )
                throw new ProviderRequestError(
                    Number(value?.status) || 502,
                    true,
                    false,
                    false,
                    failureCode(value?.code)
                );
            return value;
        } finally {
            clearTimeout(timer);
            signal.removeEventListener('abort', cancel);
        }
    }
    /** Whether the TV service cut this reply at its size limit; unknown is no. */
    private async cutForSize(
        reply: string,
        signal: AbortSignal
    ): Promise<boolean> {
        const controller = new AbortController();
        const stop = () => controller.abort();
        signal.addEventListener('abort', stop);
        const timer = setTimeout(stop, 5000);
        try {
            const response = await fetch(
                `${this.backend.replace(/\/$/, '')}/replies/${encodeURIComponent(reply)}`,
                {
                    signal: controller.signal,
                    redirect: 'error',
                    headers: this.accessToken
                        ? { Authorization: `Bearer ${this.accessToken}` }
                        : {},
                }
            );
            const body = response.ok ? await response.json() : null;
            return body?.cutForSize === true;
        } catch {
            return false;
        } finally {
            clearTimeout(timer);
            signal.removeEventListener('abort', stop);
        }
    }
    private async target(url: string, signal: AbortSignal) {
        const cached = this.targets.get(url);
        if (cached) return cached;
        const promise = this.json(
            `${this.backend.replace(/\/$/, '')}/provider-targets`,
            signal,
            {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ url: httpUrl(url) }),
            }
        ).then((v) => (v as { targetId: string }).targetId);
        const id = await promise;
        this.targets.set(url, id);
        return id;
    }
    async request(
        source: Source,
        route: ProviderRoute,
        params: Record<string, string | number>,
        signal: AbortSignal,
        endpoint = source.endpoint ?? source.url,
        repaired = false
    ): Promise<unknown> {
        const targetId = await this.target(endpoint, signal);
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
        const query = new URLSearchParams();
        query.set('targetId', targetId);
        if (route === 'xtream')
            query.set(
                'userAgent',
                source.userAgent?.trim() || XTREAM_CLIENT_USER_AGENT
            );
        if (route === 'parse') {
            query.set('keepAlive', '1');
            if (source.userAgent) query.set('userAgent', source.userAgent);
        }
        Object.keys(params).forEach((k) => query.set(k, String(params[k])));
        let result: { payload?: unknown };
        try {
            result = (await this.json(
                `${this.backend.replace(/\/$/, '')}/${route}?${query}`,
                signal,
                { timeoutMs: providerClientTimeout(route, params) }
            )) as { payload?: unknown };
        } catch (error) {
            if (
                !repaired &&
                !signal.aborted &&
                error instanceof ProviderRequestError &&
                error.missingTarget
            ) {
                // Backend restart drops its in-memory target registry. Repair once;
                // never retry an upstream/provider 404 or loop on an incompatible API.
                this.targets.delete(endpoint);
                return this.request(
                    source,
                    route,
                    params,
                    signal,
                    endpoint,
                    true
                );
            }
            throw error;
        }
        return route === 'parse' ? result : result.payload;
    }
    clear() {
        this.targets.clear();
    }
}
