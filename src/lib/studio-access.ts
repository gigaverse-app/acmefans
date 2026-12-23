/** Only a verified Google sign-in can use studio privileges, even with demo login enabled. */
export function canUseStudio(user?: { email?: string | null; emailIsVerified?: boolean }) {
  return user?.emailIsVerified === true && !!user.email &&
    process.env.ACME_STUDIO_EMAILS?.split(",").some(
      (email) => email.trim().toLowerCase() === user.email!.toLowerCase(),
    ) === true;
}
