import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { Inter, Sora, JetBrains_Mono } from "next/font/google";
import { headers } from "next/headers";
import "./globals.css";
import "./design-system.css";
import { ClerkAppearanceProvider } from "@/components/providers/ClerkAppearanceProvider";
import QueryProvider from "@/components/providers/QueryProvider";
import { ThemeProvider } from "@/components/providers/ThemeProvider";
import { ErrorBoundaryProvider } from "@/components/providers/ErrorBoundaryProvider";
import { ImagePreferenceProvider } from "@/contexts/ImagePreferenceContext";
import { AuthProvider } from "@/contexts/AuthContext";
import { Header } from "@/components/layout/Header";
import { TourProvider } from "@/components/tour/TourProvider";
import { PerformanceMonitorProvider } from "@/components/providers/PerformanceMonitorProvider";
import { AnalyticsProvider } from "@/components/providers/AnalyticsProvider";
import { AppToaster } from "@/components/ui/app-toaster";
import { validateEnv } from "@/lib/env";

// Validate environment variables at startup
validateEnv();

const sora = Sora({
  variable: "--font-sora",
  subsets: ["latin"],
  display: "swap",
});

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  display: "swap",
});

const FOOTER_SECTIONS: { title: string; links: { href: string; label: string }[] }[] = [
  {
    title: "Play",
    links: [
      { href: "/start-league", label: "Start a league" },
      { href: "/create-draft", label: "New draft" },
      { href: "/join-draft", label: "Join a draft" },
      { href: "/mock-draft", label: "Mock draft" },
      { href: "/vgc-draft", label: "1v1 VGC draft" },
      { href: "/watch-drafts", label: "Watch live" },
    ],
  },
  {
    title: "Compete",
    links: [
      { href: "/lobby", label: "Lobby" },
      { href: "/create-tournament", label: "New tournament" },
      { href: "/join-tournament", label: "Join a tournament" },
    ],
  },
  {
    title: "Learn",
    links: [
      { href: "/demo/pallet-town", label: "Demo league" },
      { href: "/formats", label: "Formats" },
      { href: "/guides/how-to-run-a-pokemon-draft-league", label: "Run a draft league" },
      { href: "/about", label: "About" },
      { href: "/feedback", label: "Feedback" },
    ],
  },
  {
    title: "Legal",
    links: [
      { href: "/terms", label: "Terms" },
      { href: "/privacy", label: "Privacy" },
    ],
  },
];

/** The row app pages show instead of the site map: public pages the app's own navigation does not hold. */
const APP_FOOTER_LINKS = FOOTER_SECTIONS.flatMap((section) => section.links).filter(({ href }) =>
  ["/create-tournament", "/join-tournament", "/watch-drafts", "/vgc-draft", "/formats", "/about", "/feedback", "/terms", "/privacy"].includes(href));

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL((process.env.NEXT_PUBLIC_SITE_URL || "https://draftpokemon.com").trim()),
  title: {
    default: "DraftPokemon | Pokémon draft league platform",
    template: "%s | DraftPokemon",
  },
  description: "The go-to draft platform for Pokémon Champions. Run snake drafts, auctions, and full league seasons with real-time picks, budget tracking, and community-driven formats. Free account, sign up in seconds.",
  applicationName: "DraftPokemon",
  icons: { icon: [{ url: "/favicon.ico", sizes: "48x48" }, { url: "/icon-192.png", type: "image/png", sizes: "192x192" }], apple: "/icon-192.png" },
  keywords: [
    "Pokemon Champions", "Pokemon draft league", "Pokemon draft", "competitive Pokemon",
    "VGC draft", "Smogon draft", "Pokemon snake draft", "Pokemon auction draft",
    "draft league tool", "Pokemon league manager", "Pokemon team draft",
    "Pokemon Champions league", "draft Pokemon online", "Pokemon draft app",
    "Pokemon draft platform", "competitive draft league",
  ],
  authors: [{ name: "DraftPokemon" }],
  creator: "DraftPokemon",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "DraftPokemon",
  },
  formatDetection: {
    telephone: false,
  },
  openGraph: {
    type: "website",
    siteName: "DraftPokemon",
    title: "DraftPokemon — Draft Like a Champion",
    description: "The free drafting platform built for Pokémon Champions. Snake drafts, auctions, full league seasons with standings, trades, and playoffs. No spreadsheets, free to use.",
    images: [{ url: "https://draftpokemon.com/draftpokemon-share-v2.png", width: 1200, height: 630, alt: "DraftPokemon — Live drafts, auctions, leagues and tournaments" }],
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title: "DraftPokemon",
    description: "A draft league platform for competitive Pokémon. Snake drafts, auctions, full leagues — free and real-time.",
    images: ["https://draftpokemon.com/draftpokemon-share-v2.png"],
  },
  manifest: "/manifest.json",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#dc2855",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // SEC-02: reading headers keeps the layout dynamic so Next applies the middleware CSP nonce
  // (x-nonce) to its own scripts; pass headersList.get('x-nonce') to any <Script> added here.
  await headers()

  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${inter.variable} ${sora.variable} ${jetbrainsMono.variable} font-sans antialiased`}
        style={{ fontFamily: 'var(--font-inter), system-ui, sans-serif' }}
        suppressHydrationWarning
      >
        <ClerkAppearanceProvider>
        <AnalyticsProvider>
        <PerformanceMonitorProvider>
          <ErrorBoundaryProvider>
              <ThemeProvider
                defaultTheme="system"
                storageKey="pokemon-draft-theme"
              >
                <ImagePreferenceProvider>
                  <AuthProvider>
                    <AppToaster />
                    <QueryProvider>
                      <a
                        href="#main"
                        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[100] focus:rounded-lg focus:bg-card focus:px-4 focus:py-2.5 focus:text-sm focus:font-semibold focus:shadow-lg focus:ring-2 focus:ring-ring"
                      >
                        Skip to content
                      </a>
                      <Header />
                      <TourProvider />
                      <main id="main" tabIndex={-1} className="min-h-[calc(100vh-3rem)] md:[body:has([data-feedback-fab])_&]:pb-20">{children}</main>
                      <footer className="[body:has([data-broadcast])_&]:hidden border-t bg-card/40 px-4 pt-10 pb-8 [body:has([data-app-shell],[data-draft-clock])_&]:pt-4 max-md:[body:has([data-mobile-bottom-bar])_&]:pb-24 text-sm">
                        <div className="mx-auto max-w-5xl">
                          <nav aria-label="Footer" className="[body:has([data-app-shell],[data-draft-clock])_&]:hidden grid grid-cols-2 gap-x-6 gap-y-8 sm:grid-cols-4">
                            {FOOTER_SECTIONS.map((section) => (
                              <div key={section.title}>
                                <h2 className="font-sans text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                                  {section.title}
                                </h2>
                                <ul className="mt-3 space-y-1">
                                  {section.links.map((link) => (
                                    <li key={link.href}>
                                      <Link
                                        href={link.href}
                                        className="inline-flex min-h-8 items-center text-foreground/80 transition-colors duration-150 hover:text-foreground"
                                      >
                                        {link.label}
                                      </Link>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            ))}
                          </nav>
                          <nav aria-label="More pages" className="hidden [body:has([data-app-shell],[data-draft-clock])_&]:block">
                            <ul className="flex flex-wrap gap-x-5 text-xs">
                              {APP_FOOTER_LINKS.map((link) => (
                                <li key={link.href}>
                                  <Link href={link.href} className="inline-flex min-h-11 items-center text-muted-foreground hover:text-foreground">{link.label}</Link>
                                </li>
                              ))}
                            </ul>
                          </nav>
                          <div className="mt-10 flex flex-col gap-2 border-t pt-6 [body:has([data-app-shell],[data-draft-clock])_&]:mt-0 [body:has([data-app-shell],[data-draft-clock])_&]:border-t-0 [body:has([data-app-shell],[data-draft-clock])_&]:pt-2 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
                            <span className="font-display font-semibold text-foreground">
                              Draft<span className="text-primary">Pokemon</span>
                              <span className="ml-2 font-sans font-normal text-muted-foreground">&copy; {new Date().getFullYear()}</span>
                            </span>
                            <p>
                              DraftPokemon is a fan-made tool, not affiliated with Nintendo, Game Freak or The Pokémon Company.
                            </p>
                          </div>
                        </div>
                      </footer>
                    </QueryProvider>
                  </AuthProvider>
                </ImagePreferenceProvider>
              </ThemeProvider>
          </ErrorBoundaryProvider>
        </PerformanceMonitorProvider>
        </AnalyticsProvider>
        </ClerkAppearanceProvider>
      </body>
    </html>
  );
}
