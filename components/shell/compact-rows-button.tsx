'use client';

import { useTranslations } from 'next-intl';
import { usePreferences } from '../preferences';
import { Button } from '../ui/button';

/** Less space around each row of a table, for more rows on the screen. Remembered on this device. */
export function CompactRowsButton() {
  const t = useTranslations('topbar');
  const { layout, setLayout } = usePreferences();
  const compact = layout.rows === 'compact';
  return (
    <Button aria-pressed={compact} onClick={() => setLayout('rows', compact ? 'roomy' : 'compact')}>
      {t('compactRows')}
      <span aria-hidden="true">{compact ? ` ${t('on')}` : ` ${t('off')}`}</span>
    </Button>
  );
}
