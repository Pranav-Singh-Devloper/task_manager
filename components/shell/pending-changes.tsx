'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState, useSyncExternalStore } from 'react';
import {
  connection,
  dataTrouble,
  subscribeConnection,
  subscribeTrouble,
  type Connection,
} from '@/lib/offline/connection';
import { currentCopy, refreshCopy } from '@/lib/offline/copy';
import {
  currentOutbox,
  dropChange,
  flushOutbox,
  keepMine,
  subscribeOutbox,
  type Waiting,
} from '@/lib/offline/outbox';
import type { FieldValue } from '@/shared/types';
import { Button } from '../ui/button';

const none: Waiting[] = [];
const serverConnection = (): Connection => 'online';

const shown = (v: FieldValue | undefined) =>
  v === null || v === undefined || v === '' ? '—' : Array.isArray(v) ? v.join(', ') : String(v);

/**
 * Changes made while the server couldn't be reached: how many are waiting, and the ones the server did not take,
 * each with a plain choice. Nothing is sent over a change made elsewhere without asking.
 */
export function PendingChanges() {
  const t = useTranslations('offline');
  const client = useQueryClient();
  const items = useSyncExternalStore(subscribeOutbox, currentOutbox, () => none);
  const state = useSyncExternalStore(subscribeConnection, connection, serverConnection);
  const trouble = useSyncExternalStore(subscribeTrouble, dataTrouble, () => null);
  // Sending only while the server can be reached and Google takes changes; otherwise they wait.
  const sending = state === 'online' && !trouble;
  const [busy, setBusy] = useState(false);

  const waiting = items.filter((i) => i.state === 'waiting');
  const stuck = items.filter((i) => i.state !== 'waiting');
  if (items.length === 0) return null;

  async function settle(work: () => Promise<unknown>) {
    setBusy(true);
    try {
      await work();
      await flushOutbox();
      await refreshCopy();
      await client.invalidateQueries();
    } finally {
      setBusy(false);
    }
  }

  const labelOf = (item: Waiting, key: string) => {
    const copy = currentCopy();
    const c = item.change as { slug?: string; id?: string };
    const fields = item.change.kind.startsWith('meeting.')
      ? copy?.meta.fields
      : copy?.meta.trackerFields.filter((f) => f.category_slug === c.slug);
    return fields?.find((f) => f.key === key)?.label ?? key;
  };

  const what = (item: Waiting) => {
    const c = item.change;
    switch (c.kind) {
      case 'meeting.status':
        return t('didStatus', { status: c.status });
      case 'meeting.reschedule':
        return t('didMove', { date: c.date });
      default:
        return t(`did.${c.kind.replace('.', '_')}`);
    }
  };

  return (
    <div className="mb-6 space-y-3">
      {waiting.length > 0 && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-3 rounded-xl border-ui border-line bg-surface p-4"
        >
          <p className="min-w-0 flex-1 font-semibold">
            {sending
              ? t('sending', { count: waiting.length })
              : t('waiting', { count: waiting.length })}
          </p>
          {sending && (
            <Button disabled={busy} onClick={() => void settle(async () => undefined)}>
              {t('sendNow')}
            </Button>
          )}
        </div>
      )}

      {stuck.map((item) => {
        const values =
          item.change.kind === 'meeting.edit' || item.change.kind === 'row.edit'
            ? (item.change.values as Record<string, FieldValue>)
            : null;
        return (
          <section
            key={item.key}
            aria-label={t('stuckLabel')}
            className="rounded-xl border-ui border-danger bg-surface p-4"
          >
            <p className="font-semibold">
              {[item.where, item.name].filter(Boolean).join(' · ')}
              {' — '}
              {what(item)}
            </p>
            <p className="mt-1">
              {item.state === 'conflict' ? t('conflict') : (item.problem ?? t('failed'))}
            </p>
            {item.state === 'conflict' && values && item.theirs && (
              <dl className="mt-3 grid gap-1 text-sm">
                {Object.keys(values).map((key) => (
                  <div key={key} className="flex flex-wrap gap-x-3">
                    <dt className="font-semibold">{labelOf(item, key)}</dt>
                    <dd>
                      {t('yours', { value: shown(values[key]) })}
                      {' · '}
                      {t('theirs', { value: shown(item.theirs?.[key]) })}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              {item.state === 'conflict' ? (
                <>
                  <Button
                    variant="primary"
                    disabled={busy}
                    onClick={() => void settle(() => keepMine(item.key))}
                  >
                    {t('keepMine')}
                  </Button>
                  <Button disabled={busy} onClick={() => void settle(() => dropChange(item.key))}>
                    {t('keepTheirs')}
                  </Button>
                </>
              ) : (
                <Button disabled={busy} onClick={() => void settle(() => dropChange(item.key))}>
                  {t('drop')}
                </Button>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
