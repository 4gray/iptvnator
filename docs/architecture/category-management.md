# Category Management Feature

## Overview

Xtream API playlists often contain many categories, some of which may be empty, in another language, or simply not relevant to the user. On the SQLite-backed desktop source, category management hides unwanted categories from the sidebar and their content from section lists, section searches, and Recently Added while keeping the data available for future use.

## User Flow

1. User navigates to an Xtream playlist (Live TV, Movies, or Series section)
2. In the sidebar header, next to "All categories", there's a **tune icon button**
3. Clicking it opens the **Category Management Dialog**
4. User sees all categories with checkboxes (checked = visible, unchecked = hidden)
5. User can:
    - Individually toggle categories, or Shift-click a second box to give every category between the two its state (`checkboxRange`)
    - Use "Select All" / "Deselect All" for the whole list, or "Select Filtered" / "Deselect Filtered" for search results
    - Search/filter categories by name
6. On save, visibility preferences are persisted to the database
7. Hidden categories disappear from the sidebar, and their content disappears from section lists, section searches, and Recently Added

"Edit channels" in the live dialog opens the [channel editor](channel-visibility.md), which hides single channels.

## Technical Implementation

### Database Schema

Added `hidden` column to the `categories` table:

```sql
ALTER TABLE categories ADD COLUMN hidden INTEGER DEFAULT 0
```

- `hidden = 0` (false): Category is visible (default)
- `hidden = 1` (true): Category is hidden

**Migration**: Uses a safe migration pattern in `connection.ts` that catches errors for already-applied migrations, ensuring existing users get the new column automatically.

### Backend (Electron)

**File**: `apps/electron-backend/src/app/events/database/category.events.ts`

| IPC Handler                     | Purpose                                                                                                                     |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `DB_GET_CATEGORIES`             | Returns visible categories only (`hidden = false`) in SQLite insertion order, preserving the Xtream server order by default |
| `DB_GET_ALL_CATEGORIES`         | Returns all categories (for management dialog)                                                                              |
| `DB_UPDATE_CATEGORY_VISIBILITY` | Batch updates `hidden` status for category IDs                                                                              |

### Frontend Services

**File**: `libs/services/src/lib/database-electron.service.ts`

| Method                       | Purpose                        |
| ---------------------------- | ------------------------------ |
| `getXtreamCategories()`      | Sidebar display (filtered)     |
| `getAllXtreamCategories()`   | Management dialog (unfiltered) |
| `updateCategoryVisibility()` | Save visibility changes        |

### Components

**Category Management Dialog**

- Path: `libs/portal/xtream/feature/src/lib/category-management-dialog/`
- Features:
    - Checkbox list of all categories
    - Scope-aware bulk selection buttons
    - Search/filter with clearable input
    - Shows total selected count vs the full catalog size, independently of the search filter
    - Saves changes to database on confirm

**Integration Points**

- `libs/workspace/shell/feature/src/lib/workspace-context-panel/workspace-context-panel.component.ts`
  renders the tune icon button for Xtream Live TV, Movies, and Series sidebars.
- The workspace context panel lazy-loads `CategoryManagementDialogComponent`
  from `@iptvnator/portal/xtream/feature`, opens it with playlist ID, content
  type, and item counts, then calls `xtreamStore.reloadCategories()` after a
  successful dialog save. On desktop, both the save and the sidebar reload
  wait for source activity and hold the source while they run. A startup
  replacement can then restore retained SQLite category IDs before a sidebar
  cache miss can fetch categories. A delayed reload checks the current source
  and lock version before reading.

### Store

**File**: `libs/portal/xtream/data-access/src/lib/stores/features/with-content.reload.ts` (wired in `with-content.feature.ts`)

`reloadCategories()` (exposed on the `XtreamStore` facade via feature composition) refreshes categories from the database after visibility changes, ensuring the sidebar updates immediately.

## Behavior Notes

- **New categories**: When a playlist is refreshed, new categories from the remote API are added with `hidden = false` (visible by default)
- **Persistence**: Visibility settings survive playlist refresh (see below)
- **Per-playlist, per-type**: Categories are managed per playlist and per content type (live/movies/series)
- **No content deletion**: The category and its content remain in the database. Hiding filters section browsing/search and Recently Added; global advanced search retains its separate "visible categories only" option and its existing default.
- **Runtime scope**: Section visibility filtering uses `supportsXtreamSqliteDataSource`, matching data-source selection. API-backed sources, including a partial Electron bridge using the PWA source, retain uncategorized and unknown-category items.
- **Reactive updates**: Section lists and the Xtream Recently Added rails share the visible-content selector in `withSelection()`. Reloading categories after Save updates both, including hiding every category and subsequently restoring one. SQLite content references local category IDs, not provider `xtream_id` values.
- Linked Xtream edits reload both categories and their filtered content on
  desktop so that enabling a previously hidden category restores its items
  immediately. Local changes only need to reload the categories.
- **Dashboard Recently Added** uses the linked profile's effective Xtream
  selection before each movie and series SQL limit. Uninitialized sections
  and other providers keep their saved local visibility. The dashboard clears
  the rail on a profile switch and discards late results for the previous profile.
- **Display order**: The sidebar defaults to server order. Users can switch the
  category panel to `A-Z` or `Z-A` from the sort menu next to category search.
- **Selection scrolling**: After a selection change the panel reads the
  rendered selected row (post-render) and centers it only when it is not
  already fully visible, so clicking a visible category never moves the
  rail. Visible selections stop an earlier smooth reveal and reassert the
  position on the next animation frame to discard Chromium's final compositor
  update. A newer selection or component destruction cancels that restoration.
  Electron selects by local SQLite category ID; the row's
  `data-category-id` can contain its provider ID. Those IDs are not
  interchangeable when locating the scroll target, including after filtering
  hidden categories or sorting.
- **All-hidden recovery**: Once the selected Xtream type is loaded, the manage
  categories button remains available even if every visible category has been
  hidden. The sidebar category list is filtered, but the dialog reads all
  categories through `getAllXtreamCategories()` so users can select categories
  again.

### Filtered Bulk Selection

The Electron dialog applies bulk actions to the currently displayed categories
for Live TV, Movies, and Series. Search is case-insensitive. With an empty
search, actions apply to the entire list for that content type. Changing or
clearing the search preserves all pending selections, including both selected
and unselected categories outside the current results.

The two action buttons use localized filtered labels while searching. Select is
disabled when every result is selected; Deselect is disabled when no result is
selected. Both are disabled when there are no results. Partial selection enables
both actions. The buttons have no static checkbox icon that could be mistaken
for a group selection state; each category's checkbox reflects its own state.
The counter is explicitly labelled "Total selected" and always uses the full
catalog for both numerator and denominator.

Save writes the complete draft using local database category IDs; closing the
dialog without saving discards it. Xtream in the PWA uses the same editor
for parental locks. Its visibility controls require SQLite. Regression coverage lives in the dialog component spec
and `apps/electron-backend-e2e/src/category-management.e2e.ts` (all three types,
save/reopen, discard, no matches, and both existing refresh paths).

### Visibility Preservation During Refresh

When a user refreshes an Xtream playlist, hidden category preferences are preserved through the following mechanism:

1. **Before deletion**: The `DB_DELETE_XTREAM_CONTENT` handler extracts and returns the `hidden` status of all categories (keyed by `xtreamId` and `type`)
2. **Temporary storage**: The hidden categories are stored in `localStorage` under key `xtream-restore-{playlistId}` along with favorites and recently viewed data
3. **During re-import**: When categories are saved via `DB_SAVE_CATEGORIES`, the data source checks `localStorage` for saved hidden category xtreamIds
4. **Restoration**: Categories matching the saved xtreamIds are inserted with `hidden = true`, preserving the user's visibility preferences
5. **ID normalization**: Xtream category IDs arrive from the API as strings, while SQLite stores `categories.xtream_id` as an integer. Restoration must normalize incoming `category_id` values before matching them against saved hidden-category xtreamIds.

Restoration matches stable provider IDs within each playlist and content type;
renamed categories keep their preference when their ID is unchanged. A provider
that changes IDs creates new visible categories, even if names are reused.
Pending preferences survive a failed refresh and are replayed after a successful
import. The source-list refresh and workspace-header refresh both use this path.

### Debugging Note

Hidden-category restoration runs through the Electron DB worker. When debugging
or validating a fix in a live Electron app:

1. rebuild the worker-backed Electron runtime
2. restart the running Electron process
3. reconnect `agent-browser --cdp 9222`

Otherwise the app may still be using an older
`dist/apps/electron-backend/workers/database.worker.js` bundle even though the
TypeScript source has already been updated.

### Parental Lock Toggles

While the parental lock is enabled (`Settings → Parental lock`), the same
dialog renders a lock toggle per row and the whole dialog opens only after the
PIN. Locks are a separate concept from `hidden`: they live in the renderer's
lock store keyed by provider category id and are mirrored into
`categories.locked` through `DB_SET_CATEGORY_LOCKS`, so a refresh keeps them
the same way it keeps `hidden`. Stalker and Xtream share the category editor. A right-click on a category
row offers a single-row Lock/Unlock through the same lock store. Contract: [parental lock](parental-lock.md).

## Stalker category visibility

Manage Categories is available in Stalker Live TV, Radio, Movies and Series on
Electron and the PWA, including Android/Fire TV Shell. The editor lists all
provider genres for the current section. The synthetic All category stays in
the rail and cannot be hidden. Unchecking a genre removes it and its identified
items from section browsing, All and portal search. The existing **Visible
categories only** option controls Stalker matches in the desktop global search.

The playlist stores hidden provider category IDs per section. An absent
preference means all categories are visible. A rename keeps the preference
when the ID is stable. New IDs are visible. Ordinary visibility changes leave
favorites, history and playback progress available. A row without a category
ID remains visible under ordinary hide/show rules. Parental locks still apply
independently, including while the app cannot read the lock store.

## Files Changed

```
libs/shared/database/src/lib/
├── schema.ts                    # Added hidden column to categories table
└── connection.ts                # Added migration for existing databases

apps/electron-backend/src/app/
├── events/database/category.events.ts  # IPC handlers (including hidden category restoration)
├── events/database/xtream.events.ts    # Returns hidden categories during content deletion
└── api/main.preload.ts                 # Exposed new IPC methods (with hidden category params)

libs/services/src/lib/
└── database-electron.service.ts  # Service methods (with hidden category support)

libs/playlist/shared/ui/src/lib/
├── recent-playlists/
│   └── recent-playlists.component.ts  # Persists hidden categories (restore state) via XtreamPendingRestoreService on refresh
└── playlist-refresh-action.service.ts # Same restore-state persistence for the header refresh action

libs/services/src/lib/
└── xtream-pending-restore.service.ts  # localStorage keyed `xtream-restore-{playlistId}`

libs/workspace/shell/feature/src/lib/
└── workspace-context-panel/
    └── workspace-context-panel.component.ts # Tune button; lazy-loads the dialog, calls reloadCategories()

libs/portal/xtream/feature/src/lib/
└── category-management-dialog/        # Xtream loading and persistence

libs/portal/shared/ui/src/lib/components/
└── category-editor/                   # Shared Xtream and Stalker form, list and styles

libs/portal/xtream/data-access/src/lib/
├── data-sources/
│   └── electron-xtream-data-source.ts # Reads/passes hidden categories on save
└── stores/features/with-content.reload.ts # reloadCategories() (exposed on XtreamStore)

apps/web/src/assets/i18n/
└── en.json                      # Added translation keys

global.d.ts                      # TypeScript types for IPC methods
```

## Translation Keys

```json
{
    "XTREAM": {
        "CATEGORY_MANAGEMENT": {
            "TITLE": "Manage Categories",
            "LOADING": "Loading categories...",
            "SELECTED": "Total selected",
            "SELECT_ALL": "Select All",
            "DESELECT_ALL": "Deselect All",
            "SELECT_FILTERED": "Select Filtered",
            "DESELECT_FILTERED": "Deselect Filtered",
            "SEARCH_PLACEHOLDER": "Search categories...",
            "NO_RESULTS": "No matching categories found",
            "NO_CATEGORIES": "No categories available",
            "SAVE": "Save"
        }
    }
}
```
