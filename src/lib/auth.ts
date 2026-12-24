import { DrizzleAdapter } from "@auth/drizzle-adapter";
import { and, eq, isNull } from "drizzle-orm";
import NextAuth, { type DefaultSession } from "next-auth";
import type { Provider } from "next-auth/providers";
import Google from "next-auth/providers/google";

import { db, ensureDbReady } from "@/db";
import { assignUsername } from "@/lib/usernames";
import { accounts, sessions, users, verificationTokens } from "@/db/schema";
import {
  type GoogleOidcProfileLike,
  isGoogleProfileEmailVerified,
  mapGoogleProfileToUser,
  normalizeEmail,
  resolveJwtEmailVerified,
} from "@/lib/auth-verified-email";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      username: string;
      emailIsVerified?: boolean;
    } & DefaultSession["user"];
  }
}

declare module "@auth/core/jwt" {
  interface JWT {
    username?: string;
    emailIsVerified?: boolean;
  }
}

export const hasGoogleOAuth = Boolean(
  process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim(),
);

const providers: Provider[] = [];

if (hasGoogleOAuth) {
  providers.push(
    Google({
      clientId: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
      allowDangerousEmailAccountLinking: true,
      profile(profile) {
        return mapGoogleProfileToUser(profile);
      },
    }),
  );
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: DrizzleAdapter(db, {
    usersTable: users,
    accountsTable: accounts,
    sessionsTable: sessions,
    verificationTokensTable: verificationTokens,
  }),
  session: { strategy: "jwt" },
  providers,
  pages: {
    signIn: "/signin",
  },
  callbacks: {
    async signIn({ account, profile }) {
      return account?.provider === "google" && isGoogleProfileEmailVerified(profile);
    },
    async jwt({ token, user, account, profile }) {
      if (user?.id) {
        token.sub = user.id;
      }

      const googleProfile =
        account?.provider === "google" ? (profile as GoogleOidcProfileLike | undefined) : undefined;
      const emailIsVerified = resolveJwtEmailVerified({
        previous: token.emailIsVerified,
        provider: account?.provider,
        profile: googleProfile,
      });
      // Reject legacy demo cookies as well as new unverified sessions.
      const email = normalizeEmail(token.email);
      if (!emailIsVerified || !token.sub || !email) return null;
      token.emailIsVerified = true;

      if (account?.provider === "google" && normalizeEmail(googleProfile?.email) !== email) {
        return null;
      }
      if (user || !token.username) {
        await ensureDbReady();
        await db.update(users).set({ emailVerified: new Date() }).where(and(
          eq(users.id, token.sub), eq(users.email, email), isNull(users.emailVerified),
        ));
        token.username = await assignUsername(token.sub, token.name ?? "");
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user && token.sub && typeof token.username === "string") {
        session.user.id = token.sub;
        session.user.username = token.username;
        session.user.emailIsVerified = token.emailIsVerified === true;
      }
      return session;
    },
  },
  trustHost: true,
});
