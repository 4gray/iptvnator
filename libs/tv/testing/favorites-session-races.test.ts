import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    StalkerSession,
    ProviderTransport,
    createProvider,
    resolveFavoriteMedia,
} from '@iptvnator/tv/data-access';
import type { Source } from '@iptvnator/tv/util';

const source: Source = {
    id: 'synthetic-source',
    name: 'Synthetic portal',
    provider: 'stalker',
    url: 'https://portal.example',
    macAddress: '00:00:00:00:00:01',
    token: 'synthetic-token',
    full: false,
};
const signal = new AbortController().signal;

for (const fails of [false, true])
    for (const beginDuringRepair of [false, true])
        test(`a concurrent Stalker repair consumes the playback budget (failure ${fails}, already running ${beginDuringRepair})`, async () => {
            let handshakes = 0;
            let unblock!: () => void;
            let startRepair!: () => void;
            let finishRepair!: () => void;
            let first = true;
            const paused = new Promise<void>((resolve) => {
                unblock = resolve;
            });
            const started = new Promise<void>((resolve) => {
                startRepair = resolve;
            });
            const repairReply = new Promise<void>((resolve) => {
                finishRepair = resolve;
            });
            const transport = new ProviderTransport('https://backend.example');
            transport.request = async (_source, _route, params) => {
                if (params.action === 'handshake') {
                    handshakes++;
                    startRepair();
                    await repairReply;
                    if (fails)
                        throw new Error('Synthetic authentication failure');
                    return {
                        js: { token: 'synthetic-token', random: 'synthetic' },
                    };
                }
                if (params.action === 'get_profile')
                    return { js: { id: 1, status: 0 } };
                if (params.action === 'slow' && first) {
                    first = false;
                    await paused;
                    return 'Authorization failed.';
                }
                if (params.action === 'background' && !handshakes)
                    return 'Authorization failed.';
                return { js: { data: [] } };
            };
            const session = new StalkerSession(
                { ...source },
                transport,
                async () => undefined
            );
            try {
                const repair = () => {
                    const background = session.request(
                        { action: 'background' },
                        signal
                    );
                    return fails
                        ? assert.rejects(background, /could not repair/)
                        : background;
                };
                const active = beginDuringRepair ? repair() : undefined;
                if (active) await started;
                const playback = session
                    .playbackRequests()
                    .request({ action: 'slow' }, signal);
                const background = active ?? repair();
                finishRepair();
                await background;
                unblock();
                if (fails) await assert.rejects(playback, /rejected/);
                else assert.deepEqual(await playback, { js: { data: [] } });
                assert.equal(handshakes, 1);
            } finally {
                finishRepair();
                unblock();
                session.dispose();
            }
        });

test('a complete Stalker response with an understated page size still opens an exact favorite', async () => {
    const transport = new ProviderTransport('https://backend.example');
    transport.request = async (_source, _route, params) =>
        params.action === 'get_all_channels'
            ? { js: [] }
            : {
                  js: {
                      total_items: 3,
                      max_page_items: 2,
                      data: [
                          {
                              id: '42',
                              cmd: 'https://media.example/exact',
                              use_http_tmp_link: 0,
                          },
                          { id: '43' },
                          { id: '44' },
                      ],
                  },
              };
    const item = resolveFavoriteMedia(source, {
        instanceId: 'synthetic-server',
        scope: 'shared',
        sourceId: 'synthetic-library-source',
        sourceIncarnation: 'generation',
        content: { provider: 'stalker', kind: 'live', id: '42' },
    });
    assert(item);
    const provider = createProvider(
        { ...source },
        transport,
        async () => undefined
    );
    try {
        assert.equal(
            (await provider.resolve(item, signal)).url,
            'https://media.example/exact'
        );
    } finally {
        provider.dispose();
    }
});
