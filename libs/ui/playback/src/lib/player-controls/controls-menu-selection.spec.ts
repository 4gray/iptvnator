import type { Mock, Mocked } from 'vitest';
import { ControlsMenuSelection } from './controls-menu-selection';
import type { PlayerControlsCommands } from './player-controls.model';

describe('ControlsMenuSelection', () => {
    let commands: Mocked<PlayerControlsCommands>;
    let revealSticky: Mock;
    let selection: ControlsMenuSelection;

    beforeEach(() => {
        commands = {
            togglePlay: vi.fn(),
            seekTo: vi.fn(),
            seekBy: vi.fn(),
            setVolume: vi.fn(),
            setAudioTrack: vi.fn(),
            setSubtitleTrack: vi.fn(),
            addExternalSubtitleFile: vi.fn(),
            setSubtitleDelay: vi.fn(),
            setSubtitleStyle: vi.fn(),
            setQualityLevel: vi.fn(),
            setPlaybackSpeed: vi.fn(),
            setVideoFit: vi.fn(),
            setAspectRatio: vi.fn(),
            toggleRecording: vi.fn(),
            togglePictureInPicture: vi.fn(),
            jumpToLiveEdge: vi.fn(),
            setPictureAdjustments: vi.fn(),
        };
        revealSticky = vi.fn();
        selection = new ControlsMenuSelection({
            commands: () => commands,
            revealSticky,
        });
    });

    it('selects an audio track: reveal sticky, then the command', () => {
        selection.audioTrack(3);

        expect(revealSticky).toHaveBeenCalledTimes(1);
        expect(commands.setAudioTrack).toHaveBeenCalledWith(3);
    });

    it.each([
        ['subtitleTrack', -1, 'setSubtitleTrack'],
        ['qualityLevel', -1, 'setQualityLevel'],
        ['speed', 1.5, 'setPlaybackSpeed'],
        ['aspect', '16:9', 'setAspectRatio'],
    ] as const)('routes %s to the engine command', (method, value, command) => {
        (selection[method] as (arg: unknown) => void)(value);

        expect(revealSticky).toHaveBeenCalledTimes(1);
        expect(commands[command]).toHaveBeenCalledWith(value);
    });

    it('opens the subtitle file picker', () => {
        selection.externalSubtitle();

        expect(commands.addExternalSubtitleFile).toHaveBeenCalledTimes(1);
    });
});
