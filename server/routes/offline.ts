import { Router } from 'express';
import type { DataLayer } from '../services/data';
import { listContext, listRows } from '../services/listing';
import { metaOf } from './meta';

/**
 * A copy of everything the screens read, for the device to keep. When the server cannot be reached, the app answers
 * its own requests from this copy, with the same code the server uses (shared/listing.ts, shared/trackerKpis.ts).
 * Deleted rows are left out: the Trash needs the server.
 */
export function offlineRouter(data: DataLayer): Router {
  const router = Router();

  router.get('/offline/snapshot', async (_req, res) => {
    const { store, trackers } = await data.use();
    const snap = await store.snapshot();
    const ctx = listContext(store, snap);
    const meetings = listRows(snap)
      .filter((r) => !r.deleted)
      .map((r) => ctx.build(r));
    const lists = await Promise.all(snap.config.trackers.map((t) => trackers.list(t.slug)));
    res.set('Cache-Control', 'no-store');
    res.json({
      at: store.now().toISOString(),
      spreadsheetId: store.spreadsheetId,
      meta: metaOf(snap),
      meetings,
      trackers: lists,
    });
  });

  return router;
}
