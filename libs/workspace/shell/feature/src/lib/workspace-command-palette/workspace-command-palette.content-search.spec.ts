import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { WorkspaceResolvedCommandItem } from '@iptvnator/portal/shared/util';
import {
    WorkspaceCommandPaletteComponent,
    WorkspaceCommandPaletteData,
} from './workspace-command-palette.component';

function command(
    overrides: Partial<WorkspaceResolvedCommandItem> & { id: string }
): WorkspaceResolvedCommandItem {
    return {
        label: overrides.id,
        description: 'Opens a page',
        group: 'global',
        icon: 'search',
        keywords: [],
        priority: 0,
        visible: true,
        enabled: true,
        run: () => undefined,
        ...overrides,
    };
}

describe('WorkspaceCommandPaletteComponent content search', () => {
    let dialogRef: { close: jest.Mock };

    function setup(data: Partial<WorkspaceCommandPaletteData>): {
        fixture: ComponentFixture<WorkspaceCommandPaletteComponent>;
        component: WorkspaceCommandPaletteComponent;
    } {
        dialogRef = { close: jest.fn() };
        TestBed.configureTestingModule({
            imports: [WorkspaceCommandPaletteComponent],
            providers: [
                { provide: MatDialogRef, useValue: dialogRef },
                {
                    provide: MAT_DIALOG_DATA,
                    useValue: {
                        commands: [
                            command({
                                id: 'global-search',
                                label: 'Search all sources',
                            }),
                            command({
                                id: 'playlist-search',
                                label: 'Advanced search in this source',
                                group: 'playlist',
                            }),
                            command({
                                id: 'open-settings',
                                label: 'Open settings',
                            }),
                        ],
                        searchLabel: (id: string, query: string) =>
                            `${id}:${query}`,
                        ...data,
                    },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                        onLangChange: of(null),
                        onTranslationChange: of(null),
                        onDefaultLangChange: of(null),
                        currentLang: 'en',
                        defaultLang: 'en',
                    },
                },
            ],
        });
        const fixture = TestBed.createComponent(
            WorkspaceCommandPaletteComponent
        );
        fixture.detectChanges();
        return { fixture, component: fixture.componentInstance };
    }

    it('offers both searches for a phrase that names no command', () => {
        const { fixture, component } = setup({ query: 'news' });

        expect(component.commandGroups()).toEqual([
            {
                group: 'search',
                items: [
                    expect.objectContaining({
                        id: 'playlist-search',
                        label: 'playlist-search:news',
                        description: '',
                    }),
                    expect.objectContaining({
                        id: 'global-search',
                        label: 'global-search:news',
                    }),
                ],
            },
        ]);
        expect(fixture.nativeElement.textContent).not.toContain(
            'WORKSPACE.COMMAND_PALETTE.EMPTY'
        );
    });

    it('runs the search in this source with the phrase on Enter', () => {
        const { fixture } = setup({ query: ' news ' });
        const input: HTMLInputElement =
            fixture.nativeElement.querySelector('input');

        input.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
        );

        expect(dialogRef.close).toHaveBeenCalledWith({
            commandId: 'playlist-search',
            query: 'news',
        });
    });

    it('lists the searches after matching commands, once each', () => {
        const { component } = setup({ query: 'settings' });

        expect(component.flatCommands().map((item) => item.id)).toEqual([
            'open-settings',
            'playlist-search',
            'global-search',
        ]);

        component.query.set('search all');
        expect(component.flatCommands().map((item) => item.id)).toEqual([
            'global-search',
            'playlist-search',
        ]);
    });

    it('leaves out a search that is hidden or disabled here', () => {
        const { fixture, component } = setup({
            query: 'news',
            commands: [
                command({ id: 'global-search', visible: false }),
                command({ id: 'playlist-search', enabled: false }),
            ],
        });

        expect(component.commandGroups()).toEqual([]);
        expect(fixture.nativeElement.textContent).toContain(
            'WORKSPACE.COMMAND_PALETTE.EMPTY'
        );
    });

    it('offers no search before anything is typed', () => {
        const { component } = setup({ query: '' });

        expect(component.searchSection()).toBeNull();
    });
});
