/** Loaded only once a source server is connected; keep the source synchronization
 * service and its request runtime off the standalone startup path. */
export * from './category-selection.service';
export { requestSourceServer } from '../source-sync';
export { compileCategorySelection } from '@iptvnator/shared/interfaces/category-selection';
export * from './category-selection-electron';
