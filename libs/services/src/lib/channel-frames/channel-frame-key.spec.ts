import { channelFrameKey } from './channel-frame-key';

describe('channelFrameKey', () => {
    it('ignores case and repeated whitespace in the name', () => {
        expect(channelFrameKey('pl-1', '  Sport  1 HD ')).toBe(
            channelFrameKey('pl-1', 'sport 1 hd')
        );
    });

    it('keeps sources apart', () => {
        expect(channelFrameKey('pl-1', 'News')).not.toBe(
            channelFrameKey('pl-2', 'News')
        );
    });

    it('needs both a source and a name', () => {
        expect(channelFrameKey('', 'News')).toBeNull();
        expect(channelFrameKey('pl-1', '  ')).toBeNull();
        expect(channelFrameKey(undefined, undefined)).toBeNull();
    });
});
