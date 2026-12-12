import { render, screen, within } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import en from '@/messages/en.json'
import ka from '@/messages/ka.json'
import { LandingPage } from './landing-page'

// framer-motion's whileInView needs IntersectionObserver, which jsdom lacks.
beforeAll(() => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return []
      }
    }
  )
})

function renderLanding({ billingEnabled = false, locale = 'en' } = {}) {
  return render(
    <NextIntlClientProvider locale={locale} messages={locale === 'ka' ? ka : en}>
      <LandingPage billingEnabled={billingEnabled} />
    </NextIntlClientProvider>
  )
}

function hrefs(container: HTMLElement) {
  return Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href'))
}

describe('LandingPage', () => {
  it('renders no testimonials', () => {
    const { container } = renderLanding()

    expect(screen.queryByText(/loved by users/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/sarah chen/i)).not.toBeInTheDocument()
    expect(container.textContent).not.toMatch(/what our users are saying/i)
  })

  it('links every sign-up CTA to the real sign-up route (no /register, no # placeholders)', () => {
    const { container } = renderLanding()
    const links = hrefs(container)

    for (const name of ['Register', 'Start Tracking Now', 'Get Started Free', 'Create account']) {
      expect(screen.getByRole('link', { name: new RegExp(name, 'i') })).toHaveAttribute(
        'href',
        '/login?mode=signup'
      )
    }
    expect(screen.getByRole('link', { name: 'Login' })).toHaveAttribute('href', '/login')
    expect(links).not.toContain('/register')
    expect(links).not.toContain('#')
    expect(links).not.toContain('#how-it-works')
  })

  it('points #features anchors at a real section id', () => {
    const { container } = renderLanding()

    expect(container.querySelector('section#features')).not.toBeNull()
    const featureLinks = hrefs(container).filter((h) => h?.endsWith('#features'))
    expect(featureLinks.length).toBeGreaterThan(0)
  })

  it('hides pricing and its links while billing is off', () => {
    const { container } = renderLanding({ billingEnabled: false })

    expect(container.querySelector('#pricing')).toBeNull()
    expect(screen.queryByText('Simple, Transparent Pricing')).not.toBeInTheDocument()
    expect(hrefs(container).some((h) => h?.includes('#pricing'))).toBe(false)
  })

  it('shows pricing with sign-up buttons when billing is on', () => {
    const { container } = renderLanding({ billingEnabled: true })

    const pricing = container.querySelector('section#pricing') as HTMLElement
    expect(pricing).not.toBeNull()
    const planLinks = within(pricing).getAllByRole('link', { name: 'Get Started' })
    expect(planLinks).toHaveLength(3)
    for (const link of planLinks) expect(link).toHaveAttribute('href', '/login?mode=signup')
    expect(hrefs(container)).toContain('/#pricing')
  })

  it('renders in Georgian', () => {
    renderLanding({ locale: 'ka' })

    expect(screen.getByRole('link', { name: 'რეგისტრაცია' })).toHaveAttribute(
      'href',
      '/login?mode=signup'
    )
    expect(screen.getByText('რატომ ExTracker?')).toBeInTheDocument()
  })
})
