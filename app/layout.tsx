import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'Google Ads · YourBox', template: '%s · Google Ads · YourBox' },
  robots: { index: false, follow: false },
  icons: { icon: '/favicon.png' },
};

export const viewport: Viewport = { themeColor: '#3a3a3c' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-PT">
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
