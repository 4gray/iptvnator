import { resolve } from 'node:path';
import {
    requestRouteToken,
    validateTlsFiles,
} from './hosted-cloudflare-setup-route';

const certificatePath = resolve(
    'apps/web-backend/src/app/testing/provider-test.pem'
);
const keyPath = resolve('apps/web-backend/src/app/testing/provider-test.key');
const route = {
    origin: 'https://library.example.test',
    team: 'team',
    audience: 'a'.repeat(64),
    tlsHostname: 'provider.example',
    tlsCaPath: certificatePath,
};
const owned = () => ({ certificatePath, keyPath });

describe('TLS identity check for a selected protected route', () => {
    it('uses the owned matching certificate and key rather than a renderer replacement', () => {
        expect(validateTlsFiles(route, route.tlsHostname, owned)).toEqual({
            certificatePath,
            keyPath,
        });
    });

    it('rejects relative or absent TLS files before loading them', () => {
        expect(() =>
            validateTlsFiles(route, route.tlsHostname, () => undefined)
        ).toThrow('Missing TLS files');
        expect(() =>
            validateTlsFiles(
                route,
                route.tlsHostname,
                owned,
                'relative.pem',
                keyPath
            )
        ).toThrow('Missing TLS files');
        expect(() =>
            validateTlsFiles(
                route,
                route.tlsHostname,
                owned,
                certificatePath,
                'relative.key'
            )
        ).toThrow('Missing TLS files');
    });

    it('does not substitute a different CA or server hostname', () => {
        expect(() =>
            validateTlsFiles(
                { ...route, tlsCaPath: resolve('different-cert.pem') },
                route.tlsHostname,
                owned
            )
        ).toThrow('Origin CA does not match');
        expect(() =>
            validateTlsFiles(
                { ...route, tlsCaPath: '' },
                route.tlsHostname,
                owned
            )
        ).toThrow('Origin CA does not match');
        expect(() =>
            validateTlsFiles(route, 'different.example', owned)
        ).toThrow('Invalid TLS files');
    });
});

describe('protected route credentials', () => {
    it('returns cancellation rather than a token command error when an in-flight request is aborted', async () => {
        const abort = new AbortController();
        const mark = jest.fn();
        const request = jest.fn(async () => {
            abort.abort();
            throw new Error('synthetic interrupted transport');
        });
        const active = {
            cli: {
                authorize: jest.fn(async () => undefined),
                request,
                dispose: jest.fn(async () => undefined),
            },
            abort,
            account: 'synthetic-account',
            tunnel: 'synthetic-tunnel',
            routes: [route],
        };
        await expect(requestRouteToken(active, mark)).resolves.toEqual({
            result: { stage: 'cancelled' },
        });
        expect(request).toHaveBeenCalledWith(
            ['tunnels', 'token', 'get', active.tunnel],
            abort.signal,
            active.account
        );
        expect(mark).toHaveBeenCalledWith('credential-request');
    });
});
