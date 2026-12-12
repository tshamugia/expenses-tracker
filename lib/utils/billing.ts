/**
 * Billing feature flag.
 *
 * There is no payment provider yet, so subscription plans are hidden
 * everywhere (Settings, landing page pricing) and plan changes are refused
 * unless BILLING_ENABLED is set to a truthy value ("true", "1", "yes", "on").
 * Default: off. Read on the server only; pass the result down as a prop.
 *
 * Plan fields in the database (NotificationPreference.subscriptionPlan /
 * subscriptionStatus) are left untouched either way.
 */
const TRUTHY = new Set(['true', '1', 'yes', 'on'])

export function isBillingEnabled(): boolean {
  const raw = process.env.BILLING_ENABLED
  return raw !== undefined && TRUTHY.has(raw.trim().toLowerCase())
}
