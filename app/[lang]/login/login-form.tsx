"use client";

import { useActionState, useEffect, useRef } from "react";
import { login, type LoginState } from "@/app/actions";
import { fmt } from "@/lib/i18n/config";

type LoginLabels = {
  password: string;
  submit: string;
  wrong: string;
  notConfigured: string;
  weakConfig: string;
  /** Template with {minutes}. */
  rateLimited: string;
};

function errorText(state: LoginState, labels: LoginLabels): string | null {
  switch (state.error) {
    case "wrong":
      return labels.wrong;
    case "not_configured":
      return labels.notConfigured;
    case "weak_config":
      return labels.weakConfig;
    case "rate_limited":
      return fmt(labels.rateLimited, { minutes: Math.max(1, Math.ceil((state.retryAfterS ?? 60) / 60)) });
    default:
      return null;
  }
}

export function LoginForm({ lang, labels }: { lang: string; labels: LoginLabels }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(login, {});
  const nextRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // read ?next= on the client so the page itself stays static (no searchParams)
    if (nextRef.current) nextRef.current.value = new URLSearchParams(window.location.search).get("next") ?? "";
  }, []);
  const error = errorText(state, labels);

  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="lang" value={lang} />
      <input ref={nextRef} type="hidden" name="next" defaultValue="" />
      <label className="flex flex-col gap-1">
        <span className="text-[13px] font-medium">{labels.password}</span>
        <input
          type="password"
          name="password"
          required
          autoFocus
          autoComplete="current-password"
          className="h-9 rounded-lg border border-input-border px-3 outline-none focus:border-accent focus:ring-2 focus:ring-accent/20"
        />
      </label>
      {error ? (
        <p role="alert" className="text-[13px] text-negative">
          {error}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={pending}
        className="h-9 rounded-lg bg-primary font-semibold text-white hover:bg-primary-hover disabled:opacity-60"
      >
        {labels.submit}
      </button>
    </form>
  );
}
