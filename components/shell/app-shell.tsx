'use client';

import * as Dialog from '@radix-ui/react-dialog';
import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { useMeta } from '@/lib/queries';
import { usePreferences } from '../preferences';
import { CloseIcon, MenuIcon } from '../icons';
import { Sparkles } from '../motion';
import { Button, buttonClasses } from '../ui/button';
import { NAV_ITEMS, isActive, isFormPage } from './nav-items';
import { Brand, SidebarContent } from './sidebar-content';
import { OfflineBanner } from './offline-banner';
import { PendingChanges } from './pending-changes';
import { SignInBanner } from './sign-in-banner';
import { SignOutButton } from './sign-out-button';
import { TopBarControls } from './top-bar-controls';
import { UserNameContext } from './user-name';

/**
 * Left sidebar from 768 px up, a slide-in drawer opened by a labelled "Menu" button below that.
 * No dropdowns and no overflow menus: every action is a visible, labelled button.
 */
export function AppShell({ userName, children }: { userName: string; children: ReactNode }) {
  const t = useTranslations('nav');
  const tr = useTranslations('trackers');
  const pathname = usePathname();
  const meta = useMeta();
  // On a tracker's pages the floating button adds to that tracker; everywhere else it adds a meeting.
  const trackerSlug = /^\/trackers\/([^/]+)/.exec(pathname)?.[1];
  const tracker = meta.data?.trackers.find((x) => x.slug === trackerSlug);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const current = NAV_ITEMS.find((i) => isActive(pathname, i.href));
  const { setLayout } = usePreferences();
  // Lists and the meetings table use the whole width of the screen; other pages keep a comfortable line length.
  const wide = pathname === '/meetings' || /^\/trackers\/[^/]+$/.test(pathname);

  // Close the drawer after choosing a page.
  const [lastPath, setLastPath] = useState(pathname);
  if (pathname !== lastPath) {
    setLastPath(pathname);
    setDrawerOpen(false);
  }

  return (
    <UserNameContext.Provider value={userName}>
      {/* On a computer the menu can be put away for room ([data-menu=closed] on <html>); the Menu button then opens it
          over the page, as on a phone. Class names are written out whole so Tailwind finds them. */}
      <Sparkles className={`min-h-screen md:pl-[272px] [[data-menu=closed]_&]:md:pl-0`}>
        <aside
          className={`glass fixed inset-y-0 left-0 hidden w-[272px] overflow-y-auto border-r-ui border-soft p-4 md:flex md:flex-col md:gap-6 [[data-menu=closed]_&]:md:hidden`}
        >
          <div className="flex items-center justify-between gap-2">
            <Brand />
            <Button
              aria-label={t('hideMenu')}
              title={t('hideMenu')}
              className="shrink-0 !px-2"
              onClick={() => setLayout('menu', 'closed')}
            >
              <span aria-hidden="true">{'«'}</span>
            </Button>
          </div>
          <SidebarContent />
        </aside>

        <header className="glass z-30 border-b-ui border-soft md:sticky md:top-0">
          {/* Phone: Menu, the name and Sign out on one row, the text size and contrast buttons below. The page's own
              heading says where you are, so the page name is shown here from tablet width up only. */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 md:gap-x-4 md:px-8">
            <Dialog.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
              <Dialog.Trigger asChild>
                <Button className={`md:hidden [[data-menu=closed]_&]:md:inline-flex`}>
                  <MenuIcon />
                  {t('menu')}
                </Button>
              </Dialog.Trigger>
              <Dialog.Portal>
                <Dialog.Overlay
                  className={`fade-in fixed inset-0 z-40 bg-[#2a1f16]/45 backdrop-blur-sm md:hidden [[data-menu=closed]_&]:md:block`}
                />
                <Dialog.Content
                  aria-describedby={undefined}
                  className={`drawer-in fixed inset-y-0 left-0 z-50 flex w-[min(320px,85vw)] flex-col gap-6 overflow-y-auto rounded-r-3xl bg-surface p-4 shadow-lg md:hidden [[data-menu=closed]_&]:md:flex`}
                >
                  <Dialog.Title className="sr-only">{t('label')}</Dialog.Title>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <Brand />
                    <Dialog.Close asChild>
                      <Button>
                        <CloseIcon />
                        {t('closeMenu')}
                      </Button>
                    </Dialog.Close>
                  </div>
                  <SidebarContent />
                  {/* On a computer, the menu can go back to staying open at the side. */}
                  <Button
                    className="mt-auto hidden md:inline-flex"
                    onClick={() => {
                      setLayout('menu', 'open');
                      setDrawerOpen(false);
                    }}
                  >
                    {t('keepMenuOpen')}
                  </Button>
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>

            <p className="hidden font-display text-xl font-semibold md:mr-auto md:block">
              {current ? t(current.key) : null}
            </p>

            <div className="order-last w-full md:order-none md:w-auto">
              <TopBarControls />
            </div>
            <div className="flex min-w-0 flex-1 items-center justify-end gap-3 md:flex-none md:gap-4">
              <p className="min-w-0 truncate font-semibold" title={userName}>
                {userName}
              </p>
              <SignOutButton />
            </div>
          </div>
        </header>

        <main
          id="main"
          tabIndex={-1}
          className={clsx(
            'mx-auto px-4 pb-28 pt-4 md:px-8 md:pb-8 md:pt-4',
            wide ? 'max-w-none' : 'max-w-[1200px]',
          )}
        >
          <OfflineBanner />
          <PendingChanges />
          <SignInBanner />
          {children}
        </main>

        {!isFormPage(pathname) && (
          <Link
            href={tracker ? `/trackers/${tracker.slug}/new` : '/meetings/new'}
            className={buttonClasses(
              'primary',
              'lg',
              'fixed bottom-4 right-4 z-30 !rounded-full !shadow-lg md:hidden',
            )}
          >
            {tracker ? tr('addPlus', { item: tracker.item_name }) : t('newMeeting')}
          </Link>
        )}
      </Sparkles>
    </UserNameContext.Provider>
  );
}
