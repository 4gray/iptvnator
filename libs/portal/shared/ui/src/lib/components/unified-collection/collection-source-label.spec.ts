import { signal } from '@angular/core';
import { createSourceLabel } from './collection-source-label';

describe('createSourceLabel', () => {
    const harbor = { playlistId: 'a', playlistName: 'Harbor Xtream' };
    const home = { playlistId: 'b', playlistName: 'Home M3U' };

    it('names sources only while the collection mixes them', () => {
        const items = signal([harbor, harbor]);
        const label = createSourceLabel(items);
        expect(label(harbor)).toBe('');

        items.set([harbor, home]);
        expect(label(harbor)).toBe('Harbor Xtream');
        expect(label(home)).toBe('Home M3U');

        items.set([]);
        expect(label(home)).toBe('');
    });

    it('never shows credentials a source name carries', () => {
        const url = {
            playlistId: 'c',
            playlistName:
                'http://tv.example.test/get.php?username=demo&password=demo',
        };
        const label = createSourceLabel(signal([harbor, url]));
        expect(label(url)).toBe('tv.example.test');
    });
});
