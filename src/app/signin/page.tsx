import { ShieldCheck, Sparkles } from "lucide-react";
import { redirect } from "next/navigation";

import { auth, hasGoogleOAuth, signIn, signOut } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string; error?: string }>;
}) {
  const { callbackUrl, error } = await searchParams;
  const safeCallback = typeof callbackUrl === "string" && /^\/(?![\/\\])/.test(callbackUrl) ? callbackUrl : "/";
  const switching = error === "OAuthAccountNotLinked";

  const session = await auth();
  if (session?.user?.id && !error) {
    redirect(safeCallback);
  }

  return (
    <div className="mx-auto flex max-w-md flex-col items-center px-4 py-16 sm:py-24">
      <div className="w-full rounded-3xl border border-stone-200 bg-white p-8 shadow-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-neutral-950 text-white shadow-sm">
            <Sparkles className="h-5 w-5" />
          </span>
          <h1 className="mt-4 text-2xl font-semibold tracking-tight text-neutral-950">
            Sign in to AcmeFans
          </h1>
          <p className="mt-1.5 text-sm text-neutral-600">
            One account for booking 1:1 sessions and entering your live video rooms.
          </p>
        </div>

        {error && (
          <p role="alert" className="mb-5 rounded-xl bg-amber-50 px-4 py-3 text-sm leading-5 text-amber-950">
            {switching
              ? "This Google login belongs to another AcmeFans account. Choose a Google account to sign out of the previous session and continue. Your bookings stay with each account."
              : "Google sign-in didn’t finish. Please try again."}
          </p>
        )}

        {hasGoogleOAuth ? (
          <form
            action={async () => {
              "use server";
              // Auth.js can still read a previous JWT that our session callback rejected.
              // Start a fresh login so the callback never tries to link two accounts.
              await signOut({ redirect: false, redirectTo: "/" });
              await signIn("google", { redirectTo: safeCallback }, { prompt: "select_account" });
            }}
          >
            <button
              type="submit"
              className="flex w-full items-center justify-center gap-3 rounded-full border border-stone-300 bg-white px-5 py-3 text-sm font-semibold text-neutral-900 shadow-xs transition hover:border-neutral-900 hover:bg-stone-50"
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                />
                <path
                  fill="#34A853"
                  d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 000 10.76l3.98-3.09z"
                />
                <path
                  fill="#EA4335"
                  d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                />
              </svg>
              {switching ? "Choose a Google account" : "Continue with Google"}
            </button>
          </form>
        ) : (
          <div className="rounded-2xl border border-stone-200 bg-stone-50 p-4 text-xs text-neutral-600">
            <p className="font-semibold text-neutral-900">Google OAuth is ready to connect</p>
            <p className="mt-1">
              Add <code className="rounded bg-white px-1 py-0.5 font-mono">GOOGLE_CLIENT_ID</code> and{" "}
              <code className="rounded bg-white px-1 py-0.5 font-mono">GOOGLE_CLIENT_SECRET</code> in{" "}
              <code className="rounded bg-white px-1 py-0.5 font-mono">.env</code> to enable Google Sign-In.
            </p>
          </div>
        )}

        <p className="mt-6 flex items-center justify-center gap-1.5 text-center text-xs text-neutral-500">
          <ShieldCheck className="h-3.5 w-3.5" />
          Your ticket and video room use the same sign-in.
        </p>
      </div>
    </div>
  );
}
