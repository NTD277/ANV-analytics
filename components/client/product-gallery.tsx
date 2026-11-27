"use client";

import { useState } from "react";
import { IconImage } from "@/components/ui/icons";

/**
 * Product images: one large, thumbnails below to switch. The URLs are Shopify CDN previews already resized
 * (≤ 1200 px); next/image isn't configured for that CDN. The large image is at most 360px tall (letterboxed), so the
 * Variants card — price and stock per variant, what this read-only page is for — starts on the first screen at 900px.
 */
export function ProductGallery({
  media,
  title,
  labels,
}: {
  media: { id: string; url: string; thumb: string; alt: string | null; width: number | null; height: number | null }[];
  title: string;
  labels: { noMedia: string; imageOf: string };
}) {
  const [index, setIndex] = useState(0);
  if (!media.length) {
    return (
      <div className="grid aspect-[4/3] max-h-[360px] w-full place-items-center rounded-xl border border-dashed border-line bg-surface-muted text-subdued">
        <span className="flex flex-col items-center gap-1 text-[13px]">
          <IconImage size={28} />
          {labels.noMedia}
        </span>
      </div>
    );
  }
  // the list can shrink on a refresh while the selection stays: clamp it everywhere
  const selected = Math.min(index, media.length - 1);
  const current = media[selected];
  const of = (n: number) => labels.imageOf.replace("{n}", String(n)).replace("{total}", String(media.length));
  return (
    <div className="flex flex-col gap-3">
      <a
        href={current.url}
        target="_blank"
        rel="noopener noreferrer"
        className="relative block aspect-square max-h-[360px] w-full overflow-hidden rounded-xl border border-line bg-surface-muted"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={current.url}
          alt={current.alt ?? `${title} — ${of(selected + 1)}`}
          width={current.width ?? undefined}
          height={current.height ?? undefined}
          // fills the box and letterboxes: never cropped, whatever the box's width
          className="absolute inset-0 size-full object-contain"
        />
      </a>
      {media.length > 1 ? (
        <ul className="grid grid-cols-5 gap-2 sm:grid-cols-8">
          {media.map((m, i) => (
            <li key={m.id}>
              <button
                type="button"
                onClick={() => setIndex(i)}
                aria-label={of(i + 1)}
                aria-pressed={i === selected}
                className={`block aspect-square w-full overflow-hidden rounded-lg border bg-surface-muted ${
                  i === selected ? "border-ink ring-1 ring-ink" : "border-line hover:border-line-strong"
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={m.thumb} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
