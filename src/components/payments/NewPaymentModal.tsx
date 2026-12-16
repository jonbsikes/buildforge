"use client";

import { useState, useTransition, useMemo, useEffect } from "react";
import { createPayment, type CreatePaymentInput } from "@/app/actions/payments";
import { Check, Search } from "lucide-react";
import { PayableInvoice, OwnerEquityAccount, fmt, fmtDate, Modal } from "./payment-register-shared";

// ---------------------------------------------------------------------------
// NewPaymentModal
// Lets the user select invoices (grouped by vendor), pick payment method,
// enter a check number, and submit.
// ---------------------------------------------------------------------------

export default function NewPaymentModal({
  payableInvoices,
  ownerEquityAccounts,
  prefillInvoiceId,
  onClose,
  onCreated,
}: {
  payableInvoices: PayableInvoice[];
  ownerEquityAccounts: OwnerEquityAccount[];
  prefillInvoiceId?: string | null;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // Form state
  const [method, setMethod] = useState<"check" | "ach" | "wire" | "auto_draft">("check");
  const [paymentNumber, setPaymentNumber] = useState("");
  const [paymentDate, setPaymentDate] = useState(
    new Date().toISOString().split("T")[0]
  );
  const [fundingSource, setFundingSource] = useState<"bank_funded" | "owner_funded" | "dda">("dda");
  const [ownerEquityAccountId, setOwnerEquityAccountId] = useState<string>("");
  const [notes, setNotes] = useState("");
  const [discountAmount, setDiscountAmount] = useState("");

  const isOwnerFunded = fundingSource === "owner_funded";

  // Force a non-check method when switching to owner-funded — there is no
  // company check in flight, so 'outstanding' status doesn't make sense.
  useEffect(() => {
    if (isOwnerFunded && method === "check") {
      setMethod("ach");
    }
    if (!isOwnerFunded) {
      setOwnerEquityAccountId("");
    }
  }, [isOwnerFunded, method]);

  const selectedOwnerName = useMemo(() => {
    return ownerEquityAccounts.find((a) => a.id === ownerEquityAccountId)?.name ?? null;
  }, [ownerEquityAccounts, ownerEquityAccountId]);

  // Invoice selection (pre-selects deep-linked invoice from AP)
  const [selectedInvoices, setSelectedInvoices] = useState<Set<string>>(() => {
    const s = new Set<string>();
    if (prefillInvoiceId && payableInvoices.some((i) => i.id === prefillInvoiceId)) {
      s.add(prefillInvoiceId);
    }
    return s;
  });

  // Vendor filter for invoice list
  const [vendorFilter, setVendorFilter] = useState("");

  // Group invoices by vendor
  const vendors = useMemo(() => {
    const map = new Map<
      string,
      { vendor: string; vendor_id: string | null; invoices: PayableInvoice[] }
    >();
    for (const inv of payableInvoices) {
      const key = inv.vendor ?? "Unknown Vendor";
      if (!map.has(key)) {
        map.set(key, { vendor: key, vendor_id: inv.vendor_id, invoices: [] });
      }
      map.get(key)!.invoices.push(inv);
    }
    return Array.from(map.values()).sort((a, b) =>
      a.vendor.localeCompare(b.vendor)
    );
  }, [payableInvoices]);

  const filteredVendors = useMemo(() => {
    if (!vendorFilter) return vendors;
    const q = vendorFilter.toLowerCase();
    return vendors.filter((v) => v.vendor.toLowerCase().includes(q));
  }, [vendors, vendorFilter]);

  // Selected totals
  const selectedTotal = useMemo(() => {
    return payableInvoices
      .filter((inv) => selectedInvoices.has(inv.id))
      .reduce((s, inv) => s + inv.amount, 0);
  }, [payableInvoices, selectedInvoices]);

  const parsedDiscount = parseFloat(discountAmount) || 0;
  const netTotal = Math.max(0, Math.round((selectedTotal - parsedDiscount) * 100) / 100);

  // Payee derived from selected invoices
  const payee = useMemo(() => {
    const vendorNames = new Set(
      payableInvoices
        .filter((inv) => selectedInvoices.has(inv.id))
        .map((inv) => inv.vendor ?? "Unknown")
    );
    return Array.from(vendorNames).join(" / ");
  }, [payableInvoices, selectedInvoices]);

  function toggleInvoice(id: string) {
    setSelectedInvoices((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function selectVendorInvoices(vendorInvoices: PayableInvoice[]) {
    setSelectedInvoices((prev) => {
      const next = new Set(prev);
      const allSelected = vendorInvoices.every((inv) => next.has(inv.id));
      if (allSelected) {
        vendorInvoices.forEach((inv) => next.delete(inv.id));
      } else {
        vendorInvoices.forEach((inv) => next.add(inv.id));
      }
      return next;
    });
  }

  function handleSubmit() {
    if (selectedInvoices.size === 0) {
      setError("Select at least one invoice");
      return;
    }
    if (!paymentDate) {
      setError("Payment date is required");
      return;
    }
    if (isOwnerFunded && !ownerEquityAccountId) {
      setError("Select which owner paid the vendor");
      return;
    }

    const invoiceInputs = payableInvoices
      .filter((inv) => selectedInvoices.has(inv.id))
      .map((inv) => ({
        invoice_id: inv.id,
        amount: inv.amount,
      }));

    // Determine vendor_id (only if all invoices are same vendor)
    const vendorIds = [
      ...new Set(
        payableInvoices
          .filter((inv) => selectedInvoices.has(inv.id))
          .map((inv) => inv.vendor_id)
          .filter(Boolean)
      ),
    ];

    const input: CreatePaymentInput = {
      payment_number: paymentNumber.trim() || null,
      payment_method: method,
      payee: payee || "Unknown",
      vendor_id: vendorIds.length === 1 ? vendorIds[0] : null,
      amount: Math.round(selectedTotal * 100) / 100,
      discount_amount: parsedDiscount,
      payment_date: paymentDate,
      cleared_date: method !== "check" || isOwnerFunded ? paymentDate : null,
      funding_source: fundingSource,
      owner_equity_account_id: isOwnerFunded ? ownerEquityAccountId : null,
      draw_id: null,
      vendor_payment_id: null,
      notes: notes.trim() || null,
      invoices: invoiceInputs,
    };

    setError(null);
    startTransition(async () => {
      const result = await createPayment(input);
      if (result.error) {
        setError(result.error);
      } else {
        onCreated();
      }
    });
  }

  const isCheck = method === "check";

  return (
    <Modal onClose={onClose} wide>
      <h3 className="text-lg font-semibold text-gray-900 mb-1">
        New Payment
      </h3>
      <p className="text-sm text-gray-500 mb-5">
        Select invoices and enter payment details. One payment can cover
        multiple invoices across projects.
      </p>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-lg px-4 py-3 text-sm text-red-700 mb-4">
          {error}
        </div>
      )}

      {/* Payment details row */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-5">
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">
            Method
          </label>
          <select
            value={method}
            onChange={(e) => setMethod(e.target.value as typeof method)}
            className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#4272EF]/30"
          >
            {!isOwnerFunded && <option value="check">Check</option>}
            <option value="ach">ACH</option>
            <option value="wire">Wire</option>
            {!isOwnerFunded && <option value="auto_draft">Auto-Draft</option>}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">
            {isCheck ? "Check #" : "Reference #"}
          </label>
          <input
            type="text"
            value={paymentNumber}
            onChange={(e) => setPaymentNumber(e.target.value)}
            placeholder={isCheck ? "1073" : "Optional"}
            className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#4272EF]/30"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">
            Payment Date
          </label>
          <input
            type="date"
            value={paymentDate}
            onChange={(e) => setPaymentDate(e.target.value)}
            className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#4272EF]/30"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">
            Funding Source
          </label>
          <select
            value={fundingSource}
            onChange={(e) =>
              setFundingSource(e.target.value as typeof fundingSource)
            }
            className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#4272EF]/30"
          >
            <option value="dda">DDA (Operating Cash)</option>
            <option value="bank_funded">Bank Funded (Draw)</option>
            <option value="owner_funded">Owner Funded</option>
          </select>
        </div>
      </div>

      {/* Paid By — only visible for owner-funded payments */}
      {isOwnerFunded && (
        <div className="mb-5">
          <label className="block text-xs font-medium text-gray-600 mb-1">
            Paid By <span className="text-red-500">*</span>
          </label>
          <select
            value={ownerEquityAccountId}
            onChange={(e) => setOwnerEquityAccountId(e.target.value)}
            className="w-full sm:w-1/2 border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#4272EF]/30"
          >
            <option value="">Select owner...</option>
            {ownerEquityAccounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.account_number})
              </option>
            ))}
          </select>
          <p className="text-xs text-gray-500 mt-1">
            The owner who paid this vendor directly. Their member capital account will be credited instead of cash.
          </p>
        </div>
      )}

      {/* Notes + Discount row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-5">
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">
            Notes (optional)
          </label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="e.g., Weekly vendor payment run"
            className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#4272EF]/30"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">
            Early Pay Discount ($)
          </label>
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm">$</span>
            <input
              type="number"
              step="0.01"
              min="0"
              value={discountAmount}
              onChange={(e) => setDiscountAmount(e.target.value)}
              placeholder="0.00"
              className="w-full pl-7 pr-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#4272EF]/30"
            />
          </div>
          {parsedDiscount > 0 && selectedTotal > 0 && (
            <p className="text-xs text-green-600 mt-1">
              Net check: {fmt(netTotal)} (saving {((parsedDiscount / selectedTotal) * 100).toFixed(1)}%)
            </p>
          )}
        </div>
      </div>

      {/* Invoice selection */}
      <div className="mb-4">
        <div className="flex items-center justify-between mb-2">
          <h4 className="text-sm font-semibold text-gray-800">
            Select Invoices
          </h4>
          <span className="text-xs text-gray-500">
            {selectedInvoices.size} selected \u2022 {fmt(selectedTotal)}
          </span>
        </div>
        {/* Vendor search */}
        <div className="relative mb-3">
          <Search
            size={14}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
          />
          <input
            type="text"
            placeholder="Filter by vendor name..."
            value={vendorFilter}
            onChange={(e) => setVendorFilter(e.target.value)}
            className="w-full pl-8 pr-3 py-1.5 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#4272EF]/30"
          />
        </div>

        <div className="border border-gray-200 rounded-lg max-h-64 overflow-y-auto">
          {filteredVendors.length === 0 ? (
            <div className="px-4 py-6 text-center text-sm text-gray-400">
              No approved invoices available for payment.
            </div>
          ) : (
            filteredVendors.map((group) => {
              const allSelected = group.invoices.every((inv) =>
                selectedInvoices.has(inv.id)
              );
              const someSelected = group.invoices.some((inv) =>
                selectedInvoices.has(inv.id)
              );
              const groupTotal = group.invoices.reduce(
                (s, inv) => s + inv.amount,
                0
              );

              return (
                <div key={group.vendor}>
                  {/* Vendor header row */}
                  <div
                    className="flex items-center gap-3 px-3 py-2 bg-gray-50 border-b border-gray-200 cursor-pointer hover:bg-gray-100"
                    onClick={() => selectVendorInvoices(group.invoices)}
                  >
                    <input
                      type="checkbox"
                      checked={allSelected}
                      ref={(el) => {
                        if (el) el.indeterminate = someSelected && !allSelected;
                      }}
                      readOnly
                      className="rounded border-gray-300 text-[#4272EF] focus:ring-[#4272EF]"
                    />
                    <span className="text-sm font-medium text-gray-800 flex-1">
                      {group.vendor}
                    </span>
                    <span className="text-xs font-mono text-gray-500">
                      {group.invoices.length} inv \u2022 {fmt(groupTotal)}
                    </span>
                  </div>
                  {/* Individual invoices */}
                  {group.invoices.map((inv) => (
                    <div
                      key={inv.id}
                      className="flex items-center gap-3 px-3 py-1.5 pl-8 border-b border-gray-100 cursor-pointer hover:bg-blue-50/30"
                      onClick={() => toggleInvoice(inv.id)}
                    >
                      <input
                        type="checkbox"
                        checked={selectedInvoices.has(inv.id)}
                        readOnly
                        className="rounded border-gray-300 text-[#4272EF] focus:ring-[#4272EF]"
                      />
                      <span className="text-xs text-gray-600 flex-1 truncate">
                        #{inv.invoice_number ?? "\u2014"}{" "}
                        <span className="text-gray-400">
                          {inv.project_name ?? "No project"}
                          {inv.cost_code && ` / Code ${inv.cost_code}`}
                        </span>
                      </span>
                      <span className="text-xs text-gray-500">
                        {inv.due_date
                          ? `Due ${fmtDate(inv.due_date)}`
                          : ""}
                      </span>
                      <span className="text-xs font-mono text-gray-700 w-20 text-right">
                        {fmt(inv.amount)}
                      </span>
                    </div>
                  ))}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* GL posting info */}
      <div className="bg-gray-50 rounded-lg px-4 py-3 mb-5 text-xs text-gray-500">
        <span className="font-medium text-gray-600">GL posting:</span>{" "}
        {isOwnerFunded
          ? `DR Accounts Payable (2000) / CR ${selectedOwnerName ?? "Member Capital"}${parsedDiscount > 0 ? " / CR WIP (discount)" : ""}`
          : isCheck
          ? `DR Accounts Payable (2000) / CR Checks Outstanding (2050)${parsedDiscount > 0 ? " / CR WIP (discount)" : ""}`
          : `DR Accounts Payable (2000) / CR Cash (1000)${parsedDiscount > 0 ? " / CR WIP (discount)" : ""}`}
        {isOwnerFunded && " \u2014 owner paid vendor directly; no company cash moves. Invoices marked Cleared immediately."}
        {!isOwnerFunded && !isCheck && " \u2014 invoices will be marked Cleared immediately."}
        {!isOwnerFunded && isCheck && " \u2014 invoices will be marked Released (use Mark Cleared when check clears bank)."}
        {parsedDiscount > 0 && (
          <span className="block mt-1 text-green-600">
            Discount of {fmt(parsedDiscount)} will credit WIP/CIP accounts, reducing job cost.
          </span>
        )}
      </div>

      {/* Footer */}
      <div className="flex items-center justify-between">
        <div>
          {selectedInvoices.size > 0 && (
            <div className="text-sm">
              <p className="text-gray-500">
                Gross: {fmt(selectedTotal)}
                {parsedDiscount > 0 && (
                  <span className="text-green-600 ml-2">
                    - {fmt(parsedDiscount)} discount
                  </span>
                )}
              </p>
              <p className="font-semibold text-gray-900">
                {isOwnerFunded ? "Net Owner Contribution" : "Net Check"}: {fmt(netTotal)}
              </p>
            </div>
          )}
        </div>
        <div className="flex gap-3">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800"
          >
            Cancel
          </button>
          <button
            onClick={handleSubmit}
            disabled={isPending || selectedInvoices.size === 0}
            className="px-5 py-2 bg-[#4272EF] text-white rounded-lg text-sm font-medium hover:bg-[#3461de] disabled:opacity-50 transition-colors"
          >
            {isPending
              ? "Processing..."
              : `Record Payment${selectedInvoices.size > 0 ? ` (${fmt(netTotal)})` : ""}`}
          </button>
        </div>
      </div>
    </Modal>
  );
}
