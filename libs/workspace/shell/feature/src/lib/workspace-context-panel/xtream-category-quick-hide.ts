import { Injectable } from '@angular/core';
import { CategoryQuickHideHandler } from './category-quick-hide-handler';

/**
 * Xtream's right-click hide. A stub until `hide` and `restore` are added:
 * persist (Electron `updateCategoryVisibility()` / the PWA path), reload the
 * categories, then fall back to "All" if the hidden category was selected.
 */
@Injectable({ providedIn: 'root' })
export class XtreamCategoryQuickHide implements CategoryQuickHideHandler {}
