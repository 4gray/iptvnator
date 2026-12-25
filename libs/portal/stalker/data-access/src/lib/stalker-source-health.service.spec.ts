import { TestBed } from '@angular/core/testing';
import { DataService } from '@iptvnator/services';
import { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { StalkerSourceHealthService } from './stalker-source-health.service';
import { StalkerSessionService } from './stalker-session.service';
import { StalkerPortalRepairService } from './stalker-portal-repair.service';

describe('Stalker source health', () => {
    let request: jest.Mock;
    let ensureToken: jest.Mock;
    let applyOverride: jest.Mock;
    let service: StalkerSourceHealthService;
    const simple = {
        _id: 'a',
        portalUrl: 'https://portal.test/portal.php',
        macAddress: '00:1A:79:00:00:01',
    } as PlaylistMeta;
    const context = () => ({
        requestId: 'health',
        deadlineAt: Date.now() + 5000,
    });
    beforeEach(() => {
        request = jest.fn();
        ensureToken = jest.fn().mockResolvedValue({ token: 'existing' });
        applyOverride = jest.fn((playlist: PlaylistMeta) => playlist);
        TestBed.configureTestingModule({
            providers: [
                StalkerSourceHealthService,
                { provide: DataService, useValue: { sendIpcEvent: request } },
                { provide: StalkerSessionService, useValue: { ensureToken } },
                {
                    provide: StalkerPortalRepairService,
                    useValue: { applyOverride },
                },
            ],
        });
        service = TestBed.inject(StalkerSourceHealthService);
    });
    it('checks a simple portal without repair or catalog requests', async () => {
        request.mockResolvedValue({ js: { account_info: { status: 1 } } });
        expect((await service.check(simple, context())).state).toBe('active');
        expect(request).toHaveBeenCalledWith(
            'STALKER_REQUEST',
            expect.objectContaining({
                params: expect.objectContaining({ action: 'get_main_info' }),
                probe: expect.any(Object),
                silent: true,
            })
        );
    });
    it('uses a successful catalog response when account info is unsupported', async () => {
        request
            .mockRejectedValueOnce(new Error('HTTP Error 404: Not Found'))
            .mockResolvedValueOnce({ js: [] });

        await expect(service.check(simple, context())).resolves.toMatchObject({
            state: 'active',
            reason: 'available',
        });
        expect(request).toHaveBeenNthCalledWith(
            2,
            'STALKER_REQUEST',
            expect.objectContaining({
                params: expect.objectContaining({
                    type: 'itv',
                    action: 'get_genres',
                }),
            })
        );
    });
    it('uses the catalog when a simple portal returns an empty account-info body', async () => {
        request
            .mockResolvedValueOnce('')
            .mockResolvedValueOnce({ js: [{ id: '1', title: 'News' }] });

        await expect(service.check(simple, context())).resolves.toMatchObject({
            state: 'active',
            reason: 'available',
        });
        expect(request).toHaveBeenCalledTimes(2);
    });
    it.each([
        ['a refused token', 'Authorization failed.', 'inactive', 'auth'],
        ['an empty body', '', 'unavailable', 'auth'],
        ['no portal data', { js: false }, 'unavailable', 'invalid'],
    ])(
        'stays not active when the catalog answers with %s',
        async (_name, catalog, state, reason) => {
            request
                .mockResolvedValueOnce({ js: [] })
                .mockResolvedValueOnce(catalog);

            await expect(
                service.check(simple, context())
            ).resolves.toMatchObject({ state, reason });
            expect(request).toHaveBeenCalledTimes(2);
        }
    );
    it('does not ask the catalog about a disabled or expired account', async () => {
        request
            .mockResolvedValueOnce({ js: { status: 0 } })
            .mockResolvedValueOnce({ js: { end_date: '2001-01-01' } });

        expect((await service.check(simple, context())).state).toBe('inactive');
        expect((await service.check(simple, context())).state).toBe('expired');
        expect(request).toHaveBeenCalledTimes(2);
    });
    it('does not replace explicit authentication failures with catalog success', async () => {
        request
            .mockResolvedValueOnce({ js: 'Authorization failed.' })
            .mockResolvedValueOnce({ js: [] });

        await expect(service.check(simple, context())).resolves.toMatchObject({
            state: 'inactive',
            reason: 'auth',
        });
        expect(request).toHaveBeenCalledTimes(1);
    });
    it('does not replace HTTP authentication failures with catalog success', async () => {
        request
            .mockRejectedValueOnce(new Error('HTTP Error 401: Unauthorized'))
            .mockResolvedValueOnce({ js: [] });

        await expect(service.check(simple, context())).resolves.toMatchObject({
            state: 'inactive',
            reason: 'auth',
        });
        expect(request).toHaveBeenCalledTimes(1);
    });
    it('checks the token mode a catalog repair proved for a stale token-free row', async () => {
        applyOverride.mockImplementation((playlist: PlaylistMeta) => ({
            ...playlist,
            isFullStalkerPortal: true,
        }));
        request.mockResolvedValue({ js: { id: '1' } });
        expect((await service.check(simple, context())).state).toBe('active');
        expect(ensureToken).toHaveBeenCalledWith(
            expect.objectContaining({ isFullStalkerPortal: true })
        );
        expect(request).toHaveBeenCalledWith(
            'STALKER_REQUEST',
            expect.objectContaining({
                params: expect.objectContaining({ action: 'get_profile' }),
            })
        );
    });
    it('only confirms explicit account status or expiry', async () => {
        request.mockResolvedValueOnce({ js: { account_info: { status: 0 } } });
        expect((await service.check(simple, context())).confirmedInactive).toBe(
            true
        );
        request.mockResolvedValueOnce({ js: { login: 'user' } });
        expect((await service.check(simple, context())).confirmedInactive).toBe(
            false
        );
    });
    it('times out only the health consumer while shared cold authentication continues', async () => {
        jest.useFakeTimers();
        try {
            let resolve!: (value: { token: string }) => void;
            const shared = new Promise<{ token: string }>((r) => {
                resolve = r;
            });
            ensureToken.mockReturnValue(shared);
            const full = { ...simple, isFullStalkerPortal: true };
            const check = service.check(full, context());
            jest.advanceTimersByTime(5000);
            await expect(check).rejects.toThrow('timeout');
            expect(ensureToken.mock.calls[0]).toHaveLength(1);
            resolve({ token: 'foreground-token' });
            await expect(shared).resolves.toEqual({
                token: 'foreground-token',
            });
            expect(request).not.toHaveBeenCalled();
        } finally {
            jest.useRealTimers();
        }
    });
    it('does not send a new request after cancellation', async () => {
        const controller = new AbortController();
        controller.abort();
        await expect(
            service.check(simple, context(), controller.signal)
        ).rejects.toThrow('cancelled');
        expect(request).not.toHaveBeenCalled();
    });
});
