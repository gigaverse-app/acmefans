import crypto from "node:crypto";

export function deterministicId(prefix: string, seed: string, hexLength = 14): string {
  const digest = crypto.createHash("sha256").update(seed).digest("hex").slice(0, hexLength);
  return `${prefix}_${digest}`;
}
