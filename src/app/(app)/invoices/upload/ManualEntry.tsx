"use client";

import { useState, useRef, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import Link from "next/link";
import { Upload, FileText, Loader2, Plus, Trash2 } from "lucide-react";
import { saveInvoice } from "@/app/actions/invoices";
import { Vendor, Project, Props, isPDF, fileSizeOk, codesForProject } from "./upload-shared";

// ─── Manual entry flow (no PDF) ───────────────────────────────────────────────

interface ManualLineItem {
  project_id: string;
  cost_code: string;
  description: string;
  amount: string;
}

const EMPTY_MANUAL_LINE: ManualLineItem = { project_id: "", cost_code: "", description: "", amount: "" };

function manualFieldClass(err = false) {
  return `w-full px-3 py-2 border rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#4272EF] focus:border-transparent ${err ? "border-red-400" : "border-gray-300"}`;
}

function ManualField({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 mb-1.5">
        {label}{required && <span className="text-red-500 ml-0.5">*</span>}
      </label>
      {children}
    </div>
  );
}

export default function ManualEntry({ projects, costCodes, vendors: initialVendors }: Props) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const supabase = createClient();

  const [vendorId, setVendorId] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceDate, setInvoiceDate] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [status, setStatus] = useState<"pending_review" | "approved" | "released" | "cleared" | "disputed" | "void">("pending_review");
  const [paymentMethod, setPaymentMethod] = useState<"" | "check" | "ach" | "wire" | "credit_card">("");
  const [pendingDraw, setPendingDraw] = useState(false);
  const [directCashPayment, setDirectCashPayment] = useState(false);
  const [lineItems, setLineItems] = useState<ManualLineItem[]>([{ ...EMPTY_MANUAL_LINE }]);

  // Detect Loan Interest cost codes (121/122) — drives the auto-draft callout
  const hasLoanInterestCode = lineItems.some((li) => li.cost_code === "121" || li.cost_code === "122");

  // Auto-clear directCashPayment when Loan Interest code is removed
  useEffect(() => {
    if (!hasLoanInterestCode && directCashPayment) {
      setDirectCashPayment(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasLoanInterestCode]);

  // Auto-set payment method to ACH when auto-draft is enabled
  useEffect(() => {
    if (directCashPayment && paymentMethod !== "ach") {
      setPaymentMethod("ach");
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [directCashPayment]);

  const showPaymentMethod = status === "released" || status === "cleared" || directCashPayment;
  const [vendors, setVendors] = useState<Vendor[]>(initialVendors);
  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const manualFileInputRef = useRef<HTMLInputElement>(null);

  // Handle return from vendor creation page
  useEffect(() => {
    const returnedVendorId = searchParams.get("vendorId");
    const returnedVendorName = searchParams.get("vendorName");
    const fromManual = searchParams.get("mode") === "manual";
    if (returnedVendorId && fromManual) {
      if (returnedVendorName) {
        setVendors((prev) => {
          if (prev.some((v) => v.id === returnedVendorId)) return prev;
          return [...prev, { id: returnedVendorId, name: returnedVendorName }].sort((a, b) => a.name.localeCompare(b.name));
        });
      }
      setVendorId(returnedVendorId);
    }
  }, [searchParams]);

  // Restore draft state when returning from vendor creation
  useEffect(() => {
    const draft = sessionStorage.getItem("invoice_manual_draft");
    if (draft && searchParams.get("vendorId") && searchParams.get("mode") === "manual") {
      try {
        const parsed = JSON.parse(draft);
        if (parsed.invoiceNumber) setInvoiceNumber(parsed.invoiceNumber);
        if (parsed.invoiceDate) setInvoiceDate(parsed.invoiceDate);
        if (parsed.dueDate) setDueDate(parsed.dueDate);
        if (parsed.status) setStatus(parsed.status);
        if (parsed.paymentMethod) setPaymentMethod(parsed.paymentMethod);
        if (typeof parsed.pendingDraw === "boolean") setPendingDraw(parsed.pendingDraw);
        if (typeof parsed.directCashPayment === "boolean") setDirectCashPayment(parsed.directCashPayment);
        if (parsed.lineItems?.length) setLineItems(parsed.lineItems);
      } catch { /* ignore */ }
      sessionStorage.removeItem("invoice_manual_draft");
    }
  }, [searchParams]);

  function updateLine(idx: number, key: keyof ManualLineItem, value: string) {
    setLineItems((prev) => prev.map((li, i) => (i === idx ? { ...li, [key]: value } : li)));
  }

  function updateLineProject(idx: number, newProjectId: string) {
    setLineItems((prev) =>
      prev.map((li, i) => {
        if (i !== idx) return li;
        const codes = codesForProject(newProjectId, projects, costCodes);
        const codeStillValid = codes.some((c) => c.code === li.cost_code);
        return { ...li, project_id: newProjectId, cost_code: codeStillValid ? li.cost_code : "" };
      })
    );
  }

  const lineTotal = lineItems.reduce((sum, li) => {
    const n = parseFloat(li.amount);
    return sum + (isNaN(n) ? 0 : n);
  }, 0);

  function handleCreateVendor() {
    sessionStorage.setItem("invoice_manual_draft", JSON.stringify({
      invoiceNumber, invoiceDate, dueDate, status, paymentMethod, pendingDraw, directCashPayment, lineItems,
    }));
    const params = new URLSearchParams();
    params.set("returnTo", "invoice-upload");
    params.set("mode", "manual");
    router.push(`/vendors/new?${params.toString()}`);
  }

  function validate(): string | null {
    if (!vendorId) return "A vendor must be selected. Use '+ Create new vendor' if the vendor isn't listed.";
    if (!invoiceDate) return "Invoice date is required";
    if (lineItems.some((li) => !li.cost_code || !li.amount)) return "Each line item needs a cost code and amount";
    if (lineItems.some((li) => isNaN(parseFloat(li.amount)) || parseFloat(li.amount) <= 0)) return "All amounts must be positive numbers";
    return null;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const err = validate();
    if (err) { setSubmitError(err); return; }
    setSubmitError(null);
    setSaving(true);

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { router.push("/login"); return; }

    const vendorName = vendors.find((v) => v.id === vendorId)?.name ?? "";

    // Dominant project = project on the largest line item (for display name)
    const dominantLine = lineItems.reduce((max, li) => {
      const a = parseFloat(li.amount) || 0;
      const b = parseFloat(max.amount) || 0;
      return a > b ? li : max;
    }, lineItems[0]);
    const dominantProject = projects.find((p) => p.id === dominantLine?.project_id) ?? null;

    // Default due_date to entry date if not provided (per CLAUDE.md business rule)
    const today = new Date().toISOString().split("T")[0];
    const resolvedDueDate = dueDate || today;

    // Optional PDF upload
    let uploadedPath: string | null = null;
    let uploadedName: string | null = null;
    if (file) {
      const fp = `${user.id}/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
      const { error: uploadError } = await supabase.storage
        .from("invoices")
        .upload(fp, file, { contentType: file.type || "application/pdf", upsert: false });
      if (uploadError) {
        setSubmitError(`File upload failed: ${uploadError.message}`);
        setSaving(false);
        return;
      }
      uploadedPath = fp;
      uploadedName = file.name;
    }

    // Route through saveInvoice so applyStatusTransition fires the correct JEs
    const result = await saveInvoice({
      vendor_id: vendorId,
      vendor_name: vendorName,
      invoice_number: invoiceNumber,
      invoice_date: invoiceDate,
      due_date: resolvedDueDate,
      source: "manual",
      file_path: uploadedPath,
      file_name_original: uploadedName,
      ai_confidence: "high",
      ai_notes: "",
      line_items: lineItems.map((li) => ({
        cost_code: li.cost_code,
        description: li.description,
        amount: parseFloat(li.amount) || 0,
        project_id: li.project_id || null,
      })),
      project_name: dominantProject?.name ?? "Company",
      status,
      pending_draw: pendingDraw && !directCashPayment,
      direct_cash_payment: directCashPayment,
      payment_method: paymentMethod || null,
    });

    if (result.error) {
      setSubmitError(result.error);
      setSaving(false);
      return;
    }

    router.push("/invoices");
  }

  function handleFileSelect(f: File | null) {
    if (!f) { setFile(null); setFileError(null); return; }
    if (!isPDF(f)) { setFileError("Only PDF files are supported."); return; }
    if (!fileSizeOk(f)) { setFileError("File must be under 20MB."); return; }
    setFileError(null);
    setFile(f);
  }

  return (
    <form onSubmit={handleSubmit} className="max-w-3xl mx-auto space-y-5">
      {/* Optional file attachment */}
      <section className="bg-white rounded-xl border border-gray-200 p-5">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-gray-700">Attachment <span className="text-gray-400 font-normal">(optional)</span></h2>
          {file && (
            <button type="button" onClick={() => { setFile(null); if (manualFileInputRef.current) manualFileInputRef.current.value = ""; }}
              className="text-xs text-gray-400 hover:text-red-500">Remove</button>
          )}
        </div>
        <input ref={manualFileInputRef} type="file" accept=".pdf,application/pdf" className="hidden"
          onChange={(e) => handleFileSelect(e.target.files?.[0] ?? null)} />
        {file ? (
          <div className="flex items-center gap-3 px-3 py-2.5 border border-green-200 bg-green-50 rounded-lg">
            <FileText size={16} className="text-green-600 shrink-0" />
            <span className="flex-1 text-sm text-gray-800 truncate">{file.name}</span>
            <span className="text-xs text-gray-500">{(file.size / 1024).toFixed(0)} KB</span>
            <button type="button" onClick={() => manualFileInputRef.current?.click()}
              className="text-xs text-[#4272EF] hover:underline">Change</button>
          </div>
        ) : (
          <button type="button" onClick={() => manualFileInputRef.current?.click()}
            className="w-full flex items-center justify-center gap-2 px-3 py-3 border border-dashed border-gray-300 rounded-lg text-sm text-gray-600 hover:border-gray-400 hover:bg-gray-50 transition-colors">
            <Upload size={15} className="text-gray-400" />
            Attach invoice PDF (optional, up to 20MB)
          </button>
        )}
        {fileError && <p className="mt-2 text-xs text-red-600">{fileError}</p>}
      </section>

      {/* Invoice details */}
      <section className="bg-white rounded-xl border border-gray-200 p-5 space-y-4">
        <h2 className="text-sm font-semibold text-gray-700">Invoice Details</h2>

        <ManualField label="Vendor" required>
          <select value={vendorId} onChange={(e) => setVendorId(e.target.value)} className={manualFieldClass(!vendorId && !!submitError)}>
            <option value="">— Select vendor —</option>
            {vendors.map((v) => (
              <option key={v.id} value={v.id}>{v.name}</option>
            ))}
          </select>
          <button type="button" onClick={handleCreateVendor}
            className="inline-block mt-1 text-xs text-[#4272EF] hover:underline">
            + Create new vendor
          </button>
        </ManualField>

        <div className="grid grid-cols-3 gap-4">
          <ManualField label="Invoice Number">
            <input type="text" value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} placeholder="INV-001" className={manualFieldClass()} />
          </ManualField>
          <ManualField label="Invoice Date" required>
            <input type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} className={manualFieldClass(!invoiceDate && !!submitError)} />
          </ManualField>
          <ManualField label="Due Date">
            <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={manualFieldClass()} />
          </ManualField>
        </div>

        <div className={`grid ${showPaymentMethod ? "grid-cols-2" : "grid-cols-1"} gap-4`}>
          <ManualField label="Status">
            <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className={manualFieldClass()}>
              <option value="pending_review">Pending Review</option>
              <option value="approved">Approved</option>
              <option value="released">Released</option>
              <option value="cleared">Cleared</option>
              <option value="disputed">Disputed</option>
              <option value="void">Void</option>
            </select>
            {status !== "pending_review" && status !== "disputed" && (
              <p className="mt-1 text-xs text-amber-700">
                Saving with this status will automatically post the corresponding journal entries to the ledger.
              </p>
            )}
          </ManualField>
          {showPaymentMethod && (
            <ManualField label="Payment Method" required={status === "released" || status === "cleared"}>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as typeof paymentMethod)}
                disabled={directCashPayment}
                className={manualFieldClass()}
              >
                <option value="">— Select payment method —</option>
                <option value="check">Check</option>
                <option value="ach">ACH / Auto-Draft</option>
                <option value="wire">Wire</option>
                <option value="credit_card">Credit Card</option>
              </select>
              {directCashPayment && (
                <p className="mt-1 text-xs text-gray-500">
                  Auto-set to ACH because bank auto-draft is enabled.
                </p>
              )}
            </ManualField>
          )}
        </div>

        <label className="flex items-center gap-2.5 cursor-pointer">
          <input
            type="checkbox"
            checked={pendingDraw && !directCashPayment}
            onChange={(e) => setPendingDraw(e.target.checked)}
            disabled={directCashPayment}
            className="w-4 h-4 rounded accent-[#4272EF] disabled:opacity-40"
          />
          <span className={`text-sm ${directCashPayment ? "text-gray-400" : "text-gray-700"}`}>
            Include in pending draw request
          </span>
        </label>
      </section>

      {/* Line items */}
      <section className="bg-white rounded-xl border border-gray-200 p-5">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-gray-700">Line Items</h2>
          <span className="text-xs text-gray-400">
            Running total: <span className="font-medium text-gray-700">${lineTotal.toFixed(2)}</span>
          </span>
        </div>

        <div className="space-y-2">
          <div className="grid grid-cols-[180px_180px_1fr_110px_32px] gap-2 px-1">
            <span className="text-xs font-medium text-gray-400 uppercase tracking-wide">Project</span>
            <span className="text-xs font-medium text-gray-400 uppercase tracking-wide">Cost Code</span>
            <span className="text-xs font-medium text-gray-400 uppercase tracking-wide">Description</span>
            <span className="text-xs font-medium text-gray-400 uppercase tracking-wide">Amount</span>
            <span />
          </div>

          {lineItems.map((li, idx) => {
            const lineCodes = codesForProject(li.project_id, projects, costCodes);
            return (
              <div key={idx} className="grid grid-cols-[180px_180px_1fr_110px_32px] gap-2 items-center">
                <select value={li.project_id} onChange={(e) => updateLineProject(idx, e.target.value)} className={manualFieldClass()}>
                  <option value="">— G&A —</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
                <select value={li.cost_code} onChange={(e) => updateLine(idx, "cost_code", e.target.value)}
                  className={manualFieldClass(!li.cost_code && !!submitError)}>
                  <option value="">— Code —</option>
                  {lineCodes.map((cc) => (
                    <option key={cc.code} value={cc.code}>{cc.code} – {cc.name}</option>
                  ))}
                </select>
                <input type="text" value={li.description} onChange={(e) => updateLine(idx, "description", e.target.value)}
                  placeholder="Description" className={manualFieldClass()} />
                <input type="number" step="0.01" min="0" value={li.amount} onChange={(e) => updateLine(idx, "amount", e.target.value)}
                  placeholder="0.00" className={manualFieldClass(!li.amount && !!submitError)} />
                <button type="button" onClick={() => setLineItems((p) => p.filter((_, i) => i !== idx))}
                  disabled={lineItems.length === 1}
                  className="text-gray-300 hover:text-red-500 transition-colors disabled:opacity-30 disabled:cursor-not-allowed">
                  <Trash2 size={15} />
                </button>
              </div>
            );
          })}
        </div>

        <button type="button" onClick={() => setLineItems((p) => [...p, { ...EMPTY_MANUAL_LINE }])}
          className="mt-3 flex items-center gap-1.5 text-sm text-[#4272EF] hover:text-[#3461de]">
          <Plus size={15} />
          Add line item
        </button>
      </section>

      {/* Auto-draft callout — surfaces when cost code 121/122 is selected */}
      {hasLoanInterestCode && (
        <section className="bg-amber-50 rounded-xl border-2 border-amber-300 p-5">
          <label className="flex items-start gap-3 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={directCashPayment}
              onChange={(e) => {
                setDirectCashPayment(e.target.checked);
                if (e.target.checked) setPendingDraw(false);
              }}
              className="mt-0.5 w-4 h-4 rounded border-amber-400 accent-[#4272EF]"
            />
            <div className="flex-1">
              <span className="text-sm font-semibold text-amber-900">
                Loan Interest detected — is this bank auto-drafted from your operating account?
              </span>
              <p className="text-xs text-amber-800 mt-1">
                Check this box if your bank pulls the interest directly (most construction loans). On approval, posts
                DR WIP/CIP / CR Cash as a single entry — skips AP and draw. Payment date is set to today.
              </p>
            </div>
          </label>
        </section>
      )}

      {submitError && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-4 py-3">{submitError}</div>
      )}

      <div className="flex items-center justify-between pb-6">
        <Link href="/invoices" className="px-4 py-2.5 border border-gray-300 text-gray-600 rounded-lg text-sm font-medium hover:bg-gray-50">
          Cancel
        </Link>
        <button type="submit" disabled={saving}
          className="px-6 py-2.5 bg-[#4272EF] text-white rounded-lg text-sm font-medium hover:bg-[#3461de] disabled:opacity-60 flex items-center gap-2">
          {saving ? <><Loader2 size={14} className="animate-spin" /> Saving…</> : "Save Invoice"}
        </button>
      </div>
    </form>
  );
}
