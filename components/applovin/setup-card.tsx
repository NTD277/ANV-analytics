import "server-only";
import Link from "next/link";
import { Card } from "@/components/ui/primitives";
import { fmt } from "@/lib/i18n/config";
import { applovinMessages } from "@/lib/i18n/messages/applovin";
import type { StoreContext } from "@/lib/store-context";
import { envKeyOf } from "@/lib/stores/repository";

/**
 * The AppLovin report of a store without a Report Key (user's decision 8, 2026-11-30): how to get one and where it
 * goes. The sidebar only lists the report for stores that have a key, so this is what a typed URL, an old bookmark or
 * the store switcher lands on.
 *
 * It names the env var for THIS store — SHOPIFY_STORE_<KEY>_REPORTING_KEY, <KEY> being the one its
 * SHOPIFY_STORE_<KEY>_DOMAIN uses (or the one the Connect page would give it: lib/stores/repository.ts envKeyOf) —
 * and never shows a value: this store has none, and no other store's key may appear here either. A store saved from
 * the Connect page (`source: "file"`, local / VPS) can take the key there instead (encrypted with APP_SECRET).
 */
export function AppLovinSetupCard({ ctx }: { ctx: StoreContext }) {
  const t = applovinMessages[ctx.lang];
  const name = `SHOPIFY_STORE_${envKeyOf(ctx.store.domain)}_REPORTING_KEY`;
  const link = "font-medium text-accent hover:underline";
  return (
    <Card title={t.setupTitle}>
      <div className="flex flex-col gap-3">
        <p>{t.setupIntro}</p>
        <ol className="flex list-decimal flex-col gap-1.5 pl-5">
          <li>
            {t.setupStep1}{" "}
            <a href="https://ads.applovin.com/" target="_blank" rel="noopener noreferrer" className={link}>
              ads.applovin.com ↗
            </a>
          </li>
          <li>{t.setupStep2}</li>
          <li>
            {fmt(t.setupStep3, { name })}
            <pre className="mt-1.5 overflow-x-auto rounded-lg bg-surface-muted p-3 font-mono text-xs leading-5 text-ink">{`${name}=…`}</pre>
          </li>
        </ol>
        {ctx.store.source === "file" ? (
          <p>
            <Link href={`/${ctx.lang}/connect?domain=${encodeURIComponent(ctx.store.domain)}`} className={link}>
              {t.setupStep3File} →
            </Link>
          </p>
        ) : null}
      </div>
    </Card>
  );
}
