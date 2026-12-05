'use client';

import * as Dialog from '@radix-ui/react-dialog';
import { useTranslations } from 'next-intl';
import { useState, useSyncExternalStore } from 'react';
import { Button } from '../ui/button';

/** Chrome's install offer, kept for when the owner presses Install (it can only be shown after a click). */
interface InstallOffer extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let offer: InstallOffer | null = null;
let installed = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    offer = e as InstallOffer;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    offer = null;
    notify();
  });
}

type State = 'app' | 'offer' | 'safari' | 'other';

function current(): State {
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (standalone || installed) return 'app';
  if (offer) return 'offer';
  const ua = navigator.userAgent;
  return /safari/i.test(ua) && !/chrome|chromium|crios|edg|fxios|android/i.test(ua)
    ? 'safari'
    : 'other';
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/**
 * "Install on this computer": puts the app on the Mac as its own app, with its icon in the Dock and Launchpad
 * (requested by the owner, 2026-12-05). Chrome and Edge install it with one click; Safari has no button for sites to
 * use, so it shows the two steps (File, Add to Dock). Hidden once the app is opened as an installed app.
 */
export function InstallApp({ className }: { className?: string }) {
  const t = useTranslations('install');
  const state = useSyncExternalStore(subscribe, current, () => 'app' as State);
  const [help, setHelp] = useState(false);
  if (state === 'app') return null;

  return (
    <>
      <Button
        className={className}
        onClick={async () => {
          if (state === 'offer' && offer) {
            await offer.prompt();
            const choice = await offer.userChoice.catch(() => null);
            if (choice?.outcome === 'accepted') installed = true;
            offer = null;
            notify();
          } else setHelp(true);
        }}
      >
        {t('button')}
      </Button>
      <Dialog.Root open={help} onOpenChange={setHelp}>
        <Dialog.Portal>
          <Dialog.Overlay className="fade-in fixed inset-0 z-40 bg-[#2a1f16]/45 backdrop-blur-sm" />
          <Dialog.Content className="pop-in fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-2xl border-ui border-soft bg-surface p-6 shadow-lg">
            <Dialog.Title className="mb-3 font-display text-2xl font-semibold">
              {t('title')}
            </Dialog.Title>
            <Dialog.Description asChild>
              <div className="flex flex-col gap-3 text-base">
                <ol className="list-decimal space-y-2 pl-6">
                  {(state === 'safari'
                    ? ['safari1', 'safari2', 'safari3']
                    : ['chrome1', 'chrome2', 'chrome3']
                  ).map((k) => (
                    <li key={k}>{t(k as 'safari1')}</li>
                  ))}
                </ol>
                <p>{t('desktop')}</p>
              </div>
            </Dialog.Description>
            <div className="mt-6 flex justify-end">
              <Dialog.Close asChild>
                <Button variant="primary">{t('done')}</Button>
              </Dialog.Close>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
