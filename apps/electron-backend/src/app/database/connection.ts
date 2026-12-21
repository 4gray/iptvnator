/**
 * Database connection re-export from shared library
 * This file maintains backwards compatibility for existing imports
 */

export {
  getDatabase,
  initDatabase,
  hasPendingContentTitleFtsBuild,
  reconcilePlaylistPayloadTable,
} from '@iptvnator/shared/database';
