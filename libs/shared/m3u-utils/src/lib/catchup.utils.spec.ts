import { Channel, EpgProgram } from '@iptvnator/shared/interfaces';
import {
    getM3uArchiveDays,
    getM3uCatchupWindowEndSeconds,
    isM3uCatchupPlaybackSupported,
    resolveM3uCatchupUrl,
} from './catchup.utils';
import { createPlaylistObject } from './playlist.utils';

describe('catchup.utils', () => {
    const baseChannel: Channel = {
        id: 'channel-1',
        name: 'News One',
        url: 'https://streams.example.com/live/channel-1.m3u8',
        group: { title: 'News' },
        tvg: {
            id: 'news-1',
            name: 'News One',
            url: '',
            logo: '',
            rec: '3',
        },
        catchup: {
            type: 'shift',
            days: '3',
        },
        timeshift: '3',
        http: {
            referrer: '',
            'user-agent': '',
            origin: '',
        },
        radio: 'false',
        epgParams: '',
    };

    const archivedProgram: EpgProgram = {
        start: '2026-04-10T08:00:00.000Z',
        stop: '2026-04-10T09:00:00.000Z',
        channel: 'news-1',
        title: 'Morning News',
        desc: null,
        category: null,
        startTimestamp: 1_775_808_800,
        stopTimestamp: 1_775_812_400,
    };

    it('reports archive days from catchup metadata before legacy fields', () => {
        expect(
            getM3uArchiveDays({
                ...baseChannel,
                catchup: { type: 'shift', days: '5' },
                timeshift: '3',
                tvg: { ...baseChannel.tvg, rec: '2' },
            })
        ).toBe(5);
    });

    it('falls back to tvg-rec when catchup-days and timeshift are blank strings', () => {
        expect(
            getM3uArchiveDays({
                ...baseChannel,
                catchup: { type: '', days: '' },
                timeshift: '',
                tvg: { ...baseChannel.tvg, rec: '7' },
            })
        ).toBe(7);
    });

    it('skips a blank tvg-rec and uses a real timeshift value', () => {
        // `tvg-rec=""` is a common parser default; a nullish (`??`) chain would
        // stop on it and yield 0 (unbounded window). The non-blank helper skips
        // it and returns the real timeshift days.
        expect(
            getM3uArchiveDays({
                ...baseChannel,
                catchup: undefined,
                timeshift: '7',
                tvg: { ...baseChannel.tvg, rec: '' },
            })
        ).toBe(7);
    });

    it('supports legacy same-stream shift playback when catchup type is shift', () => {
        expect(isM3uCatchupPlaybackSupported(baseChannel)).toBe(true);
        expect(
            resolveM3uCatchupUrl(baseChannel, archivedProgram, 1_775_820_000)
        ).toBe(
            'https://streams.example.com/live/channel-1.m3u8?utc=1775808800&lutc=1775820000'
        );
    });

    it('supports tvg-rec-only legacy same-stream playback when the channel url is reusable', () => {
        const channel: Channel = {
            ...baseChannel,
            tvg: {
                ...baseChannel.tvg,
                rec: '7',
            },
            catchup: undefined,
            timeshift: undefined,
        };

        expect(isM3uCatchupPlaybackSupported(channel)).toBe(true);
        expect(
            resolveM3uCatchupUrl(channel, archivedProgram, 1_775_820_000)
        ).toBe(
            'https://streams.example.com/live/channel-1.m3u8?utc=1775808800&lutc=1775820000'
        );
    });

    it('rewrites utc and lutc query params on catchup-source urls', () => {
        const playbackUrl = resolveM3uCatchupUrl(
            {
                ...baseChannel,
                catchup: {
                    type: 'append',
                    days: '3',
                    source: 'https://archive.example.com/catchup.m3u8?utc=1&lutc=2&token=abc',
                },
            },
            archivedProgram,
            1_775_820_000
        );

        expect(playbackUrl).toBe(
            'https://archive.example.com/catchup.m3u8?utc=1775808800&lutc=1775820000&token=abc'
        );
    });

    it('returns null when the channel metadata declares an unsupported replay scheme', () => {
        expect(
            isM3uCatchupPlaybackSupported({
                ...baseChannel,
                catchup: {
                    type: 'append',
                    days: '3',
                    source: '',
                },
                timeshift: '3',
            })
        ).toBe(false);
        expect(
            resolveM3uCatchupUrl(
                {
                    ...baseChannel,
                    catchup: {
                        type: 'append',
                        days: '3',
                        source: '',
                    },
                    timeshift: '3',
                },
                archivedProgram
            )
        ).toBeNull();
    });

    it('returns null for tvg-rec-only channels when the stream url is not http', () => {
        expect(
            isM3uCatchupPlaybackSupported({
                ...baseChannel,
                url: 'udp://239.0.0.1:1234',
                tvg: {
                    ...baseChannel.tvg,
                    rec: '7',
                },
                catchup: undefined,
                timeshift: undefined,
            })
        ).toBe(false);
        expect(
            resolveM3uCatchupUrl(
                {
                    ...baseChannel,
                    url: 'udp://239.0.0.1:1234',
                    tvg: {
                        ...baseChannel.tvg,
                        rec: '7',
                    },
                    catchup: undefined,
                    timeshift: undefined,
                },
                archivedProgram
            )
        ).toBeNull();
    });

    it('returns null when archive days are missing', () => {
        expect(
            resolveM3uCatchupUrl(
                {
                    ...baseChannel,
                    tvg: { ...baseChannel.tvg, rec: '' },
                    timeshift: '',
                    catchup: {
                        type: 'shift',
                        days: '',
                    },
                },
                archivedProgram
            )
        ).toBeNull();
    });

    it('falls back to parsing the program start string when the unix timestamp is unavailable', () => {
        expect(
            resolveM3uCatchupUrl(
                baseChannel,
                {
                    ...archivedProgram,
                    start: '202604100800 +0000',
                    startTimestamp: null,
                },
                1_775_820_000
            )
        ).toBe(
            'https://streams.example.com/live/channel-1.m3u8?utc=1775808000&lutc=1775820000'
        );
    });

    it('applies negative sub-hour XMLTV offsets such as -0030', () => {
        // Regression: Number('-00') === -0, so a Math.sign()-based conversion
        // dropped the minutes' sign and treated -0030 as UTC.
        expect(
            resolveM3uCatchupUrl(
                baseChannel,
                {
                    ...archivedProgram,
                    start: '202604100800 -0030',
                    startTimestamp: null,
                },
                1_775_820_000
            )
        ).toBe(
            'https://streams.example.com/live/channel-1.m3u8?utc=1775809800&lutc=1775820000'
        );
    });

    it('applies positive offsets with minutes such as +0530', () => {
        expect(
            resolveM3uCatchupUrl(
                baseChannel,
                {
                    ...archivedProgram,
                    start: '202604100800 +0530',
                    startTimestamp: null,
                },
                1_775_820_000
            )
        ).toBe(
            'https://streams.example.com/live/channel-1.m3u8?utc=1775788200&lutc=1775820000'
        );
    });

    it('applies positive sub-hour XMLTV offsets such as +0030', () => {
        // Regression: Number('+00') === 0, so a Math.sign()-based conversion
        // dropped the minutes and treated +0030 as UTC.
        expect(
            resolveM3uCatchupUrl(
                baseChannel,
                {
                    ...archivedProgram,
                    start: '202604100800 +0030',
                    startTimestamp: null,
                },
                1_775_820_000
            )
        ).toBe(
            'https://streams.example.com/live/channel-1.m3u8?utc=1775806200&lutc=1775820000'
        );
    });

    it('treats a -0000 offset as UTC', () => {
        expect(
            resolveM3uCatchupUrl(
                baseChannel,
                {
                    ...archivedProgram,
                    start: '202604100800 -0000',
                    startTimestamp: null,
                },
                1_775_820_000
            )
        ).toBe(
            'https://streams.example.com/live/channel-1.m3u8?utc=1775808000&lutc=1775820000'
        );
    });

    it('preserves catchup metadata when storing parsed playlist items', () => {
        const playlist = createPlaylistObject('Catchup playlist', {
            header: {
                attrs: {
                    'x-tvg-url': 'https://example.com/guide.xml',
                },
                raw: '#EXTM3U x-tvg-url="https://example.com/guide.xml"',
            },
            items: [
                {
                    name: 'News One',
                    tvg: {
                        id: 'news-1',
                        name: 'News One',
                        url: '',
                        logo: '',
                        rec: '3',
                    },
                    group: { title: 'News' },
                    http: {
                        referrer: '',
                        'user-agent': '',
                    },
                    url: 'https://streams.example.com/live/channel-1.m3u8',
                    raw: '#EXTINF:-1,News One',
                    catchup: {
                        type: 'shift',
                        source: 'https://archive.example.com/catchup.m3u8',
                        days: '3',
                    },
                    timeshift: '3',
                    radio: 'false',
                },
            ],
        });

        expect(playlist.playlist?.items[0]).toEqual(
            expect.objectContaining({
                catchup: {
                    type: 'shift',
                    source: 'https://archive.example.com/catchup.m3u8',
                    days: '3',
                },
                timeshift: '3',
                radio: 'false',
            })
        );
    });

    describe('catchup-source placeholders', () => {
        // archivedProgram: 08:00-09:00 UTC, now = 10:00 UTC.
        const start = 1_775_808_800;
        const now = 1_775_816_000;
        const withCatchup = (
            catchup: Channel['catchup'],
            url = baseChannel.url
        ): Channel => ({ ...baseChannel, url, catchup });
        const localParts = (seconds: number) => {
            const date = new Date(seconds * 1000);
            const pad = (value: number) => String(value).padStart(2, '0');
            return {
                Y: String(date.getFullYear()),
                m: pad(date.getMonth() + 1),
                d: pad(date.getDate()),
                H: pad(date.getHours()),
                M: pad(date.getMinutes()),
                S: pad(date.getSeconds()),
            };
        };

        it('fills Flussonic ${start} and ${duration} (#162)', () => {
            expect(
                resolveM3uCatchupUrl(
                    withCatchup({
                        type: 'default',
                        days: '3',
                        source: 'https://fs.example.com/ch1/chunks_dvr_range-${start}-${duration}.m3u8?token=abc',
                    }),
                    archivedProgram,
                    now
                )
            ).toBe(
                `https://fs.example.com/ch1/chunks_dvr_range-${start}-3600.m3u8?token=abc`
            );
        });

        it('fills Kodi braces and dollar aliases for start, end, now and offset', () => {
            expect(
                resolveM3uCatchupUrl(
                    withCatchup({
                        days: '3',
                        source: 'https://a.example.com/x?s={utc}&s2=${start}&e={utcend}&e2=${end}&n={lutc}&n2=${now}&n3=${timestamp}&d={duration}&o=${offset}',
                    }),
                    archivedProgram,
                    now
                )
            ).toBe(
                `https://a.example.com/x?s=${start}&s2=${start}&e=${start + 3600}&e2=${start + 3600}&n=${now}&n2=${now}&n3=${now}&d=3600&o=7200`
            );
        });

        it('divides {duration:X} and {offset:X} and keeps invalid dividers', () => {
            expect(
                resolveM3uCatchupUrl(
                    withCatchup({
                        days: '3',
                        source: 'https://a.example.com/x?d={duration:60}&o={offset:60}&bad={offset:0}',
                    }),
                    archivedProgram,
                    now
                )
            ).toBe('https://a.example.com/x?d=60&o=120&bad={offset:0}');
        });

        it('formats local date parts and {utc:...} format strings', () => {
            const s = localParts(start);
            const e = localParts(start + 3600);
            expect(
                resolveM3uCatchupUrl(
                    withCatchup({
                        days: '3',
                        source: 'https://a.example.com/x?t={Y}-{m}-{d}T{H}:{M}:{S}&from={utc:YmdHM}&to=${end:Ymd-H-M}',
                    }),
                    archivedProgram,
                    now
                )
            ).toBe(
                `https://a.example.com/x?t=${s.Y}-${s.m}-${s.d}T${s.H}:${s.M}:${s.S}&from=${s.Y}${s.m}${s.d}${s.H}${s.M}&to=${e.Y}${e.m}${e.d}-${e.H}-${e.M}`
            );
        });

        it('appends a placeholder query to the stream URL in append mode', () => {
            const channel = withCatchup({
                type: 'append',
                days: '3',
                source: '?utc={utc}&lutc={lutc}',
            });
            expect(isM3uCatchupPlaybackSupported(channel)).toBe(true);
            expect(resolveM3uCatchupUrl(channel, archivedProgram, now)).toBe(
                `https://streams.example.com/live/channel-1.m3u8?utc=${start}&lutc=${now}`
            );
        });

        it('returns null when the template needs an end the programme lacks', () => {
            expect(
                resolveM3uCatchupUrl(
                    withCatchup({
                        days: '3',
                        source: 'https://a.example.com/x-${start}-${duration}.m3u8',
                    }),
                    { start: archivedProgram.start, startTimestamp: start },
                    now
                )
            ).toBeNull();
        });

        it('reads the programme end from the ISO stop when no timestamp is set', () => {
            expect(
                resolveM3uCatchupUrl(
                    withCatchup({
                        days: '3',
                        source: 'https://a.example.com/x?from={utc}&to={utcend}&m={duration:60}',
                    }),
                    {
                        start: archivedProgram.start,
                        stop: archivedProgram.stop,
                    },
                    now
                )
            ).toBe(
                // The ISO strings, not the fixture's timestamps (800s apart).
                `https://a.example.com/x?from=1775808000&to=1775811600&m=60`
            );
        });

        it('returns null for {utcend} when the programme has no end', () => {
            expect(
                resolveM3uCatchupUrl(
                    withCatchup({
                        days: '3',
                        source: 'https://a.example.com/x?to={utcend}',
                    }),
                    { start: archivedProgram.start },
                    now
                )
            ).toBeNull();
        });

        it('keeps date parts with an argument and non-integer dividers as typed', () => {
            expect(
                resolveM3uCatchupUrl(
                    withCatchup({
                        days: '3',
                        source: 'https://a.example.com/x?y={Y:1}&d={duration:1.5}&s=${start}',
                    }),
                    archivedProgram,
                    now
                )
            ).toBe(
                `https://a.example.com/x?y={Y:1}&d={duration:1.5}&s=${start}`
            );
        });

        it('joins an append query to a stream URL that already has one', () => {
            expect(
                resolveM3uCatchupUrl(
                    withCatchup(
                        {
                            type: 'append',
                            days: '3',
                            source: '?utc={utc}&lutc={lutc}',
                        },
                        'https://streams.example.com/ch/index.m3u8?token=abc'
                    ),
                    archivedProgram,
                    now
                )
            ).toBe(
                `https://streams.example.com/ch/index.m3u8?token=abc&utc=${start}&lutc=${now}`
            );
        });

        it('sets utc/lutc on an append suffix without placeholders', () => {
            expect(
                resolveM3uCatchupUrl(
                    withCatchup({
                        type: 'append',
                        days: '3',
                        source: '?archive=1',
                    }),
                    archivedProgram,
                    now
                )
            ).toBe(
                `https://streams.example.com/live/channel-1.m3u8?archive=1&utc=${start}&lutc=${now}`
            );
        });

        it.each([
            ['an unsupported mode without source', 'xc', baseChannel.url],
            [
                'a Flussonic stream without a channel path',
                'flussonic',
                'http://fs.example.com/live',
            ],
            [
                'an append channel with a non-http stream',
                'append',
                'rtmp://fs.example.com/ch/live',
            ],
        ])('is unsupported for %s', (_label, type, url) => {
            const channel = withCatchup(
                {
                    type,
                    days: '3',
                    source: type === 'append' ? '?utc={utc}' : '',
                },
                url
            );
            expect(isM3uCatchupPlaybackSupported(channel)).toBe(false);
            expect(
                resolveM3uCatchupUrl(channel, archivedProgram, now)
            ).toBeNull();
        });

        it('does not treat inherited object names as placeholders', () => {
            expect(
                resolveM3uCatchupUrl(
                    withCatchup({
                        days: '3',
                        source: 'https://a.example.com/{constructor}/x-{utc}.ts',
                    }),
                    archivedProgram,
                    now
                )
            ).toBe(`https://a.example.com/{constructor}/x-${start}.ts`);
        });

        it('leaves unknown placeholders such as {catchup-id} alone', () => {
            expect(
                resolveM3uCatchupUrl(
                    withCatchup({
                        days: '3',
                        source: 'https://a.example.com/{catchup-id}/x-{utc}.ts',
                    }),
                    archivedProgram,
                    now
                )
            ).toBe(`https://a.example.com/{catchup-id}/x-${start}.ts`);
        });

        it.each([
            [
                'flussonic',
                'http://fs.example.com:8888/325/index.m3u8?token=secret',
                'http://fs.example.com:8888/325/timeshift_rel-7200.m3u8?token=secret',
            ],
            [
                'flussonic-hls',
                'http://fs.example.com:8888/325/mono.m3u8?token=secret',
                'http://fs.example.com:8888/325/mono-timeshift_rel-7200.m3u8?token=secret',
            ],
            [
                'fs',
                'http://fs.example.com/151/mpegts?token=t',
                `http://fs.example.com/151/timeshift_abs-${start}.ts?token=t`,
            ],
            [
                'fs',
                'http://fs.example.com/151/live?token=t',
                `http://fs.example.com/151/timeshift_abs-${start}.ts?token=t`,
            ],
            [
                'fs',
                'https://fs.example.com/ch/live?token=YWJj/ZA==',
                `https://fs.example.com/ch/timeshift_abs-${start}.ts?token=YWJj/ZA==`,
            ],
            [
                'flussonic',
                'http://fs.example.com/151/live?token=t',
                'http://fs.example.com/151/timeshift_rel-7200.m3u8?token=t',
            ],
        ])(
            'builds the %s archive URL from %s (#791)',
            (type, streamUrl, expected) => {
                expect(
                    resolveM3uCatchupUrl(
                        withCatchup({ type, days: '3' }, streamUrl),
                        archivedProgram,
                        now
                    )
                ).toBe(expected);
            }
        );

        it('keeps the utc/lutc query for a catchup-source without placeholders', () => {
            expect(
                resolveM3uCatchupUrl(
                    withCatchup({
                        type: 'default',
                        days: '3',
                        source: 'https://archive.example.com/play.m3u8?token=abc',
                    }),
                    archivedProgram,
                    now
                )
            ).toBe(
                `https://archive.example.com/play.m3u8?token=abc&utc=${start}&lutc=${now}`
            );
        });

        it('expands parenthesized ${(b)...} / ${(e)...} / ${(n)...} local date templates', () => {
            const s = localParts(start);
            const e = localParts(start + 3600);
            const n = localParts(now);
            const channel = withCatchup({
                type: 'append',
                source: '?playbackbegin=${(b)yyyyMMddHHmmss}&playbackend=${(e)yyyyMMddHHmmss}&now=${(n)yyMMddHHmmss}',
            });
            expect(isM3uCatchupPlaybackSupported(channel)).toBe(true);
            expect(resolveM3uCatchupUrl(channel, archivedProgram, now)).toBe(
                `https://streams.example.com/live/channel-1.m3u8?playbackbegin=${s.Y}${s.m}${s.d}${s.H}${s.M}${s.S}&playbackend=${e.Y}${e.m}${e.d}${e.H}${e.M}${e.S}&now=${n.Y.slice(-2)}${n.m}${n.d}${n.H}${n.M}${n.S}`
            );
        });

        it('supports timezone suffixes, quoted literals, epoch, and duration in parenthesized placeholders', () => {
            // 1775808000 = 2026-04-10T08:00:00Z, stop = 09:00:00Z
            const program = {
                start: '2026-04-10T08:00:00.000Z',
                stop: '2026-04-10T09:00:00.000Z',
            };
            const channel = withCatchup({
                type: 'append',
                source: "?u=${(b)yyyy-MM-dd'T'HH:mm:ss|UTC}&bj=${(e)yyyyMMddHHmmss|+0800}&neg=${(b)HHmm|-05:30}&ts=${(b)timestamp}&d=${(d)}&m=${(duration):60}",
            });
            expect(resolveM3uCatchupUrl(channel, program, 1_775_815_200)).toBe(
                'https://streams.example.com/live/channel-1.m3u8?u=2026-04-10T08:00:00&bj=20260410170000&neg=0230&ts=1775808000&d=3600&m=60'
            );
        });

        it('returns null when parenthesized end/duration placeholders have no programme stop', () => {
            expect(
                resolveM3uCatchupUrl(
                    withCatchup({
                        type: 'append',
                        source: '?playbackbegin=${(b)yyyyMMddHHmmss}&playbackend=${(e)yyyyMMddHHmmss}',
                    }),
                    { start: archivedProgram.start, startTimestamp: start },
                    now
                )
            ).toBeNull();
            expect(
                resolveM3uCatchupUrl(
                    withCatchup({
                        type: 'append',
                        source: '?start=${(b)timestamp}&dur=${(d)}',
                    }),
                    { start: archivedProgram.start, startTimestamp: start },
                    now
                )
            ).toBeNull();
        });

        it('preserves escaped apostrophes in parenthesized Java date formats', () => {
            const program = {
                start: '2026-04-10T08:00:00.000Z',
                stop: '2026-04-10T09:00:00.000Z',
            };
            const channel = withCatchup({
                type: 'append',
                source: "?a=${(b)yyyy''MMdd|UTC}&b=${(b)yyyy'o''clock'HH|UTC}",
            });
            expect(resolveM3uCatchupUrl(channel, program, 1_775_815_200)).toBe(
                "https://streams.example.com/live/channel-1.m3u8?a=2026'0410&b=2026o'clock08"
            );
        });

        it('leaves unknown parenthesized placeholders untouched even without a programme stop', () => {
            expect(
                resolveM3uCatchupUrl(
                    withCatchup({
                        type: 'append',
                        source: '?x=${(x)yyyy}&b=${(b)timestamp}&bad=${(d):0}&opaque=${(e)custom}',
                    }),
                    { start: archivedProgram.start, startTimestamp: start },
                    now
                )
            ).toBe(
                `https://streams.example.com/live/channel-1.m3u8?x=\${(x)yyyy}&b=${start}&bad=\${(d):0}&opaque=\${(e)custom}`
            );
        });

        it('enables catch-up from an explicit catchup-source even without catchup-days', () => {
            const channel: Channel = {
                ...baseChannel,
                tvg: { ...baseChannel.tvg, rec: '' },
                timeshift: '',
                catchup: {
                    type: 'append',
                    days: '',
                    source: '?playbackbegin=${(b)yyyyMMddHHmmss|UTC}&playbackend=${(e)yyyyMMddHHmmss|UTC}',
                },
            };
            expect(getM3uArchiveDays(channel)).toBe(0);
            expect(isM3uCatchupPlaybackSupported(channel)).toBe(true);
            expect(
                resolveM3uCatchupUrl(
                    channel,
                    {
                        start: '2026-04-10T08:00:00.000Z',
                        stop: '2026-04-10T09:00:00.000Z',
                    },
                    now
                )
            ).toBe(
                'https://streams.example.com/live/channel-1.m3u8?playbackbegin=20260410080000&playbackend=20260410090000'
            );
        });

        it('disables catch-up when catchup type is none even if source or days are present', () => {
            const channel = withCatchup({
                type: 'none',
                days: '7',
                source: 'https://archive.example.com/play.m3u8?utc={utc}',
            });
            expect(isM3uCatchupPlaybackSupported(channel)).toBe(false);
            expect(
                resolveM3uCatchupUrl(channel, archivedProgram, now)
            ).toBeNull();
        });
    });

    describe('EXTM3U header catch-up inheritance', () => {
        const makeItem = (
            name: string,
            overrides: Partial<Channel> = {}
        ) => ({
            name,
            tvg: {
                id: name,
                name,
                url: '',
                logo: '',
                rec: '',
                ...overrides.tvg,
            },
            group: { title: 'Movies' },
            http: { referrer: '', 'user-agent': '' },
            url: `https://streams.example.com/${name}`,
            raw: `#EXTINF:-1,${name}`,
            catchup: { type: '', source: '', days: '', ...overrides.catchup },
            timeshift: overrides.timeshift ?? '',
            radio: 'false',
        });

        it('inherits header catchup, catchup-source, and catchup-days onto channels without overrides', () => {
            const playlist = createPlaylistObject('Header catchup', {
                header: {
                    attrs: {},
                    raw: '#EXTM3U x-tvg-url="https://example.com/epg.xml" catchup="append" catchup-days="7" catchup-source="?playbackbegin=${(b)yyyyMMddHHmmss|UTC}&playbackend=${(e)yyyyMMddHHmmss|UTC}"',
                },
                items: [
                    makeItem('inherited'),
                    makeItem('override-days', { catchup: { days: '1' } }),
                    makeItem('opted-out', { catchup: { type: 'none' } }),
                    makeItem('switched-mode', {
                        catchup: { type: 'shift', days: '3' },
                    }),
                ],
            });

            const [inherited, overrideDays, optedOut, switchedMode] =
                playlist.playlist.items;
            expect(inherited.catchup).toEqual({
                type: 'append',
                source: '?playbackbegin=${(b)yyyyMMddHHmmss|UTC}&playbackend=${(e)yyyyMMddHHmmss|UTC}',
                days: '7',
            });
            expect(overrideDays.catchup).toEqual({
                type: 'append',
                source: '?playbackbegin=${(b)yyyyMMddHHmmss|UTC}&playbackend=${(e)yyyyMMddHHmmss|UTC}',
                days: '1',
            });
            expect(optedOut.catchup).toEqual({
                type: 'none',
                source: '',
                days: '',
            });
            expect(isM3uCatchupPlaybackSupported(optedOut as Channel)).toBe(
                false
            );
            expect(switchedMode.catchup).toEqual({
                type: 'shift',
                source: '',
                days: '3',
            });
        });
    });

    describe('getM3uCatchupWindowEndSeconds', () => {
        it('reads the lutc the resolver stamped on the URL', () => {
            const url = resolveM3uCatchupUrl(
                baseChannel,
                { start: '2026-03-26T11:00:00.000Z' },
                1_774_530_000
            );

            expect(getM3uCatchupWindowEndSeconds(url)).toBe(1_774_530_000);
        });

        it.each([
            ['no URL', null],
            ['an unparsable URL', 'not a url'],
            ['a URL without lutc', 'https://example.com/live.m3u8?utc=1'],
            ['a zero lutc', 'https://example.com/live.m3u8?lutc=0'],
        ])('is null for %s', (_label, url) => {
            expect(getM3uCatchupWindowEndSeconds(url)).toBeNull();
        });
    });
});
