import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
    EpgProgressService,
    EpgRuntimeBridgeService,
} from '@iptvnator/epg/data-access';
import { EpgSourceStatusComponent } from './epg-source-status.component';

/** Writable double for the bridge's read-only capability getters. */
type EpgBridgeStub = {
    -readonly [K in keyof EpgRuntimeBridgeService]?: EpgRuntimeBridgeService[K];
};

describe('EpgSourceStatusComponent', () => {
    let fixture: ComponentFixture<EpgSourceStatusComponent>;
    let component: EpgSourceStatusComponent;
    let epgBridge: EpgBridgeStub;
    const clearRevision = signal(0);
    const imports = signal<
        Array<{
            url: string;
            status: string;
            generation?: number;
            importId?: number;
        }>
    >([]);

    beforeEach(async () => {
        clearRevision.set(0);
        epgBridge = {
            clearRevision,
            checkFreshness: jest.fn().mockResolvedValue({
                freshUrls: ['https://example.com/epg.xml'],
                staleUrls: [],
                oldestProgrammeStartByUrl: {
                    'https://example.com/epg.xml': '2026-11-25T10:00:00.000Z',
                },
            }),
            supportsSourceFreshness: false,
        };
        imports.set([]);

        await TestBed.configureTestingModule({
            imports: [EpgSourceStatusComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: EpgProgressService,
                    useValue: { imports },
                },
                {
                    provide: EpgRuntimeBridgeService,
                    useValue: epgBridge,
                },
            ],
        }).compileComponents();
    });

    afterEach(() => {
        fixture?.destroy();
    });

    function createComponent(url = 'https://example.com/epg.xml'): void {
        fixture = TestBed.createComponent(EpgSourceStatusComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('url', url);
    }

    it('does not check source freshness when the EPG bridge cannot check freshness', async () => {
        createComponent();

        fixture.detectChanges();
        await fixture.whenStable();

        expect(epgBridge.checkFreshness).not.toHaveBeenCalled();
        expect(component.status()).toBe('unknown');
    });

    it('loads source freshness through the EPG runtime bridge', async () => {
        const url = 'https://example.com/epg.xml';
        epgBridge.supportsSourceFreshness = true;
        createComponent(url);

        fixture.detectChanges();
        await fixture.whenStable();

        expect(epgBridge.checkFreshness).toHaveBeenCalledWith([url], 12, true);
        expect(component.status()).toBe('fresh');
    });

    it('shows the oldest retained programme day reported for the source', async () => {
        const url = 'https://example.com/epg.xml';
        epgBridge.supportsSourceFreshness = true;
        createComponent(url);

        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(component.oldestProgrammeStart()).toBe(
            '2026-11-25T10:00:00.000Z'
        );
        expect(
            fixture.nativeElement.querySelector('.status--archive')
        ).not.toBeNull();
    });

    it('normalizes the archive date locale and follows language changes', () => {
        const translate = TestBed.inject(TranslateService);
        createComponent();
        fixture.detectChanges();

        expect(component.currentLocale()).toBe('en');
        translate.use('zhtw');
        fixture.detectChanges();
        expect(component.currentLocale()).toBe('zh-Hant');
        translate.use('pt');
        fixture.detectChanges();
        expect(component.currentLocale()).toBe('pt-BR');
        translate.use('en');
    });

    it('hides the archive badge when no programme is retained', async () => {
        const url = 'https://example.com/epg.xml';
        epgBridge.supportsSourceFreshness = true;
        (epgBridge.checkFreshness as jest.Mock).mockResolvedValue({
            freshUrls: [url],
            staleUrls: [],
            oldestProgrammeStartByUrl: {},
        });
        createComponent(url);

        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(component.oldestProgrammeStart()).toBeNull();
        expect(
            fixture.nativeElement.querySelector('.status--archive')
        ).toBeNull();
    });

    it('reloads the oldest retained programme when an import completes', async () => {
        const url = 'https://example.com/epg.xml';
        epgBridge.supportsSourceFreshness = true;
        createComponent(url);
        fixture.detectChanges();
        await fixture.whenStable();
        (epgBridge.checkFreshness as jest.Mock).mockClear();
        imports.set([{ url, status: 'complete', generation: 2, importId: 7 }]);

        fixture.detectChanges();
        await fixture.whenStable();

        expect(epgBridge.checkFreshness).toHaveBeenCalledWith([url], 12, true);
    });

    it('loads through the completion path when the import is already complete', async () => {
        const url = 'https://example.com/epg.xml';
        epgBridge.supportsSourceFreshness = true;
        imports.set([{ url, status: 'complete' }]);
        createComponent(url);

        fixture.detectChanges();
        await fixture.whenStable();

        expect(epgBridge.checkFreshness).toHaveBeenCalledTimes(1);
        expect(epgBridge.checkFreshness).toHaveBeenCalledWith([url], 12, true);
    });

    it('does not repeat a completed import scan for unrelated progress updates', async () => {
        const url = 'https://example.com/epg.xml';
        epgBridge.supportsSourceFreshness = true;
        createComponent(url);
        fixture.detectChanges();
        await fixture.whenStable();
        (epgBridge.checkFreshness as jest.Mock).mockClear();
        const complete = {
            url,
            status: 'complete',
            generation: 2,
            importId: 7,
        };
        imports.set([complete]);
        fixture.detectChanges();
        await fixture.whenStable();

        imports.set([
            complete,
            { url: 'https://example.com/other.xml', status: 'loading' },
        ]);
        fixture.detectChanges();
        await fixture.whenStable();

        expect(epgBridge.checkFreshness).toHaveBeenCalledTimes(1);
    });

    it('resets and reloads archive details after EPG data is cleared', async () => {
        const url = 'https://example.com/epg.xml';
        epgBridge.supportsSourceFreshness = true;
        createComponent(url);
        fixture.detectChanges();
        await fixture.whenStable();
        expect(component.oldestProgrammeStart()).toBe(
            '2026-11-25T10:00:00.000Z'
        );
        (epgBridge.checkFreshness as jest.Mock).mockClear();
        (epgBridge.checkFreshness as jest.Mock).mockResolvedValue({
            freshUrls: [url],
            staleUrls: [],
            oldestProgrammeStartByUrl: {},
        });

        clearRevision.set(1);
        fixture.detectChanges();

        expect(component.oldestProgrammeStart()).toBeNull();
        await fixture.whenStable();
        fixture.detectChanges();
        expect(epgBridge.checkFreshness).toHaveBeenCalledTimes(1);
        expect(epgBridge.checkFreshness).toHaveBeenCalledWith([url], 12, true);
        expect(component.oldestProgrammeStart()).toBeNull();
    });

    it('resets and reloads archive details when the source URL changes', async () => {
        const firstUrl = 'https://example.com/first.xml';
        const secondUrl = 'https://example.com/second.xml';
        epgBridge.supportsSourceFreshness = true;
        (epgBridge.checkFreshness as jest.Mock).mockImplementation(
            async ([url]: string[]) => ({
                freshUrls: [url],
                staleUrls: [],
                oldestProgrammeStartByUrl: {
                    [url]:
                        url === firstUrl
                            ? '2026-11-25T10:00:00.000Z'
                            : '2026-11-20T10:00:00.000Z',
                },
            })
        );
        createComponent(firstUrl);
        fixture.detectChanges();
        await fixture.whenStable();
        expect(component.oldestProgrammeStart()).toBe(
            '2026-11-25T10:00:00.000Z'
        );

        fixture.componentRef.setInput('url', secondUrl);
        fixture.detectChanges();

        expect(component.oldestProgrammeStart()).toBeNull();
        await fixture.whenStable();
        fixture.detectChanges();
        expect(epgBridge.checkFreshness).toHaveBeenLastCalledWith(
            [secondUrl],
            12,
            true
        );
        expect(component.oldestProgrammeStart()).toBe(
            '2026-11-20T10:00:00.000Z'
        );
    });

    it('ignores a freshness reply started for an outdated source URL', async () => {
        const firstUrl = 'https://example.com/first.xml';
        const secondUrl = 'https://example.com/second.xml';
        const resolvers: Array<(value: unknown) => void> = [];
        epgBridge.supportsSourceFreshness = true;
        (epgBridge.checkFreshness as jest.Mock).mockImplementation(
            () =>
                new Promise((resolve) => {
                    resolvers.push(resolve);
                })
        );
        createComponent(firstUrl);
        fixture.detectChanges();
        fixture.componentRef.setInput('url', secondUrl);
        fixture.detectChanges();
        expect(resolvers).toHaveLength(2);

        resolvers[0]({
            freshUrls: [firstUrl],
            staleUrls: [],
            oldestProgrammeStartByUrl: {
                [firstUrl]: '2026-11-25T10:00:00.000Z',
            },
        });
        await Promise.resolve();
        await Promise.resolve();
        fixture.detectChanges();

        expect(component.oldestProgrammeStart()).toBeNull();

        resolvers[1]({
            freshUrls: [secondUrl],
            staleUrls: [],
            oldestProgrammeStartByUrl: {
                [secondUrl]: '2026-11-20T10:00:00.000Z',
            },
        });
        await Promise.resolve();
        await Promise.resolve();
        fixture.detectChanges();

        expect(component.oldestProgrammeStart()).toBe(
            '2026-11-20T10:00:00.000Z'
        );
    });
});
