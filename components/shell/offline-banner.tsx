'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  connection,
  onReconnect,
  probe,
  subscribeConnection,
  type Connection,
} from '@/lib/offline/connection';
import {
  currentCopy,
  loadCopy,
  refreshCopy,
  refreshIfOld,
  refreshInterval,
  subscribeCopy,
} from '@/lib/offline/copy';
import { flushOutbox, loadOutbox } from '@/lib/offline/outbox';
import { warmPages } from '@/lib/offline/pages';
import { Button } from '../ui/button';

const serverConnection = (): Connection => 'online';

/**
 * Keeps the copy on this device up to date while the server is reachable, and says so plainly when it isn't:
 * which saved data is showing, and where the real data is (his Google Sheet).
 */
export function OfflineBanner() {
  const t = useTranslations('offline');
  const format = useFormatter();
  const client = useQueryClient();
  const state = useSyncExternalStore(subscribeConnection, connection, serverConnection);
  const copy = useSyncExternalStore(subscribeCopy, currentCopy, () => null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    void Promise.all([loadCopy(), loadOutbox()])
      // Changes left waiting last time go first, then a fresh copy (which then includes them).
      .then(() => (connection() === 'online' ? flushOutbox() : 0))
      .then((sent) => {
        if (sent > 0) void client.invalidateQueries();
        return connection() === 'online' ? refreshCopy() : undefined;
      })
      .then(() => {
        const copy = currentCopy();
        if (copy && connection() === 'online') warmPages(copy);
      });
    const timer = setInterval(() => {
      if (connection() === 'online') refreshIfOld();
    }, refreshInterval);
    const visible = () => {
      if (document.visibilityState === 'visible' && connection() === 'online') refreshIfOld();
    };
    document.addEventListener('visibilitychange', visible);
    // Back online: send what is waiting, then show the server's data again and take a fresh copy.
    const off = onReconnect(() => {
      void flushOutbox().then(() => {
        void client.invalidateQueries();
        void refreshCopy();
      });
    });
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', visible);
      off();
    };
  }, [client]);

  if (state === 'online') return null;
  const sheet = copy ? `https://docs.google.com/spreadsheets/d/${copy.spreadsheetId}` : null;
  return (
    <div
      role="status"
      className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border-ui border-accent bg-accent-soft p-4"
    >
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{t('title')}</p>
        <p className="text-muted">
          {copy
            ? t('showingCopy', {
                when: format.dateTime(new Date(copy.at), {
                  day: 'numeric',
                  month: 'short',
                  hour: 'numeric',
                  minute: '2-digit',
                }),
              })
            : t('noCopy')}
        </p>
      </div>
      {sheet && (
        <a href={sheet} target="_blank" rel="noreferrer" className="font-semibold underline">
          {t('openSheet')}
        </a>
      )}
      <Button
        disabled={checking}
        onClick={async () => {
          setChecking(true);
          await probe();
          setChecking(false);
        }}
      >
        {checking ? t('checking') : t('tryAgain')}
      </Button>
    </div>
  );
}
