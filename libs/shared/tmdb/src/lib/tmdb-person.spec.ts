import {
    ActorFilmographyCredit,
    filmographyCreditNames,
    filmographyTitleLanguages,
    withTranslatedTitles,
} from './tmdb-person';
import { TmdbPersonDetails } from './tmdb.types';

const credit = (
    overrides: Partial<ActorFilmographyCredit> = {}
): ActorFilmographyCredit => ({
    tmdbId: 10,
    mediaType: 'movie',
    title: 'Night Train',
    year: 2001,
    posterUrl: null,
    character: null,
    crewJob: null,
    ...overrides,
});

const personWith = (title: string): TmdbPersonDetails =>
    ({
        id: 1,
        combined_credits: {
            cast: [{ id: 10, media_type: 'movie', title }],
            crew: [],
        },
    }) as unknown as TmdbPersonDetails;

describe('filmographyTitleLanguages', () => {
    it('adds Russian for an English app over a Cyrillic catalog', () => {
        expect(
            filmographyTitleLanguages('en-US', ['Ночной поезд', 'Сад', 'Lake'])
        ).toEqual(['ru-RU']);
    });

    it('adds English for a Russian app over a Latin catalog', () => {
        expect(
            filmographyTitleLanguages('ru-RU', ['Night Train', 'Lake'])
        ).toEqual(['en-US']);
    });

    it('adds nothing when the catalog speaks the app language', () => {
        expect(
            filmographyTitleLanguages('ru-RU', ['Ночной поезд', 'Сад'])
        ).toEqual([]);
        expect(filmographyTitleLanguages('en-US', ['Night Train'])).toEqual([]);
    });

    it('adds only English without a catalog sample', () => {
        expect(filmographyTitleLanguages('de-DE')).toEqual(['en-US']);
        expect(filmographyTitleLanguages('en-US')).toEqual([]);
    });

    it('adds both for a third-language app over a mixed catalog', () => {
        expect(
            filmographyTitleLanguages('de-DE', ['Ночной поезд', 'Night Train'])
        ).toEqual(['en-US', 'ru-RU']);
    });
});

describe('withTranslatedTitles', () => {
    it('adds the titles of the other languages by credit id', () => {
        const [result] = withTranslatedTitles(
            [credit()],
            [personWith('Ночной поезд'), null]
        );
        expect(result.translatedTitles).toEqual(['Ночной поезд']);
    });

    it('skips titles that equal a known name after normalization', () => {
        const [result] = withTranslatedTitles(
            [credit({ originalTitle: 'Le Train de nuit' })],
            [personWith('NIGHT TRAIN'), personWith('Le train de nuit')]
        );
        expect(result.translatedTitles).toBeUndefined();
    });

    it('ignores a translated credit of another media type', () => {
        const [result] = withTranslatedTitles(
            [credit({ mediaType: 'tv' })],
            [personWith('Ночной поезд')]
        );
        expect(result.translatedTitles).toBeUndefined();
    });
});

describe('filmographyCreditNames', () => {
    it('lists title, original and translations once each, best first', () => {
        expect(
            filmographyCreditNames(
                credit({
                    originalTitle: 'Night train',
                    translatedTitles: ['Ночной поезд'],
                })
            )
        ).toEqual(['Night Train', 'Ночной поезд']);
    });
});
