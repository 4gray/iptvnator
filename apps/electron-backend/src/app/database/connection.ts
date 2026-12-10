/**
 * Database connection re-export from shared library
 * This file maintains backwards compatibility for existing imports
 */

export {
  getDatabase,
  initDatabase,
  getDatabasePath,
  hasPendingContentTitleFtsBuild,
  closeDatabase,
  reconcilePlaylistPayloadTable,
  type DatabaseInstance,
  type DatabaseOptions,
} from '@iptvnator/shared/database';

