"use client";

import { useEffect } from "react";

/** Last-resort boundary for the app area. Data components normally render <DataError> themselves. */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const vi = typeof document !== "undefined" && document.documentElement.lang === "vi";
  return (
    <div className="mx-auto max-w-xl px-4 py-16 text-center">
      <h1 className="text-lg font-bold">{vi ? "Đã xảy ra lỗi" : "Something went wrong"}</h1>
      <p className="mt-1 text-subdued">{error.digest ? `Ref: ${error.digest}` : error.message}</p>
      <button
        type="button"
        onClick={reset}
        className="mt-4 h-8 rounded-lg bg-surface px-3 font-medium shadow-[var(--shadow-button)] hover:bg-surface-hover"
      >
        {vi ? "Thử lại" : "Try again"}
      </button>
    </div>
  );
}
