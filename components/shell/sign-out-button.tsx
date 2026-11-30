'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { forgetCopy } from '@/lib/offline/copy';
import { currentOutbox, forgetOutbox, loadOutbox } from '@/lib/offline/outbox';
import { Button } from '../ui/button';
import { ConfirmDialog } from '../ui/dialog';

export function SignOutButton() {
  const t = useTranslations('topbar');
  const o = useTranslations('offline');
  const router = useRouter();
  const [unsent, setUnsent] = useState(0);

  async function signOut() {
    await fetch('/api/auth/logout', { method: 'POST', headers: { 'X-Requested-With': 'mm' } });
    // Nothing of this account stays on the computer: the data copy, unsent changes and the saved pages.
    await forgetCopy();
    await forgetOutbox();
    if ('caches' in window) {
      const keys = await caches.keys().catch(() => []);
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
    router.push('/login');
    router.refresh();
  }

  return (
    <>
      <Button
        className="shrink-0 whitespace-nowrap"
        onClick={async () => {
          // Changes made offline and not sent yet would be lost: ask first.
          const waiting = (await loadOutbox(), currentOutbox().length);
          if (waiting > 0) setUnsent(waiting);
          else await signOut();
        }}
      >
        {t('signOut')}
      </Button>
      <ConfirmDialog
        open={unsent > 0}
        onOpenChange={(open) => {
          if (!open) setUnsent(0);
        }}
        title={t('signOut')}
        description={o('signOutWaiting', { count: unsent })}
        confirmLabel={o('signOutAnyway')}
        cancelLabel={o('signOutCancel')}
        destructive
        onConfirm={() => {
          setUnsent(0);
          void signOut();
        }}
      />
    </>
  );
}
