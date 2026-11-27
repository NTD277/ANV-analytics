"use client";

import { AppErrorView } from "@/components/client/app-error";

/**
 * Last-resort boundary for every page of the app area (the sidebar and top bar stay). Data components normally
 * render <DataError> themselves. Same view as app/[lang]/error.tsx, without a second <main>: the (app) layout
 * already wraps pages in one.
 */
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  return <AppErrorView error={error} retry={retry} landmark={false} />;
}
