import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { Logger } from '@iptvnator/portal/shared/util/logger';
import { createCatalogGenreDiagnostics } from './xtream-catalog-genre-diagnostics';

describe('createCatalogGenreDiagnostics', () => {
    const contentType = signal<'live' | 'vod' | 'series'>('vod');
    const currentPlaylist = signal<{ id: string } | null>(null);
    const ready = signal(false);
    const content = [
        { title: 'Example title', genre: 'Drama, Talk' },
        { title: 'Another example', genre: 'Drama' },
        { title: 'No genre' },
    ];
    const getVisible = jest.fn(() => content);
    const info = jest.fn();

    const start = () => {
        TestBed.runInInjectionContext(() =>
            createCatalogGenreDiagnostics(
                {
                    selectedContentType: contentType,
                    currentPlaylist,
                    selectedTypeContentReady: ready,
                    getVisibleContentByType: () => getVisible,
                } as unknown as Parameters<
                    typeof createCatalogGenreDiagnostics
                >[0],
                { info } as unknown as Logger
            )
        );
        TestBed.tick();
    };

    beforeEach(() => {
        contentType.set('vod');
        currentPlaylist.set({ id: 'playlist-1' });
        ready.set(true);
        getVisible.mockClear();
        info.mockClear();
    });

    it('waits for a finished movie or series list', () => {
        ready.set(false);
        start();
        expect(getVisible).not.toHaveBeenCalled();

        contentType.set('live');
        ready.set(true);
        TestBed.tick();
        expect(getVisible).not.toHaveBeenCalled();

        contentType.set('series');
        TestBed.tick();
        expect(getVisible).toHaveBeenCalledWith('series');
    });

    it('logs the genre names and counts, never a title', () => {
        start();

        expect(info).toHaveBeenCalledWith('Catalog genres (vod)', {
            items: 3,
            withGenreText: 2,
            mapped: 2,
            genres: ['drama 2'],
            unmapped: ['talk 1'],
        });
        expect(JSON.stringify(info.mock.calls)).not.toContain('xample');
    });

    it('logs each list of a source once', () => {
        start();
        contentType.set('series');
        TestBed.tick();
        contentType.set('vod');
        TestBed.tick();
        expect(info).toHaveBeenCalledTimes(2);

        currentPlaylist.set({ id: 'playlist-2' });
        TestBed.tick();
        expect(info).toHaveBeenCalledTimes(3);
    });
});
