import {
    detectProviderImportList,
    MAX_LIST_SOURCES,
    type ProviderImportList,
} from './provider-import-list.util';

const MAC = (last: string) => `00:1A:79:AA:10:${last}`;

/** One short line per source: kind, server, account. */
function read(list: ProviderImportList | null): string[] | null {
    return (
        list?.entries.map(({ candidate }) =>
            [
                candidate.kind,
                candidate.url ?? candidate.serverUrl ?? candidate.portalUrl,
                candidate.macAddress ?? candidate.username,
            ]
                .filter(Boolean)
                .join(' ')
        ) ?? null
    );
}

describe('detectProviderImportList', () => {
    it('reads a mixed list line by line and reports what it left out', () => {
        const list = detectProviderImportList(`
http://tv.example.com:8080/get.php?username=anna&password=k3p1ane&type=m3u_plus
http://tv.example.com:8080/get.php?username=boris&password=w8zzq0&type=m3u_plus
http://stream.example.net/player_api.php?username=guest01&password=pa55w0rd
http://portal.example.org/c/ ${MAC('01')}
http://portal.example.org/c/ ${MAC('02')}
notes from the spring list
http://stb.example.net/stalker_portal/c/ ${MAC('07')}
https://lists.example.com/family.m3u
http://old.example.org/tv.m3u8`);

        expect(read(list)).toEqual([
            'xtream http://tv.example.com:8080 anna',
            'xtream http://tv.example.com:8080 boris',
            'xtream http://stream.example.net guest01',
            `stalker http://portal.example.org/c/ ${MAC('01')}`,
            `stalker http://portal.example.org/c/ ${MAC('02')}`,
            `stalker http://stb.example.net/stalker_portal/c/ ${MAC('07')}`,
            'm3u-url https://lists.example.com/family.m3u',
            'm3u-url http://old.example.org/tv.m3u8',
        ]);
        expect(list?.skipped).toEqual(['notes from the spring list']);
        expect(list?.omitted).toBe(0);
        // The text of a row brings the same source back.
        expect(list?.entries[3].source).toBe(
            `http://portal.example.org/c/ ${MAC('01')}`
        );
    });

    it('names sources of one server apart and the others by host', () => {
        const list = detectProviderImportList(
            [
                'http://tv.example.com/get.php?username=anna&password=k3p1ane',
                'http://tv.example.com/get.php?username=boris&password=w8zzq0',
                'https://lists.example.org/family.m3u',
            ].join('\n')
        );
        expect(
            list?.entries.map((entry) => entry.candidate.suggestedTitle)
        ).toEqual([
            'tv.example.com · anna',
            'tv.example.com · boris',
            'lists.example.org',
        ]);
    });

    it('writes a portal account out with everything it needs to be read back', () => {
        const hex = (digit: string) => digit.repeat(64);
        const list = detectProviderImportList(
            [
                'Portal: http://portal.example.org/c/',
                `MAC: ${MAC('01')}`,
                '',
                `MAC: ${MAC('02')}`,
                'SN: AB12CD34EF567',
                `Device ID 1: ${hex('A')}`,
                `Device ID 2: ${hex('B')}`,
                `Signature 1: ${hex('C')}`,
                `Signature 2: ${hex('D')}`,
                'Username: anna',
                'Password: k3p1ane',
            ].join('\n')
        );
        const copied = list?.entries.map((entry) => entry.source).join('\n');
        const again = detectProviderImportList(copied ?? '');

        expect(list?.entries[1].candidate).toEqual(
            expect.objectContaining({
                portalUrl: 'http://portal.example.org/c/',
                serialNumber: 'AB12CD34EF567',
                deviceId2: hex('B'),
                username: 'anna',
                password: 'k3p1ane',
            })
        );
        expect(again?.entries.map((entry) => entry.candidate)).toEqual(
            list?.entries.map((entry) => entry.candidate)
        );
    });

    it.each([
        [
            'below the MAC',
            (n: string) => [`MAC: ${MAC(n)}`, `SN: AB12CD34EF5${n}`],
        ],
        [
            'above the MAC',
            (n: string) => [`SN: AB12CD34EF5${n}`, `MAC: ${MAC(n)}`],
        ],
        ['on its line', (n: string) => [`${MAC(n)} SN: AB12CD34EF5${n}`]],
    ])(
        'keeps the serial number of every MAC under one portal: %s',
        (_case, record) => {
            const list = detectProviderImportList(
                [
                    'Portal: http://portal.example.org/c/',
                    ...['01', '02', '03'].flatMap(record),
                ].join('\n')
            );
            expect(
                list?.entries.map(({ candidate }) => [
                    candidate.portalUrl,
                    candidate.macAddress,
                    candidate.serialNumber,
                ])
            ).toEqual(
                ['01', '02', '03'].map((n) => [
                    'http://portal.example.org/c/',
                    MAC(n),
                    `AB12CD34EF5${n}`,
                ])
            );
        }
    );

    it('keeps the login of every MAC under one portal', () => {
        const list = detectProviderImportList(
            [
                'Portal: http://portal.example.org/c/',
                `MAC: ${MAC('01')}`,
                'Username: anna',
                'Password: k3p1ane',
                `MAC: ${MAC('02')}`,
                'Username: boris',
                'Password: w8zzq0',
            ].join('\n')
        );
        expect(
            list?.entries.map(({ candidate }) => [
                candidate.macAddress,
                candidate.username,
                candidate.password,
            ])
        ).toEqual([
            [MAC('01'), 'anna', 'k3p1ane'],
            [MAC('02'), 'boris', 'w8zzq0'],
        ]);
        expect(list?.skipped).toEqual([]);
    });

    it('names portals of one server by the end of the MAC only', () => {
        const list = detectProviderImportList(
            [
                `http://portal.example.org/c/ ${MAC('01')}`,
                `http://portal.example.org/c/ ${MAC('02')}`,
            ].join('\n')
        );
        expect(
            list?.entries.map((entry) => entry.candidate.suggestedTitle)
        ).toEqual(
            ['01', '02'].map(
                (end) =>
                    `portal.example.org · ${MAC(end).split(':').slice(-3).join(':')}`
            )
        );
    });

    it('gives every MAC the portal it stands under', () => {
        const list = detectProviderImportList(
            [
                'http://one.example.org/c/',
                MAC('01'),
                MAC('02'),
                '',
                MAC('03'),
                'http://two.example.org/c/',
                MAC('04'),
            ].join('\n')
        );
        expect(read(list)).toEqual([
            `stalker http://one.example.org/c/ ${MAC('01')}`,
            `stalker http://one.example.org/c/ ${MAC('02')}`,
            `stalker http://one.example.org/c/ ${MAC('03')}`,
            `stalker http://two.example.org/c/ ${MAC('04')}`,
        ]);
        expect(list?.entries[1].source).toBe(
            `http://one.example.org/c/ ${MAC('02')}`
        );
        expect(list?.entries[2].source).toBe(
            `http://one.example.org/c/ ${MAC('03')}`
        );
    });

    it('pairs records that name the MAC before its portal', () => {
        expect(
            read(
                detectProviderImportList(
                    [
                        `MAC: ${MAC('01')}`,
                        'Portal: http://one.example.org/c/',
                        `MAC: ${MAC('02')}`,
                        'Portal: http://two.example.org/c/',
                    ].join('\n')
                )
            )
        ).toEqual([
            `stalker http://one.example.org/c/ ${MAC('01')}`,
            `stalker http://two.example.org/c/ ${MAC('02')}`,
        ]);
    });

    it('reads labeled records with and without blank lines between them', () => {
        const records = [
            [
                'Server: http://one.example.com:8080',
                'Username: anna',
                'Password: k3p1ane',
            ],
            [
                'Server: http://two.example.com',
                'Username: boris',
                'Password: w8zzq0',
            ],
        ];
        const expected = [
            'xtream http://one.example.com:8080 anna',
            'xtream http://two.example.com boris',
        ];
        for (const separator of ['\n', '\n\n', '\n----------\n']) {
            expect(
                read(
                    detectProviderImportList(
                        records.map((lines) => lines.join('\n')).join(separator)
                    )
                )
            ).toEqual(expected);
        }
    });

    it('takes a second login under one server as a second account', () => {
        expect(
            read(
                detectProviderImportList(
                    [
                        'Server: http://tv.example.com',
                        'Username: anna',
                        'Password: k3p1ane',
                        'Username: boris',
                        'Password: w8zzq0',
                    ].join('\n')
                )
            )
        ).toEqual([
            'xtream http://tv.example.com anna',
            'xtream http://tv.example.com boris',
        ]);
    });

    it('reads server, login and password on one line', () => {
        const list = detectProviderImportList(
            [
                'http://one.example.com:8080|anna|k3p1ane',
                'http://two.example.com:8080 ; boris ; w8zzq0',
                'http://three.example.com guest01 pa55w0rd',
                'http://four.example.com best channels',
                'Server: http://five.example.com User: dora Pass: d0ra77',
            ].join('\n')
        );
        expect(read(list)).toEqual([
            'xtream http://one.example.com:8080 anna',
            'xtream http://two.example.com:8080 boris',
            'xtream http://three.example.com guest01',
            'xtream http://five.example.com dora',
        ]);
        expect(list?.skipped).toEqual([
            'http://four.example.com best channels',
        ]);
    });

    it('stays quick on a long text that is not a list', () => {
        const text = Array.from({ length: 4000 }, (_, index) =>
            index % 2 ? '' : `User: note ${index} about nothing`
        ).join('\n');
        const started = Date.now();
        expect(detectProviderImportList(text)).toBeNull();
        expect(Date.now() - started).toBeLessThan(2000);
    });

    it('keeps the identity of each record with its own MAC', () => {
        const list = detectProviderImportList(
            [
                'Portal: http://one.example.org/c/',
                `MAC: ${MAC('01')}`,
                'M3U: http://one.example.org/get.php?username=anna&password=k3p1ane',
                'SN: AAAA1111BBBB2',
                'Portal: http://two.example.org/c/',
                `MAC: ${MAC('02')}`,
                'SN: CCCC3333DDDD4',
            ].join('\n')
        );
        const serials = list?.entries
            .filter((entry) => entry.candidate.kind === 'stalker')
            .map((entry) => entry.candidate.serialNumber);
        expect(serials).toEqual(['AAAA1111BBBB2', 'CCCC3333DDDD4']);
    });

    it('drops repeated lines', () => {
        const line =
            'http://tv.example.com/get.php?username=anna&password=k3p1';
        expect(detectProviderImportList(`${line}\n${line}`)).toBeNull();
    });

    it.each([
        ['nothing', '  \n '],
        ['one link', 'https://lists.example.com/family.m3u'],
        [
            'one account link, readable as Xtream and as M3U',
            'http://tv.example.com/get.php?username=anna&password=k3p1ane',
        ],
        [
            'one subscription in several forms',
            [
                'Portal: http://tv.example.com/c/',
                `MAC: ${MAC('01')}`,
                'M3U: http://tv.example.com/get.php?username=anna&password=k3p1',
            ].join('\n'),
        ],
        [
            'one account with its playlist and guide links',
            [
                'HOST: http://tv.example.com:8080',
                'USER: anna',
                'PASS: k3p1ane',
                'M3U: http://tv.example.com:8080/get.php?username=anna&password=k3p1ane',
                'EPG: http://tv.example.com:8080/xmltv.php?username=anna&password=k3p1ane',
            ].join('\n'),
        ],
        [
            'playlist text',
            '#EXTM3U\n#EXTINF:-1,A\nhttp://a.example.com/a.m3u8\n#EXTINF:-1,B\nhttp://b.example.com/b.m3u8',
        ],
    ])('leaves %s to the single-source view', (_name, text) => {
        expect(detectProviderImportList(text)).toBeNull();
    });

    it('keeps one paste within its limit and says how much was left out', () => {
        const lines = Array.from(
            { length: MAX_LIST_SOURCES + 5 },
            (_, index) => `http://h${index}.example.com/list.m3u`
        );
        const list = detectProviderImportList(lines.join('\n'));
        expect(list?.entries).toHaveLength(MAX_LIST_SOURCES);
        expect(list?.omitted).toBe(5);
    });

    it('reads a long run of MACs under one portal', () => {
        const macs = Array.from(
            { length: 120 },
            (_, index) =>
                `00:1A:79:AA:10:${index.toString(16).padStart(2, '0').toUpperCase()}`
        );
        const list = detectProviderImportList(
            ['http://one.example.org/c/', ...macs].join('\n')
        );
        expect(list?.entries).toHaveLength(120);
        expect(
            new Set(list?.entries.map((entry) => entry.candidate.portalUrl))
        ).toEqual(new Set(['http://one.example.org/c/']));
    });
});
