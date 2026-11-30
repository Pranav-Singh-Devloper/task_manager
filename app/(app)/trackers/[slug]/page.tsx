import { Suspense } from 'react';
import { TrackerRoute } from '@/components/route-screens';

export default function TrackerPage() {
  // The screen reads its filters from the address bar, which needs a Suspense boundary.
  return (
    <Suspense fallback={null}>
      <TrackerRoute />
    </Suspense>
  );
}
