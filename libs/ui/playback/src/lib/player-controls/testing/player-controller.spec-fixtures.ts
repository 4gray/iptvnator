import { signal, type WritableSignal } from '@angular/core';
import type { Mocked } from 'vitest';
import {
    DEFAULT_PLAYER_CAPABILITIES,
    createEmptyControlsState,
} from '../player-controls-defaults';
import type {
    PlayerController,
    PlayerControlsCapabilities,
    PlayerControlsCommands,
    PlayerControlsState,
} from '../player-controls.model';

export function createFakeController() {
    const capabilities: WritableSignal<PlayerControlsCapabilities> = signal({
        ...DEFAULT_PLAYER_CAPABILITIES,
    });
    const state: WritableSignal<PlayerControlsState> = signal(
        createEmptyControlsState()
    );
    const commands: Mocked<PlayerControlsCommands> = {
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
    const controller: PlayerController = { capabilities, state, commands };
    return { controller, capabilities, state, commands };
}
