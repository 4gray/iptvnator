const mockResolveExternalStreamUserAgent = jest.fn();

jest.mock('../services/mag-user-agent-retry', () => ({
    resolveExternalStreamUserAgent: (...args: unknown[]) =>
        mockResolveExternalStreamUserAgent(...args),
}));
jest.mock('../services/stalker-playback-context.service', () => ({
    getStalkerPlaybackContextHeaders: () => undefined,
}));

import {
    adaptExternalStreamUserAgent,
    inSelectionOrder,
} from './external-player-playback-request';

describe('adaptExternalStreamUserAgent', () => {
    const QT_UA = 'Mozilla/5.0 (QtEmbedded; U; Linux; C) MAG250';
    const request = {
        url: 'http://portal.example/live/1.ts',
        title: 'Synthetic',
        headers: {
            'user-agent': QT_UA,
            Cookie: 'mac=00%3A1A%3A79%3A00%3A00%3A01',
        },
    };

    beforeEach(() => mockResolveExternalStreamUserAgent.mockReset());

    it('replaces every UA form when the probe picks another UA', async () => {
        mockResolveExternalStreamUserAgent.mockResolvedValue('SHORT');

        await expect(adaptExternalStreamUserAgent(request)).resolves.toEqual({
            ...request,
            userAgent: 'SHORT',
            headers: {
                Cookie: 'mac=00%3A1A%3A79%3A00%3A00%3A01',
                'User-Agent': 'SHORT',
            },
        });
        expect(mockResolveExternalStreamUserAgent).toHaveBeenCalledWith(
            request.url,
            QT_UA,
            request.headers
        );
    });

    it('sets the UA header when the request carried only an explicit UA', async () => {
        mockResolveExternalStreamUserAgent.mockResolvedValue('SHORT');
        const explicit = { url: request.url, userAgent: QT_UA };

        await expect(adaptExternalStreamUserAgent(explicit)).resolves.toEqual({
            ...explicit,
            userAgent: 'SHORT',
            headers: { 'User-Agent': 'SHORT' },
        });
    });

    it('returns the request untouched when the UA stays', async () => {
        mockResolveExternalStreamUserAgent.mockResolvedValue(QT_UA);

        await expect(adaptExternalStreamUserAgent(request)).resolves.toBe(
            request
        );
    });
});

describe('inSelectionOrder', () => {
    it('hands requests over in selection order whatever order probes finish in', async () => {
        const launched: string[] = [];
        let finishFirst!: (value: string) => void;
        const slowFirst = new Promise<string>((resolve) => {
            finishFirst = resolve;
        });
        const launch = async (work: Promise<string>) =>
            launched.push(await inSelectionOrder(work));

        const first = launch(slowFirst);
        const second = launch(Promise.resolve('second'));
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(launched).toEqual([]);

        finishFirst('first');
        await Promise.all([first, second]);
        expect(launched).toEqual(['first', 'second']);
    });

    it('does not let a failed request block the next one', async () => {
        await expect(
            inSelectionOrder(Promise.reject(new Error('synthetic')))
        ).rejects.toThrow('synthetic');
        await expect(inSelectionOrder(Promise.resolve('next'))).resolves.toBe(
            'next'
        );
    });
});
