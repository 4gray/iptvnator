import { channelFrameDatabaseName } from './channel-frame-idb';

let profile = 'iptvnator';
jest.mock('../source-sync/source-connection', () => ({
    sourceProfileName: () => profile,
}));

describe('channelFrameDatabaseName', () => {
    it('keeps the plain name on the device and one database per server', () => {
        profile = 'iptvnator';
        expect(channelFrameDatabaseName()).toBe('iptvnator-channel-frames');
        profile = 'iptvnator-server:a1';
        expect(channelFrameDatabaseName()).toBe(
            'iptvnator-channel-frames:iptvnator-server:a1'
        );
    });
});
