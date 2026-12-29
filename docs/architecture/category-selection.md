# Server category selection

Category selection is a display and search preference, not a content-access or parental-control boundary. Existing household bearer/paired-device authentication remains the boundary, and profiles remain client-side light locks. The server refuses deleted profiles and named profiles while disabled. A server with storage but no configured access token does not expose this resource or advertise its capability.

The `category-selection-v1` capability enables `GET` and `PATCH /v1/playlists/:id/category-selection?section=<section>&scope=<scope>` on an authenticated server. Requests require the verified `x-iptvnator-instance-id`. Replies return an exact source incarnation, provider, section and personal scope, the shared Default selection and (for a named profile) its sparse overrides. Source categories remain exact identifiers, including case and spacing; M3U group choices use the `live` section for the source, Stalker additionally supports `radio`, and Xtream/Stalker also support `movie` and `series`. Missing category identity follows the shared default. No language is inferred from titles or category names.

A fresh source defaults to all categories enabled. A named profile inherits the shared Default choice unless it has an explicit choice for the same category. A shared edit may set `defaultEnabled` and exact choices. A named edit changes only that named profile's sparse choices, including equal-valued explicit overrides that should survive a later Default edit. `enabled: null` clears the explicit choice and resumes inheritance. An explicit first save establishes revision 1 even when the effective choices do not change; revision 0 is never initialized. Clients must not silently import local choices or upload a whole old selection on reconnect. Desktop Default offers an explicit **Use my existing category selections** action in the linked Xtream category editor: it seeds all linked Xtream sections that still have revision 0, using only witnessed exact raw IDs. For an existing standalone Windows cache, the read-only native bridge checks the same source ID, account URL, credentials and origin/referrer against the active linked cache. It returns only old category identity and visibility. The explicit import then verifies fresh provider category metadata against the current hosted source before and after the fetch. Missing raw IDs require a unique numeric match and exact category name; ambiguous, mismatched or missing identities refuse the import before writes. No provider credentials, history, parental locks or standalone data are copied. It preflights all populated sections, skips empty caches or already initialized sections, and reports partial completion if a compare-and-swap fails mid-import. Named profiles always use server inheritance, including revision 0, rather than importing old device-wide choices.

Every PATCH requires the exact quoted `If-Match` value from the latest snapshot and its source incarnation. Missing revision returns 428, stale effective revision 412, and a repointed or deleted source or missing profile cannot be edited. Named effective revisions include shared and own revisions and the verified household profile revision; changes during another client's edit are not overwritten. State is persisted in a server-only SQLite table. Source recreation with the same identifier cannot inherit the old source incarnation. Deleting an existing source or profile removes only its associated preference records, never provider catalogue content as part of selecting categories.

## Browser and Electron editors

On a linked source, Manage categories (Xtream) and Manage groups (M3U) edit
the active profile's selection. Before its first explicit save, an uninitialized
section keeps using local visibility preferences. Saving sends only the edited
choices and preserves unrelated profile overrides. Connecting, reloading and
changing profiles never publish local choices. Reopen the editor if the source,
server, profile or revision changes while editing. Local parental locks and
channel visibility remain independent.

A cached source list alone cannot establish server capabilities. Wait for
initial discovery before classifying a source. If the server is unreachable
after a restart, allow local category reads only for an initialized library
whose last accepted inventory confirmed that the server lacked
`category-selection-v1`. The client checks both the server instance and the
API address. The stored hint never authorizes a request. Discard it on access
refusal, instance mismatch or as soon as the server advertises selection,
even if the subsequent inventory request fails. An unknown or selection-aware
server still requires verification before linked browsing. Sources and
Settings stay accessible.

A first named-profile save with every category inherited clears one absent
override to establish the revision without pinning a choice. Empty catalogues
cannot be saved.

A missing M3U group uses the empty string. Preserve whitespace-only groups and
literal asterisks as distinct keys. The editor displays leading, trailing and
repeated spaces as `␠` without changing the saved key. Xtream uses the exact
provider category ID. For example, `007` and `7` are different. On desktop
an older cache requires a catalogue refresh to establish those IDs.
See [SQLite reads](sqlite-db-worker.md#search) and
[M3U visibility](m3u-playlist-module.md#group-visibility-management).

## Server-assisted Xtream catalogue

The separate `category-selection-catalogue-v1` capability tells clients that server catalogue search supports the preference resource. A scoped query passes both the explicit `scope` and the `categorySelectionEtag` returned by that scope's snapshot (alongside the existing source `If-Match`). Stale effective revisions get 412, including a change during an asynchronous index build. A server without this additional capability cannot safely be post-filtered after pagination: a client can browse directly with the shared resolver or explain that server-assisted selection is unsupported.

The cached provider index retains all source titles. The effective exact-category predicate is applied in SQLite before counts, sorting, pagination and search results; category facets keep provider ordering and omit disabled categories. Older requests without an explicit scope use the shared Default selection. Unscoped exact-ID reads for artwork and saved episode parents remain independent of browsing preferences so existing favorites and history can still render. An explicit scope still requires its current selection revision. No preference alters provider credentials, raw content, or parental access rules.
