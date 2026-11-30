import { Suspense } from 'react';
import { RescheduleRoute } from '@/components/route-screens';

export default function ReschedulePage() {
  return (
    <Suspense fallback={null}>
      <RescheduleRoute />
    </Suspense>
  );
}
