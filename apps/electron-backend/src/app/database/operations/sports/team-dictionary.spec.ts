import { detect, teamIndex, useTeamDictionary } from './match';
import {
    displayName,
    teamKeys,
    type TeamDictionaryData,
} from './team-dictionary';

// Synthetic clubs and leagues only.
const DICTIONARY: TeamDictionaryData = {
    source: 'test',
    built: '2031-04-01',
    leagues: {
        L1: { en: 'Harbour League', ru: 'Портовая лига' },
        L2: { en: 'Lowland League' },
        L3: { en: 'Ice League' },
    },
    teams: [
        [
            'Q1',
            'soccer',
            ['L1'],
            { en: 'Port Vega F.C.', ru: 'Порт-Вега', de: 'FC Port Vega' },
            ['Vega', 'Вега'],
            40,
        ],
        [
            'Q2',
            'soccer',
            ['L1'],
            { en: 'Rif United', ru: 'Риф Юнайтед' },
            ['Rif', 'Риф'],
            30,
        ],
        ['Q3', 'soccer', ['L2'], { en: 'Vega Lowland', ru: 'Вега' }, [], 2],
        ['Q4', 'hockey', ['L3'], { en: 'Rif Icers', ru: 'Риф' }, [], 5],
        ['Q5', 'soccer', ['L2'], { en: 'Caluna', ru: 'Калуна' }, [], 10],
        ['Q6', 'soccer', [], { en: 'Norland', ru: 'Норланд' }, [], 50],
    ],
};

const START = Date.parse('2031-04-04T18:00:00Z');
const found = (title: string) =>
    detect({
        title,
        start: START,
        stop: START + 2 * 3600000,
        // As the scan asks: a title without a sport word may still pair up.
        allowUnknown: true,
    });

describe('team dictionary', () => {
    beforeEach(() => useTeamDictionary(DICTIONARY));
    afterAll(() => useTeamDictionary());

    it('gives two spellings of one fixture the same key', () => {
        const english = found('Football: Rif vs Port Vega');
        const russian = found('Футбол. Порт-Вега — Риф Юнайтед');

        expect(english.key).toBe(russian.key);
        expect(english.pair).toBe('q1/q2');
        // Each listing keeps its own order of the sides.
        expect(english.known).toEqual(['Q2', 'Q1']);
        expect(russian.known).toEqual(['Q1', 'Q2']);
        expect(russian.league).toBe('L1');
    });

    it('leaves a pair on the spelling rules when a side is unknown', () => {
        const mixed = found('Football: Port Vega vs Silverham');

        expect(mixed.known).toBeUndefined();
        expect(mixed.pair).toBe('portvega/silverham');
    });

    it('tells namesakes apart by the league they share with the opponent', () => {
        expect(found('Футбол. Вега — Риф').known).toEqual(['Q1', 'Q2']);
        expect(found('Футбол. Вега — Калуна').known).toEqual(['Q3', 'Q5']);
    });

    it('takes the far better known club when no league is shared', () => {
        const cup = found('Футбол. Вега — Норланд');

        expect(cup.known).toEqual(['Q1', 'Q6']);
        expect(cup.league).toBeUndefined();
    });

    it('lets one word stand for a club only inside a shared league', () => {
        // "United" alone is not a name; with a league mate it is enough.
        expect(found('Football: United vs Port Vega').known).toEqual([
            'Q2',
            'Q1',
        ]);
        expect(found('Football: United vs Norland').known).toBeUndefined();
    });

    it('keeps to the sport of the listing', () => {
        expect(found('Hockey: Rif vs Port Vega').known).toBeUndefined();
    });

    it('names the sport of an unmarked title only through a shared league', () => {
        expect(found('Port Vega — Rif').sport).toBe('soccer');
        expect(found('Port Vega — Norland').sport).toBeUndefined();
    });

    it('runs on the spelling rules alone without a dictionary', () => {
        useTeamDictionary(null);

        expect(teamIndex()).toBeUndefined();
        expect(found('Football: Rif vs Port Vega').pair).toBe('portvega/rif');
    });

    it('names teams and leagues in the app language, English otherwise', () => {
        const index = teamIndex();

        expect(index?.teamName('Q1', 'ru')).toBe('Порт-Вега');
        expect(index?.teamName('Q1', 'pt-BR')).toBe('Port Vega');
        expect(index?.teamName('Q1', 'de')).toBe('Port Vega');
        expect(displayName('1. FC Rif 1899')).toBe('Rif');
        expect(displayName('FC')).toBe('FC');
        expect(index?.leagueName('L1', 'ru')).toBe('Портовая лига');
        expect(index?.leagueName('L2', 'ru')).toBe('Lowland League');
        expect(index?.teamName('Q404', 'en')).toBeUndefined();
    });

    it('looks a club up with and without its legal form', () => {
        expect(teamKeys(['fc', 'port', 'vega'])).toEqual([
            'fcportvega',
            'portvega',
        ]);
        expect(teamKeys(['rif'])).toEqual(['rif']);
    });
});
