import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono, Source_Serif_4 } from "next/font/google";
import "./globals.css";
import { THEME_BOOT_SCRIPT } from "@/lib/theme-boot";
import ErrorReporter from "@/components/ErrorReporter";

const ui = Inter({ variable: "--font-ui", subsets: ["latin"], display: "swap" });
const serif = Source_Serif_4({ variable: "--font-serif-text", subsets: ["latin"], display: "swap", weight: ["400", "500", "600"] });
const code = JetBrains_Mono({ variable: "--font-code", subsets: ["latin"], display: "swap" });

/** Mobile: the keyboard resizes the page (the chat box stays visible), content uses the full screen incl. notches. */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#000000" },
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
  ],
};

export const metadata: Metadata = {
  title: "Career Counsellor",
  description: "Assessment-led course and career guidance for students and professionals, reviewed by human counsellors.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className={`${ui.variable} ${serif.variable} ${code.variable} dark h-full antialiased`} data-theme="dark">
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body className="h-full text-zinc-100 font-sans overflow-hidden selection:bg-emerald-500/30 selection:text-white">
        <ErrorReporter />
        {children}
      </body>
    </html>
  );
}
