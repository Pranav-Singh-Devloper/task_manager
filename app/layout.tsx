import '@fontsource-variable/noto-sans';
import '@fontsource-variable/fraunces';
import './globals.css';
import type { Metadata, Viewport } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { ServiceWorker } from '@/components/service-worker';
import { PreferencesProvider } from '@/components/preferences';
import { ToastProvider } from '@/components/ui/toast';
import { QueryProvider } from '@/lib/queries';
import {
  PREF_COOKIE,
  parseContrast,
  parseMenu,
  parseMotion,
  parseRows,
  parseSummary,
  parseTextSize,
} from '@/shared/preferences';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('common');
  return {
    title: t('appName'),
    applicationName: t('appName'),
    icons: { icon: '/icon.svg', apple: '/icons/apple-touch-icon.png' },
    appleWebApp: { capable: true, title: t('appName'), statusBarStyle: 'default' },
  };
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#fbf7f1',
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const jar = await cookies();
  const textSize = parseTextSize(jar.get(PREF_COOKIE.textSize)?.value);
  const contrast = parseContrast(jar.get(PREF_COOKIE.contrast)?.value);
  const motion = parseMotion(jar.get(PREF_COOKIE.motion)?.value);
  const layout = {
    menu: parseMenu(jar.get(PREF_COOKIE.menu)?.value),
    summary: parseSummary(jar.get(PREF_COOKIE.summary)?.value),
    rows: parseRows(jar.get(PREF_COOKIE.rows)?.value),
  };
  const messages = await getMessages();
  const t = await getTranslations('common');

  return (
    <html
      lang="en"
      data-text-size={textSize}
      data-contrast={contrast}
      data-motion={motion}
      data-menu={layout.menu}
      data-summary={layout.summary}
      data-rows={layout.rows}
    >
      <body>
        <NextIntlClientProvider messages={messages}>
          <PreferencesProvider
            initialTextSize={textSize}
            initialContrast={contrast}
            initialMotion={motion}
            initialLayout={layout}
          >
            <ToastProvider>
              <QueryProvider>
                <ServiceWorker />
                <a
                  href="#main"
                  className="sr-only z-50 rounded-lg bg-accent px-4 py-3 font-semibold text-accent-ink focus:not-sr-only focus:fixed focus:left-2 focus:top-2"
                >
                  {t('skipToContent')}
                </a>
                {children}
              </QueryProvider>
            </ToastProvider>
          </PreferencesProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
