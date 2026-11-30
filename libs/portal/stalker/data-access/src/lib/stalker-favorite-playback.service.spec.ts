import { TestBed } from '@angular/core/testing';
import { DataService, ParentalLockService } from '@iptvnator/services';
import { PlaylistMeta, StalkerPortalItem } from '@iptvnator/shared/interfaces';
import { StalkerSessionService } from './stalker-session.service';
import { StalkerPortalRepairService } from './stalker-portal-repair.service';
import { StalkerFavoritePlaybackResolver } from './stalker-favorite-playback.service';
import { buildStalkerSelectedVodItem } from './stalker-vod.utils';

const playlist = {
    _id: 'synthetic-source',
    portalUrl: 'http://synthetic.invalid/load.php',
    macAddress: '00:11:22:33:44:55',
    isFullStalkerPortal: false,
} as PlaylistMeta;
describe('receiving-device Stalker favorite playback', () => {
    let send: jest.Mock;
    let locked: jest.Mock;
    let resolver: StalkerFavoritePlaybackResolver;
    beforeEach(() => {
        send = jest.fn();
        locked = jest.fn(() => false);
        TestBed.configureTestingModule({
            providers: [
                StalkerFavoritePlaybackResolver,
                { provide: DataService, useValue: { sendIpcEvent: send } },
                {
                    provide: ParentalLockService,
                    useValue: { isStalkerCategoryLocked: locked },
                },
                {
                    provide: StalkerSessionService,
                    useValue: {
                        ensureToken: jest.fn(async () => ({ token: '' })),
                    },
                },
                {
                    provide: StalkerPortalRepairService,
                    useValue: {
                        applyOverride: (value: unknown) => value,
                        shouldAttemptRepair: () => false,
                    },
                },
            ],
        });
        resolver = TestBed.inject(StalkerFavoritePlaybackResolver);
    });
    it.each([
        { radio: 'true', stream_type: 'live' },
        { stream_type: 'radio' },
        { favoriteContentType: 'radio' },
        { stream_type: 'live', cmd: 'ffrt4://radio/42/index.mp3' },
    ])(
        'accepts recognized radio markers in the generic ITV category (%j)',
        async (type) => {
            send.mockResolvedValue({
                js: {
                    data: [
                        {
                            id: '42',
                            category_id: 'itv',
                            cmd: 'synthetic-radio-command',
                            ...type,
                        },
                    ],
                    total_items: 1,
                },
            });
            expect(
                await resolver.resolve(playlist, {
                    id: '42',
                    favoriteContentType: 'radio',
                } as StalkerPortalItem)
            ).toMatchObject({
                favoriteContentType: 'radio',
                cmd: type.cmd ?? 'synthetic-radio-command',
            });
        }
    );
    it.each([true, false])(
        'finds an ITV-only radio favorite only with an explicit radio marker (%s)',
        async (radio) => {
            send.mockImplementation(async (_event, { params }) => {
                const rows =
                    params.type === 'itv'
                        ? [
                              {
                                  id: '42',
                                  radio,
                                  category_id: 'itv',
                                  tv_genre_id: '7',
                                  cmd: 'synthetic-radio-command',
                              },
                          ]
                        : [];
                return { js: { data: rows, total_items: rows.length } };
            });
            const resolution = resolver.resolve(playlist, {
                id: '42',
                favoriteContentType: 'radio',
            });
            if (radio) {
                await expect(resolution).resolves.toMatchObject({
                    id: '42',
                    favoriteContentType: 'radio',
                    favoritePlaybackType: 'itv',
                    cmd: 'synthetic-radio-command',
                });
                expect(locked).toHaveBeenCalledWith(playlist._id, 'itv', '7');
            } else {
                await expect(resolution).rejects.toThrow('nothing_to_play');
            }
        }
    );

    it.each([
        ['bulk', 'station'],
        ['ordered', 'station'],
        ['bulk', 'channel'],
        ['ordered', 'channel'],
        ['bulk', 'other'],
        ['ordered', 'other'],
    ] as const)(
        'resolves the %s ITV reply for the %s while keeping shared IDs distinct',
        async (layout, requested) => {
            const items = {
                station: {
                    id: '7',
                    category_id: 'radio',
                    cmd: 'https://media.example/station',
                },
                channel: {
                    id: '7',
                    stream_type: 'live',
                    cmd: 'https://media.example/channel',
                },
                other: { id: '42', cmd: 'https://media.example/other' },
            };
            const data = Object.values(items);
            send.mockImplementation(async (_event, { params }) => {
                const selected =
                    params.type === 'itv' &&
                    (layout === 'bulk'
                        ? params.action === 'get_all_channels'
                        : params.action === 'get_ordered_list' &&
                          Number(params.p) === 1);
                return {
                    js: selected
                        ? { data, total_items: data.length }
                        : { data: [], total_items: 0 },
                };
            });
            const expected = items[requested];
            const radio = requested === 'station';
            await expect(
                resolver.resolve(playlist, {
                    id: expected.id,
                    favoriteContentType: radio ? 'radio' : 'itv',
                })
            ).resolves.toMatchObject({
                favoritePlaybackType: radio ? 'itv' : undefined,
                cmd: expected.cmd,
            });
        }
    );

    it.each([
        { status: 501 },
        new Error(
            "Error invoking remote method 'STALKER_REQUEST': Error: HTTP Error 501: Not Implemented"
        ),
    ])('tries ITV after an unsupported radio request (%s)', async (failure) => {
        send.mockImplementation(async (_event, { params }) => {
            if (params.type === 'radio') throw failure;
            return {
                js: {
                    data: [
                        {
                            id: '42',
                            radio: true,
                            category_id: '7',
                            cmd: 'synthetic-radio-command',
                        },
                    ],
                    total_items: 1,
                },
            };
        });
        await expect(
            resolver.resolve(playlist, {
                id: '42',
                favoriteContentType: 'radio',
            })
        ).resolves.toMatchObject({
            id: '42',
            favoriteContentType: 'radio',
            favoritePlaybackType: 'itv',
            cmd: 'synthetic-radio-command',
        });
        expect(locked).toHaveBeenCalledWith(playlist._id, 'itv', '7');
    });

    it.each([401, 403, 503])(
        'does not try ITV after radio HTTP %d',
        async (status) => {
            const failure = new Error(
                `HTTP Error ${status}: Synthetic request refusal`
            );
            send.mockRejectedValue(failure);
            await expect(
                resolver.resolve(playlist, {
                    id: '42',
                    favoriteContentType: 'radio',
                })
            ).rejects.toBe(failure);
            expect(send).toHaveBeenCalledTimes(1);
        }
    );

    it('honors a locked ITV genre when a shared radio row provides category_id', async () => {
        const row = {
            id: '42',
            radio: true,
            category_id: '7',
            cmd: 'synthetic-radio-command',
        };
        send.mockImplementation(async (_event, { params }) => ({
            js: {
                data: params.type === 'itv' ? [row] : [],
                total_items: params.type === 'itv' ? 1 : 0,
            },
        }));
        locked.mockImplementation(
            (_playlistId, type, category) => type === 'itv' && category === '7'
        );
        const item = { id: '42', favoriteContentType: 'radio' as const };
        await expect(resolver.resolve(playlist, item)).rejects.toThrow(
            'nothing_to_play'
        );
        expect(locked).toHaveBeenCalledWith(playlist._id, 'itv', '7');
    });

    it.each([
        { radio: false },
        { radio: 0 },
        { stream_type: 'itv' },
        { favoriteContentType: 'itv' },
    ])(
        'rejects explicit television type information during radio favorite lookup (%j)',
        async (shape) => {
            send.mockResolvedValue({
                js: {
                    total_items: 1,
                    data: [
                        {
                            id: '42',
                            cmd: 'synthetic-provider-command',
                            ...shape,
                        },
                    ],
                },
            });
            await expect(
                resolver.resolve(playlist, {
                    id: '42',
                    favoriteContentType: 'radio',
                } as StalkerPortalItem)
            ).rejects.toThrow('nothing_to_play');
        }
    );
    it.each([
        { favoriteContentType: 'vod' },
        { favoriteContentType: 'itv' },
        { favoriteContentType: 'radio' },
        { favoriteContentType: 'series' },
        { favoriteContentType: 'vod', series: [1, 2] },
        { favoriteContentType: 'vod', is_series: true },
    ] as Partial<StalkerPortalItem>[])(
        'resolves exact provider identity and keeps local command/flags for %j',
        async (shape) => {
            const snapshot = {
                id: '42',
                title: 'Synthetic remote favorite',
                ...shape,
            } as StalkerPortalItem;
            const row = {
                id: '42',
                name: 'Synthetic current provider title',
                cmd: 'synthetic-provider-command',
                use_http_tmp_link: '1',
                category_id: '17',
                ...shape,
            };
            send.mockResolvedValue({
                js: {
                    data: [{ ...row, id: '43' }, row],
                    total_items: 2,
                    max_page_items: 2,
                },
            });
            expect(await resolver.resolve(playlist, snapshot)).toMatchObject({
                id: '42',
                cmd: row.cmd,
                use_http_tmp_link: '1',
            });
            expect(snapshot.cmd).toBeUndefined();
        }
    );
    it('resolves presentation for a commandless regular series without making it playable', async () => {
        const item = {
            id: '42',
            title: 'Synthetic received series',
            favoriteContentType: 'series' as const,
        };
        send.mockResolvedValue({
            js: {
                data: [
                    {
                        id: '42',
                        name: 'Synthetic provider series',
                        cover: 'https://artwork.example/series.jpg',
                    },
                ],
                total_items: 1,
                max_page_items: 1,
            },
        });
        expect(await resolver.metadata(playlist, item)).toMatchObject({
            id: '42',
            cover: 'https://artwork.example/series.jpg',
        });
        await expect(resolver.resolve(playlist, item)).rejects.toThrow(
            'nothing_to_play'
        );
    });
    it.each(['itv', 'radio', 'vod', 'series'] as const)(
        'resolves the persisted stream alias for %s while retaining a legacy ID',
        async (kind) => {
            const row = {
                id: '42',
                stream_id: '84',
                cmd: 'synthetic-provider-command',
                category_id: '17',
            };
            send.mockResolvedValue({
                js: { data: [row], total_items: 1, max_page_items: 1 },
            });
            for (const id of ['84', '42']) {
                expect(
                    await resolver.resolve(playlist, {
                        id,
                        favoriteContentType: kind,
                        title: 'Synthetic alias favorite',
                    })
                ).toMatchObject({ id, cmd: row.cmd });
            }
        }
    );
    it.each([
        { id: '84', stream_id: '99' },
        { id: '42', stream_id: '84' },
    ])(
        'refuses ambiguous alias commands across search pages (%j)',
        async (second) => {
            send.mockImplementation(async (_event, { params }) => ({
                js: {
                    data: [
                        Number(params.p) === 1
                            ? {
                                  id: '42',
                                  stream_id: '84',
                                  cmd: 'synthetic-first-command',
                              }
                            : {
                                  ...second,
                                  cmd: 'synthetic-second-command',
                              },
                    ],
                    total_items: 2,
                    max_page_items: 1,
                },
            }));
            await expect(
                resolver.resolve(playlist, {
                    id: '84',
                    favoriteContentType: 'vod',
                    title: 'Synthetic ambiguous favorite',
                })
            ).rejects.toThrow('nothing_to_play');
        }
    );
    it('does not accept a title-filtered legacy alias before checking the canonical stream identity', async () => {
        const legacy = {
            id: '84',
            stream_id: '99',
            cmd: 'synthetic-legacy-command',
        };
        send.mockImplementation(async (_event, { params }) => ({
            js: {
                data: params.search
                    ? [legacy]
                    : [
                          {
                              id: '42',
                              stream_id: '84',
                              cmd: 'synthetic-canonical-command',
                          },
                          legacy,
                      ],
                total_items: params.search ? 1 : 2,
                max_page_items: 2,
            },
        }));
        await expect(
            resolver.resolve(playlist, {
                id: '84',
                favoriteContentType: 'vod',
                title: 'Synthetic older title',
            })
        ).rejects.toThrow('nothing_to_play');
    });
    it('rejects a partial bulk result and an ordered scan missing the advertised last row', async () => {
        const row = { id: '42', stream_id: '84', cmd: 'synthetic-command' };
        send.mockImplementation(async (_event, { params }) => ({
            js: {
                data: Number(params.p) === 2 ? [] : [row],
                total_items: 2,
                max_page_items: 1,
            },
        }));
        await expect(
            resolver.resolve(playlist, { id: '42', favoriteContentType: 'itv' })
        ).rejects.toThrow('nothing_to_play');
        expect(send).toHaveBeenCalledTimes(21);
    });
    it.each(['bulk', 'ordered'])(
        'retains command collisions observed in an incomplete %s reply',
        async (stage) => {
            const row = {
                id: '42',
                stream_id: '84',
                cmd: 'https://media.example/first',
            };
            send.mockImplementation(async (_event, { params }) => {
                if (params.action === 'get_all_channels' && stage !== 'bulk')
                    return { js: [] };
                if (params.action === 'get_all_channels' || params.search)
                    return {
                        js: {
                            total_items: 3,
                            max_page_items: 3,
                            data: [
                                row,
                                { ...row, cmd: 'https://media.example/second' },
                            ],
                        },
                    };
                return { js: { total_items: 1, data: [row] } };
            });
            await expect(
                resolver.resolve(playlist, {
                    id: '42',
                    favoriteContentType: 'itv',
                    title: 'Synthetic saved channel',
                })
            ).rejects.toThrow('nothing_to_play');
        }
    );
    it('does not play a canonical row observed only in an incomplete bulk reply', async () => {
        send.mockImplementation(async (_event, { params }) => ({
            js:
                params.action === 'get_all_channels'
                    ? {
                          total_items: 2,
                          data: [
                              { id: '42', cmd: 'https://media.example/only' },
                          ],
                      }
                    : { total_items: 0, data: [] },
        }));
        await expect(
            resolver.resolve(playlist, {
                id: '42',
                favoriteContentType: 'itv',
            })
        ).rejects.toThrow('nothing_to_play');
    });
    it.each([
        [true, false],
        [false, false],
        [true, true],
        [false, true],
    ])(
        'validates exact matches after a short page while incomplete aliases stay unavailable (exact %s, repeated gap %s)',
        async (exact, gap) => {
            const row = {
                id: exact ? '42' : '1042',
                stream_id: '42',
                cmd: 'synthetic-command',
            };
            send.mockImplementation(async (_event, { params }) => ({
                js: {
                    total_items: gap ? 5 : 3,
                    max_page_items: 2,
                    data:
                        gap && Number(params.p) < 3
                            ? [{ id: '98' }, { id: '99' }]
                            : Number(params.p) === 1
                              ? [{ id: '99' }]
                              : [row],
                },
            }));
            const playback = resolver.resolve(playlist, {
                id: '42',
                favoriteContentType: 'vod',
            });
            if (exact)
                await expect(playback).resolves.toMatchObject({
                    id: '42',
                    cmd: row.cmd,
                });
            else await expect(playback).rejects.toThrow('nothing_to_play');
            expect(send).toHaveBeenCalledTimes(gap ? 3 : 2);
        }
    );
    it.each([true, false])(
        'checks the next page after a duplicate in the initial reply (exact ID %s)',
        async (exact) => {
            const row = {
                id: exact ? '42' : '1042',
                stream_id: '42',
                cmd: 'synthetic-command',
            };
            send.mockImplementation(async (_event, { params }) => ({
                js: {
                    total_items: 3,
                    max_page_items: 2,
                    data:
                        Number(params.p) === 1
                            ? [{ id: '98' }, { id: '98' }]
                            : Number(params.p) === 2
                              ? [row]
                              : [],
                },
            }));
            const playback = resolver.resolve(playlist, {
                id: '42',
                favoriteContentType: 'vod',
            });
            if (exact)
                await expect(playback).resolves.toMatchObject({
                    id: '42',
                    cmd: row.cmd,
                });
            else await expect(playback).rejects.toThrow('nothing_to_play');
        }
    );
    it('checks for command conflicts after an ITV row repeats with an omitted type', async () => {
        const target = { id: '42', cmd: 'https://media.example/first' };
        const pages: number[] = [];
        send.mockImplementation(async (_event, { params }) => {
            if (params.action === 'get_all_channels') return { js: [] };
            const page = Number(params.p);
            pages.push(page);
            return {
                js: {
                    total_items: 3,
                    max_page_items: 3,
                    data:
                        page === 1
                            ? [
                                  { id: '1', stream_type: 'live' },
                                  { id: '1' },
                                  target,
                              ]
                            : [
                                  {
                                      ...target,
                                      cmd: 'https://media.example/other',
                                  },
                              ],
                },
            };
        });
        await expect(
            resolver.resolve(playlist, { id: '42', favoriteContentType: 'itv' })
        ).rejects.toThrow('nothing_to_play');
        expect(pages).toEqual([1, 2]);
    });
    it.each([true, false])(
        'checks after a short page before accepting an alias when the total is absent (valid end %s)',
        async (valid) => {
            const row = { id: '42', stream_id: '84', cmd: 'synthetic-command' };
            send.mockImplementation(async (_event, { params }) => ({
                js: {
                    data: Number(params.p) === 1 ? [row] : valid ? [] : [null],
                    max_page_items: 2,
                },
            }));
            const playback = resolver.resolve(playlist, {
                id: '42',
                favoriteContentType: 'vod',
            });
            if (valid)
                await expect(playback).resolves.toMatchObject({
                    id: '42',
                    cmd: row.cmd,
                });
            else await expect(playback).rejects.toThrow('nothing_to_play');
            expect(send).toHaveBeenCalledTimes(valid ? 2 : 20);
        }
    );
    it('keeps a legacy-only alias unavailable when the unfiltered lookup reaches its page bound', async () => {
        const legacy = {
            id: '84',
            stream_id: '99',
            cmd: 'synthetic-legacy-command',
        };
        send.mockImplementation(async (_event, { params }) => ({
            js: {
                data: [
                    params.search || Number(params.p) === 1
                        ? legacy
                        : { id: String(1000 + Number(params.p)) },
                ],
                total_items: params.search ? 1 : 10000,
                max_page_items: 1,
            },
        }));
        await expect(
            resolver.resolve(playlist, {
                id: '84',
                favoriteContentType: 'vod',
                title: 'Synthetic older title',
            })
        ).rejects.toThrow('nothing_to_play');
        expect(
            send.mock.calls.filter(([, request]) => !request.params.search)
        ).toHaveLength(20);
    });
    it('keeps an ordinary canonical favorite on its first matching page', async () => {
        send.mockResolvedValue({
            js: {
                data: [{ id: '42', cmd: 'synthetic-canonical-command' }],
                total_items: 10000,
                max_page_items: 1,
            },
        });
        expect(
            await resolver.resolve(playlist, {
                id: '42',
                favoriteContentType: 'vod',
                title: 'Synthetic canonical favorite',
            })
        ).toMatchObject({ id: '42', cmd: 'synthetic-canonical-command' });
        expect(send).toHaveBeenCalledTimes(1);
    });
    it('does not treat repeated pages as complete coverage for a legacy reference', async () => {
        send.mockResolvedValue({
            js: {
                data: [{ id: '42', stream_id: '84', cmd: 'synthetic-command' }],
                total_items: 2,
                max_page_items: 1,
            },
        });
        await expect(
            resolver.resolve(playlist, {
                id: '42',
                favoriteContentType: 'vod',
                title: 'Synthetic legacy favorite',
            })
        ).rejects.toThrow('nothing_to_play');
    });
    it('uses the normalized movie title to find an exact ID beyond the unfiltered page bound', async () => {
        const selected = buildStalkerSelectedVodItem({
            id: '42',
            title: 'Synthetic remote movie',
        });
        send.mockImplementation(async (_event, { params }) => ({
            js: {
                data:
                    params.search === 'Synthetic remote movie'
                        ? [{ id: '42', cmd: 'synthetic-provider-command' }]
                        : [{ id: '43', cmd: 'synthetic-other-command' }],
                total_items: params.search ? 1 : 10000,
                max_page_items: 1,
            },
        }));
        expect(
            await resolver.resolve(playlist, {
                ...selected,
                favoriteContentType: 'vod',
            })
        ).toMatchObject({ id: '42', cmd: 'synthetic-provider-command' });
        expect(send).toHaveBeenCalledTimes(1);
        expect(send.mock.calls[0][1].params.search).toBe(
            'Synthetic remote movie'
        );
    });
    it('falls back to exact-ID paging when bulk live lookup is unsupported', async () => {
        send.mockRejectedValueOnce(
            new Error('Unsupported bulk lookup')
        ).mockResolvedValue({
            js: {
                data: [{ id: '42', cmd: 'synthetic-live-command' }],
                total_items: 1,
                max_page_items: 1,
            },
        });
        expect(
            await resolver.resolve(playlist, {
                id: '42',
                favoriteContentType: 'itv',
            })
        ).toMatchObject({ cmd: 'synthetic-live-command' });
    });
    it('does not infer an identity from a matching title or substitute a different series origin', async () => {
        send.mockResolvedValue({
            js: {
                data: [
                    {
                        id: '43',
                        title: 'Synthetic remote favorite',
                        cmd: 'wrong',
                    },
                    { id: '42', is_series: true, cmd: 'wrong-origin' },
                ],
                total_items: 2,
                max_page_items: 2,
            },
        });
        await expect(
            resolver.resolve(playlist, {
                id: '42',
                favoriteContentType: 'vod',
                title: 'Synthetic remote favorite',
            })
        ).rejects.toThrow('nothing_to_play');
    });
    it.each(['42', '84'])(
        'rechecks parental locks for resolved provider identity %s',
        async (id) => {
            locked.mockReturnValue(true);
            send.mockResolvedValue({
                js: {
                    data: [
                        {
                            id: '42',
                            stream_id: '84',
                            category_id: '17',
                            cmd: 'synthetic-provider-command',
                        },
                    ],
                    total_items: 1,
                    max_page_items: 1,
                },
            });
            await expect(
                resolver.resolve(playlist, { id, favoriteContentType: 'vod' })
            ).rejects.toThrow('nothing_to_play');
            expect(locked).toHaveBeenCalledWith(
                'synthetic-source',
                'vod',
                '17'
            );
        }
    );
});
