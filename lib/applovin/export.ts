import "server-only";
import { csvLine } from "@/lib/shopify/transactions-export";
import { csvMetric } from "./columns";
import type { AppLovinTable } from "./report";

/**
 * The AppLovin report as CSV — the toolbar's export icon (user's decision 5, 2026-11-30): the WHOLE filtered table (all
 * pages: build it with `buildAppLovinTable(report, query, { paged: false })`), the visible columns in their visible
 * order, English headers like AppLovin's, and the Total row last. Built from the same cached report the page shows, so
 * an export costs no extra AppLovin call.
 *
 * Cells are locale-free so a spreadsheet reads them as numbers: counts as integers, USD amounts and ratios with 2
 * decimals and no "$", percentages as "294.65%", "—" values empty; dimension cells are the page's labels ("2026-11-29",
 * "2026-11-23 - 2026-11-29", "13:00", campaign names, "United States (US)").
 */

/** "applovin_report_<store>_<from>_<to>.csv" (the store id is a slug already; anything else is replaced). */
export function appLovinCsvFileName(storeId: string, from: string, to: string): string {
  const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]/g, "_");
  return `applovin_report_${safe(storeId)}_${safe(from)}_${safe(to)}.csv`;
}

/**
 * The CSV's lines, each ending with `eol` ("\r\n" for Excel — prepend a UTF-8 BOM to the first one — or "\n"): the
 * header, one line per row, then "Total". With nothing grouped, the header has metric columns only and "Total" is the
 * first cell of a leading column so the line still says what it is.
 */
export function appLovinCsvLines(table: AppLovinTable, eol = "\r\n"): string[] {
  const dimHeaders = table.dimCols.map((c) => c.label);
  const lead = dimHeaders.length ? [] : [""];
  const lines = [csvLine([...lead, ...dimHeaders, ...table.metricCols.map((c) => c.label)], eol)];
  for (const row of table.rows) {
    lines.push(csvLine([...lead, ...table.dimCols.map((c) => row.dims[c.key]?.label ?? ""), ...table.metricCols.map((c) => csvMetric(c.kind, row.metrics[c.key]))], eol));
  }
  const totalLead = dimHeaders.length ? ["Total", ...dimHeaders.slice(1).map(() => "")] : ["Total"];
  lines.push(csvLine([...totalLead, ...table.metricCols.map((c) => csvMetric(c.kind, table.total.metrics[c.key]))], eol));
  return lines;
}
