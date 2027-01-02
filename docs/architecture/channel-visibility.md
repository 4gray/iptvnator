# Channel Visibility

Which single live channels a source lists, and the full-screen editor that
decides it. Whole categories are a separate, older setting: see
[category management](category-management.md).

## What it covers

- Live channels of M3U, Xtream and Stalker sources. Stalker radio, movies and
  series are not covered, and the TV app does not read this state yet.
- A hidden channel is left out of the source's channel list, its category
  counts, the EPG guide, channel zapping, search ("visible only") and the
  Sports lab. Favorites and Recently viewed keep it: the user put it there.
  Those two lists mark such an M3U row and offer "Show channel" (or "Hide
  channel") in its menu (`injectM3uChannelHiding`). Xtream and Stalker rows
  are not marked there yet.
- The state belongs to this device and source. Source sync does not carry it;
  a [backup](playlist-backup-restore.md) does.

## State

`Playlist.channelVisibility` (`ChannelVisibilityState` in
`@iptvnator/shared/interfaces`), stored in the source's own document:

| Field | Meaning |
| --- | --- |
| `entries` | One decision per channel key: hidden or shown, with the name and category it had |
| `rules` | Patterns that hide by name, also channels that arrive later |
| `onlySelected` | Categories where a channel without a decision stays hidden |
| `knownCategories` | Present while "Hide new categories" is on: the categories known then |
| `added` | M3U only: when a refresh added a channel, kept for seven days |
| `separators` | Absent: separator entries stay hidden. `shown`: the source keeps them |

Hidden is computed at read time by `channelHiddenTest(state)`. There is no
`hidden` column on the content rows, so a refresh, an import or a new rule
never has to rewrite them. The first match wins:

1. the channel's own entry (a channel shown by hand beats a rule);
2. its name is a separator entry, unless `separators` is `shown`;
3. a rule that matches its name;
4. its category is in `onlySelected`;
5. its category is not in `knownCategories`.

### Separator entries

Providers list headings as channels, such as `##### SPORT #####` or
`=== 4K ===`. They have no stream. `isSeparatorChannelName` takes a name as
one when it starts with three or more of one decoration character and ends
with three or more of the same (or the closing bracket), or consists of such
a run only. These are hidden by default, also in a source that has no saved
state: `channelHiddenTest(undefined)` returns that test, and the SQL readers
in the database worker apply it to every Xtream and M3U source. "Hide
separator entries" in the editor's rail switches it per source, and a single
entry can be shown by hand like any channel a rule hides.

### Keys

| Source | Channel key | Category key |
| --- | --- | --- |
| M3U | stream URL and name | trimmed group title |
| Xtream | stream id | the provider's category id, never the SQLite row id |
| Stalker | channel id | genre id |

`refreshM3uChannelVisibility` matches the exact M3U key first, then a unique
name and category, then a unique `tvg-id`. At each step, when several matching
rows share one key, the saved group takes precedence and the saved `tvg-id`
breaks ties. Rows that did not match that step cannot supply the next hints.
A match updates the hints for the next refresh. A decision expires after
90 days of absence, even if the next refresh already contains the channel again.

When only the stream address changes, a name and category unique in both
lists carry the original seven-day "new" date forward. A replaced list
does not count as a batch of new channels.

## Writing

- `ChannelVisibilityService.update(playlistId, edit)` (`@iptvnator/m3u-state`)
  is the only writer. It applies the edit to the row as stored at write time
  (`PlaylistsService.updateChannelVisibility`) and then publishes the result
  to the store.
- `hideChannel` is the row menu's "Hide channel", with Undo in the toast.
- Readers in the renderer use `injectChannelVisibility(() => playlistId)`.
  SQL searches get the state's test in the database worker.

## Editor

`/workspace/sources/:sourceId/channels`, library
`@iptvnator/portal/channel-editor/feature`. Query parameters: `category`
scrolls to a category, `filter=new|hidden` starts filtered.

- `ChannelEditorCatalogService` loads any source type into one `EditorCatalog`,
  hidden channels included. Categories under the parental lock are left out,
  and the catalog loads again when the lock changes. A Stalker portal that
  cannot send its full channel list gets its own message.
- When a linked live [category selection](category-selection.md) is initialized,
  the editor lists channels in the selected groups only. For M3U it checks
  exact group names before grouping channels by their local visibility keys.
  Change the selection in Manage groups or Manage categories and press Save.
  The channel editor disables local category hiding for these sources. Channel
  edits and accepting new groups held back by a local rule remain available.
- `ChannelEditorStore` holds the edits: each shows at once, is saved in the
  background one after another, and can be undone. A failed save returns to
  what is stored.
- `ChannelEditorView` holds search, filter, layout, selection and the active
  channel. None of it is saved.
- The board renders only the columns in view (`editor-board-window.ts`), and
  each column has its own virtual list. The list layout shows the same rows in
  one column under foldable headings, the current one pinned on top. Folded
  channels are not "shown": select all, ranges and arrow keys skip them. A
  search or a filter opens every category.
  The editor opens as the board, and as the list at phone width
  (`PHONE_VIEWPORT_QUERY`, read once in `ChannelEditorView`), where the board
  shows one column and the edge of the next. The layout is not stored.
  At that width the toolbar is one row: the search, a filter button that names
  the choice and a "More actions" menu with every tool by name
  (`EditorToolbarMenusComponent`). Its rows keep the test ids of the wide
  toolbar's controls; a new tool goes into both.
- The action bar under the channels takes room only while there is a selection,
  a search or a change to undo. `followActiveRow` measures the shorter window
  and keeps the row just picked in view. The shortcuts below are the tooltip of
  the keyboard button.
- Rows are options of one listbox with `aria-activedescendant`. Their buttons
  are pointer shortcuts and stay out of the tab order.

Search and rules share one syntax (`compileChannelPattern`): `sport | news`
for either, `uk * plus` for text in between, `re:\+\d$` for a regular
expression. A rule therefore hides exactly what the search showed.

The header's source switcher changes the edited source in place and replaces
the history entry, so Done leaves the editor in one step
(`PlaylistContextFacade.selectPlaylist`).

Entry points: "Edit channels" on the Sources page (the active source, else the
first), the source's ⋯ menu, the category dialog, the command palette, and "Show" in the toast after an M3U refresh that added channels.

| Key or click | Action |
| --- | --- |
| Arrow keys | Move between channels and columns |
| Shift + Up / Down | Select along the way |
| Shift + click a row or its check mark | Select everything between; the check mark keeps the rest |
| Shift + click a category box | Show or hide every category between, as one undo step |
| Space | Select or deselect |
| H | Hide or show the channel, or the selection it is part of |
| / | Search |
| Cmd/Ctrl + A | Select everything shown |
| Cmd/Ctrl + Z | Undo |
| Escape | Close a panel, clear the selection, then the search |

## Checks

- Rules of the state: `libs/shared/interfaces/src/lib/channel-visibility/*.spec.ts`
- Refresh, backup and storage: `libs/services/src/lib/playlist-channel-visibility.spec.ts`
- Editor: `pnpm nx test portal-channel-editor-feature`
- Browser: `apps/web-e2e/src/channel-editor.e2e.ts`
- Desktop with Xtream and Stalker: `apps/electron-backend-e2e/src/channel-editor.e2e.ts`
