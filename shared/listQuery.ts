import { z } from 'zod';
import { parseDateLoose } from './dates';
import { FILTER_OPS } from './filters';

/** The meeting list's address options (GET /api/meetings), read the same way by the server and by the device copy. */
const filterSpec = z.object({
  field: z.string().min(1).max(100),
  op: z.enum(FILTER_OPS),
  value: z.string().max(500).optional(),
  value2: z.string().max(500).optional(),
});
const flag = z.enum(['1', 'true']).optional();
const dateParam = z
  .string()
  .optional()
  .transform((v, ctx) => {
    if (!v) return undefined;
    const d = parseDateLoose(v);
    if (!d) ctx.addIssue({ code: 'custom', message: 'bad date' });
    return d ?? undefined;
  });
export const listQuery = z.object({
  scope: z.enum(['upcoming', 'past', 'all']).default('all'),
  category: z.string().max(100).optional(),
  workspace: z.string().max(100).optional(),
  status: z.string().max(40).optional(),
  q: z.string().max(200).optional(),
  from: dateParam,
  to: dateParam,
  sort: z.string().max(100).optional(),
  dir: z.enum(['asc', 'desc']).optional(),
  filters: z
    .string()
    .max(10_000)
    .optional()
    .transform((v, ctx) => {
      if (!v) return [];
      try {
        const parsed = z.array(filterSpec).max(20).safeParse(JSON.parse(v));
        if (parsed.success) return parsed.data;
      } catch {
        // fall through
      }
      ctx.addIssue({ code: 'custom', message: 'bad filters' });
      return [];
    }),
  awaiting: flag,
  incomplete: flag,
  limit: z.coerce.number().int().min(1).max(1000).default(50),
  cursor: z.coerce.number().int().min(0).default(0),
});
