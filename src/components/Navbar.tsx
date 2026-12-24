import Link from "next/link";
import { CalendarCheck2, LogOut, Sparkles, Video } from "lucide-react";

import { canUseStudio } from "@/lib/studio-access";
import { auth, hasGoogleOAuth, signOut } from "@/lib/auth";

export async function Navbar() {
  const session = await auth();
  const user = session?.user;

  return (
    <header className="sticky top-0 z-30 border-b border-stone-200/90 bg-[#faf9f6]/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
        <div className="flex items-center gap-8">
          <Link href="/" className="flex items-center gap-2 group">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-neutral-950 text-white shadow-sm transition group-hover:scale-105">
              <Sparkles className="h-4 w-4" />
            </span>
            <span className="text-lg font-semibold tracking-tight text-neutral-950">
              AcmeFans
            </span>
          </Link>

          <nav className="hidden items-center gap-6 text-sm font-medium text-neutral-600 md:flex">
            <Link href="/" className="transition hover:text-neutral-950">
              Browse Talent
            </Link>
            <Link href="/bookings" className="inline-flex items-center gap-1.5 transition hover:text-neutral-950">
              <CalendarCheck2 className="h-4 w-4" />
              My Sessions
            </Link>
            {canUseStudio(user) && <Link href="/studio" className="inline-flex items-center gap-1.5 transition hover:text-neutral-950">
              <Video className="h-4 w-4" />
              Talent Studio
            </Link>}
          </nav>
        </div>

        <div className="flex items-center gap-3">
          {user ? (
            <div className="flex items-center gap-3">
              <Link
                href="/bookings"
                className="hidden rounded-full border border-stone-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-neutral-900 transition hover:border-neutral-900 sm:inline-flex"
              >
                My Sessions
              </Link>
              <div className="flex items-center gap-2 rounded-full border border-stone-200 bg-white py-1 pl-1.5 pr-3">
                {user.image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={user.image}
                    alt={user.name || "Fan"}
                    className="h-6 w-6 rounded-full object-cover"
                  />
                ) : (
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-neutral-900 text-xs font-semibold text-white">
                    {(user.name || user.email || "F").slice(0, 1).toUpperCase()}
                  </span>
                )}
                <span className="max-w-[180px] truncate text-xs font-medium text-neutral-800" title={user.name || undefined}>
                  @{user.username}
                </span>
              </div>
              <form
                action={async () => {
                  "use server";
                  await signOut({ redirectTo: "/" });
                }}
              >
                <button
                  type="submit"
                  title="Sign out"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-stone-200 bg-white text-neutral-500 transition hover:border-neutral-400 hover:text-neutral-900"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </form>
            </div>
          ) : (
            <Link
              href="/signin"
              className="inline-flex items-center gap-2 rounded-full bg-neutral-950 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-neutral-800"
            >
              {hasGoogleOAuth ? "Sign in with Google" : "Sign in"}
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
