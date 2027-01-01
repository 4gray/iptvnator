import { APP_UPDATE_GET_RELEASE_NOTES } from '@iptvnator/shared/interfaces';
import { handleBridgeInvoke } from './bridge-invoke-handler';

describe('handleBridgeInvoke', () => {
    it('registers the handler on the mapped channel of the bridge method', async () => {
        const handle = jest.fn();
        const notes = { version: '1.0.0', body: '' };

        handleBridgeInvoke({ handle }, 'getAppUpdateReleaseNotes', () =>
            Promise.resolve(notes as never)
        );

        expect(handle).toHaveBeenCalledWith(
            APP_UPDATE_GET_RELEASE_NOTES,
            expect.any(Function)
        );
        await expect(handle.mock.calls[0][1]({}, {})).resolves.toBe(notes);
    });
});
