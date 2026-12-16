"use client";

import { Check, CreditCard, Banknote, ArrowRightLeft, Zap } from "lucide-react";
import { type StatusKind } from "@/components/ui/StatusBadge";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface PayableInvoice {
  id: string;
  vendor: string | null;
  vendor_id: string | null;
  invoice_number: string | null;
  invoice_date: string | null;
  due_date: string | null;
  amount: number;
  project_name: string | null;
  project_id: string | null;
  cost_code: string | null;
}

export interface ReleasedInvoice extends PayableInvoice {
  payment_method: string | null;
}

export interface OwnerEquityAccount {
  id: string;
  account_number: string;
  name: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function fmt(n: number | null | undefined) {
  if (n == null) return "\u2014";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(n);
}

export function fmtDate(d: string | null | undefined) {
  if (!d) return "\u2014";
  return new Date(d + "T00:00:00").toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export const STATUS_KIND: Record<string, StatusKind> = {
  outstanding: "warning",
  cleared: "complete",
  void: "over",
};

export const METHOD_ICONS: Record<string, typeof CreditCard> = {
  check: Banknote,
  ach: ArrowRightLeft,
  wire: CreditCard,
  auto_draft: Zap,
};

export const METHOD_LABELS: Record<string, string> = {
  check: "Check",
  ach: "ACH",
  wire: "Wire",
  auto_draft: "Auto-Draft",
};

// ---------------------------------------------------------------------------
// Modal wrapper
// ---------------------------------------------------------------------------

export function Modal({
  children,
  onClose,
  wide,
}: {
  children: React.ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div
        className="absolute inset-0 bg-black/40"
        onClick={onClose}
      />
      <div
        className={`relative bg-white rounded-xl shadow-xl p-6 ${
          wide ? "max-w-3xl w-full mx-4" : "max-w-md w-full mx-4"
        } max-h-[90vh] overflow-y-auto`}
      >
        {children}
      </div>
    </div>
  );
}
