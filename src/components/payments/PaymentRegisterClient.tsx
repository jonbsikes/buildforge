"use client";

import { useState, useTransition, useMemo, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { clearPayment, voidPayment, type PaymentRow } from "@/app/actions/payments";
import { Plus, Check, X, ChevronDown, ChevronRight, Search, Banknote, Tag, History } from "lucide-react";
import ConfirmButton from "@/components/ui/ConfirmButton";
import StatusBadge from "@/components/ui/StatusBadge";
import {
  PayableInvoice,
  ReleasedInvoice,
  OwnerEquityAccount,
  fmt,
  fmtDate,
  STATUS_KIND,
  METHOD_ICONS,
  METHOD_LABELS,
  Modal,
} from "./payment-register-shared";
import PaymentTableRow from "./PaymentTableRow";
import NewPaymentModal from "./NewPaymentModal";
import BackfillPaymentModal from "./BackfillPaymentModal";

interface Props {
  initialPayments: PaymentRow[];
  payableInvoices: PayableInvoice[];
  releasedUnlinkedInvoices: ReleasedInvoice[];
  ownerEquityAccounts: OwnerEquityAccount[];
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export default function PaymentRegisterClient({
  initialPayments,
  payableInvoices,
  releasedUnlinkedInvoices,
  ownerEquityAccounts,
}: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  // Filters
  const [statusFilter, setStatusFilter] = useState("all");
  const [methodFilter, setMethodFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");

  // Expanded rows (show linked invoices)
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());

  // New payment form
  const [showNewPayment, setShowNewPayment] = useState(false);
  const [prefillInvoiceId, setPrefillInvoiceId] = useState<string | null>(null);

  // Backfill modal (link existing released checks)
  const [showBackfill, setShowBackfill] = useState(false);

  // Deep-link: /banking/payments?new=1&invoice=ID opens modal pre-selected
  const searchParams = useSearchParams();
  useEffect(() => {
    const shouldOpen = searchParams.get("new") === "1";
    const invoiceId = searchParams.get("invoice");
    if (shouldOpen) {
      setPrefillInvoiceId(invoiceId);
      setShowNewPayment(true);
      const url = new URL(window.location.href);
      url.searchParams.delete("new");
      url.searchParams.delete("invoice");
      router.replace(url.pathname + (url.search ? url.search : ""));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Clear payment dialog
  const [clearingPaymentId, setClearingPaymentId] = useState<string | null>(null);
  const [clearDate, setClearDate] = useState(
    new Date().toISOString().split("T")[0]
  );

  // Error state
  const [error, setError] = useState<string | null>(null);

  // Filtered payments
  const filteredPayments = useMemo(() => {
    return initialPayments.filter((p) => {
      if (statusFilter !== "all" && p.status !== statusFilter) return false;
      if (methodFilter !== "all" && p.payment_method !== methodFilter) return false;
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        const matchesPayee = p.payee.toLowerCase().includes(q);
        const matchesNumber = p.payment_number?.toLowerCase().includes(q);
        const matchesInvoice = p.invoices.some(
          (inv) =>
            inv.invoice_number?.toLowerCase().includes(q) ||
            inv.project_name?.toLowerCase().includes(q)
        );
        if (!matchesPayee && !matchesNumber && !matchesInvoice) return false;
      }
      return true;
    });
  }, [initialPayments, statusFilter, methodFilter, searchQuery]);

  // Summary totals (net of discounts and applied credits)
  const totals = useMemo(() => {
    const netOf = (p: PaymentRow) =>
      p.amount - (p.discount_amount ?? 0) - (p.credits_applied ?? 0);
    const outstanding = initialPayments
      .filter((p) => p.status === "outstanding")
      .reduce((s, p) => s + netOf(p), 0);
    const cleared = initialPayments
      .filter((p) => p.status === "cleared")
      .reduce((s, p) => s + netOf(p), 0);
    const totalDiscount = initialPayments
      .filter((p) => p.status !== "void")
      .reduce((s, p) => s + (p.discount_amount ?? 0), 0);
    const totalCredits = initialPayments
      .filter((p) => p.status !== "void")
      .reduce((s, p) => s + (p.credits_applied ?? 0), 0);
    return {
      outstanding,
      cleared,
      totalDiscount,
      totalCredits,
      count: initialPayments.length,
    };
  }, [initialPayments]);

  function toggleRow(id: string) {
    setExpandedRows((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function handleClear(paymentId: string) {
    setError(null);
    startTransition(async () => {
      const result = await clearPayment(paymentId, clearDate);
      if (result.error) {
        setError(result.error);
      } else {
        setClearingPaymentId(null);
        router.refresh();
      }
    });
  }

  async function handleVoid(paymentId: string) {
    setError(null);
    const result = await voidPayment(paymentId);
    if (result.error) {
      setError(result.error);
      return { error: result.error };
    }
    router.refresh();
  }

  return (
    <div className="space-y-5">
      {/* Summary cards */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-gray-200 px-5 py-4">
          <p className="text-xs font-medium text-gray-500 uppercase tracking-wide">
            Total Payments
          </p>
          <p className="text-2xl font-semibold text-gray-900 mt-1">
            {totals.count}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-amber-200 px-5 py-4">
          <p className="text-xs font-medium text-amber-600 uppercase tracking-wide">
            Outstanding Checks
          </p>
          <p className="text-2xl font-semibold text-amber-700 mt-1">
            {fmt(totals.outstanding)}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-green-200 px-5 py-4">
          <p className="text-xs font-medium text-green-600 uppercase tracking-wide">
            Cleared
          </p>
          <p className="text-2xl font-semibold text-green-700 mt-1">
            {fmt(totals.cleared)}
          </p>
        </div>
        {totals.totalDiscount > 0 && (
          <div className="bg-white rounded-xl border border-emerald-200 px-5 py-4">
            <p className="text-xs font-medium text-emerald-600 uppercase tracking-wide">
              Discounts Taken
            </p>
            <p className="text-2xl font-semibold text-emerald-700 mt-1">
              {fmt(totals.totalDiscount)}
            </p>
          </div>
        )}
        {totals.totalCredits > 0 && (
          <div className="bg-white rounded-xl border border-blue-200 px-5 py-4">
            <p className="text-xs font-medium text-blue-600 uppercase tracking-wide">
              Credits Applied
            </p>
            <p className="text-2xl font-semibold text-blue-700 mt-1">
              {fmt(totals.totalCredits)}
            </p>
          </div>
        )}
      </div>

      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
        {/* Search */}
        <div className="relative flex-1 w-full sm:max-w-xs">
          <Search
            size={16}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
          />
          <input
            type="text"
            placeholder="Search payee, check #, invoice..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#4272EF]/30 focus:border-[#4272EF]"
          />
        </div>

        {/* Status filter */}
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="text-sm border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-[#4272EF]/30"
        >
          <option value="all">All Statuses</option>
          <option value="outstanding">Outstanding</option>
          <option value="cleared">Cleared</option>
          <option value="void">Void</option>
        </select>

        {/* Method filter */}
        <select
          value={methodFilter}
          onChange={(e) => setMethodFilter(e.target.value)}
          className="text-sm border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-[#4272EF]/30"
        >
          <option value="all">All Methods</option>
          <option value="check">Check</option>
          <option value="ach">ACH</option>
          <option value="wire">Wire</option>
          <option value="auto_draft">Auto-Draft</option>
        </select>

        <div className="flex-1" />

        {/* Link Existing Check button — only shown when there are unlinked released invoices */}
        {releasedUnlinkedInvoices.length > 0 && (
          <button
            onClick={() => setShowBackfill(true)}
            className="flex items-center gap-2 px-4 py-2 bg-amber-500 text-white rounded-lg text-sm font-medium hover:bg-amber-600 transition-colors"
            title={`${releasedUnlinkedInvoices.length} check(s) were written before the payment register existed`}
          >
            <History size={16} />
            Link Existing ({releasedUnlinkedInvoices.length})
          </button>
        )}

        {/* New Payment button */}
        <button
          onClick={() => setShowNewPayment(true)}
          className="flex items-center gap-2 px-4 py-2 bg-[#4272EF] text-white rounded-lg text-sm font-medium hover:bg-[#3461de] transition-colors"
        >
          <Plus size={16} />
          New Payment
        </button>
      </div>

      {/* Error banner */}
      {error && (
        <div className="bg-red-50 border border-red-200 rounded-lg px-4 py-3 text-sm text-red-700">
          {error}
          <button
            onClick={() => setError(null)}
            className="ml-2 underline text-red-600"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Mobile: card stack */}
      <div className="md:hidden space-y-2">
        {filteredPayments.length === 0 ? (
          <div className="bg-white rounded-xl border border-gray-200 px-6 py-10 text-center text-sm text-gray-400">
            {initialPayments.length === 0
              ? "No payments recorded yet."
              : "No payments match your filters."}
          </div>
        ) : (
          filteredPayments.map((p) => {
            const expanded = expandedRows.has(p.id);
            const MethodIcon = METHOD_ICONS[p.payment_method] ?? Banknote;
            const discountAmt = p.discount_amount ?? 0;
            const creditsAmt = p.credits_applied ?? 0;
            const netAmt = p.amount - discountAmt - creditsAmt;
            return (
              <div
                key={p.id}
                className={`bg-white rounded-xl border border-gray-200 p-3.5 ${
                  p.status === "void" ? "opacity-50" : ""
                }`}
              >
                <div
                  className="flex items-start gap-2.5 cursor-pointer"
                  onClick={() => toggleRow(p.id)}
                >
                  <span
                    className="inline-block w-2 h-2 rounded-full flex-shrink-0 mt-1.5"
                    style={{
                      backgroundColor:
                        p.status === "outstanding"
                          ? "var(--status-warning)"
                          : p.status === "cleared"
                          ? "var(--status-complete)"
                          : "var(--status-over)",
                    }}
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-gray-900 truncate">
                      {p.payee}
                      {p.payment_number && (
                        <span className="ml-1.5 text-[11px] font-normal text-gray-400">
                          #{p.payment_number}
                        </span>
                      )}
                    </p>
                    <p className="text-[11px] text-gray-500 mt-0.5 flex items-center gap-1.5">
                      <MethodIcon size={10} />
                      {METHOD_LABELS[p.payment_method] ?? p.payment_method}
                      <span className="text-gray-300">·</span>
                      {fmtDate(p.payment_date)}
                      {p.draw_id && (
                        <>
                          <span className="text-gray-300">·</span>
                          <a
                            href={`/draws/${p.draw_id}`}
                            onClick={(e) => e.stopPropagation()}
                            className="text-[#4272EF] font-medium"
                          >
                            Draw
                          </a>
                        </>
                      )}
                    </p>
                    {discountAmt > 0 && (
                      <p className="text-[10px] text-green-600 mt-0.5 flex items-center gap-0.5">
                        <Tag size={9} />
                        Discount {fmt(discountAmt)}
                      </p>
                    )}
                    {creditsAmt > 0 && (
                      <p className="text-[10px] text-blue-600 mt-0.5 flex items-center gap-0.5">
                        <Tag size={9} />
                        Credits {fmt(creditsAmt)}
                      </p>
                    )}
                  </div>
                  <div className="text-right flex-shrink-0">
                    <div className="text-sm font-semibold text-gray-900 tabular-nums">
                      {fmt(netAmt)}
                    </div>
                    <StatusBadge
                      status={STATUS_KIND[p.status] ?? "neutral"}
                      size="sm"
                      className="capitalize mt-0.5"
                    >
                      {p.status}
                    </StatusBadge>
                  </div>
                </div>

                {/* Actions row */}
                <div
                  className="flex items-center gap-2 mt-2.5 pt-2.5 border-t border-gray-100"
                  onClick={(e) => e.stopPropagation()}
                >
                  <span className="text-[10px] text-gray-400 flex-1">
                    {p.invoices.length} invoice{p.invoices.length !== 1 ? "s" : ""}
                    {p.cleared_date && (
                      <> · Cleared {fmtDate(p.cleared_date)}</>
                    )}
                  </span>
                  {p.status === "outstanding" && (
                    <button
                      onClick={() => setClearingPaymentId(p.id)}
                      className="px-3 py-1.5 rounded-md text-xs font-semibold text-white inline-flex items-center gap-1 min-h-[36px]"
                      style={{ backgroundColor: "#16a34a" }}
                    >
                      <Check size={12} />
                      Clear
                    </button>
                  )}
                  {p.status !== "void" && (
                    <ConfirmButton
                      trigger={
                        <span className="inline-flex items-center gap-1">
                          <X size={12} />
                          Void
                        </span>
                      }
                      title="Void this payment?"
                      body="This will reverse all GL entries and revert linked invoices to Approved."
                      confirmLabel="Void"
                      tone="danger"
                      onConfirm={async () => await handleVoid(p.id)}
                      triggerClassName="px-3 py-1.5 rounded-md text-xs font-semibold text-red-600 border border-red-200 inline-flex items-center gap-1 min-h-[36px]"
                      ariaLabel="Void Payment"
                    />
                  )}
                  {(p.invoices.length > 0 || p.credits.length > 0) && (
                    <button
                      onClick={() => toggleRow(p.id)}
                      className="p-1.5 text-gray-400"
                    >
                      {expanded ? (
                        <ChevronDown size={14} />
                      ) : (
                        <ChevronRight size={14} />
                      )}
                    </button>
                  )}
                </div>

                {/* Expanded: linked invoices + applied credits */}
                {expanded && (p.invoices.length > 0 || p.credits.length > 0) && (
                  <div className="mt-2 border-t border-gray-100 pt-2 space-y-1.5">
                    {p.invoices.map((inv) => (
                      <div
                        key={inv.id}
                        className="flex items-center justify-between text-xs text-gray-600 px-1"
                      >
                        <div className="min-w-0 flex-1">
                          <span className="font-mono text-gray-500">
                            Inv #{inv.invoice_number ?? "\u2014"}
                          </span>
                          <span className="text-gray-400 ml-1.5 truncate">
                            {inv.project_name ?? "No project"}
                            {inv.cost_code && ` / ${inv.cost_code}`}
                          </span>
                        </div>
                        <span className="font-mono text-gray-700 ml-2 flex-shrink-0">
                          {fmt(inv.amount)}
                        </span>
                      </div>
                    ))}
                    {p.credits.map((c) => (
                      <div
                        key={c.id}
                        className="flex items-center justify-between text-xs text-blue-700 px-1"
                      >
                        <div className="min-w-0 flex-1 inline-flex items-center gap-1">
                          <Tag size={10} />
                          <span className="font-mono">
                            Credit {c.credit_number ? `#${c.credit_number}` : ""}
                          </span>
                          {c.reason && (
                            <span className="text-gray-400 ml-1 truncate">
                              / {c.reason}
                            </span>
                          )}
                        </div>
                        <span className="font-mono ml-2 flex-shrink-0">
                          ({fmt(c.amount_applied)})
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Desktop: payment table */}
      <div className="hidden md:block bg-white rounded-xl border border-gray-200 overflow-hidden">
        {filteredPayments.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-gray-400">
            {initialPayments.length === 0
              ? "No payments recorded yet."
              : "No payments match your filters."}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200">
                  <th className="w-8 px-3 py-3" />
                  <th className="text-left px-3 py-3 font-medium text-gray-600">
                    #
                  </th>
                  <th className="text-left px-3 py-3 font-medium text-gray-600">
                    Method
                  </th>
                  <th className="text-left px-3 py-3 font-medium text-gray-600">
                    Payee
                  </th>
                  <th className="text-right px-3 py-3 font-medium text-gray-600">
                    Gross
                  </th>
                  <th className="text-right px-3 py-3 font-medium text-gray-600">
                    Discount
                  </th>
                  <th className="text-right px-3 py-3 font-medium text-gray-600">
                    Credits
                  </th>
                  <th className="text-right px-3 py-3 font-medium text-gray-600">
                    Net
                  </th>
                  <th className="text-left px-3 py-3 font-medium text-gray-600">
                    Date
                  </th>
                  <th className="text-left px-3 py-3 font-medium text-gray-600">
                    Cleared
                  </th>
                  <th className="text-left px-3 py-3 font-medium text-gray-600">
                    Status
                  </th>
                  <th className="text-left px-3 py-3 font-medium text-gray-600">
                    Source
                  </th>
                  <th className="text-center px-3 py-3 font-medium text-gray-600">
                    Invoices
                  </th>
                  <th className="px-3 py-3" />
                </tr>
              </thead>
              <tbody>
                {filteredPayments.map((p) => {
                  const expanded = expandedRows.has(p.id);
                  const MethodIcon = METHOD_ICONS[p.payment_method] ?? Banknote;
                  return (
                    <PaymentTableRow
                      key={p.id}
                      payment={p}
                      expanded={expanded}
                      onToggle={() => toggleRow(p.id)}
                      onClear={() => setClearingPaymentId(p.id)}
                      onVoid={async () => await handleVoid(p.id)}
                      MethodIcon={MethodIcon}
                    />
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Clear Payment Modal */}
      {clearingPaymentId && (
        <Modal onClose={() => setClearingPaymentId(null)}>
          <h3 className="text-lg font-semibold text-gray-900 mb-4">
            Mark Check as Cleared
          </h3>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Cleared Date
          </label>
          <input
            type="date"
            value={clearDate}
            onChange={(e) => setClearDate(e.target.value)}
            className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm mb-4 focus:outline-none focus:ring-2 focus:ring-[#4272EF]/30"
          />
          <p className="text-xs text-gray-500 mb-4">
            This will post: DR Checks Outstanding (2050) / CR Cash (1000)
          </p>
          <div className="flex justify-end gap-3">
            <button
              onClick={() => setClearingPaymentId(null)}
              className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800"
            >
              Cancel
            </button>
            <button
              onClick={() => handleClear(clearingPaymentId)}
              disabled={isPending}
              className="px-4 py-2 bg-green-600 text-white rounded-lg text-sm font-medium hover:bg-green-700 disabled:opacity-50 transition-colors"
            >
              {isPending ? "Posting..." : "Mark Cleared"}
            </button>
          </div>
        </Modal>
      )}

      {/* New Payment Modal */}
      {showNewPayment && (
        <NewPaymentModal
          payableInvoices={payableInvoices}
          ownerEquityAccounts={ownerEquityAccounts}
          prefillInvoiceId={prefillInvoiceId}
          onClose={() => {
            setShowNewPayment(false);
            setPrefillInvoiceId(null);
          }}
          onCreated={() => {
            setShowNewPayment(false);
            setPrefillInvoiceId(null);
            router.refresh();
          }}
        />
      )}

      {/* Backfill Modal — link already-released invoices to payment records */}
      {showBackfill && (
        <BackfillPaymentModal
          releasedInvoices={releasedUnlinkedInvoices}
          onClose={() => setShowBackfill(false)}
          onCreated={() => {
            setShowBackfill(false);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}
