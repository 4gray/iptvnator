import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatBottomSheet } from '@angular/material/bottom-sheet';
import { MATERIAL_ANIMATIONS } from '@angular/material/core';
import { provideRouter, Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { NEVER, of } from 'rxjs';
import type { PortalRailLink } from '@iptvnator/portal/shared/util';
import {
    PROFILE_SWITCHER,
    ServerStorageStatusService,
    type ProfileSwitcherEntry,
} from '@iptvnator/services';
import { WorkspaceShellTabBarComponent } from './workspace-shell-tab-bar.component';

const link = (
    path: string,
    tooltip: string,
    section?: PortalRailLink['section']
): PortalRailLink => ({
    icon: 'movie',
    tooltip,
    path: [path],
    ...(section ? { section } : {}),
});

const WORKSPACE_LINKS = [
    link('/workspace/dashboard', 'Home'),
    link('/workspace/sources', 'Sources'),
    link('/workspace/global-favorites', 'Favorites'),
    link('/workspace/global-recent', 'Recent'),
];
const SOURCE_LINKS = [
    link('/workspace/xtreams/pl-1/vod', 'Movies', 'vod'),
    link('/workspace/xtreams/pl-1/live', 'Live', 'live'),
    link('/workspace/xtreams/pl-1/series', 'Series', 'series'),
];

describe('WorkspaceShellTabBarComponent', () => {
    let fixture: ComponentFixture<WorkspaceShellTabBarComponent>;
    const entry = (id: string, name: string): ProfileSwitcherEntry => ({
        id,
        name,
        glyph: name[0],
        colour: '#336699',
        textColour: '#ffffff',
        kids: false,
    });
    const available = signal(false);
    const others = signal<ProfileSwitcherEntry[]>([]);
    const choose = jest.fn(async (_id: string) => undefined);
    const manage = jest.fn();

    const tabs = (): HTMLElement[] =>
        Array.from(fixture.nativeElement.querySelectorAll('a.tab-bar__tab'));
    const more = (): HTMLElement =>
        fixture.nativeElement.querySelector(
            '[data-test-id="workspace-tab-bar-more"]'
        );
    const menuItems = (): HTMLElement[] =>
        Array.from(document.querySelectorAll('.tab-bar-sheet__item'));
    const openMore = (): void => {
        more().click();
        fixture.detectChanges();
    };

    afterEach(() => TestBed.inject(MatBottomSheet).dismiss());

    beforeEach(async () => {
        available.set(false);
        others.set([]);
        choose.mockClear();
        manage.mockClear();
        await TestBed.configureTestingModule({
            imports: [WorkspaceShellTabBarComponent],
            providers: [
                provideRouter([{ path: '**', children: [] }]),
                {
                    provide: MATERIAL_ANIMATIONS,
                    useValue: { animationsDisabled: true },
                },
                {
                    provide: PROFILE_SWITCHER,
                    useValue: {
                        available,
                        active: signal(entry('default', 'Ana')),
                        others,
                        choose,
                        manage,
                    },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                        onLangChange: NEVER,
                        onTranslationChange: NEVER,
                        onDefaultLangChange: NEVER,
                        onFallbackLangChange: NEVER,
                        currentLang: 'en',
                        defaultLang: 'en',
                    },
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(WorkspaceShellTabBarComponent);
        fixture.componentRef.setInput('workspaceLinks', WORKSPACE_LINKS);
    });

    it('shows the workspace links as tabs with short labels and marks the open page', async () => {
        await TestBed.inject(Router).navigateByUrl('/workspace/sources');
        fixture.detectChanges();

        expect(tabs().map((tab) => tab.textContent?.trim())).toEqual([
            'movieHome',
            'playlist_playSources',
            'movieWORKSPACE.SHELL.RAIL_GLOBAL_FAVORITES',
            'moviePORTALS.SIDEBAR.RECENT',
        ]);
        expect(tabs().map((tab) => tab.getAttribute('aria-current'))).toEqual([
            null,
            'page',
            null,
            null,
        ]);
        expect(more().classList).not.toContain('is-active');
    });

    it('marks the tab of the selected source section', () => {
        fixture.componentRef.setInput('primaryContextLinks', SOURCE_LINKS);
        fixture.componentRef.setInput('selectedSection', 'live');
        fixture.detectChanges();

        expect(
            tabs().find((tab) => tab.classList.contains('is-active'))
                ?.textContent
        ).toContain('Live');
    });

    it('marks More while a page from its menu or Settings is open', async () => {
        fixture.componentRef.setInput('primaryContextLinks', SOURCE_LINKS);
        fixture.detectChanges();
        expect(more().classList).not.toContain('is-active');

        await TestBed.inject(Router).navigateByUrl('/workspace/global-recent');
        fixture.detectChanges();
        expect(more().classList).toContain('is-active');

        await TestBed.inject(Router).navigateByUrl('/workspace/dashboard');
        fixture.componentRef.setInput('isSettingsRoute', true);
        fixture.detectChanges();
        expect(more().classList).toContain('is-active');
    });

    it('offers the rest, Add source and Settings under More', () => {
        fixture.componentRef.setInput('primaryContextLinks', SOURCE_LINKS);
        const requested = jest.fn();
        fixture.componentInstance.addSourceRequested.subscribe(requested);
        fixture.detectChanges();
        openMore();

        expect(menuItems().map((item) => item.textContent?.trim())).toEqual([
            'playlist_playSources',
            'movieFavorites',
            'movieRecent',
            'addWORKSPACE.SHELL.ADD_PLAYLIST',
            'settingsWORKSPACE.SHELL.RAIL_SETTINGS',
        ]);

        document
            .querySelector<HTMLElement>(
                '[data-test-id="workspace-tab-bar-add-source"]'
            )
            ?.click();
        expect(requested).toHaveBeenCalledTimes(1);
    });

    it('lists the other profiles and their management under More', () => {
        available.set(true);
        others.set([entry('p-2', 'Bo')]);
        fixture.detectChanges();
        openMore();

        const item = (text: string) =>
            menuItems().find((el) => el.textContent?.includes(text));
        expect(more().getAttribute('aria-expanded')).toBe('true');
        item('PROFILES.SWITCHER.BUTTON')?.click();
        expect(choose).toHaveBeenCalledWith('p-2');
        item('PROFILES.SWITCHER.MANAGE')?.click();
        expect(manage).toHaveBeenCalledTimes(1);
    });

    it('opens one sheet however often More is tapped and closes it on a choice', async () => {
        fixture.detectChanges();
        openMore();
        openMore();
        expect(
            document.querySelectorAll(
                '[data-test-id="workspace-tab-bar-sheet"]'
            )
        ).toHaveLength(1);

        const dismissed = jest.fn();
        TestBed.inject(MatBottomSheet)
            ._openedBottomSheetRef?.afterDismissed()
            .subscribe(dismissed);
        menuItems()[0].click();
        // Without animations the sheet closes on a timer, not in this task.
        await new Promise((resolve) => setTimeout(resolve, 20));
        await fixture.whenStable();
        expect(dismissed).toHaveBeenCalled();
        expect(fixture.componentInstance.moreOpen()).toBe(false);
    });

    it('shows the server state under More and flags the tab when it needs attention', () => {
        const status = TestBed.inject(ServerStorageStatusService);
        status.activate(
            {
                service: 'iptvnator',
                apiVersion: 1,
                instanceId: 'i',
                storage: 'server',
                auth: 'none',
            },
            () => undefined
        );
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('.tab-bar__dot')).toBeNull();
        expect(fixture.componentInstance.serverLabelKey()).toBe(
            'SERVER_STORAGE.STATUS_ONLINE'
        );

        status.reportOffline();
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector('.tab-bar__dot')
        ).not.toBeNull();
        openMore();
        expect(
            menuItems().some((el) =>
                el.textContent?.includes('SERVER_STORAGE.STATUS_OFFLINE')
            )
        ).toBe(true);
    });
});
