import {
    isSensitiveKey,
    REDACTED_VALUE,
    redactSensitiveData,
} from './redact-sensitive-data';
import { decodeFully } from './url-credential-parts';

const TEST_SECRETS = [
    'settings-api-key-secret',
    'nested-user-secret',
    'nested-password-secret',
    'nested-token-secret',
    'nested-auth-secret',
    'nested-mac-secret',
    'query-password-secret',
    'query-token-secret',
];

function serialized(value: unknown): string {
    return JSON.stringify(value);
}

describe('redactSensitiveData', () => {
    it('recursively redacts credentials while retaining diagnostic fields', () => {
        const input = {
            operation: 'get_profile',
            settings: { tmdb: { apiKey: TEST_SECRETS[0] } },
            params: {
                username: TEST_SECRETS[1],
                PASSWORD: TEST_SECRETS[2],
                access_token: TEST_SECRETS[3],
                headers: { Authorization: `Bearer ${TEST_SECRETS[4]}` },
                macAddress: TEST_SECRETS[5],
            },
        };

        const result = redactSensitiveData(input);
        const output = serialized(result);

        for (const secret of TEST_SECRETS) {
            expect(output).not.toContain(secret);
        }
        expect(result).toEqual({
            operation: 'get_profile',
            settings: { tmdb: { apiKey: REDACTED_VALUE } },
            params: {
                username: REDACTED_VALUE,
                PASSWORD: REDACTED_VALUE,
                access_token: REDACTED_VALUE,
                headers: { Authorization: REDACTED_VALUE },
                macAddress: REDACTED_VALUE,
            },
        });
    });

    it('redacts Stalker identity credentials while retaining request diagnostics', () => {
        const identitySecrets = {
            sn: 'stalker-sn-secret',
            serialNumber: 'stalker-serial-number-secret',
            device_id: 'stalker-device-id-secret',
            deviceId1: 'stalker-device-id1-secret',
            device_id2: 'stalker-device-id2-secret',
            signature: 'stalker-signature-secret',
            signature1: 'stalker-signature1-secret',
            signature2: 'stalker-signature2-secret',
            stalkerSerialNumber: 'playlist-stalker-serial-number-secret',
            stalkerDeviceId1: 'playlist-stalker-device-id1-secret',
            stalkerDeviceId2: 'playlist-stalker-device-id2-secret',
            stalkerSignature1: 'playlist-stalker-signature1-secret',
            stalkerSignature2: 'playlist-stalker-signature2-secret',
            prehash: 'stalker-prehash-secret',
        };

        const result = redactSensitiveData({
            action: 'get_profile',
            requestId: 'stalker-request-id',
            params: identitySecrets,
        });
        const output = serialized(result);

        for (const secret of Object.values(identitySecrets)) {
            expect(output).not.toContain(secret);
        }
        expect(output).toContain('get_profile');
        expect(output).toContain('stalker-request-id');
    });

    it('redacts credentials embedded in URL, URLSearchParams, errors, and serialized strings', () => {
        const url = new URL(
            `https://user:pass@example.com/live?password=${TEST_SECRETS[6]}&token=${TEST_SECRETS[7]}&action=get_live_streams`
        );
        const params = new URLSearchParams({
            authorization: TEST_SECRETS[4],
            category: 'news',
        });
        const error = new Error(
            `Request failed: https://example.com/api?token=${TEST_SECRETS[3]}&action=profile`
        );
        const json = JSON.stringify({
            refreshToken: TEST_SECRETS[3],
            status: 401,
        });

        const output = serialized(
            redactSensitiveData({ url, params, error, json })
        );

        for (const secret of TEST_SECRETS) {
            expect(output).not.toContain(secret);
        }
        expect(output).toContain('action=get_live_streams');
        expect(output).toContain('category=news');
        expect(output).toContain('status');
        expect(output).toContain('401');
    });

    it('redacts credentials in non-HTTP stream URL strings', () => {
        const username = 'rtsp-user-secret';
        const password = 'rtsp-password-secret';
        const token = 'rtmp-token-secret';

        const output = serialized(
            redactSensitiveData([
                `rtsp://${username}:${password}@stream.example/live?token=${token}&channel=news`,
                `Playback failed: rtmp://stream.example/live?password=${password}&channel=sports`,
            ])
        );

        expect(output).not.toContain(username);
        expect(output).not.toContain(password);
        expect(output).not.toContain(token);
        expect(output).toContain('channel=news');
        expect(output).toContain('channel=sports');
    });

    it('redacts a credential from a single-parameter string', () => {
        const password = 'single-param-password-secret';
        const token = 'single-param-token-secret';

        const output = serialized(
            redactSensitiveData([
                `password=${password}`,
                `token=${token}`,
                'operation=get_profile',
            ])
        );

        expect(output).not.toContain(password);
        expect(output).not.toContain(token);
        expect(output).toContain('get_profile');
    });

    it('redacts credentials embedded in diagnostic text', () => {
        const token = 'diagnostic-token-secret';
        const authorization = 'diagnostic-authorization-secret';
        const authorizationAssignment =
            'diagnostic-authorization-assignment-secret';
        const stalkerDeviceId = 'diagnostic-stalker-device-id-secret';
        const diagnostic = [
            `Request failed: token=${token}&action=get_profile`,
            `Upstream response Authorization: Bearer ${authorization}; status=401`,
            `Retrying with authorization=Bearer ${authorizationAssignment}, attempt=2`,
            `Identity rejected: stalkerDeviceId1: ${stalkerDeviceId}; action=handshake`,
        ];

        const output = serialized(redactSensitiveData(diagnostic));

        expect(output).not.toContain(token);
        expect(output).not.toContain(authorization);
        expect(output).not.toContain(authorizationAssignment);
        expect(output).not.toContain(stalkerDeviceId);
        expect(output).toContain('get_profile');
        expect(output).toContain('status=401');
        expect(output).toContain('attempt=2');
        expect(output).toContain('action=handshake');
    });

    it('does not repeat a redacted Error message secret in its stack', () => {
        const secret = 'error-stack-password-secret';
        const error = new Error(`password=${secret}&operation=get_profile`);

        const output = serialized(redactSensitiveData(error));

        expect(output).not.toContain(secret);
        expect(output).toContain(encodeURIComponent(REDACTED_VALUE));
        expect(output).toContain('get_profile');
    });

    it('redacts credentials nested inside non-sensitive query values', () => {
        const nestedUrl = `https://identity.example/callback?token=${TEST_SECRETS[3]}&step=authorize`;
        const url = new URL('https://example.com/portal');
        url.searchParams.set('redirect', nestedUrl);
        url.searchParams.set(
            'payload',
            JSON.stringify({ password: TEST_SECRETS[2], action: 'profile' })
        );

        const output = serialized(redactSensitiveData(url));

        expect(output).not.toContain(TEST_SECRETS[2]);
        expect(output).not.toContain(TEST_SECRETS[3]);
        expect(output).toContain('authorize');
        expect(output).toContain('profile');
    });

    it('redacts credentials from URL fragments while retaining diagnostics', () => {
        const token = 'fragment-token-secret';
        const url = new URL(
            `https://example.com/callback#access_token=${token}&state=diagnostic`
        );

        const output = serialized(redactSensitiveData(url));

        expect(output).not.toContain(token);
        expect(output).toContain('state=diagnostic');
    });

    it('redacts credentials from Map keys while retaining values', () => {
        const username = 'map-key-user-secret';
        const password = 'map-key-password-secret';
        const token = 'map-key-token-secret';
        const requests = new Map([
            [
                `https://example.com/live/${username}/${password}/101.ts?token=${token}`,
                { status: 200 },
            ],
        ]);

        const output = serialized(redactSensitiveData(requests));

        expect(output).not.toContain(username);
        expect(output).not.toContain(password);
        expect(output).not.toContain(token);
        expect(output).toContain('101.ts');
        expect(output).toContain('"status":200');
    });

    it('redacts Map values selected by sensitive keys', () => {
        const authorization = 'map-authorization-secret';
        const password = 'map-password-secret';
        const headers = new Map([
            ['Authorization', `Bearer ${authorization}`],
            ['password', password],
            ['requestId', 'diagnostic-request-id'],
        ]);

        const result = redactSensitiveData(headers);
        const output = serialized(result);

        expect(output).not.toContain(authorization);
        expect(output).not.toContain(password);
        expect(output).toContain('diagnostic-request-id');
        expect(result).toEqual({
            Authorization: REDACTED_VALUE,
            password: REDACTED_VALUE,
            requestId: 'diagnostic-request-id',
        });
    });

    it('redacts Xtream credentials in playback URL paths', () => {
        const username = 'xtream-path-user-secret';
        const password = 'xtream-path-password-secret';
        const urls = [
            new URL(
                `https://example.com/base/live/${username}/${password}/101.ts`
            ),
            new URL(
                `https://example.com/movie/${username}/${password}/202.mkv`
            ),
            new URL(
                `https://example.com/series/${username}/${password}/303.mp4`
            ),
            new URL(
                `https://example.com/timeshift/${username}/${password}/60/2026-07-18:12-00/404.ts`
            ),
        ];
        const embedded = `Playback failed for https://example.com/live/${username}/${password}/505.m3u8`;
        const ordinaryLiveUrl = 'https://example.com/live/channel.m3u8';

        const output = serialized(
            redactSensitiveData({ urls, embedded, ordinaryLiveUrl })
        );

        expect(output).not.toContain(username);
        expect(output).not.toContain(password);
        expect(output).toContain('101.ts');
        expect(output).toContain('202.mkv');
        expect(output).toContain('303.mp4');
        expect(output).toContain('404.ts');
        expect(output).toContain('505.m3u8');
        expect(output).toContain(ordinaryLiveUrl);
    });

    it('redacts Xtream path credentials when no resource segment follows', () => {
        const username = 'terminal-xtream-user-secret';
        const password = 'terminal-xtream-password-secret';

        const output = serialized(
            redactSensitiveData(
                new URL(`https://example.com/live/${username}/${password}`)
            )
        );

        expect(output).not.toContain(username);
        expect(output).not.toContain(password);
    });

    it('redacts credentials in a markerless Xtream stream URL', () => {
        const username = 'markerless-user-secret';
        const password = 'markerless-pass-secret';
        const urls = [
            `http://example.com/${username}/${password}/12345.ts`,
            `http://example.com/${username}/${password}/67890`,
        ];
        const ordinaryPage = 'https://example.com/path/to/page.html';
        const twoSegmentPath = 'https://example.com/help/contact';

        const output = serialized(
            redactSensitiveData({ urls, ordinaryPage, twoSegmentPath })
        );

        expect(output).not.toContain(username);
        expect(output).not.toContain(password);
        expect(output).toContain('12345.ts');
        expect(output).toContain('67890');
        expect(output).toContain(ordinaryPage);
        expect(output).toContain(twoSegmentPath);
    });

    it('redacts Xtream path credentials whatever the marker case', () => {
        const output = serialized(
            redactSensitiveData(
                'https://example.com/LIVE/case-user-secret/case-pass-secret/1.ts'
            )
        );
        expect(output).not.toContain('case-user-secret');
        expect(output).not.toContain('case-pass-secret');
    });

    it('reads keys and path markers through every encoding layer', () => {
        expect(isSensitiveKey('%2570assword')).toBe(true);
        expect(isSensitiveKey('%252570assword')).toBe(true);
        const output = serialized(
            redactSensitiveData([
                'https://proxy.example/list?%2570assword=layer-pass-secret&hd=1',
                'https://example.com/%256Cive/layer-user-secret/layer-pw-secret/1.ts',
            ])
        );
        expect(output).not.toContain('layer-pass-secret');
        expect(output).not.toContain('layer-user-secret');
        expect(output).not.toContain('layer-pw-secret');
        expect(output).toContain('hd=1');
    });

    it('redacts an Xtream account hidden behind encoded separators', () => {
        const output = serialized(
            redactSensitiveData([
                'https://example.com/live%2Fsep-user-secret%2Fsep-pass-secret%2F1.ts',
                'https://example.com/live%252Fsep2-user-secret/sep2-pass-secret/1.ts',
                'https://example.com/live/sep3-user-secret%2Fx/sep3-pass-secret/1.ts',
            ])
        );
        for (const secret of [
            'sep-user-secret',
            'sep-pass-secret',
            'sep2-user-secret',
            'sep2-pass-secret',
            'sep3-user-secret',
            'sep3-pass-secret',
        ]) {
            expect(output).not.toContain(secret);
        }
    });

    it('decodes within a bound and leaves a stray percent sign alone', () => {
        expect(decodeFully('%25252570')).toBe('p');
        expect(decodeFully('100%')).toBe('100%');
        expect(decodeFully('plain')).toBe('plain');
        // `%70` encoded eight more times: past the bound, still encoded.
        let deep = '%70';
        for (let round = 0; round < 8; round += 1) {
            deep = deep.replace(/%/g, '%25');
        }
        expect(decodeFully(deep)).toContain('%');
    });

    it('does not mutate input and safely bounds cycles, depth, arrays, objects, and strings', () => {
        const input: Record<string, unknown> = {
            status: 'ok',
            password: TEST_SECRETS[2],
            items: [1, 2, 3, 4],
            long: 'abcdefghij',
            nested: { level: { value: 'too deep' } },
            extraA: 'a',
            extraB: 'b',
        };
        input['self'] = input;
        const originalItems = input['items'];

        const result = redactSensitiveData(input, {
            maxArrayItems: 2,
            maxDepth: 2,
            maxObjectKeys: 6,
            maxStringLength: 8,
        });

        expect(input['password']).toBe(TEST_SECRETS[2]);
        expect(input['items']).toBe(originalItems);
        expect(result).not.toBe(input);
        expect(() => serialized(result)).not.toThrow();
        expect(serialized(result)).not.toContain(TEST_SECRETS[2]);
        expect(serialized(result)).toContain('[Truncated');
    });

    it('serializes invalid dates without throwing', () => {
        const invalidDate = new Date(Number.NaN);

        expect(() => redactSensitiveData(invalidDate)).not.toThrow();
        expect(redactSensitiveData([invalidDate])).toEqual(['[Invalid Date]']);
    });

    it('preserves repeated non-circular references while still redacting them', () => {
        const shared = {
            operation: 'get_profile',
            password: TEST_SECRETS[2],
        };

        const result = redactSensitiveData({ first: shared, second: shared });

        expect(result).toEqual({
            first: {
                operation: 'get_profile',
                password: REDACTED_VALUE,
            },
            second: {
                operation: 'get_profile',
                password: REDACTED_VALUE,
            },
        });
    });
});

describe('redactSensitiveData embedded MPV options', () => {
    it('redacts the whole extra-options text, which can carry request headers', () => {
        const secret = 'embedded-mpv-header-secret';

        const redacted = redactSensitiveData({
            player: 'embedded-mpv',
            embeddedMpvExtraOptions: `cache-secs=5\nhttp-header-fields=X-Playback-Key: ${secret}`,
        }) as Record<string, unknown>;

        expect(JSON.stringify(redacted)).not.toContain(secret);
        expect(redacted['player']).toBe('embedded-mpv');
    });
});
