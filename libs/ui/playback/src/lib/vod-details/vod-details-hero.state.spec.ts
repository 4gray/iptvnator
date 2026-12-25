import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    TranslateLoader,
    TranslateModule,
    TranslateService,
} from '@ngx-translate/core';
import { Observable, of, Subject } from 'rxjs';
import { injectTranslationTick } from '@iptvnator/services/translation-tick';
import {
    VideoPlayer,
    type NormalizedVodMeta,
} from '@iptvnator/shared/interfaces';
import { createVodDetailsHeroState } from './vod-details-hero.state';
import { VOD_DETAILS_MENU_ACTION } from './vod-details-presentation';

const EN = {
    WORKSPACE: { DASHBOARD: { TYPE_MOVIE: 'Movie' } },
    XTREAM: { PLAY: 'Play' },
};

function createHero(
    loader: TranslateLoader,
    defaultLanguage?: string,
    configuredPlayer: VideoPlayer | null = null
) {
    TestBed.configureTestingModule({
        imports: [
            TranslateModule.forRoot({
                defaultLanguage,
                loader: { provide: TranslateLoader, useValue: loader },
            }),
        ],
    });
    const translate = TestBed.inject(TranslateService);
    const language = TestBed.runInInjectionContext(() =>
        injectTranslationTick()
    );
    const hero = createVodDetailsHeroState({
        meta: signal({} as NormalizedVodMeta),
        sourceLabel: signal('Portal'),
        playbackPosition: signal(null),
        playbackDurationSeconds: signal(null),
        hasPlaybackPosition: signal(false),
        isWatched: signal(false),
        supportsExternalPlayers: () => configuredPlayer !== null,
        playbackStartPending: signal(false),
        isOfflinePrimary: signal(false),
        externalLabel: signal(null),
        externalIcon: signal('play_arrow'),
        externalState: signal('idle'),
        similarInPortals: signal([]),
        configuredPlayer: signal(configuredPlayer),
        translate,
        language,
    });
    return { translate, hero };
}

describe('createVodDetailsHeroState', () => {
    it.each([
        [VideoPlayer.VLC, 'VLC'],
        [VideoPlayer.MPV, 'MPV'],
    ])(
        'names the configured external player %s in the menu',
        (player, hint) => {
            const { hero } = createHero(
                { getTranslation: () => of({}) },
                undefined,
                player
            );
            const items = hero
                .menuSections()
                .flatMap((section) => section.items);
            expect(
                items.find(
                    ({ id }) => id === VOD_DETAILS_MENU_ACTION.ExternalPlayer
                )?.hint
            ).toBe(hint);
        }
    );

    it('re-words its labels after a runtime language switch', () => {
        const { translate, hero } = createHero({
            getTranslation: () => of({}),
        });
        translate.setTranslation('en', EN);
        translate.setTranslation('ru', {
            WORKSPACE: { DASHBOARD: { TYPE_MOVIE: 'Фильм' } },
            XTREAM: { PLAY: 'Смотреть' },
        });
        translate.use('en');

        expect(hero.kindLabel()).toBe('Movie · Portal');
        expect(hero.primaryAction().label).toBe('Play');

        translate.use('ru');

        expect(hero.kindLabel()).toBe('Фильм · Portal');
        expect(hero.primaryAction().label).toBe('Смотреть');
    });

    it('replaces raw keys once a start-up dictionary lands without use()', () => {
        // No saved language: the app never calls use(), so the default
        // language's dictionary arriving is the only event.
        const dictionary = new Subject<Record<string, unknown>>();
        const { hero } = createHero(
            {
                getTranslation: (): Observable<Record<string, unknown>> =>
                    dictionary,
            },
            'en'
        );

        expect(hero.kindLabel()).toBe(
            'WORKSPACE.DASHBOARD.TYPE_MOVIE · Portal'
        );
        expect(hero.primaryAction().label).toBe('XTREAM.PLAY');

        dictionary.next(EN);
        dictionary.complete();

        expect(hero.kindLabel()).toBe('Movie · Portal');
        expect(hero.primaryAction().label).toBe('Play');
    });
});
