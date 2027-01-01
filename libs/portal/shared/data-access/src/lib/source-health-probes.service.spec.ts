import { TestBed } from '@angular/core/testing';
import { DataService } from '@iptvnator/services';
import {
    buildHostConnectivityFastFailMessage,
    type PlaylistMeta,
    sourceHealthError,
} from '@iptvnator/shared/interfaces';
import { PortalStatusService } from '@iptvnator/services/portal-status';
import { SourceHealthProbesService } from './source-health-probes.service';

const portal = {
    _id: 'portal',
    title: 'Portal',
    serverUrl: 'http://portal.example',
    username: 'demo',
    password: 'demo',
} as PlaylistMeta;
const paused = () =>
    new Error(buildHostConnectivityFastFailMessage('http://portal.example'));

describe('SourceHealthProbesService', () => {
    const sendIpcEvent = jest.fn();
    const rememberXtreamResponse = jest.fn();
    const check = () =>
        TestBed.inject(SourceHealthProbesService)
            .check(portal, {
                requestId: 'probe',
                deadlineAt: Date.now() + 60_000,
            })
            .catch(sourceHealthError);

    beforeEach(() => {
        sendIpcEvent.mockReset();
        TestBed.configureTestingModule({
            providers: [
                { provide: DataService, useValue: { sendIpcEvent } },
                {
                    provide: PortalStatusService,
                    useValue: { rememberXtreamResponse },
                },
            ],
        });
    });

    it('reports why a portal failed, not the guard its failures opened', async () => {
        sendIpcEvent
            .mockRejectedValueOnce(new Error('connect ECONNREFUSED'))
            .mockRejectedValueOnce(new Error('connect ECONNREFUSED'))
            .mockRejectedValue(paused());

        expect((await check()).reason).toBe('network');
    });

    it('stays inconclusive when the guard refused every request', async () => {
        sendIpcEvent.mockRejectedValue(paused());

        expect((await check()).reason).toBe('paused');
    });

    it('takes the first answer that describes the account', async () => {
        const payload = { user_info: { auth: 1, status: 'Active' } };
        sendIpcEvent
            .mockResolvedValueOnce({ payload: {} })
            .mockResolvedValueOnce({ payload });

        expect((await check()).state).toBe('active');
        expect(sendIpcEvent).toHaveBeenCalledTimes(2);
        expect(rememberXtreamResponse).toHaveBeenCalledWith(
            portal.serverUrl,
            'demo',
            'demo',
            payload,
            undefined
        );
    });

    it('tells refused credentials from an account that is disabled', async () => {
        sendIpcEvent.mockResolvedValue({ payload: { user_info: { auth: 0 } } });
        expect(await check()).toMatchObject({
            state: 'inactive',
            reason: 'auth',
        });

        sendIpcEvent.mockResolvedValue({
            payload: { user_info: { auth: 0, status: 'Disabled' } },
        });
        expect(await check()).toMatchObject({
            confirmedInactive: true,
            reason: 'disabled',
        });
    });

    it('calls a portal that answers without an account invalid', async () => {
        sendIpcEvent.mockResolvedValue({ payload: {} });
        expect((await check()).reason).toBe('invalid');
    });
});
