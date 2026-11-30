import { Router } from 'express';
import type { DataLayer } from '../services/data';
import type { Snapshot } from '../services/store';

/** Everything the UI needs to draw forms and tables: categories, fields, workspaces, settings. */
export function metaOf(snap: Snapshot) {
  const { config } = snap;
  return {
    categories: config.categories,
    fields: config.fields,
    workspaces: config.workspaces,
    settings: config.settings,
    trackers: config.trackers,
    trackerFields: config.trackerFields,
    // Config rows that were skipped, and cells that could not be read, in plain words.
    problems: config.problems,
    attention: [...snap.categories.values(), ...snap.trackers.values()].flatMap((c) => c.attention),
  };
}

export function metaRouter(data: DataLayer): Router {
  const router = Router();

  router.get('/meta', async (_req, res) => {
    const { store } = await data.use();
    res.json(metaOf(await store.snapshot()));
  });

  return router;
}
