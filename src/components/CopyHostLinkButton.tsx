"use client";

import { Check, Copy, Loader2, Radio } from "lucide-react";
import { useState } from "react";

export function CopyHostLinkButton({
  celebrityId,
  celebrityName,
  compact = false,
}: {
  celebrityId: string;
  celebrityName: string;
  compact?: boolean;
}) {
  const [loading, setLoading] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [copiedToClipboard, setCopiedToClipboard] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCopy = async () => {
    if (loading) return;
    setLoading(true);
    setError(null);
    setCopiedToClipboard(false);

    try {
      const response = await fetch(
        `/api/studio/go-live?celebrityId=${encodeURIComponent(celebrityId)}&persona=celebrity&format=json`,
        {
          headers: { Accept: "application/json" },
          cache: "no-store",
        },
      );
      const data = (await response.json().catch(() => ({}))) as {
        url?: string;
        error?: string;
        message?: string;
      };

      if (!response.ok || !data.url) {
        setError(data.error || data.message || "Could not create host link.");
        return;
      }

      setCopiedUrl(data.url);
      try {
        await navigator.clipboard.writeText(data.url);
        setCopiedToClipboard(true);
      } catch {
        // Fallback: user can copy directly from the revealed input box.
      }
    } catch {
      setError("Network error while creating host link.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col items-end gap-2">
      <button
        type="button"
        disabled={loading}
        onClick={() => void handleCopy()}
        title={`Copy a 1-time host SSO link to go live as ${celebrityName} in an Incognito window`}
        className={
          compact
            ? "inline-flex shrink-0 items-center gap-1.5 rounded-full border border-stone-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-800 transition hover:border-neutral-900 disabled:opacity-60"
            : "inline-flex shrink-0 items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-800 transition hover:border-rose-400 hover:bg-rose-100 disabled:opacity-60"
        }
      >
        {loading ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : copiedToClipboard ? (
          <Check className="h-3.5 w-3.5 text-emerald-600" />
        ) : compact ? (
          <Copy className="h-3.5 w-3.5" />
        ) : (
          <Radio className="h-3.5 w-3.5 text-rose-600" />
        )}
        {loading
          ? "Minting link..."
          : copiedToClipboard
            ? "Host Link Copied"
            : compact
              ? "Copy Incognito Link"
              : "Simulate Celebrity Live"}
      </button>

      {error && <p className="max-w-xs text-right text-xs text-rose-700">{error}</p>}

      {copiedUrl && (
        <div className="w-full max-w-sm rounded-2xl border border-stone-200 bg-stone-50 p-3 text-left text-xs text-neutral-700 shadow-xs">
          <p className="font-semibold text-neutral-950">
            {copiedToClipboard ? "Copied! " : ""}Open in Incognito as {celebrityName}
          </p>
          <p className="mt-1 text-neutral-600">
            1. Paste this 1-time link (valid 2 min) in an <strong>Incognito window</strong> and click{" "}
            <strong>Go live now</strong>.
            <br />
            2. Come back here and click <strong>Enter Live Room</strong> as the fan.
          </p>
          <input
            type="text"
            readOnly
            value={copiedUrl}
            onFocus={(e) => e.currentTarget.select()}
            className="mt-2 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 font-mono text-[11px] text-neutral-800"
          />
        </div>
      )}
    </div>
  );
}
