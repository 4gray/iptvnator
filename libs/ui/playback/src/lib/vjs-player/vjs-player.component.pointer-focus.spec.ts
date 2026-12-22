import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { WEB_PLAYER_SHARED_CONTROLS } from '../player-controls/web-player-controls.flag';
import type { VjsPlayerComponent as VjsPlayerComponentInstance } from './vjs-player.component';
import type { VideoJsPlayer } from './vjs-player.types';

const videoJsMock = vi.fn();

vi.doMock('video.js', () => ({ default: videoJsMock }));
vi.doMock('videojs-contrib-quality-levels', () => ({}));
vi.doMock('videojs-quality-selector-hls', () => ({}));
vi.doMock('mpegts.js', () => ({
    default: {
        Events: { ERROR: 'error' },
        createPlayer: vi.fn(),
        isSupported: vi.fn(() => false),
    },
}));

// Real `attachVjsPointerFocusRelease` is exercised through the shell so the
// test proves both the ngAfterViewInit wiring (the view child must be
// resolved) and that the shared-controls guard and teardown behave.
describe('VjsPlayerComponent pointer focus release wiring', () => {
    let VjsPlayerComponent: typeof import('./vjs-player.component').VjsPlayerComponent;
    let fixture: ComponentFixture<VjsPlayerComponentInstance>;

    beforeAll(async () => {
        ({ VjsPlayerComponent } = await import('./vjs-player.component'));
    });

    beforeEach(() => {
        videoJsMock.mockReset().mockImplementation(() => createPlayerMock());
    });

    afterEach(() => {
        fixture?.destroy();
    });

    const mount = async (sharedControls: boolean) => {
        await TestBed.configureTestingModule({
            imports: [VjsPlayerComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: WEB_PLAYER_SHARED_CONTROLS,
                    useValue: sharedControls,
                },
            ],
        }).compileComponents();
        fixture = TestBed.createComponent(VjsPlayerComponent);
        fixture.componentRef.setInput('options', {
            sources: [{ src: 'https://example.test/movie.mp4' }],
        });
        fixture.detectChanges();
        return fixture.nativeElement.querySelector(
            '.vjs-player-shell'
        ) as HTMLElement;
    };

    /**
     * A control bar with a button — the mocked player renders neither, and
     * the release is scoped to `.vjs-control-bar`, so the test owns both.
     */
    const addControl = (shell: HTMLElement) => {
        const bar = document.createElement('div');
        bar.className = 'vjs-control-bar';
        const button = document.createElement('button');
        bar.appendChild(button);
        shell.appendChild(bar);
        return button;
    };

    const pressAndFocus = (shell: HTMLElement, control: HTMLElement) => {
        shell.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
        control.focus();
    };

    it('releases the focus a pointer press leaves on a control (attach reached the resolved shell)', async () => {
        const shell = await mount(false);
        const control = addControl(shell);

        pressAndFocus(shell, control);

        expect(document.activeElement).not.toBe(control);
    });

    it('leaves the control focused after the component is destroyed', async () => {
        const shell = await mount(false);
        const control = addControl(shell);
        fixture.destroy();

        pressAndFocus(shell, control);

        expect(document.activeElement).toBe(control);
    });

    it('does not attach when shared controls own the surface', async () => {
        const shell = await mount(true);
        const control = addControl(shell);

        pressAndFocus(shell, control);

        expect(document.activeElement).toBe(control);
    });
});

function createPlayerMock(): VideoJsPlayer {
    const player = {
        on: vi.fn(),
        off: vi.fn(),
        ready: vi.fn(),
        getChild: vi.fn(() => null),
        audioTracks: vi.fn(() => null),
        textTracks: vi.fn(() => null),
        currentTime: vi.fn(() => 0),
        duration: vi.fn(() => 0),
        error: vi.fn(() => null),
        paused: vi.fn(() => true),
        play: vi.fn(() => Promise.resolve()),
        pause: vi.fn(),
        volume: vi.fn(() => 1),
        muted: vi.fn(() => false),
        src: vi.fn(),
        reset: vi.fn(),
        dispose: vi.fn(),
        isFullscreen: vi.fn(() => false),
        requestFullscreen: vi.fn(),
        exitFullscreen: vi.fn(),
        controlBar: { getChild: vi.fn(() => null) },
    };
    return player as unknown as VideoJsPlayer;
}
