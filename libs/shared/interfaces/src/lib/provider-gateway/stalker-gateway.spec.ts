import { STALKER_MAG_USER_AGENT } from '../stalker-request-identity.util';
import {
    buildStalkerGatewayRequest,
    stalkerGatewayReply,
} from './stalker-gateway';

const PORTAL = 'http://provider.example/portal.php';
const MAC = '00:1A:79:00:00:01';
const SESSION_COOKIE = `mac=${MAC}; stb_lang=en_US@rg=dezzzz; timezone=Europe/Berlin`;
const IDENTITY_HEADERS = {
    'User-Agent': STALKER_MAG_USER_AGENT,
    'X-User-Agent': STALKER_MAG_USER_AGENT,
    Accept: '*/*',
    Connection: 'keep-alive',
    'Accept-Language': 'en-US,en;q=0.9',
};

describe('buildStalkerGatewayRequest', () => {
    it('keeps credentials and gateway controls out of the portal query', () => {
        const request = buildStalkerGatewayRequest(PORTAL, {
            targetId: 'target-1',
            macAddress: MAC,
            token: 'synthetic-token',
            serialNumber: 'SYNTHSN01',
            skipConnectionGuard: 'false',
            type: 'itv',
            action: 'get_ordered_list',
        });

        expect(request.url).toBe(
            'http://provider.example/portal.php?type=itv&action=get_ordered_list&JsHttpRequest=1-xml'
        );
        for (const key of [
            'targetId',
            'macAddress',
            'token',
            'serialNumber',
            'skipConnectionGuard',
            '00:1A:79',
        ]) {
            expect(request.url).not.toContain(key);
        }
        expect(request.params).toBeUndefined();
        expect(request.action).toBe('get_ordered_list');
    });

    it('sends the MAC only as the session cookie, next to the STB identity', () => {
        const request = buildStalkerGatewayRequest(PORTAL, {
            macAddress: ` ${MAC} `,
            token: 'synthetic-token',
            type: 'vod',
            action: 'get_categories',
        });

        expect(request.headers).toEqual({
            ...IDENTITY_HEADERS,
            Cookie: SESSION_COOKIE,
            Authorization: 'Bearer synthetic-token',
        });
    });

    it('omits the session cookie without a MAC', () => {
        const request = buildStalkerGatewayRequest(PORTAL, {
            macAddress: '  ',
            action: 'get_categories',
        });

        expect(request.headers).toEqual(IDENTITY_HEADERS);
        expect(request.headers).not.toHaveProperty('Cookie');
    });

    it('sends the serial as the SN header and as sn on get_profile only', () => {
        const query = {
            macAddress: MAC,
            serialNumber: 'SYNTHSN01',
            type: 'stb',
            sn: 'stale',
        };
        const profile = buildStalkerGatewayRequest(PORTAL, {
            ...query,
            action: 'get_profile',
        });
        const list = buildStalkerGatewayRequest(PORTAL, {
            ...query,
            action: 'get_events',
        });

        expect(profile.url).toBe(
            'http://provider.example/portal.php?type=stb&sn=SYNTHSN01&action=get_profile&JsHttpRequest=1-xml'
        );
        expect(list.url).toBe(
            'http://provider.example/portal.php?type=stb&action=get_events&JsHttpRequest=1-xml'
        );
        expect(profile.headers?.['SN']).toBe('SYNTHSN01');
        expect(list.headers?.['SN']).toBe('SYNTHSN01');
    });

    it('presents the cached token in the query of a handshake', () => {
        const handshake = buildStalkerGatewayRequest(PORTAL, {
            macAddress: MAC,
            token: 'CACHEDTOKEN123',
            type: 'stb',
            action: 'handshake',
        });
        const tokenless = buildStalkerGatewayRequest(PORTAL, {
            macAddress: MAC,
            type: 'stb',
            action: 'handshake',
        });

        expect(handshake.url).toBe(
            'http://provider.example/portal.php?type=stb&action=handshake&token=CACHEDTOKEN123&JsHttpRequest=1-xml'
        );
        expect(handshake.headers?.['Authorization']).toBe(
            'Bearer CACHEDTOKEN123'
        );
        expect(tokenless.url).toBe(
            'http://provider.example/portal.php?type=stb&action=handshake&JsHttpRequest=1-xml'
        );
        expect(tokenless.headers).not.toHaveProperty('Authorization');
    });

    it('gives create_link the longer timeout', () => {
        const createLink = buildStalkerGatewayRequest(PORTAL, {
            action: 'create_link',
            type: 'itv',
            cmd: 'ffrt3 http://media.example/ch/1?token=a%3Ab&x=1',
        });

        expect(createLink.timeoutMs).toBe(30000);
        expect(createLink.url).toBe(
            'http://provider.example/portal.php?action=create_link&type=itv' +
                '&cmd=ffrt3%20http://media.example/ch/1?token=a%3Ab%26x=1' +
                '&JsHttpRequest=1-xml'
        );
        expect(
            buildStalkerGatewayRequest(PORTAL, { action: 'get_genres' })
                .timeoutMs
        ).toBe(15000);
        expect(buildStalkerGatewayRequest(PORTAL, {}).timeoutMs).toBe(15000);
    });

    it.each([
        [undefined, true],
        ['false', true],
        ['TRUE', true],
        ['true', false],
        [' true ', false],
    ])(
        'counts towards the connection guard for skipConnectionGuard=%s: %s',
        (skipConnectionGuard, expected) => {
            expect(
                buildStalkerGatewayRequest(PORTAL, {
                    action: 'handshake',
                    skipConnectionGuard,
                }).countsTowardsGuard
            ).toBe(expected);
        }
    );
});

describe('stalkerGatewayReply', () => {
    it('passes a portal answer through with the requested action first', () => {
        expect(
            JSON.stringify(
                stalkerGatewayReply(
                    { action: 'get_genres' },
                    { js: [{ id: '1' }] },
                    'http://provider.example/portal.php?action=get_genres'
                )
            )
        ).toBe('{"action":"get_genres","payload":{"js":[{"id":"1"}]}}');
    });

    it('turns an HTML portal page reached by redirects into the portal-page marker', () => {
        expect(
            stalkerGatewayReply(
                { action: 'handshake' },
                '<!DOCTYPE html><html><body>Portal</body></html>',
                'http://portal.example.test/stalker_portal/c/?mac=00:1A:79:00:00:01'
            )
        ).toEqual({
            action: 'handshake',
            payload: {
                stalkerPortalPage:
                    'http://portal.example.test/stalker_portal/c/',
            },
        });
    });

    it('keeps an HTML body without a final URL as it is', () => {
        expect(stalkerGatewayReply({}, '<html></html>')).toEqual({
            action: undefined,
            payload: '<html></html>',
        });
    });
});
