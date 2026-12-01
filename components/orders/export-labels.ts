import type { AllStoresLabels } from "@/components/payouts/all-stores-sheet-dialog";
import type { ExportLabels } from "@/components/payouts/export-dialog";
import type { SheetLabels } from "@/components/payouts/sheet-export-dialog";
import { allStoresLabels, exportLabels, sheetLabels } from "@/components/payouts/ui";
import type { Locale } from "@/lib/i18n/config";
import { ordersMessages } from "@/lib/i18n/messages/orders";

/**
 * Strings of the three export dialogs on the Orders page: the Order transactions wording (payouts messages)
 * with the order-specific parts swapped in ("All orders", "Export orders to Google Sheets", the orders
 * spreadsheet's setup hints …).
 */

export function orderExportLabels(lang: Locale): ExportLabels {
  const o = ordersMessages[lang];
  return {
    ...exportLabels(lang),
    exportButton: o.exportButton,
    exportTitle: o.exportTitle,
    scopeAll: o.scopeAll,
    scopeSelected: o.scopeSelected,
    scopeSelectedOne: o.scopeSelectedOne,
    scopeSearch: o.scopeSearch,
    scopeSearchMore: o.scopeSearchMore,
    scopeSearchNone: o.scopeSearchNone,
    scopeDates: o.scopeDates,
    exportItems: o.exportItems,
  };
}

export function orderSheetLabels(lang: Locale): SheetLabels {
  const base = sheetLabels(lang);
  const o = ordersMessages[lang];
  return {
    ...base,
    sheetTitle: o.sheetTitle,
    sheetHowItWorks: o.sheetHowItWorks,
    sheetAuto: o.sheetAuto,
    sheetSetupHint: o.sheetSetupHint,
    errors: {
      ...base.errors,
      not_configured: o.sheetErr_not_configured,
      sheet_not_found: o.sheetErr_sheet_not_found,
      too_large: o.sheetErr_too_large,
      sheet_no_header: o.sheetErr_sheet_no_header,
      sheet_no_columns: o.sheetErr_sheet_no_columns,
      sheet_full: o.sheetErr_sheet_full,
    },
  };
}

export function orderAllStoresLabels(lang: Locale): AllStoresLabels {
  const o = ordersMessages[lang];
  return {
    ...allStoresLabels(lang),
    allTitle: o.allTitle,
    allHint: o.allHint,
    allTooLarge: o.allTooLarge,
    errors: orderSheetLabels(lang).errors,
  };
}
