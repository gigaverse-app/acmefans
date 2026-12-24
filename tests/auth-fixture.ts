import { mock } from "bun:test";

export const user = { id: "buyer", name: "A Fan", username: "a_fan2", email: "fan@example.invalid", emailIsVerified: true };
export const auth = mock(async (): Promise<{ user: typeof user } | null> => ({ user }));
export const signOut = mock(async () => {});
mock.module("@/lib/auth", () => ({
  auth,
  hasGoogleOAuth: true,
  signOut,
  signIn: async () => {},
}));
