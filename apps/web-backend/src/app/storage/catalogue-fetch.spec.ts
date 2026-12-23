import {
    HostConnectivityGuard,
    OPEN_DURATION_MS,
} from '@iptvnator/shared/host-health';
import { XTREAM_CLIENT_USER_AGENT } from '@iptvnator/shared/interfaces/provider-gateway';
import type { SourceDefinition } from '@iptvnator/shared/interfaces';
import { storedCatalogueFetcher } from './catalogue-fetch';
import { StubHttpClient } from '../web-backend-app.spec-helpers';

const source: SourceDefinition = {
    kind: 'xtream',
    id: 'synthetic',
    title: 'Synthetic source',
    serverUrl: 'https://provider.invalid',
    username: 'synthetic',
};

describe('stored catalogue provider admission', () => {
    it('fast-fails an open breaker, then permits a half-open connection using defaults', async () => {
        let clock = 1000;
        const guard = new HostConnectivityGuard({ now: () => clock });
        const http = new StubHttpClient();
        const fetch = storedCatalogueFetcher(http, guard);
        const signal = new AbortController().signal;
        for (let i = 0; i < 2; i++) {
            http.queueNetworkError(
                Object.assign(new Error('synthetic refusal'), {
                    code: 'ECONNREFUSED',
                })
            );
            await expect(
                fetch(source, 'movie', 'titles', signal)
            ).rejects.toMatchObject({
                status: 502,
                code: 'catalogue_unavailable',
            });
        }
        http.queueResponse([{ stream_id: 1 }]);
        await expect(
            fetch(source, 'movie', 'titles', signal)
        ).rejects.toMatchObject({
            status: 502,
            code: 'catalogue_unavailable',
        });
        expect(http.requests).toHaveLength(2);
        clock += OPEN_DURATION_MS + 1;
        await expect(fetch(source, 'movie', 'titles', signal)).resolves.toEqual(
            [{ stream_id: 1 }]
        );
        expect(http.requests).toHaveLength(3);
        expect(http.requests[2].params?.password).toBeUndefined();
        expect(http.requests[2]).toMatchObject({
            params: {
                action: 'get_vod_streams',
                username: 'synthetic',
            },
            headers: { 'User-Agent': XTREAM_CLIENT_USER_AGENT },
        });
    });
});
