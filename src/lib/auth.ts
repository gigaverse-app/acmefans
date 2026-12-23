import { DrizzleAdapter } from "@auth/drizzle-adapter";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import NextAuth, { type DefaultSession } from "next-auth";
import type { Provider } from "next-auth/providers";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";

import { db, ensureDbReady } from "@/db";
import { assignUsername } from "@/lib/usernames";
import { accounts, sessions, users, verificationTokens } from "@/db/schema";
import {
  type GoogleOidcProfileLike,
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

export const demoAuthEnabled =
  process.env.ENABLE_DEMO_AUTH === "true" || (!hasGoogleOAuth && process.env.NODE_ENV !== "production");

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

if (demoAuthEnabled) {
  providers.push(
    Credentials({
      id: "demo-fan",
      name: "Demo Fan Account",
      credentials: {
        name: { label: "Your name", type: "text", placeholder: "Alex Rivera" },
      },
      async authorize(credentials) {
        await ensureDbReady();
        // A display name proves no ownership of an existing account. Keep the
        // new fan for the lifetime of this browser session only.
        const name = (typeof credentials.name === "string" && credentials.name.trim()) || "AcmeFan";
        const id = crypto.randomUUID();
        await db.insert(users).values({ id, name });
        return { id, name };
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
  // JWT sessions work seamlessly across both Google OAuth and local demo sign-in
  // while still persisting every Google/Demo user permanently in Turso/SQLite.
  session: { strategy: "jwt" },
  providers,
  pages: {
    signIn: "/signin",
  },
  callbacks: {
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
      token.emailIsVerified = emailIsVerified;

      if (account?.provider === "google" && user?.id) {
        if (emailIsVerified) {
          const verifiedEmail = normalizeEmail(googleProfile?.email);
          if (verifiedEmail) {
            await ensureDbReady();
            await db
              .update(users)
              .set({ emailVerified: new Date() })
              .where(
                and(
                  eq(users.id, user.id),
                  eq(users.email, verifiedEmail),
                  isNull(users.emailVerified),
                ),
              );
          }
        } else {
          await ensureDbReady();
          await db
            .update(users)
            .set({ emailVerified: null })
            .where(and(eq(users.id, user.id), isNotNull(users.emailVerified)));
        }
      }

      if (token.sub && (user || !token.username)) {
        token.username = await assignUsername(
          token.sub, token.name ?? "", account?.provider === "google" || Boolean(token.email),
        );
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
