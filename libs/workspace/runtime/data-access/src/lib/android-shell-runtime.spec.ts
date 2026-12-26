import { isAndroidShellRuntime } from './android-shell-runtime';

describe('isAndroidShellRuntime', () => {
    const classes = document.documentElement.classList;
    const scope = window as unknown as Record<string, unknown>;

    afterEach(() => {
        classes.remove('android-tv-shell', 'tv-shell', 'couch-mode');
        Reflect.deleteProperty(scope, 'TvShell');
        Reflect.deleteProperty(scope, 'HostedAccessApi');
    });

    it('is false in a plain browser window', () => {
        expect(isAndroidShellRuntime()).toBe(false);
    });

    it('detects the native bridge before the layout classes exist', () => {
        scope['TvShell'] = { postMessage: () => undefined };
        expect(isAndroidShellRuntime()).toBe(true);
    });

    it('ignores a bridge object without postMessage', () => {
        scope['TvShell'] = {};
        expect(isAndroidShellRuntime()).toBe(false);
    });

    it('detects the hosted access API', () => {
        scope['HostedAccessApi'] = {};
        expect(isAndroidShellRuntime()).toBe(true);
    });

    it.each(['android-tv-shell', 'tv-shell'])(
        'detects the %s layout class',
        (name) => {
            classes.add(name);
            expect(isAndroidShellRuntime()).toBe(true);
        }
    );

    it('does not take the desktop couch mode for the TV Shell', () => {
        classes.add('tv-shell', 'couch-mode');
        expect(isAndroidShellRuntime()).toBe(false);
    });
});
