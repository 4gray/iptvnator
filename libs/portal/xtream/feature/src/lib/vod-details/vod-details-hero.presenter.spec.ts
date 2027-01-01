import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import { SettingsStore } from '@iptvnator/services';
import { TrailerDialogService } from '@iptvnator/ui/components';
import { VodDetailsHeroPresenter } from './vod-details-hero.presenter';

describe('VodDetailsHeroPresenter', () => {
    it('describes the copy the primary button starts', () => {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                VodDetailsHeroPresenter,
                {
                    provide: XtreamStore,
                    useValue: { currentPlaylist: signal(null) },
                },
                { provide: SettingsStore, useValue: {} },
                { provide: TrailerDialogService, useValue: {} },
            ],
        });
        const pinnedCopy = signal<unknown>(null);
        const info = signal<unknown>({
            video: { codec_name: 'h264', width: 1920, height: 1080 },
        });
        const presenter = TestBed.inject(VodDetailsHeroPresenter);
        const isOfflinePrimary = signal(false);
        presenter.bind({
            info,
            pinnedCopy,
            isOfflinePrimary,
        } as unknown as Parameters<VodDetailsHeroPresenter['bind']>[0]);

        expect(presenter.qualityLabel()).toBe('1080p · H.264');

        pinnedCopy.set({
            quality: { value: '2160p', provenance: 'api' },
            codec: { value: 'HEVC', provenance: 'api' },
        });
        expect(presenter.qualityLabel()).toBe('4K · HEVC');

        // Play starts the downloaded file, which is the route's own copy.
        isOfflinePrimary.set(true);
        expect(presenter.qualityLabel()).toBe('1080p · H.264');
        isOfflinePrimary.set(false);

        // A guess from the title is not a fact about the stream.
        pinnedCopy.set({ quality: { value: '2160p', provenance: 'parsed' } });
        expect(presenter.qualityLabel()).toBeNull();
    });

    it('re-words the hero labels after a runtime language switch', () => {
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                VodDetailsHeroPresenter,
                {
                    provide: XtreamStore,
                    useValue: { currentPlaylist: signal({ name: 'Portal' }) },
                },
                { provide: SettingsStore, useValue: {} },
                {
                    provide: TrailerDialogService,
                    useValue: { open: jest.fn() },
                },
            ],
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            WORKSPACE: { DASHBOARD: { TYPE_MOVIE: 'Movie' } },
            XTREAM: { PLAY: 'Play' },
        });
        translate.setTranslation('ru', {
            WORKSPACE: { DASHBOARD: { TYPE_MOVIE: 'Фильм' } },
            XTREAM: { PLAY: 'Смотреть' },
        });
        translate.use('en');
        const presenter = TestBed.inject(VodDetailsHeroPresenter);

        expect(presenter.kindLabel()).toBe('Movie · Portal');
        expect(presenter.primaryAction().label).toBe('Play');

        translate.use('ru');

        expect(presenter.kindLabel()).toBe('Фильм · Portal');
        expect(presenter.primaryAction().label).toBe('Смотреть');
    });
});
