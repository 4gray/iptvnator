import {
    stalkerDefaultTitle,
    stalkerPlaylistTitle,
} from './stalker-import-identity';

describe('stalkerDefaultTitle', () => {
    it('names an untitled portal by its host', () => {
        expect(stalkerDefaultTitle(' http://main3.example.net/c/ ')).toBe(
            'main3.example.net'
        );
        expect(
            stalkerDefaultTitle('https://portal.example:8080/stalker_portal')
        ).toBe('portal.example');
    });

    it('gives nothing for an address that does not parse yet', () => {
        expect(stalkerDefaultTitle('')).toBe('');
        expect(stalkerDefaultTitle('main3.example')).toBe('');
    });
});

describe('stalkerPlaylistTitle', () => {
    it('keeps a typed title and falls back to the host', () => {
        expect(stalkerPlaylistTitle(' Home ', 'http://a.example/c/')).toBe(
            'Home'
        );
        expect(stalkerPlaylistTitle('', 'http://a.example/c/')).toBe(
            'a.example'
        );
        expect(stalkerPlaylistTitle(null, 'a.example')).toBe('a.example');
    });
});
