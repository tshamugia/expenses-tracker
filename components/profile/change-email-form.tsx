'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { confirmEmailChange, requestEmailChange } from '@/lib/actions/email-change-actions'

interface ChangeEmailFormProps {
  hasPassword: boolean
}

type Step = 'idle' | 'enter-email' | 'enter-code'

/**
 * Two-step email change: a code goes to the new address, and the email only
 * changes once that code is entered here.
 */
export function ChangeEmailForm({ hasPassword }: ChangeEmailFormProps) {
  const router = useRouter()
  // Refetch the client session so the header shows the new address
  const { update: refreshSession } = useSession()
  const [step, setStep] = useState<Step>('idle')
  const [isLoading, setIsLoading] = useState(false)
  const [newEmail, setNewEmail] = useState('')
  const [currentPassword, setCurrentPassword] = useState('')
  const [code, setCode] = useState('')

  const reset = () => {
    setStep('idle')
    setNewEmail('')
    setCurrentPassword('')
    setCode('')
  }

  const handleRequest = async () => {
    setIsLoading(true)
    try {
      const result = await requestEmailChange(newEmail, hasPassword ? currentPassword : undefined)
      if (result.success) {
        setCurrentPassword('')
        setStep('enter-code')
        toast.success(`We sent a code to ${result.data.email}`)
      } else {
        toast.error(result.error)
      }
    } catch (error) {
      console.error('Email change request error:', error)
      toast.error('Failed to start the email change')
    } finally {
      setIsLoading(false)
    }
  }

  const handleConfirm = async () => {
    setIsLoading(true)
    try {
      const result = await confirmEmailChange(code)
      if (result.success) {
        toast.success('Email updated')
        reset()
        await refreshSession()
        router.refresh()
      } else {
        toast.error(result.error)
      }
    } catch (error) {
      console.error('Email change confirm error:', error)
      toast.error('Failed to change email')
    } finally {
      setIsLoading(false)
    }
  }

  if (step === 'idle') {
    return (
      <Button type="button" variant="outline" size="sm" onClick={() => setStep('enter-email')}>
        Change email
      </Button>
    )
  }

  return (
    // Enter must not submit the surrounding profile form
    <div
      className="space-y-3 rounded-lg border p-3"
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.preventDefault()
      }}
    >
      {step === 'enter-email' ? (
        <>
          <div className="space-y-2">
            <Label htmlFor="new-email">New email</Label>
            <Input
              id="new-email"
              type="email"
              autoComplete="email"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              disabled={isLoading}
            />
          </div>
          {hasPassword && (
            <div className="space-y-2">
              <Label htmlFor="email-change-password">Current password</Label>
              <Input
                id="email-change-password"
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                disabled={isLoading}
              />
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            We&apos;ll send a code to the new address. Your email changes only after you enter it.
          </p>
        </>
      ) : (
        <div className="space-y-2">
          <Label htmlFor="email-change-code">Code sent to {newEmail}</Label>
          <Input
            id="email-change-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            disabled={isLoading}
          />
        </div>
      )}
      <div className="flex gap-2">
        <Button
          type="button"
          size="sm"
          disabled={
            isLoading ||
            (step === 'enter-email'
              ? !newEmail || (hasPassword && !currentPassword)
              : code.length !== 6)
          }
          onClick={step === 'enter-email' ? handleRequest : handleConfirm}
        >
          {isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          {step === 'enter-email' ? 'Send code' : 'Confirm'}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={reset} disabled={isLoading}>
          Cancel
        </Button>
      </div>
    </div>
  )
}
