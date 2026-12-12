import { HeroSection } from '@/components/landing/hero'
import { About } from '@/components/landing/about'
import { Pricing } from '@/components/landing/pricing'
import { CTA } from '@/components/landing/cta'
import { Footer } from '@/components/landing/footer'

interface LandingPageProps {
  /** Server-side BILLING_ENABLED flag: pricing is shown only when billing exists. */
  billingEnabled: boolean
}

export function LandingPage({ billingEnabled }: LandingPageProps) {
  return (
    <main>
      <HeroSection />
      <About />
      {billingEnabled && <Pricing />}
      <CTA />
      <Footer billingEnabled={billingEnabled} />
    </main>
  )
}
