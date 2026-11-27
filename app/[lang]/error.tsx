"use client";

import { AppErrorView } from "@/components/client/app-error";

/**
 * Boundary for everything under the [lang] root layout outside the app area (login), and for the (app) layout
 * itself — (app)/error.tsx can't catch errors thrown by the layout it sits in (top bar, sidebar). Errors in the
 * root layout itself go to app/global-error.tsx.
 */
export default function LangError({ error, retry }: { error: unknown; retry: () => void }) {
  return <AppErrorView error={error} retry={retry} />;
}
