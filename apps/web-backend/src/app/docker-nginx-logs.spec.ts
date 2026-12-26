import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// `/xtream` and other proxy routes carry the provider login in the query
// string. nginx prints the request line in its access log and in every error
// tied to a request, so both self-hosted configs must keep requests out.
describe.each(['docker/nginx.conf', 'docker/tv/nginx.conf'])(
    'request logging in %s',
    (path) => {
        const config = readFileSync(join(process.cwd(), path), 'utf8').replace(
            /#.*$/gm,
            ''
        );
        const valuesOf = (directive: string) =>
            [
                ...config.matchAll(
                    new RegExp(`^\\s*${directive}\\s+([^;]+);`, 'gm')
                ),
            ].map(([, value]) => value.trim().split(/\s+/));

        it('writes no access log', () => {
            expect(valuesOf('access_log')).toEqual([['off']]);
        });

        it('sends only critical errors to the container log', () => {
            expect(valuesOf('error_log')).toEqual([['/dev/stderr', 'crit']]);
        });

        it('sets both for the whole server, not for one location', () => {
            const beforeLocations = config.slice(
                config.search(/^\s*server\s*\{/m),
                config.search(/^\s*location\s/m)
            );
            expect(beforeLocations).toContain('access_log off;');
            expect(beforeLocations).toMatch(/error_log\s+\/dev\/stderr crit;/);
        });
    }
);
