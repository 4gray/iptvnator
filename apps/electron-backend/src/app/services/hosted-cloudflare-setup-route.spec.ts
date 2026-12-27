import { resolve } from 'node:path';
import { validateTlsFiles } from './hosted-cloudflare-setup-route';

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
