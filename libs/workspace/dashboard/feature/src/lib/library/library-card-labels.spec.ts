import { libraryLanguageCaption } from './library-card-labels';

describe('libraryLanguageCaption', () => {
    it.each([
        [[], ''],
        [['English'], 'English'],
        [['English', 'German'], 'English, German'],
        [['English', 'German', 'French', 'Polish'], 'English, German +2'],
        [['Portuguese', 'Azerbaijani', 'Dutch'], 'Portuguese +2'],
    ])('%j reads %s', (names, caption) => {
        expect(libraryLanguageCaption(names)).toBe(caption);
    });
});
