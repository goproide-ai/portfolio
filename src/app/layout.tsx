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

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="ko"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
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
