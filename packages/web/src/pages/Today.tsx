import { useEffect } from 'react';
import { api } from '../api/client.js';
import { LoadingSpinner } from '../components/LoadingSpinner.js';
import { OnboardingWizard } from '../components/OnboardingWizard.js';
import { useToast } from '../components/Toast.js';
import { TodayView } from '../components/today/TodayView.js';
import { useToday } from '../components/today/useToday.js';
import { useOnboardingStore } from '../stores/onboarding.js';

export function TodayPage() {
  const { today, seen, error, load } = useToday();
  const { toast } = useToast();
  const setup = useOnboardingStore((s) => s.status);
  const fetchSetup = useOnboardingStore((s) => s.fetchStatus);
  const idle = !!today && !today.needs.length && !today.latest.length && today.vans.every((v) => !v.round);

  useEffect(() => { if (idle) fetchSetup(); }, [idle, fetchSetup]);

  if (!today) return error ? <p className="today-empty">{error}</p> : <LoadingSpinner />;
  if (idle && setup && !setup.completed) return <div className="page"><OnboardingWizard /></div>;

  return (
    <TodayView today={today} seen={seen} onAgain={async (id) => {
      try {
        await api.post(`/orders/${id}/again`);
        toast('Back with the orders to plan', 'success');
      } catch (err) {
        toast(err instanceof Error ? err.message : 'That did not work', 'error');
      }
      await load().catch(() => {});
    }} />
  );
}
