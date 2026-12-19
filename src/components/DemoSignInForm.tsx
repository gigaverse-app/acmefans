"use client";

import { ArrowRight } from "lucide-react";
import { signIn } from "next-auth/react";
import { useState, type FormEvent } from "react";

export function DemoSignInForm({ callbackUrl }: { callbackUrl: string }) {
  const [name, setName] = useState("Alex Rivera");
  const [email, setEmail] = useState("alex@acmefans.demo");
  const [loading, setLoading] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    await signIn("demo-fan", {
      name,
      email,
      callbackUrl,
    });
  };

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="space-y-3">
      <div>
        <label className="mb-1 block text-xs font-medium text-neutral-700">Display name</label>
        <input
          type="text"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none"
        />
      </div>
      <div>
        <label className="mb-1 block text-xs font-medium text-neutral-700">Email</label>
        <input
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none"
        />
      </div>
      <button
        type="submit"
        disabled={loading}
        className="flex w-full items-center justify-center gap-2 rounded-full bg-neutral-950 px-5 py-3 text-sm font-semibold text-white transition hover:bg-neutral-800 disabled:opacity-60"
      >
        {loading ? "Signing in..." : "Continue as Demo Fan"}
        <ArrowRight className="h-4 w-4" />
      </button>
    </form>
  );
}
