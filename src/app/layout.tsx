import type { Metadata, Viewport } from 'next';
import './globals.css';
import ThemeToggle from '@/components/ThemeToggle';
import InstallApp from '@/components/InstallApp';
import AppUpdater from '@/components/AppUpdater';

export const metadata: Metadata = {
  title: 'SWELECT Project Control',
  description: 'Enterprise Solar EPC & IPP project management, scheduling and project control',
  applicationName: 'SWELECT Project Control',
  icons: { icon: [{ url: '/icons/icon-192.png', sizes: '192x192' }, { url: '/swelect-mark.png' }], apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180' }] },
  appleWebApp: { capable: true, title: 'SWELECT PC', statusBarStyle: 'black' },
  other: { 'mobile-web-app-capable': 'yes' },
  formatDetection: { telephone: false },
};
// Phones: fit the screen width, use the full screen on notched iPhones (safe areas handled in CSS).
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#090d16' };

// Applies the saved Dark / Light choice before the page is drawn (no flash).
const themeScript = `try{var t=localStorage.getItem('swelect-theme');if(t==='light'){document.documentElement.classList.remove('dark');document.documentElement.classList.add('light');}}catch(e){}`;

// The fonts load beside the page: on a slow or filtered network the app opens at once with the device's own font.
const fontScript = `(function(){var l=document.createElement('link');l.rel='stylesheet';l.href='https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600;700&display=swap';document.head.appendChild(l);})()`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <script dangerouslySetInnerHTML={{ __html: fontScript }} />
      </head>
      <body className="antialiased">
        {children}
        <ThemeToggle />
        <InstallApp />
        <AppUpdater />
      </body>
    </html>
  );
}
