import {
    Component,
    EventEmitter,
    Output,
    ChangeDetectionStrategy,
} from '@angular/core';
import {
    FormControl,
    FormGroup,
    ReactiveFormsModule,
    Validators,
} from '@angular/forms';
import { TranslatePipe } from '@ngx-translate/core';
import {
    FieldComponent,
    FieldControlDirective,
} from '@iptvnator/ui/components/form-field';

@Component({
    selector: 'app-text-import',
    templateUrl: './text-import.component.html',
    styleUrls: ['./text-import.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        FieldComponent,
        FieldControlDirective,
        ReactiveFormsModule,
        TranslatePipe,
    ],
})
export class TextImportComponent {
    @Output() textAdded = new EventEmitter<string>();

    textForm = new FormGroup({
        text: new FormControl('', Validators.required),
    });

    clearForm(): void {
        this.textForm.reset({
            text: '',
        });
    }
}
