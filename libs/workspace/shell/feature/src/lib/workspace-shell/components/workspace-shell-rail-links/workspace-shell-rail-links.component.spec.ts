import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { WorkspaceShellRailLinksComponent } from './workspace-shell-rail-links.component';

describe('WorkspaceShellRailLinksComponent', () => {
    function render(selectedSection: string | null) {
        TestBed.configureTestingModule({
            imports: [WorkspaceShellRailLinksComponent],
            providers: [provideRouter([])],
        });
        const fixture = TestBed.createComponent(
            WorkspaceShellRailLinksComponent
        );
        fixture.componentRef.setInput('label', 'Source sections');
        fixture.componentRef.setInput('selectedSection', selectedSection);
        fixture.componentRef.setInput('links', [
            {
                icon: 'live_tv',
                tooltip: 'Live TV',
                path: ['/workspace', 'xtreams', 'p1', 'live'],
                section: 'live',
            },
            {
                icon: 'movie',
                tooltip: 'Movies',
                path: ['/workspace', 'xtreams', 'p1', 'vod'],
                section: 'vod',
            },
        ]);
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    }

    it('names its navigation landmark with the given label', () => {
        const nav = render(null).querySelector('nav');

        expect(nav?.getAttribute('aria-label')).toBe('Source sections');
    });

    it('marks the selected section as the current page', () => {
        const current = render('vod').querySelectorAll('[aria-current="page"]');

        expect(
            Array.from(current, (link) => link.getAttribute('aria-label'))
        ).toEqual(['Movies']);
    });

    it('names each icon below it only when labelled, with the short name where one exists', () => {
        TestBed.configureTestingModule({
            imports: [
                WorkspaceShellRailLinksComponent,
                TranslateModule.forRoot(),
            ],
            providers: [provideRouter([])],
        });
        const fixture = TestBed.createComponent(
            WorkspaceShellRailLinksComponent
        );
        fixture.componentRef.setInput('label', 'Main');
        fixture.componentRef.setInput('links', [
            {
                icon: 'favorite',
                tooltip: 'Global favorites',
                path: ['/workspace/global-favorites'],
            },
            {
                icon: 'history',
                tooltip: 'Recently viewed',
                path: ['/workspace/global-recent'],
            },
        ]);
        fixture.detectChanges();
        const element = fixture.nativeElement as HTMLElement;
        const labels = () =>
            Array.from(element.querySelectorAll('.rail-link-label'), (label) =>
                label.textContent?.trim()
            );

        expect(labels()).toEqual([]);

        fixture.componentRef.setInput('labelled', true);
        fixture.detectChanges();

        // No translations are loaded: the short name shows as its key.
        expect(labels()).toEqual([
            'WORKSPACE.SHELL.RAIL_GLOBAL_FAVORITES',
            'PORTALS.SIDEBAR.RECENT',
        ]);
        // Screen readers keep the link's full name, once.
        const first = element.querySelector('a');
        expect(first?.getAttribute('aria-label')).toBe('Global favorites');
        expect(
            first
                ?.querySelector('.rail-link-label')
                ?.getAttribute('aria-hidden')
        ).toBe('true');
    });

    it('marks the link of the open page and a link marked by its owner', async () => {
        TestBed.configureTestingModule({
            imports: [WorkspaceShellRailLinksComponent],
            providers: [provideRouter([{ path: '**', children: [] }])],
        });
        const fixture = TestBed.createComponent(
            WorkspaceShellRailLinksComponent
        );
        const library = {
            icon: 'video_library',
            tooltip: 'Library',
            path: ['/workspace/library'],
        };
        const current = async (url: string, active?: boolean) => {
            fixture.componentRef.setInput('links', [{ ...library, active }]);
            await TestBed.inject(Router).navigateByUrl(url);
            await fixture.whenStable();
            fixture.detectChanges();
            const link = fixture.nativeElement.querySelector('a');
            return [
                link.getAttribute('aria-current'),
                link.classList.contains('is-active'),
            ];
        };
        fixture.componentRef.setInput('label', 'Main');

        expect(await current('/workspace/library')).toEqual(['page', true]);
        expect(await current('/workspace/sources')).toEqual([null, false]);
        expect(await current('/workspace/xtreams/p1', true)).toEqual([
            'page',
            true,
        ]);
    });
});
