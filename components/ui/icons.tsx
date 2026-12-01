import type { SVGProps } from "react";

/** Minimal inline icon set (20×20 viewBox, currentColor). No icon library = no extra JS. */
type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function base({ size = 16, ...rest }: IconProps) {
  return {
    width: size,
    height: size,
    viewBox: "0 0 20 20",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.6,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    ...rest,
  };
}

export const IconStore = (p: IconProps) => (
  <svg {...base(p)}><path d="M3.5 8v8.5h13V8M2.5 4l1-1.5h13l1 1.5v1.5a2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0V4Z" /><path d="M8 16.5V12h4v4.5" /></svg>
);
export const IconOrders = (p: IconProps) => (
  <svg {...base(p)}><path d="M3 5.5h14l-1.2 9.2a1.5 1.5 0 0 1-1.5 1.3H5.7a1.5 1.5 0 0 1-1.5-1.3L3 5.5Z" /><path d="M7 8V5a3 3 0 0 1 6 0v3" /></svg>
);
export const IconPayouts = (p: IconProps) => (
  <svg {...base(p)}><rect x="2.5" y="4.5" width="15" height="11" rx="2" /><path d="M2.5 8h15M6 12.5h3" /></svg>
);
export const IconTransactions = (p: IconProps) => (
  <svg {...base(p)}><path d="M4 7h11l-3-3M16 13H5l3 3" /></svg>
);
export const IconAnalytics = (p: IconProps) => (
  <svg {...base(p)}><path d="M3 16.5h14M5.5 13V9M10 13V5M14.5 13v-6" /></svg>
);
/** A megaphone: the AppLovin (ads) report. */
export const IconAds = (p: IconProps) => (
  <svg {...base(p)}><path d="M3 8.5v3a1 1 0 0 0 1 1h2l6 3.5v-12L6 7.5H4a1 1 0 0 0-1 1Z" /><path d="M6.5 12.5 8 17h2l-1-4M15 7.5a3.5 3.5 0 0 1 0 5" /></svg>
);
export const IconPayPal = (p: IconProps) => (
  <svg {...base(p)}><path d="M6.5 16.5 8.4 4h5a3.2 3.2 0 0 1 3.1 3.9c-.4 2-2.1 3.4-4.2 3.4H9.7l-.8 5.2H6.5Z" /><path d="M4 14.5 5.7 3.5" opacity=".5" /></svg>
);
export const IconSettings = (p: IconProps) => (
  <svg {...base(p)}><circle cx="10" cy="10" r="2.5" /><path d="M10 2.5v2M10 15.5v2M17.5 10h-2M4.5 10h-2M15.3 4.7l-1.4 1.4M6.1 13.9l-1.4 1.4M15.3 15.3l-1.4-1.4M6.1 6.1 4.7 4.7" /></svg>
);
export const IconRefresh = (p: IconProps) => (
  <svg {...base(p)}><path d="M16 10a6 6 0 1 1-1.8-4.3M16 3.5v3h-3" /></svg>
);
export const IconSearch = (p: IconProps) => (
  <svg {...base(p)}><circle cx="9" cy="9" r="5.5" /><path d="m13 13 4 4" /></svg>
);
export const IconFilter = (p: IconProps) => (
  <svg {...base(p)}><path d="M3 5h14M6 10h8M8.5 15h3" /></svg>
);
export const IconSort = (p: IconProps) => (
  <svg {...base(p)}><path d="M6 4v12M3 13l3 3 3-3M14 16V4M11 7l3-3 3 3" /></svg>
);
export const IconCalendar = (p: IconProps) => (
  <svg {...base(p)}><rect x="3" y="4" width="14" height="13" rx="2" /><path d="M3 8h14M7 2.5v3M13 2.5v3" /></svg>
);
export const IconChevronDown = (p: IconProps) => (
  <svg {...base(p)}><path d="m5.5 8 4.5 4.5L14.5 8" /></svg>
);
export const IconChevronLeft = (p: IconProps) => (
  <svg {...base(p)}><path d="M12 5.5 7.5 10l4.5 4.5" /></svg>
);
export const IconChevronRight = (p: IconProps) => (
  <svg {...base(p)}><path d="M8 5.5 12.5 10 8 14.5" /></svg>
);
export const IconX = (p: IconProps) => (
  <svg {...base(p)}><path d="m5.5 5.5 9 9M14.5 5.5l-9 9" /></svg>
);
export const IconPlus = (p: IconProps) => (
  <svg {...base(p)}><path d="M10 4.5v11M4.5 10h11" /></svg>
);
export const IconExternal = (p: IconProps) => (
  <svg {...base(p)}><path d="M11.5 3.5h5v5M16.5 3.5 9.5 10.5M14 11.5v4a1 1 0 0 1-1 1H4.5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h4" /></svg>
);
export const IconLogout = (p: IconProps) => (
  <svg {...base(p)}><path d="M8 16.5H4.5a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1H8M13 13.5 16.5 10 13 6.5M16.5 10H8" /></svg>
);
export const IconGlobe = (p: IconProps) => (
  <svg {...base(p)}><circle cx="10" cy="10" r="7" /><path d="M3 10h14M10 3c2 2 2.8 4.4 2.8 7S12 15 10 17c-2-2-2.8-4.4-2.8-7S8 5 10 3Z" /></svg>
);
export const IconAlert = (p: IconProps) => (
  <svg {...base(p)}><circle cx="10" cy="10" r="7" /><path d="M10 6.5v4M10 13.5v.01" /></svg>
);
/** ⓘ — the trigger of an InfoTip (components/ui/info-tip.tsx). */
export const IconInfo = (p: IconProps) => (
  <svg {...base(p)}><circle cx="10" cy="10" r="7" /><path d="M10 9v4.5M10 6.5v.01" /></svg>
);
export const IconCheck = (p: IconProps) => (
  <svg {...base(p)}><path d="m5 10.5 3 3 7-7" /></svg>
);
export const IconArrowUp = (p: IconProps) => (
  <svg {...base(p)}><path d="M10 15V5M5.5 9.5 10 5l4.5 4.5" /></svg>
);
export const IconArrowDown = (p: IconProps) => (
  <svg {...base(p)}><path d="M10 5v10M5.5 10.5 10 15l4.5-4.5" /></svg>
);
export const IconMenu = (p: IconProps) => (
  <svg {...base(p)}><path d="M3.5 5.5h13M3.5 10h13M3.5 14.5h13" /></svg>
);
export const IconHome = (p: IconProps) => (
  <svg {...base(p)}><path d="M3 9 10 3.5 17 9" /><path d="M5 7.5v9h10v-9" /><path d="M8.5 16.5v-4.5h3v4.5" /></svg>
);
export const IconProduct = (p: IconProps) => (
  <svg {...base(p)}><path d="M10 2.5 16.5 6v8L10 17.5 3.5 14V6L10 2.5Z" /><path d="M3.5 6 10 9.5 16.5 6M10 9.5v8" /></svg>
);
export const IconImage = (p: IconProps) => (
  <svg {...base(p)}><rect x="2.5" y="3.5" width="15" height="13" rx="2" /><circle cx="7" cy="8" r="1.5" /><path d="m3 15 4.5-4.5 3 3 2-2 4.5 4.5" /></svg>
);
