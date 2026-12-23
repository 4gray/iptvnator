import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { SourceSyncService } from '@iptvnator/services/source-sync';
import type { SavedSourceServerConnection } from '@iptvnator/shared/interfaces';
import { DialogService } from '@iptvnator/ui/components';
import { SettingsLibrarySwitcherComponent } from './settings-library-switcher.component';

describe('Settings library switcher', () => {
    const original = window.electron;
    const server = {
        apiUrl: 'https://studio.test/api',
        instanceId: 'studio',
        name: 'Studio',
        hasToken: true,
    };
    const change = jest.fn();
    const count = jest.fn();
    const list = jest.fn();
    const confirm = jest.fn();
    const sync = {
        connection: null as SavedSourceServerConnection | null,
        state: signal('local'),
        sourceIds: signal(new Set(['first', 'second'])),
        refresh: jest.fn(),
    };
    let fixture: ComponentFixture<SettingsLibrarySwitcherComponent>;
    const find = (id: string): HTMLElement =>
        fixture.nativeElement.querySelector(`[data-test-id="${id}"]`);
    async function settle() {
        fixture.detectChanges();
        // Native count and inspection promises resolve outside Angular's task tracking.
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        await fixture.whenStable();
        fixture.detectChanges();
    }
    async function render() {
        fixture = TestBed.createComponent(SettingsLibrarySwitcherComponent);
        fixture.componentRef.setInput('busy', false);
        await settle();
    }
    async function input(id: string, value: string) {
        const field = find(id) as HTMLInputElement;
        field.value = value;
        field.dispatchEvent(new Event('input'));
        await settle();
    }

    beforeEach(async () => {
        jest.resetAllMocks();
        sync.connection = null;
        sync.state.set('local');
        list.mockReturnValue([server]);
        count.mockResolvedValue(3);
        change.mockResolvedValue(4);
        window.electron = {
            sourceSyncLibrary: change,
            sourceSyncLibraries: list,
            sourceSyncLocalCount: count,
        } as unknown as typeof window.electron;
        await TestBed.configureTestingModule({
            imports: [
                SettingsLibrarySwitcherComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                { provide: SourceSyncService, useValue: sync },
                {
                    provide: DialogService,
                    useValue: { openConfirmDialog: confirm },
                },
            ],
        }).compileComponents();
    });

    afterEach(() => {
        window.electron = original;
    });

    it('shows counts from the device and read-only checks without selecting the server', async () => {
        await render();
        expect(find('library-local').getAttribute('aria-current')).toBe('true');
        expect(find('library-local').textContent).toContain('· 3');
        expect(find('library-server').textContent).toContain('Studio');
        expect(find('library-server').textContent).toContain('· 4');
        expect(change).toHaveBeenCalledTimes(1);
        expect(change).toHaveBeenCalledWith({
            action: 'inspect',
            apiUrl: server.apiUrl,
            previous: server,
        });
    });

    it('keeps local selected after an outage and retries the same library', async () => {
        count.mockRejectedValue(new Error('unavailable'));
        change
            .mockRejectedValueOnce(new Error('SOURCE_SYNC.OFFLINE'))
            .mockRejectedValueOnce(new Error('SOURCE_SYNC.LOCKED'))
            .mockResolvedValueOnce(0);
        await render();
        expect(find('library-local').textContent).toContain('· —');
        expect(find('library-server').textContent).toContain('· —');
        expect(find('library-server').textContent).toContain(
            'SOURCE_SYNC.CONNECTION_FAILED'
        );
        find('library-select').click();
        await settle();
        expect(find('library-local').getAttribute('aria-current')).toBe('true');
        expect(find('library-server').textContent).toContain(
            'SOURCE_SYNC.LOCKED'
        );
        expect(find('library-select').textContent).toContain(
            'SOURCE_SYNC.RETRY_CONNECTION'
        );
        find('library-select').click();
        await settle();
        expect(change).toHaveBeenCalledTimes(3);
        expect(change).toHaveBeenLastCalledWith({
            action: 'select',
            apiUrl: server.apiUrl,
            previous: server,
        });
        expect(fixture.componentInstance.busy()).toBe(false);
    });

    it('saves an unnamed server without switching and uses its address as the label', async () => {
        list.mockReturnValueOnce([]).mockReturnValue([
            { ...server, name: undefined },
        ]);
        await render();
        await input('source-server-url', 'invalid');
        find('library-save').click();
        expect(change).not.toHaveBeenCalled();
        await input('source-server-url', 'https://studio.test/');
        await input('library-name', '  ');
        await input('source-server-token', 'synthetic');
        find('library-save').click();
        await settle();
        expect(change).toHaveBeenNthCalledWith(
            1,
            expect.objectContaining({
                action: 'save',
                apiUrl: server.apiUrl,
                name: '',
                token: 'synthetic',
            })
        );
        expect(find('library-server').textContent).toContain(server.apiUrl);
        expect(find('library-local').getAttribute('aria-current')).toBe('true');
        expect(find('source-server-token')).toBeNull();
    });

    it('keeps the form open on a failed Connect and submits the normalized address', async () => {
        await render();
        find('library-add').click();
        await settle();
        await input('source-server-url', 'https://other.test');
        await input('library-name', '  Other  ');
        change.mockRejectedValueOnce(new Error('offline'));
        find('source-server-connect').click();
        await settle();
        expect(change).toHaveBeenLastCalledWith(
            expect.objectContaining({
                action: 'select',
                apiUrl: 'https://other.test/api',
                name: 'Other',
            })
        );
        expect(find('source-server-message').textContent).toContain(
            'SOURCE_SYNC.CONNECTION_FAILED'
        );
        expect((find('library-name') as HTMLInputElement).value).toBe(
            '  Other  '
        );
    });

    it('edits a locked active connection, refreshes it and returns to local only on request', async () => {
        sync.connection = server;
        sync.state.set('locked');
        await render();
        expect(change).not.toHaveBeenCalled();
        expect(find('library-server').textContent).toContain('· —');
        expect((find('source-server-url') as HTMLInputElement).value).toBe(
            server.apiUrl
        );
        expect(fixture.nativeElement.textContent).toContain(
            'SOURCE_SYNC.SAVED_TOKEN'
        );
        await input('source-server-token', 'synthetic-fresh');
        find('source-server-connect').click();
        await settle();
        expect(change).toHaveBeenCalledWith({
            action: 'save',
            apiUrl: server.apiUrl,
            previous: server,
            name: 'Studio',
            token: 'synthetic-fresh',
        });
        expect(sync.refresh).toHaveBeenCalledTimes(1);
        sync.state.set('connected');
        await settle();
        expect(find('library-server').textContent).toContain('· 2');
        const local = jest.fn();
        fixture.componentInstance.localSelected.subscribe(local);
        find('source-server-disconnect').click();
        expect(local).toHaveBeenCalledTimes(1);
    });

    it('requires confirmation to remove a saved server and ignores a delayed inspection', async () => {
        let finish!: (value: number) => void;
        change.mockReturnValueOnce(
            new Promise<number>((resolve) => {
                finish = resolve;
            })
        );
        await render();
        find('library-edit').click();
        await settle();
        expect((find('library-name') as HTMLInputElement).value).toBe(
            server.name
        );
        find('library-remove').click();
        expect(change).toHaveBeenCalledTimes(1);
        list.mockReturnValue([]);
        await confirm.mock.calls[0][0].onConfirm();
        finish(7);
        await settle();
        expect(change).toHaveBeenLastCalledWith({
            action: 'remove',
            apiUrl: server.apiUrl,
            previous: server,
        });
        expect(find('library-server')).toBeNull();
        expect(find('library-save')).toBeTruthy();
    });

    it('explains that removing the active server also returns to local', async () => {
        sync.connection = server;
        await render();
        find('library-remove').click();
        const prompt = confirm.mock.calls[0][0];
        expect(prompt.subtitle).toBe(server.name);
        expect(prompt.message).toContain('SOURCE_SYNC.RETURN_LOCAL');
        expect(change).not.toHaveBeenCalled();
        await prompt.onConfirm();
        expect(change).toHaveBeenCalledWith(
            expect.objectContaining({ action: 'remove', previous: server })
        );
    });

    it('shows recovery instructions for an unreadable saved list', async () => {
        list.mockImplementation(() => {
            throw new Error('unreadable');
        });
        await render();
        expect(find('source-server-message').textContent).toContain(
            'SOURCE_SYNC.CONNECTION_RECOVERY'
        );
    });
});
