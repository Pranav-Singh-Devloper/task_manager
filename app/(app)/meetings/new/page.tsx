import { Suspense } from 'react';
import { NewMeetingRoute } from '@/components/route-screens';

export default function NewMeetingPage() {
  return (
    <Suspense fallback={null}>
      <NewMeetingRoute />
    </Suspense>
  );
}
