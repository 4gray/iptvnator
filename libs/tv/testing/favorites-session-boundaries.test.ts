import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    createProvider,
    resolveFavoriteMedia,
    ProviderTransport,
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
const address = {
    instanceId: 'synthetic-instance',
    scope: 'shared' as const,
    sourceId: 'synthetic-library',
    sourceIncarnation: 'first',
    content: { provider: 'stalker' as const, kind: 'live' as const, id: '42' },
};
const signal = new AbortController().signal;

for (const malformed of [false, true])
    test(`incomplete bulk replies retain observed Stalker command collisions (malformed ${malformed})`, async () => {
        const transport = new ProviderTransport('https://backend.example');
        let links = 0;
        const row = { id: '42', cmd: 'https://media.example/first' };
        transport.request = async (_source, _route, params) => {
            if (params.action === 'create_link') {
                links++;
                return { js: { cmd: params.cmd } };
            }
            if (params.action === 'get_all_channels')
                return {
                    js: {
                        total_items: 3,
                        data: [
                            row,
                            { ...row, cmd: 'https://media.example/second' },
                            ...(malformed ? [null] : []),
                        ],
                    },
                };
            return { js: { total_items: 1, data: [row] } };
        };
        const item = resolveFavoriteMedia(source, address, {
            title: 'Synthetic saved channel',
        })!;
        const provider = createProvider(
            source,
            transport,
            async () => undefined
        );
        try {
            await assert.rejects(provider.resolve(item, signal), /ambiguous/);
            assert.equal(links, 0);
        } finally {
            provider.dispose();
        }
    });

for (const command of [undefined, '', '  '])
    test(`an empty Stalker command does not conflict with a complete fallback (${String(command)})`, async () => {
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async (_source, _route, params) => {
            if (params.action === 'create_link')
                return { js: { cmd: 'https://media.example/fallback' } };
            if (params.action === 'get_all_channels') return { js: [] };
            if (params.genre === '*' && !params.search)
                return {
                    js: {
                        total_items: 2,
                        max_page_items: 1,
                        data:
                            params.p === 1 ? [{ id: '42', cmd: command }] : [],
                    },
                };
            return {
                js: {
                    total_items: 1,
                    data: [{ id: '42', cmd: 'https://media.example/fallback' }],
                },
            };
        };
        const item = resolveFavoriteMedia(source, address, {
            title: 'Synthetic saved channel',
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
                'https://media.example/fallback'
            );
        } finally {
            provider.dispose();
        }
    });

for (const fallback of ['genre', 'title'])
    test(`Stalker retains conflicting nonempty commands across an incomplete scan and ${fallback} fallback`, async () => {
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async (_source, _route, params) => {
            if (params.action === 'get_all_channels') return { js: [] };
            if (params.genre === '*' && !params.search)
                return {
                    js: {
                        total_items: 2,
                        max_page_items: 1,
                        data:
                            params.p === 1
                                ? [
                                      {
                                          id: '42',
                                          cmd: 'https://media.example/original',
                                      },
                                  ]
                                : [],
                    },
                };
            return {
                js: {
                    total_items: 1,
                    data:
                        fallback === 'genre' || params.search
                            ? [
                                  {
                                      id: '42',
                                      cmd: 'https://media.example/fallback',
                                  },
                              ]
                            : [],
                },
            };
        };
        const item = resolveFavoriteMedia(source, address, {
            title: 'Synthetic saved channel',
        });
        assert(item);
        const provider = createProvider(
            { ...source },
            transport,
            async () => undefined
        );
        try {
            await assert.rejects(provider.resolve(item, signal), /ambiguous/);
        } finally {
            provider.dispose();
        }
    });

for (const fallback of ['genre', 'title'])
    test(`a Stalker ${fallback} fallback cannot contradict an alias seen in an incomplete global scan`, async () => {
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async (_source, _route, params) => {
            if (params.action === 'get_all_channels') return { js: [] };
            if (params.genre === '*' && !params.search)
                return {
                    js: {
                        total_items: 2,
                        max_page_items: 1,
                        data:
                            params.p === 1
                                ? [
                                      {
                                          id: '99',
                                          stream_id: '42',
                                          cmd: 'https://media.example/original',
                                      },
                                  ]
                                : [],
                    },
                };
            if (fallback === 'genre' || params.search)
                return {
                    js: {
                        total_items: 1,
                        data: [
                            {
                                id: '42',
                                stream_id: '77',
                                cmd: 'https://media.example/other',
                            },
                        ],
                    },
                };
            return { js: { total_items: 0, data: [] } };
        };
        const item = resolveFavoriteMedia(source, address, {
            title: 'Synthetic saved channel',
        });
        assert(item);
        const provider = createProvider(
            { ...source },
            transport,
            async () => undefined
        );
        try {
            await assert.rejects(provider.resolve(item, signal), /ambiguous/);
        } finally {
            provider.dispose();
        }
    });

for (const sameToken of [false, true])
    test(`a successful Stalker link from a retired session is discarded after a concurrent repair (same token ${sameToken})`, async () => {
        let started!: () => void;
        let release!: () => void;
        const opening = new Promise<void>((resolve) => {
            started = resolve;
        });
        const blocked = new Promise<void>((resolve) => {
            release = resolve;
        });
        let handshakes = 0;
        const commands: string[] = [];
        const transport = new ProviderTransport('https://backend.example');
        transport.request = async (_source, _route, params) => {
            if (params.action === 'get_all_channels') return { js: [] };
            if (params.action === 'get_genres')
                return handshakes ? { js: [] } : 'Authorization failed.';
            if (params.action === 'handshake') {
                handshakes++;
                return {
                    js: {
                        token: sameToken
                            ? 'synthetic-token'
                            : 'synthetic-renewed',
                        random: 'synthetic',
                    },
                };
            }
            if (params.action === 'get_profile')
                return { js: { id: 1, status: 0 } };
            if (params.action === 'get_events') return { js: [] };
            if (params.action === 'get_ordered_list')
                return {
                    js: {
                        total_items: 1,
                        data: [
                            {
                                id: '42',
                                cmd: handshakes ? '/ch/current' : '/ch/retired',
                                use_http_tmp_link: 1,
                            },
                        ],
                    },
                };
            if (params.action === 'create_link') {
                commands.push(String(params.cmd));
                if (!handshakes) {
                    started();
                    await blocked;
                    return { js: { cmd: 'https://media.example/retired' } };
                }
                assert.equal(params.cmd, '/ch/current');
                return { js: { cmd: 'https://media.example/current' } };
            }
            throw new Error('Unexpected synthetic request');
        };
        const item = resolveFavoriteMedia(source, address);
        assert(item);
        const provider = createProvider(
            { ...source },
            transport,
            async () => undefined
        );
        try {
            const playback = provider.resolve(item, signal);
            await opening;
            await provider.catalog('live', '', 0, '', signal);
            release();
            assert.equal((await playback).url, 'https://media.example/current');
            assert.deepEqual(commands, ['/ch/retired', '/ch/current']);
            assert.equal(handshakes, 1);
        } finally {
            release();
            provider.dispose();
        }
    });
