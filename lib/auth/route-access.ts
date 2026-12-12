/**
 * Route protection rules for the Auth.js `authorized` callback (run by the
 * proxy/middleware). Pure so it can be unit-tested without Next.js.
 *
 * Matching: '/' is matched exactly; every other entry matches the path itself
 * and anything below it ('/plan' covers '/plan' and '/plan/x', not '/planner').
 */

/** Pages anyone may open. */
export const PUBLIC_ROUTES = ['/login', '/forgot-password', '/reset-password', '/verify-email'] as const

/** Pages that need a signed-in user but are not part of the app shell. */
export const SIGNED_IN_ROUTES = ['/set-password'] as const

/**
 * Every top-level page under app/(private)/. Kept in sync with the folder by
 * route-access.test.ts, which fails when a new private folder is not listed.
 */
export const PROTECTED_ROUTES = [
  '/categories',
  '/dashboard',
  '/debts',
  '/expenses',
  '/goals',
  '/import',
  '/income',
  '/notifications',
  '/payments',
  '/plan',
  '/profile',
  '/settings',
] as const

/** `pathname` is `route` or a path below it. */
export function matchesRoute(pathname: string, route: string): boolean {
  if (route === '/') return pathname === '/'
  return pathname === route || pathname.startsWith(`${route}/`)
}

/**
 * Whether a request for `pathname` may proceed. Returning false makes Auth.js
 * redirect to the sign-in page. Paths not listed anywhere (the OAuth consent
 * page, which handles its own sign-in redirect, /.well-known, PWA files and
 * static assets) are allowed.
 */
export function isAuthorizedPath(pathname: string, isLoggedIn: boolean): boolean {
  if (pathname === '/' || PUBLIC_ROUTES.some((route) => matchesRoute(pathname, route))) {
    return true
  }
  if (SIGNED_IN_ROUTES.some((route) => matchesRoute(pathname, route))) {
    return isLoggedIn
  }
  if (PROTECTED_ROUTES.some((route) => matchesRoute(pathname, route))) {
    return isLoggedIn
  }
  return true
}
