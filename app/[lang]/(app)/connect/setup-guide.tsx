import type { ReactNode } from "react";
import { CopyButton } from "@/components/stores/copy-button";
import { IconAlert, IconExternal } from "@/components/ui/icons";
import { cx } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n/config";
import { connectMessages } from "@/lib/i18n/messages/stores";
import { RECOMMENDED_SCOPES } from "@/lib/shopify/status";

const APP_URL = "https://shopify.dev/apps/default-app-home";

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="grid grid-cols-[24px_minmax(0,1fr)] gap-x-3">
      <span
        aria-hidden
        className="mt-px grid size-6 place-items-center rounded-full bg-surface-selected text-xs font-semibold text-ink tnum"
      >
        {n}
      </span>
      <div className="min-w-0">
        <h3 className="font-semibold text-ink">{title}</h3>
        <div className="mt-0.5 text-subdued">{children}</div>
      </div>
    </li>
  );
}

function Code({ children }: { children: ReactNode }) {
  return <code className="rounded bg-surface-selected px-1 py-px font-mono text-xs break-all text-ink">{children}</code>;
}

/**
 * Step-by-step Dev Dashboard + PayPal + AppLovin Report Key setup (no JS — a native <details> disclosure).
 * className: e.g. a max height + overflow-y-auto when the guide sticks beside the form.
 * id: goes on the <details>, so the page's layout can follow its open state with CSS (`has-[#id[open]]`).
 * applovin: the AppLovin Report Key block — the super admin's only (the AppLovin report is: user's request 2026-12-01).
 */
export function SetupGuide({
  lang,
  open,
  className,
  id,
  applovin = false,
}: {
  lang: Locale;
  open: boolean;
  className?: string;
  id?: string;
  applovin?: boolean;
}) {
  const t = connectMessages[lang];
  const scopes = RECOMMENDED_SCOPES.join(",");
  return (
    <section className={cx("overflow-hidden rounded-[var(--radius-card)] bg-surface shadow-[var(--shadow-card)]", className)}>
      <details id={id} open={open} className="group">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 hover:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
          <h2 className="text-[13px] font-semibold text-ink">{t.guideTitle}</h2>
          <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden className="shrink-0 text-subdued transition-transform group-open:rotate-180">
            <path d="m5.5 8 4.5 4.5L14.5 8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </summary>
        <div className="border-t border-line px-4 pt-3 pb-4">
          <p className="text-subdued">{t.guideIntro}</p>
          <ol className="mt-4 flex flex-col gap-4">
            <Step n={1} title={t.step1Title}>
              {t.step1Body}
            </Step>
            <Step n={2} title={t.step2Title}>
              {t.step2Body}
            </Step>
            <Step n={3} title={t.step3Title}>
              <p>{t.step3Body}</p>
              <dl className="mt-2 flex flex-col gap-2">
                <div>
                  <dt className="text-xs font-medium text-ink">{t.appUrl}</dt>
                  <dd className="mt-0.5 flex items-center justify-between gap-2">
                    <Code>{APP_URL}</Code>
                    <CopyButton text={APP_URL} label={t.copy} copiedLabel={t.copied} failedLabel={t.copyFailed} />
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-ink">{t.scopesLabel}</dt>
                  <dd className="mt-0.5 flex items-start justify-between gap-2">
                    <ul className="flex flex-wrap gap-1">
                      {RECOMMENDED_SCOPES.map((s) => (
                        <li key={s}>
                          <Code>{s}</Code>
                        </li>
                      ))}
                    </ul>
                    <CopyButton text={scopes} label={t.copy} copiedLabel={t.copied} failedLabel={t.copyFailed} />
                  </dd>
                </div>
              </dl>
              <p className="mt-2 flex gap-1.5 rounded-lg bg-badge-warning/50 px-2 py-1.5 text-xs text-badge-warning-ink">
                <IconAlert size={14} className="mt-0.5 shrink-0" />
                <span>{t.step3Warn}</span>
              </p>
              <p className="mt-2">{t.step3Release}</p>
            </Step>
            <Step n={4} title={t.step4Title}>
              {t.step4Body}
            </Step>
            <Step n={5} title={t.step5Title}>
              {t.step5Body}
            </Step>
            <Step n={6} title={t.step6Title}>
              {t.step6Body}
            </Step>
            <Step n={7} title={t.step7Title}>
              {t.step7Body}
            </Step>
          </ol>

          <div className="mt-5 border-t border-line pt-4">
            <h3 className="font-semibold text-ink">{t.paypalGuideTitle}</h3>
            <p className="mt-0.5 text-subdued">{t.paypalGuideBody}</p>
            <p className="mt-2 text-xs text-subdued">{t.paypalGuideNote}</p>
            <a
              href="https://developer.paypal.com/dashboard/applications/live"
              target="_blank"
              rel="noreferrer"
              className="mt-2 inline-flex items-center gap-1 text-[13px] font-medium text-accent hover:underline"
            >
              developer.paypal.com
              <IconExternal size={14} />
            </a>
          </div>

          {applovin ? (
            <div className="mt-5 border-t border-line pt-4">
              <h3 className="font-semibold text-ink">{t.applovinGuideTitle}</h3>
              <p className="mt-0.5 text-subdued">{t.applovinGuideBody}</p>
              <p className="mt-2 text-xs text-subdued">{t.applovinGuideNote}</p>
              <a
                href="https://ads.applovin.com/"
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-flex items-center gap-1 text-[13px] font-medium text-accent hover:underline"
              >
                ads.applovin.com
                <IconExternal size={14} />
              </a>
            </div>
          ) : null}
        </div>
      </details>
    </section>
  );
}
