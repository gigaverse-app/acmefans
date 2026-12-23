export interface GoogleOidcProfileLike {
  sub?: string | null;
  id?: string | null;
  name?: string | null;
  email?: string | null;
  email_verified?: boolean | null;
  picture?: string | null;
}

export interface TapInSessionUserLike {
  id: string;
  username?: string;
  name?: string | null;
  email?: string | null;
  emailIsVerified?: boolean;
}

export interface TapInSignInUserInput {
  id: string;
  username?: string;
  name: string;
  email?: string;
  emailVerified: boolean;
}

export function normalizeEmail(raw: string | null | undefined): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function isGoogleProfileEmailVerified(profile: GoogleOidcProfileLike | null | undefined): boolean {
  return profile?.email_verified === true && Boolean(normalizeEmail(profile.email));
}

export function mapGoogleProfileToUser(profile: GoogleOidcProfileLike): {
  id: string;
  name: string | null;
  email: string | undefined;
  image: string | null;
  emailVerified: Date | null;
} {
  const email = normalizeEmail(profile.email);
  const emailVerified = profile.email_verified === true && Boolean(email) ? new Date() : null;
  return {
    id: profile.sub ?? profile.id ?? crypto.randomUUID(),
    name: profile.name ?? null,
    email,
    image: profile.picture ?? null,
    emailVerified,
  };
}

/**
 * Derive whether the JWT's email address was verified by Google.
 *
 * - Google OAuth sign-in: true strictly when Google's OIDC profile sets `email_verified === true`
 *   with a non-empty email.
 * - Any other sign-in provider (such as local Demo Fan credentials): always false.
 * - Subsequent token reads (no `provider`): preserve an already-verified boolean, defaulting to false.
 */
export function resolveJwtEmailVerified(params: {
  previous: unknown;
  provider?: string | null;
  profile?: GoogleOidcProfileLike | null;
}): boolean {
  if (params.provider === "google") {
    return isGoogleProfileEmailVerified(params.profile);
  }
  if (params.provider) {
    return false;
  }
  return params.previous === true;
}

/**
 * Convert an authenticated AcmeFans session user into the user input for TapIn's
 * `createSignInLink`. Only carries `email` when the session marked it verified by Google.
 */
export function tapInUserFromSession(user: TapInSessionUserLike): TapInSignInUserInput {
  const verifiedEmail = user.emailIsVerified === true ? normalizeEmail(user.email) : undefined;
  // Everyone in the room sees this name, so never fall back to the email address.
  const name = user.name?.trim() || "AcmeFan";

  return {
    id: user.id,
    name,
    ...(user.username ? { username: user.username } : {}),
    ...(verifiedEmail ? { email: verifiedEmail } : {}),
    emailVerified: Boolean(verifiedEmail),
  };
}
