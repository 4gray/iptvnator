import { syncChangeFlag } from './sync-change-flag';

describe('syncChangeFlag', () => {
    it('repaints once per reported change and stays quiet on idle polls', async () => {
        const listener = jest.fn();
        const repaint = jest.fn(async () => undefined);
        window.addEventListener('synthetic-sync-changed', listener);
        try {
            const flag = syncChangeFlag('synthetic-sync-changed');
            await flag.publish(repaint);
            expect(repaint).not.toHaveBeenCalled();

            flag.announce();
            expect(listener).toHaveBeenCalledTimes(1);
            await flag.publish(repaint);
            await flag.publish(repaint);
            expect(repaint).toHaveBeenCalledTimes(1);

            flag.mark();
            expect(listener).toHaveBeenCalledTimes(1);
            await flag.publish(repaint);
            expect(repaint).toHaveBeenCalledTimes(2);
        } finally {
            window.removeEventListener('synthetic-sync-changed', listener);
        }
    });

    it('retries a repaint that failed on the next poll', async () => {
        const flag = syncChangeFlag('synthetic-sync-changed');
        const repaint = jest
            .fn<Promise<unknown>, []>()
            .mockRejectedValueOnce(new Error('Synthetic projection failure'))
            .mockResolvedValue(undefined);
        flag.mark();
        await expect(flag.publish(repaint)).rejects.toThrow(
            'Synthetic projection failure'
        );
        await flag.publish(repaint);
        await flag.publish(repaint);
        expect(repaint).toHaveBeenCalledTimes(2);
    });
});
