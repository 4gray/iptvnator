jest.mock('./store.service', () => ({
    EMBEDDED_MPV_AUTO_RECONNECT: 'autoReconnect',
    EMBEDDED_MPV_EXTRA_OPTIONS: 'extraOptions',
    store: { get: jest.fn() },
}));
jest.mock('./embedded-mpv-autosync-script', () => ({
    embeddedMpvAutosyncOption: () => 'scripts=C:/data/autosync.lua',
}));

import { withAutosyncScript } from './embedded-mpv-session-options';

describe('withAutosyncScript', () => {
    it('loads the auto-sync script ahead of the user options on Windows', () => {
        expect(withAutosyncScript(['volume=50'], 'win32')).toEqual([
            'scripts=C:/data/autosync.lua',
            'volume=50',
        ]);
    });

    it.each(['darwin', 'linux'] as NodeJS.Platform[])(
        'leaves the options alone on %s, whose runtime has no Lua',
        (platform) => {
            expect(withAutosyncScript(['volume=50'], platform)).toEqual([
                'volume=50',
            ]);
        }
    );
});
