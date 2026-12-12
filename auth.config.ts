import type { NextAuthConfig } from 'next-auth'
import Google from 'next-auth/providers/google'
import Credentials from 'next-auth/providers/credentials'
import { authorizeCredentials } from '@/lib/auth/verify-credentials'
import { isAuthorizedPath } from '@/lib/auth/route-access'

export const authConfig = {
  // Required for self-hosted / non-Vercel production (next start, Docker).
  // Without this, Auth.js refuses to infer the host in production and every
  // auth request fails with a "problem with the server configuration" error.
  trustHost: true,
  providers: [
    Google({
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      authorization: {
        params: {
          prompt: 'consent',
          access_type: 'offline',
          response_type: 'code',
        },
      },
    }),
    Credentials({
      name: 'credentials',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      // Rate limit + email-verified check live here (not in a wrapper action)
      // so a direct POST to /api/auth/callback/credentials can't skip them.
      authorize: (credentials, request) => authorizeCredentials(credentials, request),
    }),
  ],
  pages: {
    signIn: '/login',
  },
  callbacks: {
    authorized({ auth, request: { nextUrl } }) {
      return isAuthorizedPath(nextUrl.pathname, !!auth?.user)
    },
  },
  session: {
    strategy: 'jwt',
    maxAge: 30 * 24 * 60 * 60, // 30 days
  },
} satisfies NextAuthConfig
