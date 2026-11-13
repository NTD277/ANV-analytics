import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { notFound } from "next/navigation";
import { NavigationProvider } from "@/components/client/url-state";
import { isLocale, locales } from "@/lib/i18n/config";
import "../globals.css";

const inter = Inter({
  subsets: ["latin", "vietnamese"],
  variable: "--font-inter",
  display: "swap",
});

export function generateStaticParams() {
  return locales.map((lang) => ({ lang }));
}

export const metadata: Metadata = {
  title: { default: "Store Analytics", template: "%s · Store Analytics" },
  description: "Orders, payouts and analytics for your Shopify stores",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#1a1a1a",
};

export default async function RootLayout({ children, params }: LayoutProps<"/[lang]">) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  return (
    <html lang={lang} className={inter.variable}>
      <body className="min-h-dvh">
        <NavigationProvider>{children}</NavigationProvider>
      </body>
    </html>
  );
}
