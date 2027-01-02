import { NativeFavoriteView } from '@iptvnator/tv/data-access';
import type { UserData } from '@iptvnator/tv/util';
import { memory } from './native-personal-outbox-fixture';
import { sharedData } from './favorites-fixture';

export function runtime(db = memory(), initial = sharedData()) {
    let current = initial;
    let owns = true;
    let changes = 0;
    const view = new NativeFavoriteView(
        db.reopen(),
        initial,
        () => current,
        () => owns,
        () => {
            changes++;
        }
    );
    return {
        db,
        view,
        get data() {
            return view.view(current);
        },
        get committed() {
            return current;
        },
        get changes() {
            return changes;
        },
        replace(value: UserData) {
            current = value;
        },
        retire() {
            owns = false;
        },
    };
}
