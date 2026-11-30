import { Suspense } from 'react';
import { DoneRoute } from '@/components/route-screens';

export default function DonePage() {
  return (
    <Suspense fallback={null}>
      <DoneRoute />
    </Suspense>
  );
}
