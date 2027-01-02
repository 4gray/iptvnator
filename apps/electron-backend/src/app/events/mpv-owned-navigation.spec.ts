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

    it('rejects malformed entry identities and failed playlist subscriptions', () => {
        for (const entryId of [0, -1, 0.5, Number.MAX_VALUE]) {
            const owner = new MpvOwnedNavigation(entryId, 100);
            expect(owner.acceptsState()).toBe(false);
            expect(owner.requestNext()).toBe(false);
        }
        const owner = new MpvOwnedNavigation(42, 100);
        owner.observe({ request_id: 100, error: 'property unavailable' });
        expect(owner.acceptsState()).toBe(false);
    });

    it('ignores early or unrelated events and retires repeated or foreign starts', () => {
        const owner = new MpvOwnedNavigation(42, 100);
        owner.observe({ event: 'start-file', playlist_entry_id: 99 });
        owner.observe({ event: 'file-loaded' });
        expect(owner.acceptsState()).toBe(true);
        expect(owner.requestNext()).toBe(false);
        owner.observe({ event: 'start-file', playlist_entry_id: 42 });
        owner.observe({ event: 'start-file', playlist_entry_id: 42 });
        expect(owner.acceptsState()).toBe(false);

        const foreign = loaded();
        foreign.observe({ event: 'start-file', playlist_entry_id: 99 });
        expect(foreign.requestNext()).toBe(false);
        expect(foreign.acceptsState()).toBe(false);

        const shutdown = loaded();
        shutdown.observe({ event: 'shutdown' });
        expect(shutdown.requestNext()).toBe(false);
        expect(shutdown.acceptsState()).toBe(false);
    });

    it('retires malformed playlist observations without accepting controls', () => {
        for (const data of [null, [], [null], [42], [{ id: 99 }]]) {
            const owner = loaded();
            owner.observe({
                event: 'property-change',
                id: 100,
                name: 'playlist',
                data,
            });
            expect(owner.acceptsState()).toBe(false);
            expect(owner.requestNext()).toBe(false);
        }
        const owner = loaded();
        owner.observe({
            event: 'property-change',
            id: 100,
            name: 'another-property',
            data: [{ id: 42 }],
        });
        expect(owner.acceptsState()).toBe(false);
    });

    it('falls back only to an exact natural EOF and suppresses repeated autoplay messages', () => {
        const owner = loaded();
        expect(
            owner.observe({
                event: 'end-file',
                playlist_entry_id: 99,
                reason: 'eof',
            })
        ).toBeUndefined();
        expect(owner.requestNext()).toBe(true);
        expect(
            owner.observe({
                event: 'end-file',
                playlist_entry_id: 42,
                reason: 'eof',
            })
        ).toBe('ended');
        expect(
            owner.observe({
                event: 'end-file',
                playlist_entry_id: 42,
                reason: 'eof',
            })
        ).toBeUndefined();

        const stopped = loaded();
        expect(
            stopped.observe({
                event: 'end-file',
                playlist_entry_id: 42,
                reason: 'stop',
            })
        ).toBeUndefined();
        expect(stopped.acceptsState()).toBe(false);

        const active = loaded();
        for (const event of [
            { event: 'client-message', args: null },
            { event: 'client-message', args: ['iptvnator-next'] },
            {
                event: 'client-message',
                playlist_entry_id: 99,
                args: ['iptvnator-next', '42'],
            },
            { event: 'client-message', args: ['unrecognized', '42'] },
        ])
            expect(active.observe(event)).toBeUndefined();
        expect(
            active.observe({
                event: 'client-message',
                args: ['iptvnator-autoplay', '42'],
            })
        ).toBe('autoplay-requested');
        expect(
            active.observe({
                event: 'client-message',
                args: ['iptvnator-autoplay', '42'],
            })
        ).toBeUndefined();
        expect(
            active.observe({
                event: 'client-message',
                args: ['iptvnator-cancel-autoplay', '42'],
            })
        ).toBe('cancel-autoplay');
        expect(
            active.observe({
                event: 'client-message',
                args: ['iptvnator-cancel-autoplay', '42'],
            })
        ).toBeUndefined();
    });
});
