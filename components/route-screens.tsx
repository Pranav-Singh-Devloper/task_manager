'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { DoneScreen } from './meeting/done-screen';
import { DetailScreen } from './meeting/detail-screen';
import { EditMeetingScreen } from './meeting/edit-meeting-screen';
import { NewMeetingScreen } from './meeting/new-meeting-screen';
import { RescheduleScreen } from './meeting/reschedule-screen';
import { TrackerFormScreen } from './trackers/tracker-form';
import { TrackerScreen } from './trackers/tracker-screen';

/**
 * The screens that show one meeting, list or row take its id from the address bar, not from the server.
 * When the server can't be reached, the app keeps one saved page per kind of screen and opens it for any address
 * (public/sw.js); the address bar is then the only place the right id is. Next reads the address bar for
 * usePathname and useSearchParams, while the ids it passes from the server would be those of the saved page.
 */
function useSegments(): string[] {
  return usePathname().split('/').filter(Boolean).map(decodeURIComponent);
}

/** /trackers/[slug] */
export function TrackerRoute() {
  const [, slug = ''] = useSegments();
  return <TrackerScreen key={slug} slug={slug} />;
}

/** /trackers/[slug]/[id] and /trackers/[slug]/new */
export function TrackerRowRoute() {
  const [, slug = '', id = ''] = useSegments();
  return id === 'new' ? (
    <TrackerFormScreen key={`${slug}/new`} slug={slug} />
  ) : (
    <TrackerFormScreen key={`${slug}/${id}`} slug={slug} id={id} />
  );
}

/** /meetings/[id] */
export function MeetingRoute() {
  const [, id = ''] = useSegments();
  return <DetailScreen key={id} id={id} />;
}

/** /meetings/[id]/edit */
export function EditMeetingRoute() {
  const [, id = ''] = useSegments();
  return <EditMeetingScreen key={id} id={id} />;
}

/** /meetings/[id]/done?next=1 */
export function DoneRoute() {
  const [, id = ''] = useSegments();
  const next = useSearchParams().get('next') === '1';
  return <DoneScreen key={id} id={id} scheduleNext={next} />;
}

/** /meetings/[id]/reschedule?return=... */
export function RescheduleRoute() {
  const [, id = ''] = useSegments();
  const returnTo = useSearchParams().get('return') ?? undefined;
  return <RescheduleScreen key={id} id={id} returnTo={returnTo} />;
}

/** /meetings/new?category=...&keep=1&from=... */
export function NewMeetingRoute() {
  const params = useSearchParams();
  return (
    <NewMeetingScreen
      category={params.get('category') ?? undefined}
      keep={params.get('keep') === '1'}
      changing={Boolean(params.get('from'))}
    />
  );
}
