'use client'

import { signIn } from 'next-auth/react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Chrome, Mail, Lock } from 'lucide-react'
import { motion } from 'framer-motion'
import { useState, useEffect } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { toast } from 'sonner'
import { useTranslations } from 'next-intl'
import { signUpWithCredentials, signInWithCredentials } from '@/lib/actions/auth-actions'
import { validatePassword } from '@/lib/utils/password-validation'
import { safeInternalPath } from '@/lib/utils/safe-redirect'

export function LoginForm() {
  const router = useRouter()
  const t = useTranslations('LoginForm')
  const tm = useTranslations('ActionMessages')
  const searchParams = useSearchParams()
  const [loadingProvider, setLoadingProvider] = useState<'credentials' | 'google' | null>(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [name, setName] = useState('')
  const [isSignUp, setIsSignUp] = useState(false)
  // Where to go after sign-in (e.g. back to an OAuth consent screen); same-origin paths only.
  const callbackUrl = safeInternalPath(searchParams.get('callbackUrl'))

  // Check URL parameter to determine if we should show sign-up form
  useEffect(() => {
    const mode = searchParams.get('mode')
    if (mode === 'signup') {
      setIsSignUp(true)
    }
  }, [searchParams])

  const isGoogleLoading = loadingProvider === 'google'
  const isCredentialsLoading = loadingProvider === 'credentials'
  const isLoading = loadingProvider !== null

  const handleGoogleSignIn = async () => {
    setLoadingProvider('google')
    try {
      await signIn('google', { callbackUrl })
    } catch (error) {
      console.error('Sign in error:', error)
      toast.error(t('googleFailed'))
    } finally {
      setLoadingProvider(null)
    }
  }

  const handleEmailSignIn = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoadingProvider('credentials')

    try {
      if (isSignUp) {
        // Validate confirm password
        if (password !== confirmPassword) {
          toast.error(t('passwordsMismatch'))
          setLoadingProvider(null)
          return
        }

        // Validate password strength client-side (server re-validates)
        const validation = validatePassword(password)
        if (!validation.isValid) {
          toast.error(tm(validation.code!, validation.values))
          setLoadingProvider(null)
          return
        }

        // Sign up flow - account is created unverified, then user verifies via code
        const result = await signUpWithCredentials(email, password, name)

        if (result.success) {
          toast.success(t('accountCreated'), {
            description: t('accountCreatedDescription'),
          })
          router.push(`/verify-email?email=${encodeURIComponent(email)}`)
        } else {
          toast.error(result.error)
        }
      } else {
        // Sign in flow - server action blocks unverified accounts
        const result = await signInWithCredentials(email, password)

        if (result.success) {
          toast.success(t('signedIn'))
          router.push(callbackUrl)
        } else if (result.code === 'EMAIL_NOT_VERIFIED') {
          toast.error(result.error, {
            description: t('notVerifiedDescription'),
          })
          router.push(`/verify-email?email=${encodeURIComponent(email)}`)
        } else {
          toast.error(result.error)
        }
      }
    } catch (error) {
      console.error('Authentication error:', error)
      toast.error(t('genericError'))
    } finally {
      setLoadingProvider(null)
    }
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5 }}
      className="w-full max-w-md"
    >
      <Card className="border-2 shadow-2xl">
        <CardHeader className="space-y-3 text-center">
          <motion.div
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            transition={{ delay: 0.2, type: 'spring', stiffness: 200 }}
            className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br from-blue-500 to-purple-600 text-white shadow-lg"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              fill="none"
              viewBox="0 0 24 24"
              strokeWidth={2}
              stroke="currentColor"
              className="h-8 w-8"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M2.25 8.25h19.5M2.25 9h19.5m-16.5 5.25h6m-6 2.25h3m-3.75 3h15a2.25 2.25 0 002.25-2.25V6.75A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25v10.5A2.25 2.25 0 004.5 19.5z"
              />
            </svg>
          </motion.div>
          <CardTitle className="text-3xl font-bold bg-gradient-to-r from-blue-600 to-purple-600 bg-clip-text text-transparent">
            {isSignUp ? t('signUpTitle') : t('signInTitle')}
          </CardTitle>
          <CardDescription className="text-base">
            {isSignUp ? t('signUpDescription') : t('signInDescription')}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {/* Email/Password Form */}
          <form onSubmit={handleEmailSignIn} className="space-y-4">
            {isSignUp && (
              <div className="space-y-2">
                <Label htmlFor="name" className="text-sm font-medium">
                  {t('name')}
                </Label>
                <div className="relative">
                  <svg
                    className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground"
                    fill="none"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                  </svg>
                  <Input
                    id="name"
                    type="text"
                    placeholder={t('namePlaceholder')}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="pl-10 h-11"
                  />
                </div>
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="email" className="text-sm font-medium">
                {t('email')}
              </Label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  id="email"
                  type="email"
                  placeholder={t('emailPlaceholder')}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="pl-10 h-11"
                  required
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="password" className="text-sm font-medium">
                  {t('password')}
                </Label>
                {!isSignUp && (
                  <a
                    href="/forgot-password"
                    className="text-xs text-muted-foreground hover:text-primary transition-colors"
                  >
                    {t('forgotPassword')}
                  </a>
                )}
              </div>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  id="password"
                  type="password"
                  placeholder={t('passwordPlaceholder')}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="pl-10 h-11"
                  required
                />
              </div>
            </div>

            {/* Confirm Password Field - Only show in sign-up mode */}
            {isSignUp && (
              <div className="space-y-2">
                <Label htmlFor="confirmPassword" className="text-sm font-medium">
                  {t('confirmPassword')}
                </Label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    id="confirmPassword"
                    type="password"
                    placeholder={t('confirmPasswordPlaceholder')}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="pl-10 h-11"
                    required
                  />
                </div>
                {/* Password Match Indicator */}
                {confirmPassword && (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    className={`text-sm flex items-center gap-1 ${
                      password === confirmPassword ? 'text-green-600' : 'text-red-600'
                    }`}
                  >
                    {password === confirmPassword ? (
                      <>
                        <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 20 20">
                          <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                        </svg>
                        {t('passwordsMatch')}
                      </>
                    ) : (
                      <>
                        <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 20 20">
                          <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clipRule="evenodd" />
                        </svg>
                        {t('passwordsMismatch')}
                      </>
                    )}
                  </motion.div>
                )}
              </div>
            )}

            <Button
              type="submit"
              disabled={isLoading || (isSignUp && password !== confirmPassword)}
              className="w-full h-11 text-base font-semibold bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-700 hover:to-purple-700 text-white shadow-lg hover:shadow-xl transition-all duration-300"
            >
              {isCredentialsLoading ? (
                <motion.div
                  animate={{ rotate: 360 }}
                  transition={{ duration: 1, repeat: Infinity, ease: 'linear' }}
                  className="mr-2 h-5 w-5 border-2 border-white border-t-transparent rounded-full"
                />
              ) : (
                isSignUp ? t('signUpSubmit') : t('signInSubmit')
              )}
            </Button>
          </form>

          {/* Divider */}
          <div className="relative">
            <div className="absolute inset-0 flex items-center">
              <span className="w-full border-t" />
            </div>
            <div className="relative flex justify-center text-xs uppercase">
              <span className="bg-background px-2 text-muted-foreground">
                {t('orContinueWith')}
              </span>
            </div>
          </div>

          {/* Google Sign In */}
          <Button
            onClick={handleGoogleSignIn}
            disabled={isLoading}
            type="button"
            className="w-full h-11 text-base font-semibold shadow-lg hover:shadow-xl transition-all duration-300 bg-white hover:bg-gray-50 text-gray-700 border-2 border-gray-200 hover:border-gray-300"
            variant="outline"
          >
            {isGoogleLoading ? (
              <motion.div
                animate={{ rotate: 360 }}
                transition={{ duration: 1, repeat: Infinity, ease: 'linear' }}
                className="mr-2 h-5 w-5 border-2 border-gray-400 border-t-transparent rounded-full"
              />
            ) : (
              <Chrome className="mr-2 h-5 w-5 text-blue-500" />
            )}
            {isGoogleLoading ? t('signingIn') : t('continueWithGoogle')}
          </Button>

          {/* Sign Up/Sign In Toggle */}
          <div className="text-center text-sm text-muted-foreground">
            {isSignUp ? (
              <>
                {t('haveAccount')}{' '}
                <button
                  type="button"
                  onClick={() => setIsSignUp(false)}
                  className="font-medium text-primary hover:underline"
                >
                  {t('switchToSignIn')}
                </button>
              </>
            ) : (
              <>
                {t('noAccount')}{' '}
                <button
                  type="button"
                  onClick={() => setIsSignUp(true)}
                  className="font-medium text-primary hover:underline"
                >
                  {t('switchToSignUp')}
                </button>
              </>
            )}
          </div>

          {/* Terms and Privacy */}
          <div className="pt-2 text-center text-xs text-muted-foreground">
            {t.rich('terms', {
              terms: (chunks) => (
                <a href="#" className="underline underline-offset-4 hover:text-primary">
                  {chunks}
                </a>
              ),
              privacy: (chunks) => (
                <a href="#" className="underline underline-offset-4 hover:text-primary">
                  {chunks}
                </a>
              ),
            })}
          </div>
        </CardContent>
      </Card>

      {/* Security Badge */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.5 }}
        className="mt-6 text-center text-sm text-muted-foreground"
      >
        <p className="flex items-center justify-center gap-2">
          <svg
            className="h-4 w-4 text-green-500"
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          {t('secure')}
        </p>
      </motion.div>
    </motion.div>
  )
}
