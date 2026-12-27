import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TvAccessSession } from '@iptvnator/tv/util';
import {
    aId,
    bId,
    media,
    server,
    setup,
    signal,
} from './profile-runtime-fixture';

test(
    'return to Default permits a queued Cloudflare credential rotation during verification',
    { timeout: 2000 },
    async (t) => {
        server(t);
        const { repo, storage } = await setup(t);
        const previous: TvAccessSession = {
            origin: 'https://library.example',
            instanceId: 'inst-1',
            deviceKey: 'd'.repeat(43),
            provider: 'https://fixture.cloudflareaccess.com/oauth/token',
            clientId: 'synthetic-client',
            accessToken: 'old-access',
            refreshToken: 'old-refresh',
            expiresAt: Date.now() + 500000,
        };
        const next = {
            ...previous,
            accessToken: 'new-access',
            refreshToken: 'new-refresh',
        };
        await repo.update((data) => {
            assert.ok(data.library);
            return {
                ...data,
                library: {
                    ...data.library,
                    url: previous.origin + '/api',
                    access: previous,
                },
            };
        });
        await repo.activateProfile(bId, '', signal(), () => undefined);
        await repo.update((data) => ({ ...data, favorites: [media('Named')] }));
        let retired = 0;
        await repo.returnToDefault(
            () => undefined,
            () => retired++,
            () => repo.renewCloudflare(previous, next)
        );
        assert.equal(retired, 1);
        assert.equal(repo.isNamedProfile, false);
        assert.equal(repo.data.favorites[0].title, 'Default');
        assert.deepEqual(repo.data.library?.access, next);
        assert.deepEqual((await storage.read()).library?.access, next);
    }
);

test(
    'late Default verification cannot retire a newer profile or an aborted choice',
    { timeout: 2000 },
    async (t) => {
        server(t);
        const { repo } = await setup(t);
        await repo.activateProfile(bId, '', signal(), () => undefined);
        let release!: () => void;
        let entered!: () => void;
        const began = new Promise<void>((resolve) => {
            entered = resolve;
        });
        const held = new Promise<void>((resolve) => {
            release = resolve;
        });
        let retired = 0;
        const operation = repo.returnToDefault(
            () => undefined,
            () => retired++,
            async () => {
                entered();
                await held;
            }
        );
        const rejected = assert.rejects(operation, /no longer active/);
        await began;
        await repo.activateProfile(aId, '1234', signal(), () => undefined);
        release();
        await rejected;
        assert.equal(repo.activeProfile?.id, aId);
        assert.equal(retired, 0);
        const abort = new AbortController();
        await assert.rejects(
            repo.returnToDefault(
                () => undefined,
                () => retired++,
                async () => {
                    abort.abort();
                },
                abort.signal
            )
        );
        assert.equal(repo.activeProfile?.id, aId);
        assert.equal(retired, 0);
    }
);
