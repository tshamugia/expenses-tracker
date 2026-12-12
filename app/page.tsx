import { LandingPage } from '@/components/landing/landing-page';
import { isBillingEnabled } from '@/lib/utils/billing';

// BILLING_ENABLED is read at request time, not baked in at build time.
export const dynamic = 'force-dynamic';

export default function Home() {
  return <LandingPage billingEnabled={isBillingEnabled()} />;
}
