/**
 * Runs once when a Next.js server instance starts, before it handles requests.
 * Switches the Node process clock to the app time zone so server-side "today"
 * and month boundaries follow the users' calendar, not the host's UTC clock
 * (issue #32). See lib/utils/app-time.ts.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { applyAppTimeZone } = await import('@/lib/utils/app-time')
    const timeZone = applyAppTimeZone()
    console.log(`App time zone: ${timeZone}`)
  }
}
