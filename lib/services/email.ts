import { Resend } from 'resend'
import { getServerTranslator, resolveLocale } from '@/i18n/server-translator'
import type { Locale } from '@/i18n/config'

// Lazy-loaded Resend client - only initialized when accessed (not during build)
let resendInstance: Resend | null = null

function getResendClient(): Resend {
  if (!resendInstance) {
    const apiKey = process.env.RESEND_API_KEY

    if (!apiKey) {
      // Return a dummy client for development mode without API key
      // Functions will handle the missing key gracefully with console logs
      resendInstance = new Resend('re_dummy_key_for_development')
    } else {
      resendInstance = new Resend(apiKey)
    }
  }

  return resendInstance
}

/**
 * Sender used when EMAIL_FROM is not set. Resend's shared test address only
 * delivers to the Resend account owner, so production must set EMAIL_FROM to
 * an address on a domain verified in Resend.
 */
export const DEFAULT_EMAIL_FROM = 'ExtraTracker <onboarding@resend.dev>'

/**
 * Sender ("from") for every outgoing email: EMAIL_FROM, or the default above
 * when the variable is unset or blank. Read per call so a changed env applies
 * without a module reload.
 */
export function getEmailFrom(): string {
  return process.env.EMAIL_FROM?.trim() || DEFAULT_EMAIL_FROM
}

// Export for backward compatibility (lazy initialization)
const resend = new Proxy({} as Resend, {
  get(_target, prop) {
    return getResendClient()[prop as keyof Resend]
  }
})

export interface SendPasswordResetEmailParams {
  email: string
  code: string
  userName?: string
}

export interface SendVerificationEmailParams {
  email: string
  code: string
  userName?: string
  /** 'signup' (default) activates a new account; 'email-change' confirms a new address. */
  purpose?: 'signup' | 'email-change'
}

export interface SendPaymentReminderEmailParams {
  email: string
  userName?: string
  expenseTitle: string
  amount: number
  currency: string
  dueDate: Date
  daysUntilDue: number
}

/**
 * Send password reset email with 6-digit code
 */
export async function sendPasswordResetEmail({
  email,
  code,
  userName,
}: SendPasswordResetEmailParams): Promise<{ success: boolean; error?: string }> {
  try {
    // If no API key configured, log to console (development fallback)
    if (!process.env.RESEND_API_KEY) {
      console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
      console.log('📧 PASSWORD RESET EMAIL (Development Mode)')
      console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
      console.log(`To: ${email}`)
      console.log(`Name: ${userName || 'User'}`)
      console.log(`Reset Code: ${code}`)
      console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')

      return { success: true }
    }

    const { error } = await resend.emails.send({
      from: getEmailFrom(),
      to: [email],
      subject: 'Reset Your Password - ExtraTracker',
      html: `
        <!DOCTYPE html>
        <html>
          <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>Reset Your Password</title>
          </head>
          <body style="margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; background-color: #f3f4f6;">
            <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #f3f4f6; padding: 40px 20px;">
              <tr>
                <td align="center">
                  <table width="600" cellpadding="0" cellspacing="0" style="background-color: #ffffff; border-radius: 8px; box-shadow: 0 2px 4px rgba(0, 0, 0, 0.1);">
                    <!-- Header -->
                    <tr>
                      <td style="padding: 40px 40px 20px; text-align: center; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); border-radius: 8px 8px 0 0;">
                        <h1 style="margin: 0; color: #ffffff; font-size: 28px; font-weight: 700;">Reset Your Password</h1>
                      </td>
                    </tr>

                    <!-- Content -->
                    <tr>
                      <td style="padding: 40px;">
                        <p style="margin: 0 0 20px; color: #374151; font-size: 16px; line-height: 24px;">
                          Hi ${userName || 'there'},
                        </p>
                        <p style="margin: 0 0 20px; color: #374151; font-size: 16px; line-height: 24px;">
                          We received a request to reset your password for your ExtraTracker account. Use the code below to reset your password:
                        </p>

                        <!-- Reset Code -->
                        <table width="100%" cellpadding="0" cellspacing="0" style="margin: 30px 0;">
                          <tr>
                            <td align="center" style="background-color: #f9fafb; border: 2px dashed #d1d5db; border-radius: 8px; padding: 30px;">
                              <div style="font-size: 36px; font-weight: 700; letter-spacing: 8px; color: #667eea; font-family: 'Courier New', monospace;">
                                ${code}
                              </div>
                            </td>
                          </tr>
                        </table>

                        <p style="margin: 0 0 20px; color: #374151; font-size: 16px; line-height: 24px;">
                          This code will expire in <strong>15 minutes</strong>.
                        </p>

                        <p style="margin: 0 0 20px; color: #6b7280; font-size: 14px; line-height: 20px;">
                          If you didn't request this password reset, you can safely ignore this email. Your password will remain unchanged.
                        </p>
                      </td>
                    </tr>

                    <!-- Footer -->
                    <tr>
                      <td style="padding: 30px 40px; background-color: #f9fafb; border-radius: 0 0 8px 8px; text-align: center;">
                        <p style="margin: 0; color: #6b7280; font-size: 14px; line-height: 20px;">
                          © ${new Date().getFullYear()} ExtraTracker. All rights reserved.
                        </p>
                        <p style="margin: 10px 0 0; color: #9ca3af; font-size: 12px; line-height: 18px;">
                          This is an automated message, please do not reply.
                        </p>
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>
            </table>
          </body>
        </html>
      `,
    })

    if (error) {
      console.error('Error sending password reset email:', error)
      return { success: false, error: error.message }
    }

    return { success: true }
  } catch (error) {
    console.error('Error sending password reset email:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to send email',
    }
  }
}

/**
 * Send email verification email with 6-digit code
 */
export async function sendVerificationEmail({
  email,
  code,
  userName,
  purpose = 'signup',
}: SendVerificationEmailParams): Promise<{ success: boolean; error?: string }> {
  const isEmailChange = purpose === 'email-change'
  const intro = isEmailChange
    ? 'You asked to use this address for your ExtraTracker account. Enter the code below to confirm the change:'
    : 'Welcome to ExtraTracker! Please confirm your email address using the code below to activate your account:'
  const ignoreNote = isEmailChange
    ? "If you didn't ask for this, you can safely ignore this email; nothing will change."
    : "If you didn't create an ExtraTracker account, you can safely ignore this email."
  try {
    // If no API key configured, log to console (development fallback)
    if (!process.env.RESEND_API_KEY) {
      console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
      console.log('📧 EMAIL VERIFICATION (Development Mode)')
      console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
      console.log(`To: ${email}`)
      console.log(`Name: ${userName || 'User'}`)
      console.log(`Verification Code: ${code}`)
      console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')

      return { success: true }
    }

    const { error } = await resend.emails.send({
      from: getEmailFrom(),
      to: [email],
      subject: 'Verify Your Email - ExtraTracker',
      html: `
        <!DOCTYPE html>
        <html>
          <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>Verify Your Email</title>
          </head>
          <body style="margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; background-color: #f3f4f6;">
            <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #f3f4f6; padding: 40px 20px;">
              <tr>
                <td align="center">
                  <table width="600" cellpadding="0" cellspacing="0" style="background-color: #ffffff; border-radius: 8px; box-shadow: 0 2px 4px rgba(0, 0, 0, 0.1);">
                    <!-- Header -->
                    <tr>
                      <td style="padding: 40px 40px 20px; text-align: center; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); border-radius: 8px 8px 0 0;">
                        <h1 style="margin: 0; color: #ffffff; font-size: 28px; font-weight: 700;">Verify Your Email</h1>
                      </td>
                    </tr>

                    <!-- Content -->
                    <tr>
                      <td style="padding: 40px;">
                        <p style="margin: 0 0 20px; color: #374151; font-size: 16px; line-height: 24px;">
                          Hi ${userName || 'there'},
                        </p>
                        <p style="margin: 0 0 20px; color: #374151; font-size: 16px; line-height: 24px;">
                          ${intro}
                        </p>

                        <!-- Verification Code -->
                        <table width="100%" cellpadding="0" cellspacing="0" style="margin: 30px 0;">
                          <tr>
                            <td align="center" style="background-color: #f9fafb; border: 2px dashed #d1d5db; border-radius: 8px; padding: 30px;">
                              <div style="font-size: 36px; font-weight: 700; letter-spacing: 8px; color: #667eea; font-family: 'Courier New', monospace;">
                                ${code}
                              </div>
                            </td>
                          </tr>
                        </table>

                        <p style="margin: 0 0 20px; color: #374151; font-size: 16px; line-height: 24px;">
                          This code will expire in <strong>15 minutes</strong>.
                        </p>

                        <p style="margin: 0 0 20px; color: #6b7280; font-size: 14px; line-height: 20px;">
                          ${ignoreNote}
                        </p>
                      </td>
                    </tr>

                    <!-- Footer -->
                    <tr>
                      <td style="padding: 30px 40px; background-color: #f9fafb; border-radius: 0 0 8px 8px; text-align: center;">
                        <p style="margin: 0; color: #6b7280; font-size: 14px; line-height: 20px;">
                          © ${new Date().getFullYear()} ExtraTracker. All rights reserved.
                        </p>
                        <p style="margin: 10px 0 0; color: #9ca3af; font-size: 12px; line-height: 18px;">
                          This is an automated message, please do not reply.
                        </p>
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>
            </table>
          </body>
        </html>
      `,
    })

    if (error) {
      console.error('Error sending verification email:', error)
      return { success: false, error: error.message }
    }

    return { success: true }
  } catch (error) {
    console.error('Error sending verification email:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to send email',
    }
  }
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

/** Escape user-provided text (titles, names) before putting it into email HTML. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch])
}

/** BCP 47 tag used for number/date formatting in emails. */
const INTL_LOCALE: Record<Locale, string> = { en: 'en-US', ka: 'ka-GE' }

/**
 * Send payment reminder email, in the locale resolved for the current
 * request (locale cookie), or the default locale outside of a request (cron).
 */
export async function sendPaymentReminderEmail({
  email,
  userName,
  expenseTitle,
  amount,
  currency,
  dueDate,
  daysUntilDue,
}: SendPaymentReminderEmailParams): Promise<{ success: boolean; error?: string }> {
  try {
    const locale = await resolveLocale()
    const t = await getServerTranslator('PaymentReminderEmail')

    const urgencyText =
      daysUntilDue < 0
        ? t('overdue', { days: Math.abs(daysUntilDue) })
        : daysUntilDue === 0
          ? t('dueToday')
          : daysUntilDue === 1
            ? t('dueTomorrow')
            : t('dueInDays', { days: daysUntilDue })
    const subject = t('subject', { title: expenseTitle, urgency: urgencyText })

    // If no API key configured, log to console (development fallback)
    if (!process.env.RESEND_API_KEY) {
      console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
      console.log('📧 PAYMENT REMINDER EMAIL (Development Mode)')
      console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
      console.log(`To: ${email}`)
      console.log(`Subject: ${subject}`)
      console.log(`Amount: ${amount} ${currency}`)
      console.log(`Due Date: ${dueDate.toLocaleDateString()}`)
      console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')

      return { success: true }
    }

    const intlLocale = INTL_LOCALE[locale]
    const formattedAmount = new Intl.NumberFormat(intlLocale, {
      style: 'currency',
      currency: currency,
    }).format(amount)

    const formattedDate = new Intl.DateTimeFormat(intlLocale, {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }).format(dueDate)

    const urgencyColor = daysUntilDue <= 1 ? '#dc2626' : daysUntilDue <= 3 ? '#f59e0b' : '#3b82f6'
    const greeting = userName
      ? t('greeting', { name: escapeHtml(userName) })
      : t('greetingNoName')
    const title = escapeHtml(expenseTitle)

    const { error } = await resend.emails.send({
      from: getEmailFrom(),
      to: [email],
      subject,
      html: `
        <!DOCTYPE html>
        <html lang="${locale}">
          <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>${t('heading')}</title>
          </head>
          <body style="margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; background-color: #f3f4f6;">
            <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #f3f4f6; padding: 40px 20px;">
              <tr>
                <td align="center">
                  <table width="600" cellpadding="0" cellspacing="0" style="background-color: #ffffff; border-radius: 8px; box-shadow: 0 2px 4px rgba(0, 0, 0, 0.1);">
                    <!-- Header -->
                    <tr>
                      <td style="padding: 40px 40px 20px; text-align: center; background: linear-gradient(135deg, ${urgencyColor} 0%, ${urgencyColor}dd 100%); border-radius: 8px 8px 0 0;">
                        <h1 style="margin: 0; color: #ffffff; font-size: 28px; font-weight: 700;">💳 ${t('heading')}</h1>
                      </td>
                    </tr>

                    <!-- Content -->
                    <tr>
                      <td style="padding: 40px;">
                        <p style="margin: 0 0 20px; color: #374151; font-size: 16px; line-height: 24px;">
                          ${greeting}
                        </p>
                        <p style="margin: 0 0 20px; color: #374151; font-size: 16px; line-height: 24px;">
                          ${daysUntilDue < 0 ? t('introOverdue') : t('intro')}
                        </p>

                        <!-- Payment Details Card -->
                        <table width="100%" cellpadding="0" cellspacing="0" style="margin: 30px 0; background-color: #f9fafb; border-radius: 8px; border: 1px solid #e5e7eb;">
                          <tr>
                            <td style="padding: 24px;">
                              <!-- Expense Title -->
                              <div style="margin-bottom: 20px;">
                                <div style="color: #6b7280; font-size: 12px; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 4px;">
                                  ${t('labelExpense')}
                                </div>
                                <div style="color: #111827; font-size: 20px; font-weight: 700;">
                                  ${title}
                                </div>
                              </div>

                              <!-- Amount -->
                              <div style="margin-bottom: 20px;">
                                <div style="color: #6b7280; font-size: 12px; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 4px;">
                                  ${t('labelAmount')}
                                </div>
                                <div style="color: #111827; font-size: 32px; font-weight: 700;">
                                  ${formattedAmount}
                                </div>
                              </div>

                              <!-- Due Date -->
                              <div style="margin-bottom: 20px;">
                                <div style="color: #6b7280; font-size: 12px; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 4px;">
                                  ${t('labelDueDate')}
                                </div>
                                <div style="color: #111827; font-size: 16px; font-weight: 600;">
                                  ${formattedDate}
                                </div>
                              </div>

                              <!-- Urgency Badge -->
                              <div style="display: inline-block; background-color: ${urgencyColor}; color: #ffffff; padding: 8px 16px; border-radius: 20px; font-size: 14px; font-weight: 600;">
                                ${urgencyText}
                              </div>
                            </td>
                          </tr>
                        </table>

                        <p style="margin: 0 0 20px; color: #374151; font-size: 16px; line-height: 24px;">
                          ${t('markPaid')}
                        </p>

                        <!-- CTA Button -->
                        <table width="100%" cellpadding="0" cellspacing="0" style="margin: 30px 0;">
                          <tr>
                            <td align="center">
                              <a href="${process.env.NEXTAUTH_URL || 'http://localhost:3000'}/expenses" style="display: inline-block; background-color: ${urgencyColor}; color: #ffffff; text-decoration: none; padding: 14px 32px; border-radius: 6px; font-size: 16px; font-weight: 600;">
                                ${t('cta')}
                              </a>
                            </td>
                          </tr>
                        </table>

                        <p style="margin: 0 0 20px; color: #6b7280; font-size: 14px; line-height: 20px;">
                          ${t('why')}
                        </p>
                      </td>
                    </tr>

                    <!-- Footer -->
                    <tr>
                      <td style="padding: 30px 40px; background-color: #f9fafb; border-radius: 0 0 8px 8px; text-align: center;">
                        <p style="margin: 0; color: #6b7280; font-size: 14px; line-height: 20px;">
                          ${t('rights', { year: new Date().getFullYear() })}
                        </p>
                        <p style="margin: 10px 0 0; color: #9ca3af; font-size: 12px; line-height: 18px;">
                          ${t('automated')}
                        </p>
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>
            </table>
          </body>
        </html>
      `,
    })

    if (error) {
      console.error('Error sending payment reminder email:', error)
      return { success: false, error: error.message }
    }

    return { success: true }
  } catch (error) {
    console.error('Error sending payment reminder email:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to send email',
    }
  }
}

export interface SendCategoryLimitEmailParams {
  email: string
  userName?: string
  categoryName: string
  spent: number
  limit: number
  currency: string
  percent: number // e.g. 84 or 101
}

/**
 * Send category soft-limit warning email (80% / 100% thresholds)
 */
export async function sendCategoryLimitEmail({
  email,
  userName,
  categoryName,
  spent,
  limit,
  currency,
  percent,
}: SendCategoryLimitEmailParams): Promise<{ success: boolean; error?: string }> {
  try {
    const isOver = percent > 100
    const t = await getServerTranslator('CategoryLimitAlert')
    const subject = isOver
      ? t('emailSubjectOver', { category: categoryName, percent })
      : t('emailSubjectWarn', { category: categoryName, percent })

    if (!process.env.RESEND_API_KEY) {
      console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
      console.log('📧 CATEGORY LIMIT EMAIL (Development Mode)')
      console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
      console.log(`To: ${email}`)
      console.log(`Subject: ${subject}`)
      console.log(`${categoryName}: ${spent.toFixed(2)}/${limit.toFixed(2)} ${currency} (${percent}%)`)
      console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')

      return { success: true }
    }

    const { error } = await resend.emails.send({
      from: getEmailFrom(),
      to: [email],
      subject,
      html: `
        <!DOCTYPE html>
        <html>
          <body style="font-family: sans-serif; color: #111; max-width: 480px; margin: 0 auto; padding: 24px;">
            <h2 style="color: ${isOver ? '#dc2626' : '#d97706'};">${subject}</h2>
            <p>${t('emailGreeting', { name: userName ? `, ${userName}` : '' })}</p>
            <p>
              ${t('emailBody', {
                category: categoryName,
                spent: spent.toFixed(2),
                limit: limit.toFixed(2),
                currency,
                percent,
              })}
            </p>
            <p style="color: #555;">${t('emailHint')}</p>
            <p style="color: #999; font-size: 12px;">ExtraTracker</p>
          </body>
        </html>
      `,
    })

    if (error) {
      console.error('Failed to send category limit email:', error)
      return { success: false, error: error.message }
    }

    return { success: true }
  } catch (error) {
    console.error('Error sending category limit email:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    }
  }
}

export interface SendGoalMilestoneEmailParams {
  email: string
  userName?: string
  subject: string
  heading: string
  body: string
}

/**
 * Generic milestone email (Phase 3): goal achieved / reserve stage reached.
 * The caller passes already-translated copy (notification-service owns the
 * translator). Falls back to a console log without a Resend key.
 */
export async function sendGoalMilestoneEmail({
  email,
  userName,
  subject,
  heading,
  body,
}: SendGoalMilestoneEmailParams): Promise<{ success: boolean; error?: string }> {
  try {
    const t = await getServerTranslator('MilestoneEmail')
    const greeting = userName
      ? t('greeting', { name: escapeHtml(userName) })
      : t('greetingNoName')
    if (!process.env.RESEND_API_KEY) {
      console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
      console.log('📧 GOAL MILESTONE EMAIL (Development Mode)')
      console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
      console.log(`To: ${email}`)
      console.log(`Subject: ${subject}`)
      console.log(`${heading} — ${body}`)
      console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')

      return { success: true }
    }

    const { error } = await resend.emails.send({
      from: getEmailFrom(),
      to: [email],
      subject,
      html: `
        <!DOCTYPE html>
        <html>
          <body style="font-family: sans-serif; color: #111; max-width: 480px; margin: 0 auto; padding: 24px;">
            <h2 style="color: #059669;">${heading}</h2>
            <p>${greeting}</p>
            <p style="font-size: 16px; line-height: 24px;">${body}</p>
            <p style="color: #999; font-size: 12px;">ExtraTracker</p>
          </body>
        </html>
      `,
    })

    if (error) {
      console.error('Failed to send goal milestone email:', error)
      return { success: false, error: error.message }
    }

    return { success: true }
  } catch (error) {
    console.error('Error sending goal milestone email:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    }
  }
}
