import "server-only";
import { defineMessages } from "../config";

/**
 * Sidebar labels of the super-admin-only sections (logged in with APP_PASSWORD_SUPERADMIN): the PayPal account
 * (2026-11-26) and the AppLovin report (2026-12-01). They are kept out of `common` on purpose: client components
 * (components/ui/primitives.tsx, lib/format.ts …) import `common`, so its strings ship in every page's JavaScript.
 * These reach a page only as props, and only for the super admin (app/[lang]/(app)/layout.tsx navLabels) — a normal
 * user's browser never receives them, not even in a script.
 */
export const superadminNavMessages = defineMessages({
  en: {
    paypalAccount: "PayPal account",
    applovin: "AppLovin report",
  },
  vi: {
    paypalAccount: "Tài khoản PayPal",
    applovin: "Báo cáo AppLovin",
  },
});
