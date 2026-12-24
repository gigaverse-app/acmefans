import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { auth, signOut, user } from "./auth-fixture";

const { default: SignInPage } = await import("@/app/signin/page");

async function render(error?: string) {
  return renderToStaticMarkup(await SignInPage({ searchParams: Promise.resolve({ error }) }));
}

test("a Google account conflict offers a deliberate switch without signing out on page load", async () => {
  for (const session of [null, { user }]) {
    auth.mockResolvedValueOnce(session);
    const html = await render("OAuthAccountNotLinked");
    expect(html).toContain('role="alert"');
    expect(html).toContain("another AcmeFans account");
    expect(html).toContain("Choose a Google account");
  }
  expect(signOut).not.toHaveBeenCalled();
});

test("normal sign-in stays quiet and unexpected errors never echo URL input", async () => {
  auth.mockResolvedValueOnce(null);
  expect(await render()).not.toContain('role="alert"');
  const html = await render("untrusted-error");
  expect(html).toContain('role="alert"');
  expect(html).not.toContain("untrusted-error");
});
