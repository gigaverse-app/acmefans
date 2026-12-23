import { DrizzleAdapter } from "@auth/drizzle-adapter";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import NextAuth, { type DefaultSession } from "next-auth";
import type { Provider } from "next-auth/providers";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";

import { db, ensureDbReady } from "@/db";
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
      emailIsVerified?: boolean;
    } & DefaultSession["user"];
  }
}

declare module "@auth/core/jwt" {
  interface JWT {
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
        email: { label: "Email", type: "email", placeholder: "alex@example.com" },
      },
      async authorize(credentials) {
        await ensureDbReady();
        const rawEmail = typeof credentials?.email === "string" ? credentials.email.trim().toLowerCase() : "";
        const rawName = typeof credentials?.name === "string" ? credentials.name.trim() : "";
        const email = rawEmail || "fan@acmefans.demo";
        const name = rawName || email.split("@")[0] || "AcmeFan";

        const existing = await db.select().from(users).where(eq(users.email, email)).limit(1);
        if (existing[0]) {
          return {
            id: existing[0].id,
            name: existing[0].name ?? name,
            email: existing[0].email ?? email,
            image: existing[0].image,
          };
        }

        const id = crypto.randomUUID();
        await db.insert(users).values({ id, name, email });
        return { id, name, email };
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

      return token;
    },
    async session({ session, token }) {
      if (session.user && token.sub) {
        session.user.id = token.sub;
        session.user.emailIsVerified = token.emailIsVerified === true;
      }
      return session;
    },
  },
  trustHost: true,
});
