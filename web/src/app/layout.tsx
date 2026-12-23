import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Gopher — Interactive Chess Engine & Search Observatory",
  description:
    "Play against Gopher compiled to WebAssembly, pit it against Stockfish 19 WASM, and inspect alpha-beta pruning, principal variations, node distributions, and move accuracy in real time.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <meta name="color-scheme" content="light dark" />
      </head>
      <body className="min-h-screen font-sans antialiased selection:bg-blue-500/20">
        {children}
      </body>
    </html>
  );
}
