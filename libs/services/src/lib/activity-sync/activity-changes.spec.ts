describe('activity change announcements', () => {
    const original = globalThis.BroadcastChannel;
    afterEach(() => {
        globalThis.BroadcastChannel = original;
        jest.resetModules();
    });

    it('reaches views in sibling windows without echoing back', async () => {
        const channels: {
            onmessage?: () => void;
            postMessage: jest.Mock;
        }[] = [];
        globalThis.BroadcastChannel = jest.fn(() => {
            const channel = { postMessage: jest.fn() };
            channels.push(channel);
            return channel;
        }) as unknown as typeof BroadcastChannel;
        const { announceActivityChange, observeActivityChanges } =
            await import('./activity-changes');
        const refresh = jest.fn();
        const stop = observeActivityChanges(refresh);

        announceActivityChange();
        expect(refresh).toHaveBeenCalledTimes(1);
        expect(channels).toHaveLength(1);
        expect(channels[0].postMessage).toHaveBeenCalledTimes(1);

        // A sibling's announcement arrives on the channel and stays local.
        channels[0].onmessage?.();
        expect(refresh).toHaveBeenCalledTimes(2);
        expect(channels[0].postMessage).toHaveBeenCalledTimes(1);
        stop();
    });

    it('still announces locally where windows cannot be reached', async () => {
        globalThis.BroadcastChannel =
            undefined as unknown as typeof BroadcastChannel;
        const { announceActivityChange, observeActivityChanges } =
            await import('./activity-changes');
        const refresh = jest.fn();
        const stop = observeActivityChanges(refresh);
        announceActivityChange();
        expect(refresh).toHaveBeenCalledTimes(1);
        stop();
    });
});
