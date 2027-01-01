import { editorChannel } from '../testing/editor-catalog.fixture';
import {
    cleanChannelName,
    QUICK_SELECTIONS,
    similarNamesPattern,
} from './channel-name-traits';

const matches = (id: string, name: string, fields = {}) =>
    QUICK_SELECTIONS.find((quick) => quick.id === id)?.matches(
        editorChannel('key', 'news', { name, ...fields })
    );

describe('channel name traits', () => {
    it.each([
        ['timeshift', 'Alpha +1', true],
        ['timeshift', 'Alpha (+4h)', true],
        ['timeshift', 'Alpha +18 Night', true],
        ['timeshift', 'Canal+', false],
        ['timeshift', 'Alpha 2+2', false],
        ['sd', 'Alpha SD', true],
        ['sd', 'Alpha HD', false],
        ['sd', 'WSDX', false],
        ['backup', 'Alpha Backup', true],
        ['backup', 'Альфа резерв', true],
        ['backup', 'Contest', false],
        ['separators', '##### NEWS #####', true],
        ['separators', '=== UK ===', true],
        ['separators', '# Alpha', false],
    ])('%s reads "%s" as %s', (id, name, expected) => {
        expect(matches(id, name)).toBe(expected);
    });

    it('selects by guide id and by age', () => {
        expect(matches('no-guide', 'Alpha')).toBe(true);
        expect(matches('no-guide', 'Alpha', { guideId: 'a' })).toBe(false);
        expect(matches('new', 'Alpha', { isNew: true })).toBe(true);
    });

    it('shortens names but never to nothing', () => {
        expect(cleanChannelName('UK: Alpha News FHD')).toBe('Alpha News');
        expect(cleanChannelName('4K')).toBe('4K');
    });

    it('builds a search for the other versions of a channel', () => {
        expect(similarNamesPattern('UK: Alpha | One HD +1 Backup')).toBe(
            'Alpha One'
        );
    });
});
