import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    createProvider,
    ProviderRequestError,
    ProviderTransport,
} from '@iptvnator/tv/data-access';
import { Media, Source } from '@iptvnator/tv/util';

const source: Source = {
    id: 'epg-source',
    provider: 'stalker',
    name: 'Guide fixture',
    url: 'https://portal.invalid/server/load.php',
    endpoint: 'https://portal.invalid/server/load.php',
    macAddress: '00:1A:79:00:00:01',
    full: false,
};
const channel = (id: string): Media => ({
    id: `epg-source:live:${id}`,
    sourceId: source.id,
    providerId: id,
    kind: 'live',
    title: `Channel ${id}`,
    raw: {},
});
const programme = (name: string) => ({
    name,
    descr: 'Description',
    start_timestamp: String(Date.now() / 1000 - 60),
    stop_timestamp: String(Date.now() / 1000 + 60),
});
const signal = () => new AbortController().signal;

for (const trigger of [
    'get_epg_info',
    'get_short_epg',
    'bulk-refused',
    'short-refused',
    'both-refused',
]) {
    test(`EPG rechecks a legacy favorite alias after ${trigger} repairs the session`, async () => {
        const favorite = {
            ...channel('42'),
            raw: {
                sharedReference: {
                    provider: 'stalker',
                    kind: 'live',
                    id: '42',
                },
            },
        };
        const shortIds: unknown[] = [];
        const currentProgramme = programme('Current channel');
        const upcoming = {
            ...currentProgramme,
            start_timestamp: String(Date.now() / 1000 + 60),
            stop_timestamp: String(Date.now() / 1000 + 120),
        };
        const bulkRefused =
            trigger === 'bulk-refused' || trigger === 'both-refused';
        let handshakes = 0;
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async (_source, _kind, params) => {
            const repaired = params.token === 'renewed';
            if (params.action === 'handshake') {
                handshakes++;
                return { js: { token: 'renewed', random: 'synthetic' } };
            }
            if (params.action === 'get_profile')
                return { js: { id: 1, status: 0 } };
            if (params.action === 'get_all_channels') return { js: [] };
            if (params.action === 'get_ordered_list')
                return {
                    js: {
                        total_items: 1,
                        data: [
                            {
                                id: repaired ? '80' : '70',
                                stream_id: '42',
                                cmd: 'https://media.example/live',
                            },
                        ],
                    },
                };
            if (params.action === 'get_short_epg') {
                shortIds.push(params.ch_id);
                if (trigger === 'both-refused' || trigger === 'short-refused')
                    throw new ProviderRequestError(403, true);
                if (bulkRefused) return { js: [currentProgramme] };
            }
            if (bulkRefused && params.action === 'get_epg_info')
                throw new ProviderRequestError(403, true);
            if (params.action === trigger && !repaired)
                return 'Authorization failed.';
            assert.equal(params.action, 'get_epg_info');
            return {
                js: {
                    data: repaired
                        ? {
                              70: [programme('Reassigned channel')],
                              80: [
                                  trigger === 'short-refused'
                                      ? upcoming
                                      : currentProgramme,
                              ],
                          }
                        : {},
                },
            };
        };
        const client = createProvider(
            { ...source, token: 'expired' },
            transport,
            async () => undefined
        );
        try {
            if (trigger === 'both-refused') {
                await assert.rejects(
                    client.epg(favorite, signal()),
                    /repaired playback session/
                );
                assert.deepEqual(shortIds, ['80']);
                assert.equal(handshakes, 1);
                return;
            }
            const programmes = await client.epg(favorite, signal());
            assert.deepEqual(
                programmes.map(({ title }) => title),
                ['Current channel']
            );
            assert.deepEqual(
                shortIds,
                trigger === 'short-refused'
                    ? ['70', '80']
                    : trigger === 'get_short_epg'
                      ? ['70']
                      : bulkRefused
                        ? ['80']
                        : []
            );
            assert.equal(handshakes, 1);
            if (trigger !== 'short-refused')
                assert.deepEqual(
                    await client.epg(favorite, signal()),
                    programmes
                );
        } finally {
            client.dispose();
        }
    });
}
