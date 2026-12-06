import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import Navigation from "@/components/Navigation";
import { ThemeProvider } from "@/context/ThemeContext";
import { ParticleProvider } from "@/components/particles/ParticleProvider";
import SnowOverlay from "@/components/snow/SnowOverlay";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Sungchan Ko | Industrial Designer & AI Design Researcher",
  description:
    "Portfolio of Sungchan Ko - Industrial Designer, Professor at Seoul National University of Science and Technology. Former Samsung Electronics designer specializing in product design and AI-driven design processes.",
};

/**
 * Puts the visitor's theme on <html> before anything is painted: the saved
 * choice (ThemeContext keeps it under the same key) or, by default,
 * Christmas. The page's colours follow these classes, so it shows the right
 * theme before React takes over.
 *
 * In the snow the Home hides its name and copy until the particles carry it
 * (globals.css, data-hero), and only its scripts can show them. Should they
 * never take the hero over (their files lost or very slow to arrive), after
 * 12 s in sight the hero shows its own copy instead, as when the particles
 * cannot run (data-hero="fallback"); HomeParticles keeps it shown if they
 * do arrive after all. It watches only the hero the page arrived with
 * (the one in the HTML, the same element once React takes it over): a Home
 * reached later by client-side navigation is HomeParticles' alone, even in
 * the moment before it takes its hero over.
 */
const THEME_SCRIPT = `(function(){var t;try{t=localStorage.getItem("portfolio-theme-v2")}catch(e){}if(t!=="black"&&t!=="white")t="christmas";var c=document.documentElement.classList;c.toggle("theme-white",t==="white");c.toggle("theme-black",t!=="white");c.toggle("theme-christmas",t==="christmas");if(t!=="christmas")return;var d=document,p=performance,seen=0,since=d.hidden?-1:p.now(),timer=0,h0;d.addEventListener("DOMContentLoaded",function(){h0=d.querySelector(".home-hero")});function left(){return 12e3-seen-(since<0?0:p.now()-since)}function check(){timer=0;var r=left();if(r>0){if(since>=0)timer=setTimeout(check,r);return}d.removeEventListener("visibilitychange",vis);var h=h0===undefined?d.querySelector(".home-hero"):h0;if(h&&h.isConnected&&!h.hasAttribute("data-hero")&&c.contains("theme-christmas"))h.setAttribute("data-hero","fallback")}function vis(){if(d.hidden){if(since>=0)seen+=p.now()-since;since=-1;clearTimeout(timer);timer=0}else{if(since<0)since=p.now();if(!timer)timer=setTimeout(check,left())}}d.addEventListener("visibilitychange",vis);if(since>=0)timer=setTimeout(check,12e3)})()`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // (suppressHydrationWarning: the script has added the theme classes by then)
    <html
      lang="ko"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col bg-[#0a0a0a] text-[#ededed]">
        <ThemeProvider>
          <ParticleProvider>
            <Navigation />
            <main className="flex-1" style={{ paddingTop: "4rem" }}>{children}</main>
            <SnowOverlay />
          </ParticleProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
