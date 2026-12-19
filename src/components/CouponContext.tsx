"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

export interface ActiveCoupon {
  code: string;
  percentOff: number;
  description: string;
}

interface CouponContextValue {
  coupon: ActiveCoupon | null;
  applyPromoCode: (code: string) => Promise<{ ok: boolean; error?: string }>;
  clearCoupon: () => void;
}

const STORAGE_KEY = "acmefans_active_coupon";

const CouponContext = createContext<CouponContextValue | null>(null);

export function CouponProvider({ children }: { children: ReactNode }) {
  const [coupon, setCoupon] = useState<ActiveCoupon | null>(null);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as ActiveCoupon;
        if (parsed?.code && typeof parsed.percentOff === "number") {
          setCoupon(parsed);
        }
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const applyPromoCode = async (rawCode: string): Promise<{ ok: boolean; error?: string }> => {
    const code = rawCode.trim().toUpperCase();
    if (!code) return { ok: false, error: "Enter a promo code." };

    const res = await fetch(`/api/coupons/validate?code=${encodeURIComponent(code)}`);
    const data = (await res.json()) as {
      valid?: boolean;
      code?: string;
      percentOff?: number;
      description?: string;
      error?: string;
    };

    if (!res.ok || !data.valid || !data.code) {
      return { ok: false, error: data.error || "Invalid promo code." };
    }

    const next: ActiveCoupon = {
      code: data.code,
      percentOff: data.percentOff ?? 100,
      description: data.description || `${data.percentOff ?? 100}% off`,
    };
    setCoupon(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    return { ok: true };
  };

  const clearCoupon = () => {
    setCoupon(null);
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  };

  return (
    <CouponContext.Provider value={{ coupon, applyPromoCode, clearCoupon }}>
      {children}
    </CouponContext.Provider>
  );
}

export function useCoupon(): CouponContextValue {
  const ctx = useContext(CouponContext);
  if (!ctx) throw new Error("useCoupon must be used within CouponProvider");
  return ctx;
}
