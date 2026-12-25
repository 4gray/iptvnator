import { TestBed } from '@angular/core/testing';
import { DataService } from '@iptvnator/services';
import {
    buildHostConnectivityFastFailMessage,
    type PlaylistMeta,
    sourceHealthError,
} from '@iptvnator/shared/interfaces';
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
            providers: [{ provide: DataService, useValue: { sendIpcEvent } }],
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
});
