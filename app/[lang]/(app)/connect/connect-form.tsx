"use client";

import { startTransition, useActionState, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { CopyButton } from "@/components/stores/copy-button";
import { IconAlert, IconCheck, IconX } from "@/components/ui/icons";
import { Badge, Banner, buttonClass, Card, cx } from "@/components/ui/primitives";
import { EMAIL_MAX } from "@/lib/admin-groups";
import { fmt } from "@/lib/i18n/config";
import type { ConnectAppLovinLabels, ConnectBaseLabels } from "@/lib/i18n/messages/stores";
import { saveStore, testConnection, type PayPalCheck, type SaveState, type TestResult } from "./actions";
import type { AppLovinCheck } from "./applovin-check";

/**
 * Credential test form. Values live only in this component's state: the env block shown after a
 * successful test is built here from what the user typed (the server never sends secrets back).
 * Submissions use useActionState dispatches inside a transition (no automatic form reset).
 * The optional "AppLovin Report Key" section (user's decision 8, 2026-11-30) works like the PayPal one: tested with
 * the rest, added to the env block as SHOPIFY_STORE_<KEY>_REPORTING_KEY, saved encrypted on a writable server. It is
 * the super admin's only (the AppLovin report is: user's request 2026-12-01): its texts come as `al`, null for
 * everyone else — then there is no section, no result line and no remove checkbox (actions.ts ignores the field too).
 */

type Values = {
  domain: string;
  clientId: string;
  clientSecret: string;
  label: string;
  loginEmail: string;
  paypalEmail: string;
  paypalClientId: string;
  paypalSecret: string;
  paypalSandbox: boolean;
  applovinKey: string;
};

type TestState = { result: TestResult; values: Values } | null;

type InvalidField = Extract<TestResult, { kind: "invalid" }>["field"];

const EMPTY: Values = {
  domain: "",
  clientId: "",
  clientSecret: "",
  label: "",
  loginEmail: "",
  paypalEmail: "",
  paypalClientId: "",
  paypalSecret: "",
  paypalSandbox: false,
  applovinKey: "",
};

function trimmed(v: Values): Values {
  return {
    ...v,
    domain: v.domain.trim(),
    clientId: v.clientId.trim(),
    clientSecret: v.clientSecret.trim(),
    label: v.label.trim(),
    loginEmail: v.loginEmail.trim(),
    paypalEmail: v.paypalEmail.trim(),
    paypalClientId: v.paypalClientId.trim(),
    paypalSecret: v.paypalSecret.trim(),
    applovinKey: v.applovinKey.trim(),
  };
}

function sameValues(a: Values, b: Values): boolean {
  const x = trimmed(a);
  const y = trimmed(b);
  return (Object.keys(x) as (keyof Values)[]).every((k) => x[k] === y[k]);
}

/* ------------------------------------------------------------------ env block */

function envValue(v: string): string {
  return /^[\w.@:/+-]*$/.test(v) ? v : JSON.stringify(v);
}

function maskSecret(s: string): string {
  return s.length >= 16 ? `${"•".repeat(8)}${s.slice(-4)}` : "•".repeat(8);
}

function envBlock(key: string, domain: string, raw: Values, mask: boolean): string {
  const v = trimmed(raw);
  const p = `SHOPIFY_STORE_${key}_`;
  const secret = (s: string) => (mask ? maskSecret(s) : envValue(s));
  const lines = [`${p}DOMAIN=${domain}`, `${p}CLIENT_ID=${envValue(v.clientId)}`, `${p}CLIENT_SECRET=${secret(v.clientSecret)}`];
  if (v.label) lines.push(`${p}LABEL=${envValue(v.label)}`);
  if (v.loginEmail) lines.push(`${p}LOGIN_EMAIL=${envValue(v.loginEmail)}`);
  if (v.paypalEmail) lines.push(`${p}PAYPAL_EMAIL=${envValue(v.paypalEmail)}`);
  if (v.paypalClientId && v.paypalSecret) {
    lines.push(`${p}PAYPAL_CLIENT_ID=${envValue(v.paypalClientId)}`, `${p}PAYPAL_CLIENT_SECRET=${secret(v.paypalSecret)}`);
    if (v.paypalSandbox) lines.push(`${p}PAYPAL_SANDBOX=1`);
  }
  if (v.applovinKey) lines.push(`${p}REPORTING_KEY=${secret(v.applovinKey)}`);
  return lines.join("\n");
}

/* ------------------------------------------------------------------ small UI pieces */

const inputClass = (invalid?: boolean) =>
  cx(
    "h-8 w-full rounded-lg border bg-surface px-3 text-[13px] text-ink outline-none placeholder:text-faint",
    "focus:border-accent focus:ring-2 focus:ring-accent/20",
    invalid ? "border-negative" : "border-input-border",
  );

function Field({
  id,
  label,
  help,
  error,
  className,
  children,
}: {
  id: string;
  label: ReactNode;
  help?: string;
  error?: string | null;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cx("flex flex-col gap-1", className)}>
      <label htmlFor={id} className="text-[13px] font-medium text-ink">
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="flex items-center gap-1 text-xs text-negative">
          <IconAlert size={14} className="shrink-0" />
          {error}
        </p>
      ) : null}
      {help ? (
        <p id={`${id}-help`} className="text-xs text-subdued">
          {help}
        </p>
      ) : null}
    </div>
  );
}

function describedBy(id: string, help: boolean, error: boolean): string | undefined {
  return [error ? `${id}-error` : null, help ? `${id}-help` : null].filter(Boolean).join(" ") || undefined;
}

function SecretInput({
  id,
  name,
  value,
  onChange,
  invalid,
  showLabel,
  hideLabel,
  ariaDescribedBy,
}: {
  id: string;
  name: string;
  value: string;
  onChange: (v: string) => void;
  invalid?: boolean;
  showLabel: string;
  hideLabel: string;
  ariaDescribedBy?: string;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <input
        id={id}
        name={name}
        type={visible ? "text" : "password"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete="new-password"
        spellCheck={false}
        data-1p-ignore
        data-lpignore="true"
        aria-invalid={invalid || undefined}
        aria-describedby={ariaDescribedBy}
        className={cx(inputClass(invalid), "pr-16 font-mono")}
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-pressed={visible}
        aria-controls={id}
        className="absolute top-1 right-1 h-6 rounded-md px-2 text-xs font-medium text-accent hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent"
      >
        {visible ? hideLabel : showLabel}
      </button>
    </div>
  );
}

type Tone = "ok" | "bad" | "warn" | "info";

function CheckLine({ tone, children }: { tone: Tone; children: ReactNode }) {
  const icon =
    tone === "ok" ? (
      <IconCheck size={16} className="text-positive" />
    ) : tone === "bad" ? (
      <IconX size={16} className="text-negative" />
    ) : (
      <IconAlert size={16} className={tone === "warn" ? "text-[#b28400]" : "text-subdued"} />
    );
  return (
    <li className="flex gap-2">
      <span className="mt-0.5 shrink-0">{icon}</span>
      <div className="min-w-0 break-words">{children}</div>
    </li>
  );
}

function PayPalLines({ t, paypal }: { t: ConnectBaseLabels; paypal: PayPalCheck }) {
  if (!paypal.ok) return <CheckLine tone="bad">{paypal.message}</CheckLine>;
  return (
    <>
      <CheckLine tone="ok">{fmt(t.paypalOk, { env: paypal.sandbox ? t.paypalSandboxEnv : t.paypalLive })}</CheckLine>
      <CheckLine tone={paypal.transactionSearch ? "ok" : "bad"}>
        {paypal.transactionSearch ? t.paypalSearchOn : t.paypalSearchOff}
      </CheckLine>
    </>
  );
}

function AppLovinLine({ al, applovin }: { al: ConnectAppLovinLabels; applovin: AppLovinCheck }) {
  return applovin.ok ? <CheckLine tone="ok">{al.applovinOk}</CheckLine> : <CheckLine tone="bad">{applovin.message}</CheckLine>;
}

/** A collapsible optional section of the form (PayPal, AppLovin): native <details>, label + help in one inline flow. */
function OptionalSection({
  title,
  help,
  optional,
  open,
  onOpenChange,
  className,
  children,
}: {
  title: string;
  help: string;
  optional: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <details className={cx("group rounded-lg border border-line", className)} open={open} onToggle={(e) => onOpenChange(e.currentTarget.open)}>
      {/* label + help in one inline flow: on a phone the help wraps under the title at full width, not in a narrow column */}
      <summary className="flex cursor-pointer list-none items-start gap-2 rounded-lg px-3 py-2 hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
        <svg width="12" height="12" viewBox="0 0 20 20" aria-hidden className="mt-1 shrink-0 transition-transform group-open:rotate-90">
          <path d="M8 5.5 12.5 10 8 14.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="min-w-0">
          <span className="font-medium text-ink">{title}</span>{" "}
          <span className="text-xs text-subdued">
            ({optional}) · {help}
          </span>
        </span>
      </summary>
      {children}
    </details>
  );
}

/* ------------------------------------------------------------------ form */

export function ConnectForm({
  lang,
  initialDomain,
  initialLabel = "",
  initialLoginEmail = "",
  initialPaypalEmail = "",
  canWrite,
  t,
  al,
}: {
  lang: string;
  initialDomain: string;
  /** Display name, login and PayPal emails of the store being re-entered (from ?domain=), so saving keeps them. */
  initialLabel?: string;
  initialLoginEmail?: string;
  initialPaypalEmail?: string;
  canWrite: boolean;
  t: ConnectBaseLabels;
  /** The AppLovin section's texts: the super admin's only (null = no AppLovin section at all). */
  al: ConnectAppLovinLabels | null;
}) {
  const uid = useId();
  const ids = {
    domain: `${uid}-domain`,
    clientId: `${uid}-client-id`,
    clientSecret: `${uid}-client-secret`,
    label: `${uid}-label`,
    loginEmail: `${uid}-login-email`,
    ppEmail: `${uid}-pp-email`,
    ppId: `${uid}-pp-id`,
    ppSecret: `${uid}-pp-secret`,
    ppSandbox: `${uid}-pp-sandbox`,
    alKey: `${uid}-al-key`,
  };
  const formRef = useRef<HTMLFormElement>(null);
  const [values, setValues] = useState<Values>({
    ...EMPTY,
    domain: initialDomain,
    label: initialLabel,
    loginEmail: initialLoginEmail,
    paypalEmail: initialPaypalEmail,
  });
  const set = <K extends keyof Values>(k: K, v: Values[K]) => setValues((prev) => ({ ...prev, [k]: v }));
  const [paypalOpen, setPaypalOpen] = useState(Boolean(initialPaypalEmail));
  const [applovinOpen, setApplovinOpen] = useState(false);

  const [testState, dispatchTest, testing] = useActionState<TestState, { fd: FormData; values: Values }>(
    async (_prev, payload) => ({ result: await testConnection(payload.fd), values: payload.values }),
    null,
  );
  const [saveState, dispatchSave, saving] = useActionState<SaveState, FormData>(saveStore, {});

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const snapshot = { ...values };
    startTransition(() => dispatchTest({ fd, values: snapshot }));
  }

  function onSave() {
    const form = formRef.current;
    if (!form || !form.reportValidity()) return;
    const fd = new FormData(form);
    startTransition(() => dispatchSave(fd));
  }

  const result = testState?.result ?? null;
  const invalidField = result?.kind === "invalid" ? result.field : null;
  // Open the PayPal / AppLovin section on every new error inside it — also after the user collapsed it on an earlier,
  // identical error (an `open={… || error}` prop would not change then, and the error would stay hidden).
  const [seenResult, setSeenResult] = useState(result);
  if (result !== seenResult) {
    setSeenResult(result);
    if (invalidField === "paypal" || invalidField === "paypalEmail") setPaypalOpen(true);
    if (invalidField === "applovinKey") setApplovinOpen(true);
  }
  const errorFor = (f: InvalidField) => (result?.kind === "invalid" && result.field === f ? result.message : null);

  return (
    <form ref={formRef} onSubmit={onSubmit} className="flex flex-col gap-4" aria-busy={testing || saving || undefined}>
      <input type="hidden" name="lang" value={lang} />

      <Card title={t.formTitle}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id={ids.domain} label={t.domain} help={t.domainHelp} error={errorFor("domain")} className="sm:col-span-2">
            <input
              id={ids.domain}
              name="domain"
              value={values.domain}
              onChange={(e) => set("domain", e.target.value)}
              placeholder={t.domainPlaceholder}
              required
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              inputMode="url"
              aria-invalid={invalidField === "domain" || undefined}
              aria-describedby={describedBy(ids.domain, true, invalidField === "domain")}
              className={inputClass(invalidField === "domain")}
            />
          </Field>
          <Field id={ids.clientId} label={t.clientId} error={errorFor("clientId")}>
            <input
              id={ids.clientId}
              name="clientId"
              value={values.clientId}
              onChange={(e) => set("clientId", e.target.value)}
              required
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={invalidField === "clientId" || undefined}
              aria-describedby={describedBy(ids.clientId, false, invalidField === "clientId")}
              className={cx(inputClass(invalidField === "clientId"), "font-mono")}
            />
          </Field>
          <Field id={ids.clientSecret} label={t.clientSecret} error={errorFor("clientSecret")}>
            <SecretInput
              id={ids.clientSecret}
              name="clientSecret"
              value={values.clientSecret}
              onChange={(v) => set("clientSecret", v)}
              invalid={invalidField === "clientSecret"}
              showLabel={t.show}
              hideLabel={t.hide}
              ariaDescribedBy={describedBy(ids.clientSecret, false, invalidField === "clientSecret")}
            />
          </Field>
          <Field
            id={ids.label}
            label={
              <>
                {t.label} <span className="font-normal text-subdued">({t.optional})</span>
              </>
            }
            help={t.labelHelp}
            className="sm:col-span-2"
          >
            <input
              id={ids.label}
              name="label"
              value={values.label}
              onChange={(e) => set("label", e.target.value)}
              maxLength={100}
              autoComplete="off"
              aria-describedby={describedBy(ids.label, true, false)}
              className={inputClass()}
            />
          </Field>
          <Field
            id={ids.loginEmail}
            label={
              <>
                {t.loginEmail} <span className="font-normal text-subdued">({t.optional})</span>
              </>
            }
            help={t.loginEmailHelp}
            error={errorFor("loginEmail")}
            className="sm:col-span-2"
          >
            <input
              id={ids.loginEmail}
              name="loginEmail"
              type="email"
              value={values.loginEmail}
              onChange={(e) => set("loginEmail", e.target.value)}
              maxLength={EMAIL_MAX}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={invalidField === "loginEmail" || undefined}
              aria-describedby={describedBy(ids.loginEmail, true, invalidField === "loginEmail")}
              className={inputClass(invalidField === "loginEmail")}
            />
          </Field>
        </div>

        <OptionalSection
          title={t.paypalSection}
          help={t.paypalSectionHelp}
          optional={t.optional}
          open={paypalOpen}
          onOpenChange={setPaypalOpen}
          className="mt-4"
        >
          <div className="grid gap-4 border-t border-line p-3 sm:grid-cols-2">
            {errorFor("paypal") ? (
              <p role="alert" className="flex items-center gap-1 text-xs text-negative sm:col-span-2">
                <IconAlert size={14} className="shrink-0" />
                {errorFor("paypal")}
              </p>
            ) : null}
            <Field
              id={ids.ppEmail}
              label={
                <>
                  {t.paypalEmail} <span className="font-normal text-subdued">({t.optional})</span>
                </>
              }
              help={t.paypalEmailHelp}
              error={errorFor("paypalEmail")}
              className="sm:col-span-2"
            >
              <input
                id={ids.ppEmail}
                name="paypalEmail"
                type="email"
                value={values.paypalEmail}
                onChange={(e) => set("paypalEmail", e.target.value)}
                maxLength={EMAIL_MAX}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                aria-invalid={invalidField === "paypalEmail" || undefined}
                aria-describedby={describedBy(ids.ppEmail, true, invalidField === "paypalEmail")}
                className={inputClass(invalidField === "paypalEmail")}
              />
            </Field>
            <Field id={ids.ppId} label={t.paypalClientId}>
              <input
                id={ids.ppId}
                name="paypalClientId"
                value={values.paypalClientId}
                onChange={(e) => set("paypalClientId", e.target.value)}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                className={cx(inputClass(invalidField === "paypal" && !values.paypalClientId.trim()), "font-mono")}
              />
            </Field>
            <Field id={ids.ppSecret} label={t.paypalSecret}>
              <SecretInput
                id={ids.ppSecret}
                name="paypalSecret"
                value={values.paypalSecret}
                onChange={(v) => set("paypalSecret", v)}
                invalid={invalidField === "paypal" && !values.paypalSecret.trim()}
                showLabel={t.show}
                hideLabel={t.hide}
              />
            </Field>
            <label htmlFor={ids.ppSandbox} className="flex items-center gap-2 text-[13px] sm:col-span-2">
              <input
                id={ids.ppSandbox}
                name="paypalSandbox"
                type="checkbox"
                checked={values.paypalSandbox}
                onChange={(e) => set("paypalSandbox", e.target.checked)}
                className="size-4 accent-[var(--color-primary)]"
              />
              {t.paypalSandbox}
            </label>
          </div>
        </OptionalSection>

        {al ? (
          <OptionalSection
            title={al.applovinSection}
            help={al.applovinSectionHelp}
            optional={t.optional}
            open={applovinOpen}
            onOpenChange={setApplovinOpen}
            className="mt-2"
          >
            <div className="grid gap-4 border-t border-line p-3">
              <Field id={ids.alKey} label={al.applovinKey} help={al.applovinKeyHelp} error={errorFor("applovinKey")}>
                <SecretInput
                  id={ids.alKey}
                  name="applovinKey"
                  value={values.applovinKey}
                  onChange={(v) => set("applovinKey", v)}
                  invalid={invalidField === "applovinKey"}
                  showLabel={t.show}
                  hideLabel={t.hide}
                  ariaDescribedBy={describedBy(ids.alKey, true, invalidField === "applovinKey")}
                />
              </Field>
            </div>
          </OptionalSection>
        ) : null}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          {/* where credentials go: this test, and (on a writable server) saving them here or in env variables */}
          <div className="min-w-0 flex-1 basis-64 text-xs text-subdued">
            <p>{t.secretsNote}</p>
            {canWrite ? <p className="mt-1">{t.writableBody}</p> : null}
          </div>
          <button type="submit" disabled={testing} className={buttonClass("primary")}>
            {testing ? t.testing : t.test}
          </button>
        </div>
      </Card>

      <div className="flex flex-col gap-4">
        {testState && !testing ? (
          <Results
            t={t}
            al={al}
            state={testState}
            current={values}
            canWrite={canWrite}
            saveState={saveState}
            saving={saving}
            onSave={onSave}
          />
        ) : null}
      </div>
    </form>
  );
}

/* ------------------------------------------------------------------ results */

function Results({
  t,
  al,
  state,
  current,
  canWrite,
  saveState,
  saving,
  onSave,
}: {
  t: ConnectBaseLabels;
  al: ConnectAppLovinLabels | null;
  state: NonNullable<TestState>;
  current: Values;
  canWrite: boolean;
  saveState: SaveState;
  saving: boolean;
  onSave: () => void;
}) {
  const { result, values } = state;
  if (result.kind === "invalid") return null; // shown next to the field
  if (result.kind === "session") return <Banner tone="critical" title={result.message} />;

  if (result.kind === "failed") {
    return (
      <>
        <Banner tone="critical" title={result.title}>
          <p>{result.message}</p>
          {result.detail ? <p className="mt-1 text-xs text-subdued">{fmt(t.shopifySaid, { message: result.detail })}</p> : null}
        </Banner>
        {result.paypal ? (
          <Card title={t.paypalTitle}>
            <ul className="flex flex-col gap-2">
              <PayPalLines t={t} paypal={result.paypal} />
            </ul>
          </Card>
        ) : null}
        {result.applovin && al ? (
          <Card title={al.applovinTitle}>
            <ul className="flex flex-col gap-2">
              <AppLovinLine al={al} applovin={result.applovin} />
            </ul>
          </Card>
        ) : null}
      </>
    );
  }

  const { shop } = result;
  const stale = !sameValues(values, current);
  const envManaged = result.configured?.source === "env";
  const canSave = canWrite && result.eligible && !envManaged;

  return (
    <>
      <Banner tone={result.eligible ? "success" : "critical"} title={result.eligible ? t.eligibleTitle : t.notEligibleTitle}>
        {result.reason ? <p>{result.reason}</p> : null}
        {result.warnings.map((w) => (
          <p key={w}>{w}</p>
        ))}
        {envManaged ? <p>{t.alreadyEnv}</p> : null}
      </Banner>

      <div className="grid gap-4 md:grid-cols-2">
        <Card title={t.shopDetails}>
          <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-2">
            <dt className="text-subdued">{t.shopName}</dt>
            <dd className="font-medium break-words text-ink">{shop.name}</dd>
            <dt className="text-subdued">{t.myshopifyDomain}</dt>
            <dd className="break-all">{shop.myshopifyDomain}</dd>
            {shop.primaryDomain ? (
              <>
                <dt className="text-subdued">{t.primaryDomain}</dt>
                <dd className="break-all">{shop.primaryDomain.replace(/^https?:\/\//, "")}</dd>
              </>
            ) : null}
            <dt className="text-subdued">{t.plan}</dt>
            <dd className="flex flex-wrap items-center gap-1.5">
              {shop.plan}
              {shop.devStore ? <Badge tone="info">{t.devStore}</Badge> : null}
            </dd>
            <dt className="text-subdued">{t.currency}</dt>
            <dd>{shop.currencyCode}</dd>
            <dt className="text-subdued">{t.timezone}</dt>
            <dd>{shop.ianaTimezone}</dd>
            <dt className="text-subdued">{t.payments}</dt>
            <dd>
              {result.payments === "active" ? (
                <Badge tone="success">{t.paymentsActive}</Badge>
              ) : result.payments === "inactive" ? (
                <Badge>{t.paymentsInactive}</Badge>
              ) : (
                <span className="text-subdued">{t.paymentsNoScope}</span>
              )}
            </dd>
          </dl>
        </Card>

        <Card title={t.scopesTitle}>
          <ul className="flex flex-col gap-2">
            {result.scopes.map((s) => (
              <CheckLine key={s.scope} tone={s.granted ? "ok" : s.scope === "read_orders" ? "bad" : "warn"}>
                <code className="font-mono text-xs font-semibold text-ink">{s.scope}</code>
                <span className="sr-only"> — {s.granted ? t.granted : t.notGranted}</span>
                <p className="text-xs text-subdued">{t[`scope_${s.scope}` as keyof ConnectBaseLabels] ?? ""}</p>
              </CheckLine>
            ))}
            {result.writeScopes.length ? (
              <CheckLine tone="info">
                <p className="text-xs text-subdued">
                  {fmt(t.writeScopes, {
                    scopes:
                      result.writeScopes.slice(0, 5).join(", ") + (result.writeScopes.length > 5 ? ` +${result.writeScopes.length - 5}` : ""),
                  })}
                </p>
              </CheckLine>
            ) : null}
          </ul>
        </Card>
      </div>

      <Card title={t.qlTitle}>
        <ul className="flex flex-col gap-2">
          {result.shopifyql.state === "ok" ? (
            <CheckLine tone="ok">{t.qlOk}</CheckLine>
          ) : result.shopifyql.state === "skipped" ? (
            <CheckLine tone="warn">{t.qlSkipped}</CheckLine>
          ) : (
            <CheckLine tone="bad">
              <p>{fmt(t.qlFailed, { message: result.shopifyql.message ?? "" })}</p>
              {result.shopifyql.basicPlan ? <p className="mt-1 text-xs text-subdued">{t.qlBasic}</p> : null}
            </CheckLine>
          )}
        </ul>
        {result.paypal ? (
          <>
            <h3 className="mt-4 mb-2 text-[13px] font-semibold text-ink">{t.paypalTitle}</h3>
            <ul className="flex flex-col gap-2">
              <PayPalLines t={t} paypal={result.paypal} />
            </ul>
          </>
        ) : null}
        {result.applovin && al ? (
          <>
            <h3 className="mt-4 mb-2 text-[13px] font-semibold text-ink">{al.applovinTitle}</h3>
            <ul className="flex flex-col gap-2">
              <AppLovinLine al={al} applovin={result.applovin} />
            </ul>
          </>
        ) : null}
      </Card>

      {result.eligible ? (
        <Card
          title={t.envTitle}
          action={
            <CopyButton
              text={envBlock(result.envKey, result.domain, values, false)}
              label={t.copy}
              copiedLabel={t.copied}
              failedLabel={t.copyFailed}
            />
          }
        >
          <p className="text-subdued">{t.envHelp}</p>
          <pre className="mt-3 overflow-x-auto rounded-lg border border-line bg-surface-muted p-3 font-mono text-xs leading-5 text-ink">
            {envBlock(result.envKey, result.domain, values, true)}
          </pre>
          <p className="mt-2 text-xs text-subdued">{t.maskedNote}</p>
          <p className="mt-1 text-xs font-medium text-ink">{al ? al.applovinEnvSensitive : t.envSensitive}</p>
          {stale ? (
            <p className="mt-2 flex items-center gap-1 text-xs text-negative">
              <IconAlert size={14} className="shrink-0" />
              {t.staleValues}
            </p>
          ) : null}
        </Card>
      ) : null}

      {canSave ? (
        <Card title={t.saveTitle}>
          <p className="text-subdued">{t.saveHelp}</p>
          {result.configured?.source === "file" ? (
            <p className="mt-1 text-subdued">
              {t.alreadyFile}
              {al ? ` ${al.applovinAlreadyFile}` : null}
            </p>
          ) : null}
          {/* The saved Report Key is kept when the field is empty (secrets are never pre-filled): removing it is a
              choice of its own. An uncontrolled checkbox inside the form, so onSave's FormData carries it. */}
          {al && result.configured?.source === "file" && result.configured.hasAppLovin && !current.applovinKey.trim() ? (
            <label className="mt-2 flex items-center gap-2 text-[13px] pointer-coarse:min-h-11">
              <input type="checkbox" name="applovinRemove" className="size-4 shrink-0 accent-[var(--color-primary)]" />
              {al.applovinRemove}
            </label>
          ) : null}
          {saveState.error ? (
            <p role="alert" className="mt-2 flex items-center gap-1 text-negative">
              <IconAlert size={14} className="shrink-0" />
              {saveState.error}
            </p>
          ) : null}
          <div className="mt-3 flex justify-end">
            <button type="button" onClick={onSave} disabled={saving || stale} className={buttonClass("primary")}>
              {saving ? t.saving : t.save}
            </button>
          </div>
        </Card>
      ) : null}
    </>
  );
}
