/**
 * Limits of the "selected" exports (the rows ticked on a list, components/client/selection.tsx), shared by the export
 * dialogs (client) and the export routes (server). No imports: safe in both.
 */

/**
 * Rows one "selected" export may name: the ticks of up to 10 pages of 50 (they persist across a list's pages since
 * 2026-12-01). Checked on a real store: `orders(query: "id:… OR id:…")` with 500 ids returns exactly those orders in
 * the list's sort; balance transactions are read 250 at a time with nodes(ids:) (cost 3 per call).
 */
export const MAX_SELECTED_IDS = 500;

/**
 * Longest export request (the query string, sent as a JSON body {"params": …} by POST) the routes read: 500 ids of up
 * to 64 characters plus the page's filters.
 */
export const MAX_EXPORT_PARAMS = 65_536;
