import { setActivePersonalScope } from '@iptvnator/services/profiles/active-scope';
import { ComponentHarness } from '@angular/cdk/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatButtonHarness } from '@angular/material/button/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatDialogHarness } from '@angular/material/dialog/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import {
    FavoriteFolderNameError,
    FavoriteVodListsService,
} from '@iptvnator/portal/shared/data-access';
import type { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { TranslateModule } from '@ngx-translate/core';
import { FavoriteVodListDialogs } from './favorite-vod-list-dialogs.service';

@Component({ template: '' })
class DialogTestHost {}

const movie: UnifiedCollectionItem = {
    uid: 'xtream::example::movie:21',
    name: 'Example Movie',
    sourceType: 'xtream',
    contentType: 'movie',
    playlistId: 'example',
    playlistName: 'Example source',
    xtreamId: 21,
};
const list = { id: 'weekend', name: 'Weekend' };
const prefix = 'WORKSPACE.FAVORITE_LISTS.';

/** The dialog's native name field (`app-field`), as MatInputHarness was. */
class NameFieldHarness extends ComponentHarness {
    static hostSelector = 'input[appFieldControl]';

    async getValue(): Promise<string> {
        return (await this.host()).getProperty<string>('value');
    }

    async getPlaceholder(): Promise<string | null> {
        return (await this.host()).getAttribute('placeholder');
    }

    async setValue(value: string): Promise<void> {
        const input = await this.host();
        await input.clear();
        await input.sendKeys(value);
    }

    async isInvalid(): Promise<boolean> {
        return (
            (await (await this.host()).getAttribute('aria-invalid')) === 'true'
        );
    }
}

describe('FavoriteVodListDialogs', () => {
    const lists = {
        create: jest.fn(),
        rename: jest.fn(),
        remove: jest.fn(),
    };
    let fixture: ComponentFixture<DialogTestHost>;
    let service: FavoriteVodListDialogs;

    beforeEach(() => {
        jest.clearAllMocks();
        TestBed.configureTestingModule({
            imports: [NoopAnimationsModule, TranslateModule.forRoot()],
            providers: [{ provide: FavoriteVodListsService, useValue: lists }],
        });
        fixture = TestBed.createComponent(DialogTestHost);
        service = TestBed.inject(FavoriteVodListDialogs);
    });

    afterEach(() => setActivePersonalScope('shared'));

    async function dialog() {
        await fixture.whenStable();
        return TestbedHarnessEnvironment.documentRootLoader(fixture).getHarness(
            MatDialogHarness
        );
    }

    it('keeps a rejected name in the form, then creates the list with the title', async () => {
        lists.create
            .mockRejectedValueOnce(new FavoriteFolderNameError('duplicate'))
            .mockResolvedValueOnce('new-id');
        const result = service.create([movie]);
        const panel = await dialog();
        expect(await panel.getText()).toContain(movie.name);
        const field = await panel.getHarness(NameFieldHarness);
        expect(await field.getPlaceholder()).toBe(
            prefix + 'LIST_NAME_PLACEHOLDER'
        );
        const create = await panel.getHarness(
            MatButtonHarness.with({
                text: 'WORKSPACE.FAVORITE_FOLDERS.CREATE_CONFIRM',
            })
        );

        await field.setValue(list.name);
        await create.click();
        expect(await panel.getText()).toContain(prefix + 'NAME_DUPLICATE');
        expect(await field.getValue()).toBe(list.name);
        expect(await field.isInvalid()).toBe(true);

        await field.setValue('Rainy days');
        expect(await field.isInvalid()).toBe(false);
        await create.click();
        await expect(result).resolves.toBe('new-id');
        expect(lists.create).toHaveBeenLastCalledWith('Rainy days', [movie]);
    });

    it('resolves a cancelled create to null without a write', async () => {
        const result = service.create();
        const panel = await dialog();
        expect(await panel.getText()).toContain(prefix + 'NEW_LIST_SUBTITLE');
        await panel.close();
        await expect(result).resolves.toBeNull();
        expect(lists.create).not.toHaveBeenCalled();
    });

    it('prepopulates a rename and saves the new name', async () => {
        lists.rename.mockResolvedValueOnce(undefined);
        const result = service.rename(list);
        const panel = await dialog();
        const field = await panel.getHarness(NameFieldHarness);
        expect(await field.getValue()).toBe(list.name);

        await field.setValue('Long weekend');
        await (
            await panel.getHarness(
                MatButtonHarness.with({ text: 'SETTINGS.UNSAVED_DIALOG_SAVE' })
            )
        ).click();

        await expect(result).resolves.toBe(true);
        expect(lists.rename).toHaveBeenCalledWith(list.id, 'Long weekend');
    });

    it('names the count on removal and lets a failed write be retried', async () => {
        lists.remove
            .mockRejectedValueOnce(new Error('Write failed'))
            .mockResolvedValueOnce(undefined);
        const result = service.remove(list, 3);
        const panel = await dialog();
        expect(await panel.getText()).toContain(prefix + 'DELETE_CONFIRMATION');
        const remove = await panel.getHarness(
            MatButtonHarness.with({ text: 'PORTALS.ERROR_VIEW.DELETE' })
        );

        await remove.click();
        await fixture.whenStable();
        expect(await panel.getText()).toContain(prefix + 'SAVE_FAILED');
        expect(await remove.isFocused()).toBe(true);

        await remove.click();
        await expect(result).resolves.toBe(true);
        expect(lists.remove).toHaveBeenCalledTimes(2);
    });

    it('asks a lighter question for an empty list', async () => {
        const result = service.remove(list, 0);
        const panel = await dialog();
        expect(await panel.getText()).toContain(
            prefix + 'DELETE_EMPTY_CONFIRMATION'
        );
        await (
            await panel.getHarness(MatButtonHarness.with({ text: 'CANCEL' }))
        ).click();
        await expect(result).resolves.toBe(false);
        expect(lists.remove).not.toHaveBeenCalled();
    });

    it('discards a dialog whose code loads across a profile switch', async () => {
        const result = service.rename(list);
        setActivePersonalScope('profile:11111111-1111-4111-8111-111111111111');
        window.dispatchEvent(new Event('iptvnator-profile-switched'));
        await fixture.whenStable();
        expect(TestBed.inject(MatDialog).openDialogs).toHaveLength(0);
        await expect(result).resolves.toBe(false);
    });

    it('closes an open dialog when its profile switches', async () => {
        const result = service.create([movie]);
        await dialog();
        setActivePersonalScope('profile:11111111-1111-4111-8111-111111111111');
        window.dispatchEvent(new Event('iptvnator-profile-switched'));
        await fixture.whenStable();
        expect(TestBed.inject(MatDialog).openDialogs).toHaveLength(0);
        await expect(result).resolves.toBeNull();
        expect(lists.create).not.toHaveBeenCalled();
    });
});
