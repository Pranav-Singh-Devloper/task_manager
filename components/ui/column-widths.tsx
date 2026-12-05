'use client';

import { useTranslations } from 'next-intl';
import {
  useCallback,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';

const MIN = 64;
const STEP = 24;

/**
 * Columns the owner widens or narrows by dragging the edge of a heading (or with the arrow keys on that edge).
 * Until a column is first resized the table sizes itself; from then on every column keeps the width it had, and the
 * widths are remembered for this table on this device. A double-click on any edge, or "Reset column widths", goes back.
 */
export function useColumnWidths(storageKey: string) {
  const t = useTranslations('common');
  // Tables are drawn in the browser once their data is in, so the saved widths can be read straight away.
  const [widths, setWidths] = useState<Record<string, number> | null>(() => {
    try {
      const saved =
        typeof window === 'undefined'
          ? null
          : (JSON.parse(localStorage.getItem(storageKey) ?? 'null') as Record<
              string,
              number
            > | null);
      return saved && typeof saved === 'object' ? saved : null;
    } catch {
      return null;
    }
  });
  const tableRef = useRef<HTMLTableElement | null>(null);
  const drag = useRef<{ key: string; x: number; width: number } | null>(null);

  const save = useCallback(
    (next: Record<string, number> | null) => {
      try {
        if (next) localStorage.setItem(storageKey, JSON.stringify(next));
        else localStorage.removeItem(storageKey);
      } catch {
        // kept for this visit
      }
    },
    [storageKey],
  );

  /** The widths now on screen, for every heading that has a key. */
  const measure = (): Record<string, number> => {
    const out: Record<string, number> = {};
    tableRef.current?.querySelectorAll<HTMLElement>('th[data-col]').forEach((th) => {
      out[th.dataset.col!] = Math.round(th.getBoundingClientRect().width);
    });
    return out;
  };

  const resize = (key: string, width: number, base?: Record<string, number>) => {
    setWidths((cur) => ({
      ...(base ?? cur ?? measure()),
      [key]: Math.max(MIN, Math.round(width)),
    }));
  };

  const reset = () => {
    setWidths(null);
    save(null);
  };

  /**
   * The table's own style: fixed widths once any column was resized, never narrower than its box. `extra` is the
   * width of columns shown only now and then (the Order column while arranging), which have no saved width.
   */
  const tableStyle = (extra = 0): CSSProperties | undefined =>
    widths
      ? {
          tableLayout: 'fixed',
          width: Object.values(widths).reduce((a, b) => a + b, 0) + extra,
          minWidth: '100%',
        }
      : undefined;

  /** Props for a heading: its key for measuring, and its width once set (`fallback` if it has none yet). */
  const col = (key: string, fallback?: number) => {
    const width = widths?.[key] ?? (widths && fallback ? fallback : undefined);
    return { 'data-col': key, style: width ? { width } : undefined };
  };

  // A plain render function, not a component: a component made here would be new on every render and lose the drag.
  const handle = (key: string, label: string) => {
    const width = widths?.[key];
    return (
      <span
        role="separator"
        aria-orientation="vertical"
        aria-label={t('resizeColumn', { column: label })}
        aria-valuenow={width ?? 0}
        aria-valuetext={width ? t('widthNow', { width }) : t('widthAuto')}
        aria-valuemin={MIN}
        tabIndex={0}
        title={t('resizeHint')}
        className="absolute inset-y-0 -right-1.5 z-10 w-3 cursor-col-resize touch-none select-none after:absolute after:inset-y-2 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:rounded-full after:bg-line after:opacity-0 after:transition-opacity hover:after:opacity-100 focus-visible:outline-none focus-visible:after:bg-accent focus-visible:after:opacity-100"
        onPointerDown={(e: PointerEvent<HTMLSpanElement>) => {
          e.preventDefault();
          e.stopPropagation();
          const base = widths ?? measure();
          if (!widths) setWidths(base);
          drag.current = { key, x: e.clientX, width: base[key] ?? MIN };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          resize(d.key, d.width + (e.clientX - d.x));
        }}
        onPointerUp={() => {
          if (!drag.current) return;
          drag.current = null;
          setWidths((cur) => {
            save(cur);
            return cur;
          });
        }}
        onDoubleClick={reset}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e: KeyboardEvent<HTMLSpanElement>) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          e.preventDefault();
          const base = widths ?? measure();
          const next = {
            ...base,
            [key]: Math.max(MIN, (base[key] ?? MIN) + (e.key === 'ArrowRight' ? STEP : -STEP)),
          };
          setWidths(next);
          save(next);
        }}
      />
    );
  };

  return { tableRef, tableStyle, col, handle, reset, resized: widths !== null };
}
