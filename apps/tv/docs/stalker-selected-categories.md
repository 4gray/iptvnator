# Stalker selected-category browsing (bounded initial slice)

This is a TV consumer of the existing source-default + profile override preferences. The category editor for Stalker remains disabled on TV until verified against actual supported portals. Stalker category editing is not yet available on TV or desktop; this bounded proof consumes only existing verified selections, for example from a synthetic server fixture. Unrestricted Stalker catalogue behavior is unchanged. A restrictive preference is never ignored to recover a failed query.

## Exact provider requests

Use the existing authenticated Stalker session/transport, not credentials or arbitrary URL passthrough.

- Live: section live, provider type itv, get_genres; get_ordered_list with category and genre equal exact selected ID. Membership must be raw tv_genre_id (or category_id if absent); conflicting fields rejected.
- Movies: section movie, provider type vod, get_categories; get_ordered_list with exact category, genre=0. A series-shaped VOD row remains in the originating movie/vod namespace.
- Series: section series, provider type series, get_categories; get_ordered_list with category and genre exact.
- Query text is forwarded using existing search parameter. No wildcard/global list request while restriction active. Reserved '*' and missing category IDs are not selectable exact requests. Invalid category metadata or item identity fails closed. Unknown/unclassified rows are not guessed to belong to a selected group.
- Scope/source/fence determined by existing authenticated category snapshot; no category label normalization, no audio language inference, no parental access-policy change. Radio is not supported by the current TV navigation.

## Counts, ordering and pagination

A provider-specific per-category exact total and maximum page size are required; every page must match expected shape/length and every returned item must prove its category membership. Changing totals, inconsistent shapes, repeated exact item within a group, missing/mismatched category or unidentifiable row, unverified completion, unsupported page response and time/budget exhaustion fail closed. Never return raw global provider counts or post-filter one global page.
The complete bounded selected-group result is deduplicated by exact raw provider item ID (within the same origin section/source); identical labels with different IDs remain independent. Cross-section same item ID remains distinct. Overlaps across categories dedup to first provider category order; within a category repeated ID indicates unsafe pagination. Count is the actual unique returned selected-query items, not sum of possibly overlapping group totals. TV page size remains existing 40 (legacy page-size setting supported).
Provider order: concatenate exact selected category inventories in provider-declared category order, respecting each group item order. Live uses that deterministic group-order merge; not claimed as an independently verified global channel number order. Title sort across groups uses shared stable title collation; Recent requires explicit valid item timestamp for every merged entry or fails unavailable (not a guessed timestamp). A single exact category preserves portal ordering.
Cache only successfully completed bounded snapshots, keyed by section, exact visible category keys, selected category/query/sort, source/profile effective preference fence. First page may refresh after 60 seconds; later pages retain one snapshot, revision change restarts grid. Cache retained result budget 4000 rows across categories/kinds; new/superseded/cancelled result cannot append old state.

## Explicit bounds and recovery

At most 16 selected groups per All-category query, 4000 aggregate raw returned rows before dedup, 64 wire list requests, 1000 rows per provider wire page, and 20-second owned collection deadline. These guard resource usage on older TVs; this is not a universal provider-wide indexing solution. An explicit category can be searched independently if available from previous catalogue metadata; otherwise report that selected browsing is unavailable. Stalker editing/reset UI is not implemented in this slice. Change sort to Title or Provider when portal omits Recent timestamps. No partial results are presented as exact totals. Unsupported provider/large catalog may need future server-side observed catalogue/index or streaming protocol design; do not silently ignore preferences.
Synthetic strict protocol tests cover membership, exact query, cross-section identity, overlapping IDs and duplicate titles, known totals, 40-item appends, changed preference revision, cancellation/late response, unknown or global counts, repeated pages, wrong group/missing metadata and excessive groups. No physical provider validation or deployment yet.
