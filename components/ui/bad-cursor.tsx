import { TransitionLink } from "@/components/client/filters";
import { Banner } from "./primitives";

/** The wording BadCursor needs; the orders and payouts message bundles both carry it. */
export type BadCursorMessages = { badCursorTitle: string; badCursorHint: string; firstPage: string };

/**
 * Shopify's answer to an `after` / `before` cursor it can't decode ("Malformed cursor"): retrying can never help.
 * Only meaningful when the request carried a cursor.
 */
export function isBadCursorError(error: { message: string }): boolean {
  return /cursor/i.test(error.message);
}

/**
 * A cursor Shopify can't decode (edited or truncated link): a plain explanation and the way back to page 1
 * (`href`: the list with its filters, without the cursor and page number), instead of a "Try again" that can't work.
 */
export function BadCursor({ href, t }: { href: string; t: BadCursorMessages }) {
  return (
    <div className="p-4">
      <Banner tone="warning" title={t.badCursorTitle}>
        <p>{t.badCursorHint}</p>
        <p className="mt-2">
          <TransitionLink href={href} className="font-medium text-accent hover:underline">
            {t.firstPage}
          </TransitionLink>
        </p>
      </Banner>
    </div>
  );
}
