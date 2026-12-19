import { DrizzleAdapter } from "@auth/drizzle-adapter";
import { eq } from "drizzle-orm";
import NextAuth from "next-auth";
import type { Provider } from "next-auth/providers";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";

import { db, ensureDbReady } from "@/db";
import { accounts, sessions, users, verificationTokens } from "@/db/schema";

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
    async jwt({ token, user }) {
      if (user?.id) {
        token.sub = user.id;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user && token.sub) {
        session.user.id = token.sub;
      }
      return session;
    },
  },
  trustHost: true,
});
