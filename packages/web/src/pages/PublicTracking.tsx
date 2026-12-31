import { useParams } from 'react-router-dom';
import { TrackingPage } from './TrackingPage.js';

/** Inside the app. Customers get the same page from the small track.html, see src/track-main.tsx. */
export function PublicTrackingPage() {
  const { orderId = '' } = useParams<{ orderId: string }>();
  return <TrackingPage orderId={orderId} />;
}
