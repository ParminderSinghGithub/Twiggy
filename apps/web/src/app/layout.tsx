import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Twiggy & Genie — AI Food Ordering via MCP',
  description: 'Conversational food ordering powered by Twiggy Commerce API and Streamable HTTP MCP',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
