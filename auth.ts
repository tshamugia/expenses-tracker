import NextAuth from 'next-auth'
import { PrismaAdapter } from '@auth/prisma-adapter'
import { authConfig } from './auth.config'
import prisma from '@/lib/db/prisma'
import { isSessionStale } from '@/lib/services/account-security'
import { avatarSessionUrl } from '@/lib/utils/avatar'

const sessionUserSelect = {
  id: true,
  email: true,
  name: true,
  image: true,
  hasSetPassword: true,
  passwordChangedAt: true,
  updatedAt: true,
} as const

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  adapter: PrismaAdapter(prisma),
  callbacks: {
    ...authConfig.callbacks,
    async jwt({ token, user, account }) {
      const userId = user?.id ?? (token.id as string | undefined)
      if (!userId) return token

      // Read the user on every call so the session reflects the database
      // (name, email, avatar) and so credential changes take effect at once.
      const dbUser = await prisma.user.findUnique({
        where: { id: userId },
        select: sessionUserSelect,
      })

      // Account no longer exists: end the session.
      if (!dbUser) return null

      if (user) {
        // Fresh sign-in: remember which password generation it belongs to.
        token.passwordChangedAt = dbUser.passwordChangedAt?.getTime() ?? 0
      } else if (isSessionStale(
          token.passwordChangedAt as number | undefined,
          dbUser.passwordChangedAt
        )) {
        // Signed in before the password was last set/changed/reset.
        return null
      }

      token.id = dbUser.id
      token.email = dbUser.email
      token.name = dbUser.name
      // Never put a stored data-URL avatar into the cookie-backed token
      token.picture = avatarSessionUrl(dbUser.image, dbUser.updatedAt)
      token.hasSetPassword = dbUser.hasSetPassword

      if (account) {
        token.provider = account.provider
      }

      return token
    },
    async session({ session, token }) {
      if (session.user && token.id) {
        // The jwt callback has just refreshed these from the database.
        session.user.id = token.id as string
        session.user.email = token.email as string
        session.user.name = token.name ?? null
        session.user.image = token.picture ?? null
        session.user.hasSetPassword = token.hasSetPassword as boolean | undefined
      }
      return session
    },
  },
})
