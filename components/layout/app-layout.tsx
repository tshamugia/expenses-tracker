'use client'

import { useState } from 'react'
import Sidebar from './sidebar'
import Header from './header'
import { PasswordCheck } from '@/components/auth/password-check'
import { QuickAddLauncher } from '@/components/transactions/quick-add-launcher'
import { DefaultCurrencyProvider } from '@/components/providers/default-currency-provider'
import type { Currency } from '@/lib/utils/currency-conversion'

interface AppLayoutProps {
  children: React.ReactNode
  defaultCurrency: Currency
}

export function AppLayout({ children, defaultCurrency }: AppLayoutProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false)

  return (
    <DefaultCurrencyProvider currency={defaultCurrency}>
      {/* Check if user needs to set password */}
      <PasswordCheck />

      <div className="flex h-screen overflow-hidden bg-background">
        {/* Sidebar - Desktop */}
        <Sidebar
          isOpen={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
        />

        {/* Main Content Area */}
        <div className="flex flex-1 flex-col overflow-hidden">
          {/* Header */}
          <Header onMenuClick={() => setSidebarOpen(true)} />

          {/* Page Content */}
          <main className="flex-1 overflow-y-auto overflow-x-hidden">
            <div className="container mx-auto px-4 py-8 md:px-6 lg:px-8">
              {children}
            </div>
          </main>

          {/* Mobile quick-add FAB (Phase 1) */}
          <QuickAddLauncher variant="fab" />
        </div>
      </div>
    </DefaultCurrencyProvider>
  )
}
