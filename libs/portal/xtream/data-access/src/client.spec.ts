import { XtreamClient } from './client';

describe('XtreamClient request cancellation', () => {
    const connection = { url: 'https://portal.example' };
    const response = { synthetic: true };

    it('returns a reply from an active request', async () => {
        const send = jest.fn().mockResolvedValue(response);
        const client = new XtreamClient(connection, send);
        const { signal } = new AbortController();

        await expect(client.request('get_vod_info', {}, signal)).resolves.toBe(
            response
        );
    });

    it('skips requests that were already canceled', async () => {
        const send = jest.fn().mockResolvedValue(response);
        const client = new XtreamClient(connection, send);
        const controller = new AbortController();
        controller.abort();

        await expect(
            client.request('get_vod_info', {}, controller.signal)
        ).rejects.toMatchObject({ name: 'AbortError' });
        expect(send).not.toHaveBeenCalled();
    });

    it('rejects a transport reply delivered after cancellation', async () => {
        const controller = new AbortController();
        const client = new XtreamClient(connection, async () => {
            controller.abort();
            return response;
        });

        await expect(
            client.request('get_vod_info', {}, controller.signal)
        ).rejects.toMatchObject({ name: 'AbortError' });
    });
});
