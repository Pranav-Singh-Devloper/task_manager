import type { OfflineCopy } from './local';

/**
 * Asks the service worker to save one page of each kind of screen, so screens he hasn't opened lately still open when
 * the server can't be reached. The worker skips any kind it saved in the last few hours.
 */
export function warmPages(copy: OfflineCopy): void {
  if (typeof navigator === 'undefined' || !navigator.serviceWorker?.controller) return;
  const paths = ['/', '/meetings', '/meetings/new', '/settings'];
  const meeting = copy.meetings[0];
  if (meeting) {
    const id = encodeURIComponent(meeting.id);
    paths.push(
      `/meetings/${id}`,
      `/meetings/${id}/edit`,
      `/meetings/${id}/done`,
      `/meetings/${id}/reschedule`,
    );
  }
  const list = copy.trackers.find((t) => t.rows.length > 0) ?? copy.trackers[0];
  if (list) {
    const slug = encodeURIComponent(list.tracker.slug);
    paths.push(`/trackers/${slug}`, `/trackers/${slug}/new`);
    const row = list.rows[0];
    if (row) paths.push(`/trackers/${slug}/${encodeURIComponent(row.id)}`);
  }
  navigator.serviceWorker.controller.postMessage({ type: 'warm', paths });
}
