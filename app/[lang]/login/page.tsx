import type { Metadata } from "next";
import { IconAnalytics } from "@/components/ui/icons";
import { MIN_PASSWORD_LENGTH, MIN_SECRET_LENGTH } from "@/lib/auth/session";
import { fmt, isLocale, type Locale } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Log in" };

export default async function LoginPage({ params }: PageProps<"/[lang]/login">) {
  const { lang: raw } = await params;
  const lang: Locale = isLocale(raw) ? raw : "en";
  const t = common[lang];
  return (
    <main className="grid min-h-dvh place-items-center bg-nav px-4">
      <div className="w-full max-w-sm rounded-2xl bg-surface p-6 shadow-[var(--shadow-popover)]">
        <div className="mb-5 flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-xl bg-nav text-white">
            <IconAnalytics size={20} />
          </span>
          <div>
            <h1 className="text-base font-bold">{t.appName}</h1>
            <p className="text-subdued">{t.loginSubtitle}</p>
          </div>
        </div>
        <LoginForm
          lang={lang}
          labels={{
            password: t.password,
            submit: t.loginButton,
            wrong: t.wrongPassword,
            notConfigured: t.passwordNotConfigured,
            weakConfig: fmt(t.authConfigTooWeak, { password: MIN_PASSWORD_LENGTH, secret: MIN_SECRET_LENGTH }),
            rateLimited: t.tooManyAttempts,
          }}
        />
      </div>
    </main>
  );
}
