import {
    createProvider,
    ProviderTransport,
    ResidentLists,
} from '@iptvnator/tv/data-access';
import type { Source } from '@iptvnator/tv/util';
import { MemoryStore, NOW } from './catalog-fixtures';

export const source: Source = {
    id: 'xtream',
    provider: 'xtream',
    name: 'Test',
    url: 'https://provider.invalid',
    username: 'user',
    password: 'password',
};
// 150 synthetic movies in two categories, added one day apart, titles out of order.
export const rows = Array.from({ length: 150 }, (_, i) => ({
    stream_id: i + 1,
    name: `Movie ${String((i * 37) % 150).padStart(3, '0')}`,
    category_id: i % 2 ? '2' : '1',
    added: String(1700000000 + i * 86400),
}));
export const categories = [
    { category_id: '1', category_name: 'One' },
    { category_id: '2', category_name: 'Two' },
];

export function provider(
    initialCategories = categories,
    sourceRows = rows,
    onRead = () => undefined
) {
    const actions: string[] = [];
    const reads = { title: 0, artwork: 0 };
    let currentCategories = initialCategories;
    const movies = sourceRows.map((row) => ({
        ...row,
        get name() {
            reads.title++;
            onRead();
            return row.name;
        },
        get stream_icon() {
            reads.artwork++;
            return undefined;
        },
    }));
    // A list read from the TV is used as stored, so the counters see every
    // read a page makes; a downloaded list is copied once to fit on the TV.
    const store = new MemoryStore();
    store.save('vod', { rows: movies, savedAt: NOW }, source);
    class Transport extends ProviderTransport {
        async request(
            _source: Source,
            _route: 'xtream' | 'stalker' | 'parse',
            params: Record<string, string | number>
        ) {
            actions.push(String(params.action));
            if (params.action === 'get_vod_streams') return movies;
            if (params.action === 'get_vod_categories')
                return currentCategories;
            return [];
        }
    }
    return {
        client: createProvider(
            source,
            new Transport('https://backend.invalid'),
            async () => undefined,
            { store, resident: new ResidentLists(), now: () => NOW }
        ),
        actions,
        reads,
        store,
        setCategories(next: typeof categories) {
            currentCategories = next;
        },
    };
}
