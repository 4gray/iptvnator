import { Injectable } from '@angular/core';
import { CategoryQuickHideHandler } from './category-quick-hide-handler';

/**
 * Stalker's right-click hide. A stub until `hide` and `restore` are added,
 * backed by the per-section hidden-genre preference. The "All" genre (`*`)
 * never reaches it: the hide action service refuses it first.
 */
@Injectable({ providedIn: 'root' })
export class StalkerCategoryQuickHide implements CategoryQuickHideHandler {}
