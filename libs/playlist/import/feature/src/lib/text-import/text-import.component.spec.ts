import { ComponentFixture, TestBed, waitForAsync } from '@angular/core/testing';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { TranslateModule } from '@ngx-translate/core';

import { MockModule } from 'ng-mocks';
import { TextImportComponent } from './text-import.component';

describe('TextImportComponent', () => {
    let component: TextImportComponent;
    let fixture: ComponentFixture<TextImportComponent>;

    beforeEach(waitForAsync(() => {
        TestBed.configureTestingModule({
            imports: [
                TextImportComponent,
                MockModule(FormsModule),
                MockModule(ReactiveFormsModule),
                TranslateModule.forRoot(),
            ],
        }).compileComponents();
    }));

    beforeEach(() => {
        fixture = TestBed.createComponent(TextImportComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('should create', () => {
        expect(component).toBeTruthy();
    });

    it('labels the textarea from above, without a Material form field', () => {
        const root = fixture.nativeElement as HTMLElement;
        const textarea = root.querySelector<HTMLTextAreaElement>(
            'textarea.app-field__control'
        );

        expect(root.querySelector('mat-form-field')).toBeNull();
        expect(
            root.querySelector(`label[for="${textarea?.id}"]`)?.textContent
        ).toContain('HOME.TEXT_IMPORT.LABEL');
    });

    it('shows a sample playlist while the textarea is empty', () => {
        const textarea = (
            fixture.nativeElement as HTMLElement
        ).querySelector<HTMLTextAreaElement>('textarea.app-field__control');

        expect(textarea?.placeholder).toBe('HOME.TEXT_IMPORT.PLACEHOLDER');
    });

    it('clears the text import form', () => {
        component.textForm.setValue({
            text: '#EXTM3U',
        });
        component.textForm.markAsDirty();

        component.clearForm();

        expect(component.textForm.value).toEqual({
            text: '',
        });
        expect(component.textForm.pristine).toBeTruthy();
    });
});
