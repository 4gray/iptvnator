import { ComponentFixture, TestBed, waitForAsync } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { ProviderImportCandidate } from '@iptvnator/shared/interfaces';
import { AutoImportComponent } from './auto-import.component';

describe('AutoImportComponent', () => {
    let component: AutoImportComponent;
    let fixture: ComponentFixture<AutoImportComponent>;

    beforeEach(waitForAsync(() => {
        TestBed.configureTestingModule({
            imports: [AutoImportComponent, TranslateModule.forRoot()],
            providers: [provideNoopAnimations()],
        }).compileComponents();
    }));

    beforeEach(() => {
        fixture = TestBed.createComponent(AutoImportComponent);
        component = fixture.componentInstance;
    });

    const root = () => fixture.nativeElement as HTMLElement;

    it('labels the paste textarea from above, without a Material form field', () => {
        fixture.detectChanges();
        const root = fixture.nativeElement as HTMLElement;
        const textarea = root.querySelector<HTMLTextAreaElement>(
            'textarea.app-field__control'
        );

        expect(root.querySelector('mat-form-field')).toBeNull();
        expect(
            root.querySelector(`label[for="${textarea?.id}"]`)?.textContent
        ).toContain('HOME.PLAYLISTS.PASTE_LABEL');
        expect(textarea?.rows).toBe(3);
    });

    it('computes candidates from the pasted text', () => {
        fixture.detectChanges();

        component.textControl.setValue('https://lists.example.com/main.m3u');

        expect(component.candidates()).toHaveLength(1);
        expect(component.candidates()[0].kind).toBe('m3u-url');
    });

    it('restores the dialog-held text so a method switch does not lose the paste', () => {
        fixture.componentRef.setInput('initialText', 'MAC: 00:1A:79:12:34:56');

        fixture.detectChanges();

        expect(component.textControl.value).toBe('MAC: 00:1A:79:12:34:56');
        expect(component.candidates()[0]?.kind).toBe('stalker');
    });

    it('reports edits back to the dialog', () => {
        fixture.detectChanges();
        const emitted: string[] = [];
        component.textChanged.subscribe((value) => emitted.push(value));

        component.textControl.setValue('some text');

        expect(emitted).toEqual(['some text']);
    });

    it('hands the shown source to its form for editing', () => {
        fixture.detectChanges();
        const emitted: ProviderImportCandidate[] = [];
        component.candidateSelected.subscribe((candidate) =>
            emitted.push(candidate)
        );
        component.textControl.setValue('https://lists.example.com/main.m3u');
        fixture.detectChanges();

        root()
            .querySelector<HTMLButtonElement>(
                '[data-test-id="auto-detect-use"]'
            )
            ?.click();

        expect(emitted).toEqual([
            expect.objectContaining({
                kind: 'm3u-url',
                url: 'https://lists.example.com/main.m3u',
            }),
        ]);
    });

    it('offers one source without a choice and several as radios', () => {
        fixture.detectChanges();
        component.textControl.setValue('https://lists.example.com/main.m3u');
        fixture.detectChanges();
        expect(root().querySelector('[role="radiogroup"]')).toBeNull();
        expect(component.current()?.suggestedTitle).toBe('lists.example.com');

        component.textControl.setValue(
            'https://one.example.com/a.m3u\nhttps://two.example.com/b.m3u'
        );
        fixture.detectChanges();
        const radios = Array.from(
            root().querySelectorAll<HTMLButtonElement>('[role="radio"]')
        );
        expect(radios.map((radio) => radio.ariaChecked)).toEqual([
            'true',
            'false',
        ]);

        radios[1].click();
        fixture.detectChanges();

        expect(component.current()?.url).toBe('https://two.example.com/b.m3u');
        // The name field belongs to the picked source alone.
        expect(
            root().querySelectorAll('[data-test-id="auto-detect-name"]')
        ).toHaveLength(1);
    });

    it('says an Xtream playlist link is one source with two ways in', () => {
        fixture.detectChanges();
        component.textControl.setValue(
            'http://tv.example.com:8080/get.php?username=alice&password=s3cret&type=m3u_plus'
        );
        fixture.detectChanges();

        expect(component.candidates().map((item) => item.kind)).toEqual([
            'xtream',
            'm3u-url',
        ]);
        expect(component.sameLink()).toBe(true);
        expect(
            root().querySelector('#auto-import-several')?.textContent
        ).toContain('HOME.AUTO_DETECT.SAME_LINK');
        // The playlist is an equal alternative here, not a weak guess.
        expect(root().querySelector('.auto-import__confidence')).toBeNull();

        component.textControl.setValue(
            'https://one.example.com/a.m3u\nhttps://two.example.com/b.m3u'
        );
        fixture.detectChanges();
        expect(component.sameLink()).toBe(false);
        expect(
            root().querySelector('#auto-import-several')?.textContent
        ).toContain('HOME.AUTO_DETECT.SEVERAL');
    });

    it('uses the name typed on the card and forgets it with a new paste', () => {
        fixture.detectChanges();
        component.textControl.setValue('https://lists.example.com/main.m3u');
        fixture.detectChanges();
        const name = root().querySelector<HTMLInputElement>(
            '[data-test-id="auto-detect-name"]'
        )!;
        name.value = ' Kitchen ';
        name.dispatchEvent(new Event('input'));

        expect(component.current()?.suggestedTitle).toBe('Kitchen');

        component.textControl.setValue('https://other.example.com/b.m3u');
        expect(component.current()?.suggestedTitle).toBe('other.example.com');
    });

    it('reports a running check, locks the field and hides the links', () => {
        fixture.detectChanges();
        component.textControl.setValue('https://lists.example.com/main.m3u');
        fixture.componentRef.setInput('status', {
            state: 'running',
            messages: [{ key: 'HOME.URL_UPLOAD.FETCHING' }],
        });
        fixture.detectChanges();

        const status = root().querySelector(
            '[data-test-id="auto-detect-status"]'
        );
        expect(status?.getAttribute('role')).toBe('status');
        expect(status?.textContent).toContain('HOME.URL_UPLOAD.FETCHING');
        expect(component.textControl.disabled).toBe(true);
        expect(
            root().querySelector('[data-test-id="auto-detect-use"]')
        ).toBeNull();
    });

    it('announces a failed check and offers to add anyway only when allowed', () => {
        fixture.detectChanges();
        component.textControl.setValue('https://lists.example.com/main.m3u');
        fixture.componentRef.setInput('status', {
            state: 'failed',
            messages: [{ key: 'HOME.URL_UPLOAD.ERROR_404' }],
            code: 'ENOTFOUND',
        });
        fixture.detectChanges();

        const status = root().querySelector(
            '[data-test-id="auto-detect-status"]'
        );
        expect(status?.getAttribute('role')).toBe('alert');
        expect(status?.textContent).toContain('(ENOTFOUND)');
        expect(component.textControl.enabled).toBe(true);
        expect(
            root().querySelector('[data-test-id="auto-detect-add-anyway"]')
        ).toBeNull();

        fixture.componentRef.setInput('status', {
            state: 'failed',
            messages: [{ key: 'X' }],
            canAddAnyway: true,
        });
        fixture.detectChanges();
        expect(
            root().querySelector('[data-test-id="auto-detect-add-anyway"]')
        ).not.toBeNull();
    });

    it('asks for a form by hand and for the file picker', () => {
        fixture.detectChanges();
        const asked: string[] = [];
        component.manualRequested.subscribe((kind) => asked.push(kind));
        component.fileRequested.subscribe(() => asked.push('file'));

        root()
            .querySelector<HTMLButtonElement>(
                '[data-test-id="add-source-manual-xtream"]'
            )
            ?.click();
        root()
            .querySelector<HTMLButtonElement>(
                '[data-test-id="add-source-file"]'
            )
            ?.click();

        expect(asked).toEqual(['xtream', 'file']);
    });

    it('masks the query password of an M3U link on the card', () => {
        fixture.detectChanges();

        const rows = component.summaryRows({
            kind: 'm3u-url',
            confidence: 'low',
            url: 'http://tv.example.com:8080/get.php?username=alice&password=s3cret&type=m3u_plus',
        });

        expect(rows[0].value).toContain('username=alice');
        expect(rows[0].value).toContain('password=••••••');
        expect(JSON.stringify(rows)).not.toContain('s3cret');
    });

    it('masks an HTTP Basic password embedded in the URL', () => {
        fixture.detectChanges();

        const rows = component.summaryRows({
            kind: 'm3u-url',
            confidence: 'high',
            url: 'https://alice:s3cret@lists.example.com/list.m3u',
        });

        expect(rows[0].value).toBe(
            'https://alice:••••••@lists.example.com/list.m3u'
        );
        expect(rows[0].value).not.toContain('s3cret');
    });

    it('masks percent-encoded and repeated password parameters', () => {
        fixture.detectChanges();

        const rows = component.summaryRows({
            kind: 'm3u-url',
            confidence: 'low',
            // `pass%77ord` is what URLSearchParams — and the importer — read
            // as `password`, so the card must hide it too.
            url: 'http://tv.example.com/get.php?pass%77ord=first&username=alice&password=second',
        });

        expect(rows[0].value).toContain('username=alice');
        expect(rows[0].value).not.toContain('first');
        expect(rows[0].value).not.toContain('second');
        expect(rows[0].value).toContain('pass%77ord=••••••');
        expect(rows[0].value).toContain('password=••••••');
    });

    it('masks the password in the summary rows', () => {
        fixture.detectChanges();

        const rows = component.summaryRows({
            kind: 'xtream',
            confidence: 'high',
            serverUrl: 'http://tv.example.com:8080',
            username: 'alice',
            password: 's3cret',
        });

        const passwordRow = rows.find(
            (row) => row.labelKey === 'HOME.XTREAM_PLAYLIST.PASSWORD'
        );
        expect(passwordRow?.value).toBe('••••••');
        expect(JSON.stringify(rows)).not.toContain('s3cret');
    });
});
