'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { forgetCopy } from '@/lib/offline/copy';
import { Button } from '../ui/button';

export function SignOutButton() {
  const t = useTranslations('topbar');
  const router = useRouter();
  return (
    <Button
      className="shrink-0 whitespace-nowrap"
      onClick={async () => {
        await fetch('/api/auth/logout', { method: 'POST', headers: { 'X-Requested-With': 'mm' } });
        // Nothing of this account stays on the computer: the data copy and the saved pages.
        await forgetCopy();
        if ('caches' in window) {
          const keys = await caches.keys().catch(() => []);
          await Promise.all(keys.map((k) => caches.delete(k)));
        }
        router.push('/login');
        router.refresh();
      }}
    >
      {t('signOut')}
    </Button>
  );
}
