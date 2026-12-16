'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { dataTrouble, subscribeTrouble } from '@/lib/offline/connection';
import { buttonClasses } from '../ui/button';

/** Shown to everyone when Google no longer accepts the owner's saved sign-in. No data is lost. */
export function SignInBanner() {
  const t = useTranslations('banner');
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [owner, setOwner] = useState(false);
  // The server finds out only when it next asks Google; look again when the app starts showing its copy for it.
  const trouble = useSyncExternalStore(subscribeTrouble, dataTrouble, () => null);

  useEffect(() => {
    fetch('/api/auth/me')
      .then((r) => (r.ok ? r.json() : null))
      .then((me) => {
        setNeedsSignIn(Boolean(me?.google?.needsSignIn));
        setOwner(me?.user?.role === 'owner');
      })
      .catch(() => undefined);
  }, [trouble]);

  if (!needsSignIn) return null;
  // Only the owner's sign-in connects the app to Google; anyone else signing in would not fix it.
  if (!owner)
    return (
      <div role="alert" className="mb-6 rounded-xl border-ui border-danger bg-surface p-4">
        <p className="font-semibold">{t('ownerMustSignIn')}</p>
      </div>
    );
  return (
    <div
      role="alert"
      className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border-ui border-danger bg-surface p-4"
    >
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{t('signInAgain')}</p>
        <p>{t('tickEveryBox')}</p>
      </div>
      <a href="/api/auth/google" className={buttonClasses('primary')}>
        {t('signIn')}
      </a>
    </div>
  );
}
