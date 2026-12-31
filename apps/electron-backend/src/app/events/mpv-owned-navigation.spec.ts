import { MpvOwnedNavigation } from './mpv-owned-navigation';

describe('held stock MPV episode navigation', () => {
    function loaded() {
        const owner = new MpvOwnedNavigation(42, 100, 101);
        owner.observe({ request_id: 100, error: 'success' });
        owner.observe({ request_id: 101, error: 'success' });
        owner.observe({
            event: 'property-change',
            id: 101,
            name: 'eof-reached',
            data: true,
        });
        owner.observe({ event: 'start-file', playlist_entry_id: 42 });
        owner.observe({ event: 'file-loaded' });
        owner.observe({
            event: 'property-change',
            id: 100,
            name: 'playlist',
            data: [{ id: 42 }],
        });
        owner.observe({
            event: 'client-message',
            args: ['iptvnator-managed-ready', '42'],
        });
        return owner;
    }
    const eof = (data: boolean) => ({
        event: 'property-change',
        id: 101,
        name: 'eof-reached',
        data,
    });
    it('emits a fresh held EOF once, and keeps manual Previous/Next', () => {
        const owner = loaded();
        expect(owner.observe(eof(true))).toBeUndefined();
        owner.observe(eof(false));
        expect(owner.observe(eof(true))).toBe('ended');
        expect(owner.observe(eof(true))).toBeUndefined();
        owner.observe(eof(false));
        expect(owner.observe(eof(true))).toBeUndefined();
        expect(
            owner.observe({
                event: 'client-message',
                args: ['iptvnator-previous', '42'],
            })
        ).toBe('previous-requested');
        expect(
            owner.observe({
                event: 'client-message',
                args: ['iptvnator-next', '42'],
            })
        ).toBe('next-requested');
        expect(
            owner.observe({
                event: 'end-file',
                playlist_entry_id: 42,
                reason: 'eof',
            })
        ).toBeUndefined();
    });
    it('Cancel suppresses countdown/EOF only for this exact entry', () => {
        const owner = loaded();
        owner.observe(eof(false));
        expect(
            owner.observe({
                event: 'client-message',
                args: ['iptvnator-cancel-autoplay', '99'],
            })
        ).toBeUndefined();
        expect(
            owner.observe({
                event: 'client-message',
                args: ['iptvnator-cancel-autoplay', '42'],
            })
        ).toBe('cancel-autoplay');
        expect(
            owner.observe({
                event: 'client-message',
                args: ['iptvnator-autoplay', '42'],
            })
        ).toBeUndefined();
        expect(owner.observe(eof(true))).toBeUndefined();
        expect(
            owner.observe({
                event: 'client-message',
                args: ['iptvnator-next', '42'],
            })
        ).toBe('next-requested');
        expect(
            loaded().observe({
                event: 'client-message',
                args: ['iptvnator-autoplay', '42'],
            })
        ).toBe('autoplay-requested');
    });
    it('foreign playlist mutation and unexpected script retirement fence all controls', () => {
        const owner = loaded();
        owner.observe({
            event: 'property-change',
            id: 100,
            name: 'playlist',
            data: [{ id: 42 }, { id: 43 }],
        });
        expect(
            owner.observe({
                event: 'client-message',
                args: ['iptvnator-next', '42'],
            })
        ).toBeUndefined();
        expect(owner.acceptsState()).toBe(false);
        const other = loaded();
        other.observe({
            event: 'client-message',
            args: ['iptvnator-managed-retired', '42'],
        });
        expect(other.requestNext()).toBe(false);
    });
});
