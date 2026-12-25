import { type WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { SettingsStore } from '@iptvnator/services';
import type { OnlineSkipEpisode } from '@iptvnator/shared/interfaces';
import {
    OnlineSkipSegmentsService,
    PLAYER_SKIP_EPISODE,
} from './online-skip-segments';
import {
    DEFAULT_PLAYER_CAPABILITIES,
    createEmptyControlsState,
} from './player-controls-defaults';
import type {
    PlayerController,
    PlayerControlsCommands,
    PlayerControlsState,
} from './player-controls.model';
import { PlayerSkipSegmentButtonComponent } from './player-skip-segment-button.component';

const EPISODE: OnlineSkipEpisode = {
    tmdbId: 9001,
    seasonNumber: 2,
    episodeNumber: 3,
};
const ANSWER = { intro: [{ start_ms: 60000, end_ms: 120000 }] };

describe('OnlineSkipSegmentsService', () => {
    const fetchMock = vi.fn();

    beforeEach(() => {
        fetchMock.mockReset();
        vi.stubGlobal('fetch', fetchMock);
        TestBed.configureTestingModule({});
    });
    afterEach(() => vi.unstubAllGlobals());

    it('asks once per episode and file length, without credentials', async () => {
        fetchMock.mockResolvedValue({ ok: true, json: async () => ANSWER });
        const service = TestBed.inject(OnlineSkipSegmentsService);

        const first = await service.lookup(EPISODE, 1320);
        const second = await service.lookup(EPISODE, 1320.3);

        expect(first).toEqual([
            { kind: 'intro', startSeconds: 60, endSeconds: 120 },
        ]);
        expect(second).toBe(first);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toContain('tmdb_id=9001&season=2&episode=3');
        expect(init).toMatchObject({
            credentials: 'omit',
            cache: 'no-store',
            referrerPolicy: 'no-referrer',
        });
    });

    it('remembers an unknown episode or a failure as no times', async () => {
        fetchMock
            .mockResolvedValueOnce({ ok: false, json: async () => ({}) })
            .mockRejectedValueOnce(new Error('offline'));
        const service = TestBed.inject(OnlineSkipSegmentsService);

        expect(await service.lookup(EPISODE, 1320)).toEqual([]);
        expect(await service.lookup(EPISODE, 1320)).toEqual([]);
        expect(
            await service.lookup({ ...EPISODE, episodeNumber: 4 }, 1320)
        ).toEqual([]);
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });
});

describe('skip button with online intro times', () => {
    let fixture: ComponentFixture<PlayerSkipSegmentButtonComponent>;
    let state: WritableSignal<PlayerControlsState>;
    const consent = signal<string | undefined>(undefined);
    const skipIntro = signal(true);
    const initialReadComplete = signal(true);
    const episode = signal<OnlineSkipEpisode | null>(EPISODE);
    const lookup = vi.fn();
    const updateSettings = vi.fn(async (patch: Record<string, string>) => {
        consent.set(patch['playerSkipIntroOnline']);
    });

    const query = (id: string) =>
        fixture.nativeElement.querySelector(
            `[data-test-id="${id}"]`
        ) as HTMLButtonElement | null;
    const at = async (positionSeconds: number, durationSeconds = 1320) => {
        state.set({
            ...createEmptyControlsState(),
            status: 'playing',
            canSeek: true,
            durationSeconds,
            positionSeconds,
        });
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
    };

    beforeEach(async () => {
        consent.set(undefined);
        skipIntro.set(true);
        initialReadComplete.set(true);
        episode.set(EPISODE);
        lookup
            .mockReset()
            .mockResolvedValue([
                { kind: 'intro', startSeconds: 60, endSeconds: 120 },
            ]);
        updateSettings.mockClear();
        await TestBed.configureTestingModule({
            imports: [
                PlayerSkipSegmentButtonComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                { provide: PLAYER_SKIP_EPISODE, useValue: episode },
                { provide: OnlineSkipSegmentsService, useValue: { lookup } },
                {
                    provide: SettingsStore,
                    useValue: {
                        initialReadComplete,
                        storageFailure: signal(null),
                        playerSkipIntro: skipIntro,
                        playerAutoSkipIntro: signal(false),
                        playerSkipIntroOnline: consent,
                        updateSettings,
                    },
                },
            ],
        }).compileComponents();
        state = signal(createEmptyControlsState());
        const controller: PlayerController = {
            capabilities: signal({
                ...DEFAULT_PLAYER_CAPABILITIES,
                seek: true,
            }),
            state,
            commands: { seekTo: vi.fn() } as unknown as PlayerControlsCommands,
        };
        fixture = TestBed.createComponent(PlayerSkipSegmentButtonComponent);
        fixture.componentRef.setInput('controller', controller);
        fixture.componentRef.setInput('raised', true);
    });

    it('asks first and sends nothing until the viewer allows it', async () => {
        await at(5);

        expect(query('player-controls-skip-consent')).not.toBeNull();
        expect(lookup).not.toHaveBeenCalled();

        query('player-controls-skip-consent-allow')?.click();
        await at(70);

        expect(updateSettings).toHaveBeenCalledWith({
            playerSkipIntroOnline: 'on',
        });
        expect(lookup).toHaveBeenCalledWith(EPISODE, 1320);
        expect(query('player-controls-skip-consent')).toBeNull();
        expect(query('player-controls-skip-segment')).not.toBeNull();
    });

    it('saves a refusal and never asks or looks up again', async () => {
        await at(5);
        query('player-controls-skip-consent-decline')?.click();
        await at(70);

        expect(updateSettings).toHaveBeenCalledWith({
            playerSkipIntroOnline: 'off',
        });
        expect(lookup).not.toHaveBeenCalled();
        expect(query('player-controls-skip-consent')).toBeNull();
        expect(query('player-controls-skip-segment')).toBeNull();
    });

    it('does not ask without an episode, a length, the button or read settings', async () => {
        episode.set(null);
        await at(5);
        expect(query('player-controls-skip-consent')).toBeNull();

        episode.set(EPISODE);
        await at(5, 0);
        expect(query('player-controls-skip-consent')).toBeNull();

        skipIntro.set(false);
        await at(5);
        expect(query('player-controls-skip-consent')).toBeNull();

        skipIntro.set(true);
        initialReadComplete.set(false);
        await at(5);
        expect(query('player-controls-skip-consent')).toBeNull();
        expect(lookup).not.toHaveBeenCalled();
    });

    it('asks only at the start of an episode', async () => {
        await at(200);

        expect(query('player-controls-skip-consent')).toBeNull();
    });

    it('keeps the question while an answer has the keyboard focus', async () => {
        await at(5);
        const card = query('player-controls-skip-consent');
        card?.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
        fixture.componentRef.setInput('raised', false);
        await at(20);

        expect(query('player-controls-skip-consent')).not.toBeNull();

        query('player-controls-skip-consent')?.dispatchEvent(
            new FocusEvent('focusout', { bubbles: true })
        );
        await at(21);

        expect(query('player-controls-skip-consent')).toBeNull();
    });

    it('prefers segments from the host and then looks nothing up', async () => {
        consent.set('on');
        fixture.componentRef.setInput('segments', [
            { kind: 'recap', startSeconds: 0, endSeconds: 40 },
        ]);
        await at(5);

        expect(lookup).not.toHaveBeenCalled();
        expect(query('player-controls-skip-segment')).not.toBeNull();
    });

    it('drops the times when another episode starts', async () => {
        consent.set('on');
        await at(70);
        expect(query('player-controls-skip-segment')).not.toBeNull();

        lookup.mockResolvedValue([]);
        episode.set({ ...EPISODE, episodeNumber: 4 });
        await at(70);

        expect(query('player-controls-skip-segment')).toBeNull();
    });
});
