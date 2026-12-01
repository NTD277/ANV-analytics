import type { AllStoresLabels } from "@/components/payouts/all-stores-sheet-dialog";
import type { ExportLabels } from "@/components/payouts/export-dialog";
import type { SheetLabels } from "@/components/payouts/sheet-export-dialog";
import { allStoresLabels, exportLabels, sheetLabels } from "@/components/payouts/ui";
import type { Locale } from "@/lib/i18n/config";
import { paypalMessages } from "@/lib/i18n/messages/paypal";

/**
 * Strings of the three export dialogs on the PayPal page: the Order transactions wording (payouts messages)
 * with the PayPal parts swapped in. PayPal failures arrive as `paypal_<code>` (lib/paypal/export.ts) and are
 * explained with the page's own PayPal error texts.
 */

export function paypalExportLabels(lang: Locale): ExportLabels {
  const p = paypalMessages[lang];
  return {
    ...exportLabels(lang),
    exportTitle: p.exportTitle,
    scopeAll: p.scopeAll,
    scopeSelected: p.scopeSelected,
    scopeSelectedOne: p.scopeSelectedOne,
    scopeSearch: p.scopeSearch,
    scopeSearchMore: p.scopeSearchMore,
    scopeSearchNone: p.scopeSearchNone,
    scopeDates: p.scopeDates,
    exportItems: p.exportItems,
    exportFailed: p.exportFailed,
  };
}

/** paypal_<code> → the PayPal page's err_<code> text ({detail} → the dialogs' {message}). */
function paypalErrors(lang: Locale): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(paypalMessages[lang])) {
    if (k.startsWith("err_")) out[`paypal_${k.slice(4)}`] = v.replaceAll("{detail}", "{message}");
  }
  return out;
}

export function paypalSheetLabels(lang: Locale): SheetLabels {
  const base = sheetLabels(lang);
  const p = paypalMessages[lang];
  return {
    ...base,
    sheetTitle: p.sheetTitle,
    sheetReading: p.allReading,
    sheetHowItWorks: p.sheetHowItWorks,
    sheetAuto: p.sheetAuto,
    sheetSetupHint: p.sheetSetupHint,
    errors: {
      ...base.errors,
      ...paypalErrors(lang),
      not_configured: p.sheetErr_not_configured,
      sheet_not_found: p.sheetErr_sheet_not_found,
      too_large: p.sheetErr_too_large,
      sheet_no_header: p.sheetErr_sheet_no_header,
      sheet_no_columns: p.sheetErr_sheet_no_columns,
      sheet_full: p.sheetErr_sheet_full,
      paypal_not_configured: p.sheetErr_paypal_not_configured,
    },
  };
}

export function paypalAllStoresLabels(lang: Locale): AllStoresLabels {
  const p = paypalMessages[lang];
  return {
    ...allStoresLabels(lang),
    allTitle: p.allTitle,
    allHint: p.allHint,
    allReading: p.allReading,
    allTooLarge: p.allTooLarge,
    errors: paypalSheetLabels(lang).errors,
  };
}

/* ------------------------------------------------------------------ the PayPal account page */

export function paypalAccountExportLabels(lang: Locale): ExportLabels {
  return { ...paypalExportLabels(lang), exportTitle: paypalMessages[lang].accountExportTitle };
}

export function paypalAccountSheetLabels(lang: Locale): SheetLabels {
  const p = paypalMessages[lang];
  return {
    ...paypalSheetLabels(lang),
    sheetTitle: p.accountSheetTitle,
    sheetHowItWorks: p.accountSheetHowItWorks,
    sheetAuto: p.accountSheetAuto,
  };
}

export function paypalAccountAllLabels(lang: Locale): AllStoresLabels {
  const p = paypalMessages[lang];
  const base = paypalAllStoresLabels(lang);
  return {
    ...base,
    allButton: p.accountAllButton,
    allTitle: p.accountAllTitle,
    allHint: p.accountAllHint,
    allStores: p.accountAllStores,
    allLoading: p.accountAllLoading,
    allNoStores: p.accountAllNoStores,
    allSummary: p.accountAllSummary,
    allTooLarge: p.accountAllTooLarge,
    allFailed: p.accountAllFailed,
    allListFailed: p.accountAllListFailed,
    errors: paypalAccountSheetLabels(lang).errors,
  };
}
