import {
    parseAccessTeam,
    parseTunnelToken,
    validCloudflareAccountFields,
} from './cloudflare-guided-setup';

describe('guided Cloudflare values', () => {
    it.each([
        'synthetic-token-1234',
        'cloudflared.exe service install synthetic-token-1234',
        'cloudflared tunnel run --token synthetic-token-1234',
    ])(
        'accepts raw token or documented command without executing it',
        (input) => expect(parseTunnelToken(input)).toBe('synthetic-token-1234')
    );
    it.each([
        'short',
        'cloudflared.exe service install synthetic-token-1234; calc',
        'cloudflared tunnel run --token synthetic-token-1234 --url evil.test',
        '$(some-command)',
        'cloudflared.exe service install synthetic-token-1234\nother',
    ])('rejects arbitrary command text', (value) =>
        expect(parseTunnelToken(value)).toBeUndefined()
    );
    it('only accepts exact Access team domain and valid public origin/audience', () => {
        expect(parseAccessTeam('https://my-team.cloudflareaccess.com/')).toBe(
            'my-team'
        );
        expect(parseAccessTeam('my-team')).toBe('my-team');
        expect(
            parseAccessTeam('my-team.cloudflareaccess.com.evil.test')
        ).toBeUndefined();
        expect(
            validCloudflareAccountFields(
                'https://library.example.test',
                'my-team',
                'a'.repeat(64)
            )
        ).toBe(true);
        expect(
            validCloudflareAccountFields(
                'https://user:password@library.example.test',
                'my-team',
                'a'.repeat(64)
            )
        ).toBe(false);
        expect(
            validCloudflareAccountFields(
                'https://library.example.test',
                'my-team',
                'not-an-audience'
            )
        ).toBe(false);
    });
});
