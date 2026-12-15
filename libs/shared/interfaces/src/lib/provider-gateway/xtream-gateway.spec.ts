import {
    buildXtreamGatewayRequest,
    xtreamGatewayReply,
} from './xtream-gateway';

const QUERY = {
    targetId: 'target-1',
    username: 'demo',
    password: 'secret',
    action: 'get_account_info',
};

describe('buildXtreamGatewayRequest', () => {
    it.each([
        ['http://provider.example', 'http://provider.example/player_api.php'],
        ['http://provider.example/', 'http://provider.example/player_api.php'],
        [
            'http://provider.example/panel//',
            'http://provider.example/panel/player_api.php',
        ],
        [
            'http://provider.example:8080/panel/player_api.php?username=old&password=old',
            'http://provider.example:8080/panel/player_api.php',
        ],
        [
            'https://provider.example/get.php?username=old#fragment',
            'https://provider.example/player_api.php',
        ],
        [
            'http://provider.example/panel_api.php/',
            'http://provider.example/player_api.php',
        ],
    ])('targets the player API of %s', (registeredUrl, expectedUrl) => {
        expect(buildXtreamGatewayRequest(registeredUrl, QUERY).url).toBe(
            expectedUrl
        );
    });

    it('forwards protocol params and keeps gateway controls out', () => {
        const request = buildXtreamGatewayRequest('http://provider.example', {
            ...QUERY,
            connectionTest: 'true',
            userAgent: 'Synthetic/1.0',
            category_id: ['7', '8'],
            series_id: '  ',
        });

        expect(request.params).toEqual({
            username: 'demo',
            password: 'secret',
            action: 'get_account_info',
            category_id: '7',
        });
        expect(request.timeoutMs).toBe(30000);
    });

    it('sends a trimmed userAgent override as the User-Agent header', () => {
        const request = buildXtreamGatewayRequest('http://provider.example', {
            ...QUERY,
            userAgent: '  Synthetic/1.0 (Test)  ',
        });

        expect(request.headers).toEqual({
            'User-Agent': 'Synthetic/1.0 (Test)',
        });
    });

    it.each([
        ['missing', {}],
        ['blank', { userAgent: '   ' }],
        ['repeated', { userAgent: ['Synthetic/1.0', 'Synthetic/2.0'] }],
    ])('sends no headers for a %s userAgent', (_label, extra) => {
        expect(
            buildXtreamGatewayRequest('http://provider.example', {
                ...QUERY,
                ...extra,
            }).headers
        ).toBeUndefined();
    });

    it('throws for a server URL the Xtream normalizer rejects', () => {
        expect(() =>
            buildXtreamGatewayRequest(
                'http://user:pass@provider.example',
                QUERY
            )
        ).toThrow('URL credentials are not supported');
    });
});

describe('xtreamGatewayReply', () => {
    it('wraps the provider data with the requested action first', () => {
        expect(
            JSON.stringify(
                xtreamGatewayReply(QUERY, { user_info: { auth: 1 } })
            )
        ).toBe(
            '{"action":"get_account_info","payload":{"user_info":{"auth":1}}}'
        );
    });

    it('leaves the action out when none was requested', () => {
        expect(JSON.stringify(xtreamGatewayReply({}, []))).toBe(
            '{"payload":[]}'
        );
    });
});
