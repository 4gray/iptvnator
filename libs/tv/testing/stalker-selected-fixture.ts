import { createProvider, ProviderTransport } from '@iptvnator/tv/data-access';
import type { CategoryProjection } from '@iptvnator/tv/util';
export const selection = (
    fence: string,
    ...ids: string[]
): CategoryProjection => ({
    etag: '"' + fence + '"',
    fence,
    scope: 'shared',
    restricted: true,
    allows: (id) => ids.includes(id),
});
export type Params = Record<string, string | number>;
type Rows = Record<string, unknown>[];
export const signal = new AbortController().signal;
export const categories = [
    { id: 'FR', title: 'French' },
    { id: 'EN', title: 'English' },
    { id: 'RU', title: 'Excluded' },
];
export const fixture = (
    groups: Record<string, Rows>,
    opts?: {
        metadata?: unknown;
        override?: (params: Params, reply: unknown) => unknown;
    }
) => {
    const calls: Params[] = [];
    class Transport extends ProviderTransport {
        async request(_source: unknown, _route: unknown, p: Params) {
            calls.push(p);
            if (p.action === 'get_categories' || p.action === 'get_genres')
                return { js: (await opts?.metadata) ?? categories };
            const data = groups[String(p.category)] ?? [];
            const size = 17,
                offset = (Number(p.p) - 1) * size;
            const result = {
                js: {
                    data: data.slice(offset, offset + size),
                    total_items: data.length,
                    max_page_items: size,
                },
            };
            return opts?.override ? opts.override(p, result) : result;
        }
    }
    const client = createProvider(
        {
            id: 'stalker',
            name: 'Synthetic',
            provider: 'stalker',
            url: 'https://provider.invalid',
            endpoint: 'https://provider.invalid',
            full: false,
        },
        new Transport('https://backend.invalid'),
        async () => undefined
    );
    return { client, calls };
};
export const row = (
    id: string,
    category: string,
    title = 'Wanted',
    added = 1700000000
) => ({ id, category_id: category, name: title, added });
