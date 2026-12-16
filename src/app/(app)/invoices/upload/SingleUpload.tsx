"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import Link from "next/link";
import { Upload, FileText, Sparkles, Loader2, CheckCircle2, AlertTriangle } from "lucide-react";
import type { ExtractedInvoiceData } from "@/app/api/invoices/extract/route";
import {
  Vendor,
  Props,
  SingleStep,
  InvoiceReviewItem,
  isPDF,
  fileSizeOk,
  emptyReviewItem,
  extractedToReviewItem,
  InvoiceCard,
  PdfPane,
} from "./upload-shared";

// ─── Single-file upload flow ──────────────────────────────────────────────────

export default function SingleUpload({ projects, costCodes, vendors: initialVendors, hasAI }: Props) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const supabase = createClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const objectUrlRef = useRef<string | null>(null);

  const [step, setStep] = useState<SingleStep>("upload");
  const [dragging, setDragging] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filePath, setFilePath] = useState<string>("");
  const [invoiceItems, setInvoiceItems] = useState<InvoiceReviewItem[]>([]);
  const [expandedSet, setExpandedSet] = useState<Set<number>>(new Set([0]));
  const [vendors, setVendors] = useState<Vendor[]>(initialVendors);

  // Handle return from vendor creation page
  useEffect(() => {
    const returnedVendorId = searchParams.get("vendorId");
    const returnedVendorName = searchParams.get("vendorName");
    const vendorCardIdx = searchParams.get("vendorCardIdx");
    if (returnedVendorId && vendorCardIdx != null) {
      // Add the new vendor to the local list
      if (returnedVendorName) {
        setVendors((prev) => {
          if (prev.some((v) => v.id === returnedVendorId)) return prev;
          return [...prev, { id: returnedVendorId, name: returnedVendorName }].sort((a, b) => a.name.localeCompare(b.name));
        });
      }
      // Set vendor_id on the relevant invoice card
      const idx = parseInt(vendorCardIdx, 10);
      setInvoiceItems((items) => items.map((item, i) => i === idx ? { ...item, vendor_id: returnedVendorId } : item));
    }
  }, [searchParams]);

  // Cleanup object URL on unmount
  useEffect(() => {
    return () => { if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current); };
  }, []);

  const handleFile = useCallback((f: File) => {
    if (!isPDF(f)) { setError("Only PDF files are supported."); return; }
    if (!fileSizeOk(f)) { setError("File must be under 20MB."); return; }
    setError(null);
    setFile(f);
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    const url = URL.createObjectURL(f);
    objectUrlRef.current = url;
    setObjectUrl(url);
  }, []);

  function toggleExpanded(idx: number) {
    setExpandedSet((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  }

  function setItemField(idx: number, field: keyof InvoiceReviewItem, value: string) {
    setInvoiceItems((items) => items.map((item, i) => i === idx ? { ...item, [field]: value } : item));
  }

  async function handleUpload() {
    if (!file) return;
    setUploading(true);
    setError(null);

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { router.push("/login"); return; }

    // Upload file to storage
    const fp = `${user.id}/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
    const { error: uploadError } = await supabase.storage
      .from("invoices")
      .upload(fp, file, { contentType: "application/pdf", upsert: false });
    if (uploadError) { setError(`Upload failed: ${uploadError.message}`); setUploading(false); return; }
    setFilePath(fp);
    setUploading(false);

    let items: InvoiceReviewItem[] = [];
    let extractionFailed = false;

    if (hasAI) {
      setStep("extracting");
      try {
        const fd = new FormData();
        fd.append("file", file);
        fd.append("projects", JSON.stringify(
          projects.map((p) => ({
            id: p.id, name: p.name, type: p.project_type,
            address: p.address ?? null, subdivision: p.subdivision ?? null,
            block: p.block ?? null, lot: p.lot ?? null,
          }))
        ));
        const res = await fetch("/api/invoices/extract", { method: "POST", body: fd });
        const data = await res.json();
        if (!data.error && data.invoices?.length) {
          items = (data.invoices as ExtractedInvoiceData[]).map((inv) => extractedToReviewItem(inv));
        } else {
          extractionFailed = true;
        }
      } catch {
        extractionFailed = true;
      }
    }

    if (!items.length) {
      items = [emptyReviewItem()];
      if (extractionFailed) {
        items[0].ai_notes = "AI extraction failed — please fill in the details from the PDF on the right.";
        items[0].ai_confidence = "low";
      }
    }

    setInvoiceItems(items);
    setExpandedSet(new Set(items.slice(0, 5).map((_, i) => i)));
    setStep("review");
  }

  function handleCreateVendor(cardIdx: number) {
    // Save draft state so we can restore it when returning
    sessionStorage.setItem("invoice_upload_draft", JSON.stringify({
      step, filePath, invoiceItems, expandedSet: Array.from(expandedSet),
    }));
    const item = invoiceItems[cardIdx];
    const params = new URLSearchParams();
    if (item.vendor) params.set("name", item.vendor);
    params.set("returnTo", "invoice-upload");
    params.set("vendorCardIdx", String(cardIdx));
    router.push(`/vendors/new?${params.toString()}`);
  }

  // Restore draft state when returning from vendor creation
  useEffect(() => {
    const draft = sessionStorage.getItem("invoice_upload_draft");
    if (draft && searchParams.get("vendorId")) {
      try {
        const parsed = JSON.parse(draft);
        if (parsed.step) setStep(parsed.step);
        if (parsed.filePath) setFilePath(parsed.filePath);
        if (parsed.invoiceItems?.length) setInvoiceItems(parsed.invoiceItems);
        if (parsed.expandedSet?.length) setExpandedSet(new Set(parsed.expandedSet));
      } catch { /* ignore parse errors */ }
      sessionStorage.removeItem("invoice_upload_draft");
    }
  }, [searchParams]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!filePath || !file) return;

    // Validate all invoices have a vendor selected
    for (let i = 0; i < invoiceItems.length; i++) {
      if (!invoiceItems[i].vendor_id) {
        setError(`Invoice ${invoiceItems.length > 1 ? `${i + 1}: ` : ""}A vendor must be selected. Use "+ Create new vendor" if the vendor isn't listed.`);
        return;
      }
    }

    setSaving(true);
    setError(null);

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { router.push("/login"); return; }

    const errors: string[] = [];

    for (let i = 0; i < invoiceItems.length; i++) {
      const item = invoiceItems[i];
      const vendorName = vendors.find((v) => v.id === item.vendor_id)?.name ?? item.vendor;

      const { data: invoice, error: insertError } = await supabase
        .from("invoices")
        .insert({
          project_id: item.project_id || null,
          user_id: user.id,
          file_path: filePath,
          file_name: file.name,
          vendor_id: item.vendor_id || null,
          vendor: vendorName || null,
          invoice_number: item.invoice_number || null,
          invoice_date: item.invoice_date || null,
          due_date: item.due_date || null,
          amount: parseFloat(item.amount) || null,
          total_amount: parseFloat(item.amount) || null,
          ai_notes: item.ai_notes || null,
          ai_confidence: (item.ai_confidence as "high" | "medium" | "low") || null,
          processed: true,
          status: "pending_review",
          source: "upload",
        })
        .select("id")
        .single();

      if (insertError || !invoice) {
        errors.push(`Invoice ${i + 1}: ${insertError?.message ?? "Unknown error"}`);
        continue;
      }

      // Build line items from line_items array, or fall back to primary cost_code
      const lineItemsToSave: { cost_code: string | null; description: string; amount: number }[] = [];

      if (item.line_items.length > 0) {
        // Use extracted line items, ensuring cost_code is set (fall back to primary if missing)
        item.line_items.forEach((li) => {
          lineItemsToSave.push({
            cost_code: li.cost_code || item.cost_code || null,
            description: li.description || "",
            amount: li.amount || 0,
          });
        });
      } else if (item.cost_code || item.amount) {
        // Single-line invoice
        lineItemsToSave.push({
          cost_code: item.cost_code || null,
          description: vendors.find((v) => v.id === item.vendor_id)?.name || item.vendor || "Invoice",
          amount: parseFloat(item.amount) || 0,
        });
      }

      if (lineItemsToSave.length > 0) {
        await supabase.from("invoice_line_items").insert(
          lineItemsToSave.map((li) => ({
            invoice_id: invoice.id,
            cost_code: li.cost_code,
            description: li.description,
            amount: li.amount,
            project_id: item.project_id || null,
          }))
        );
      }
    }

    if (errors.length > 0) {
      setError(`Save failed: ${errors.join("; ")}`);
      setSaving(false);
      return;
    }

    router.push("/invoices");
  }

  const showPdf = objectUrl && file;

  return (
    <div className={showPdf ? "flex gap-6 items-start" : ""}>
      {/* Form panel */}
      <div className={showPdf ? "w-[480px] shrink-0" : "w-full"}>
        <div className="bg-white rounded-xl border border-gray-200 p-6">
          {/* Step indicators */}
          <div className="flex items-center gap-2 mb-6">
            {(["upload", "extracting", "review"] as SingleStep[]).map((s, i) => {
              const done = (step === "review" && s !== "review") || (step === "extracting" && s === "upload");
              const active = step === s;
              return (
                <div key={s} className="flex items-center gap-2">
                  {i > 0 && <div className={`h-px w-8 ${done ? "bg-[#4272EF]" : "bg-gray-200"}`} />}
                  <div className={`flex items-center gap-1.5 text-xs font-medium ${active ? "text-[#4272EF]" : done ? "text-green-600" : "text-gray-400"}`}>
                    <div
                      className="w-5 h-5 rounded-full flex items-center justify-center text-xs"
                      style={{
                        backgroundColor: active
                          ? "var(--brand-blue)"
                          : done
                            ? "var(--status-complete)"
                            : "#E5E7EB",
                        color: active || done ? "#fff" : "var(--text-muted)",
                      }}
                    >
                      {done ? <CheckCircle2 size={12} /> : i + 1}
                    </div>
                    {["Upload", "Extract", "Review"][i]}
                  </div>
                </div>
              );
            })}
          </div>

          {step === "upload" && (
            <div className="space-y-5">
              <h2 className="text-lg font-semibold text-gray-900">Upload Invoice PDF</h2>
              <div
                onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => { e.preventDefault(); setDragging(false); const f = e.dataTransfer.files[0]; if (f) handleFile(f); }}
                onClick={() => fileInputRef.current?.click()}
                className={`border-2 border-dashed rounded-xl p-10 text-center cursor-pointer transition-colors ${dragging ? "border-[#4272EF] bg-blue-50" : file ? "border-green-400 bg-green-50" : "border-gray-300 hover:border-gray-400"}`}
              >
                <input ref={fileInputRef} type="file" accept=".pdf,application/pdf" className="hidden"
                  onChange={(e) => e.target.files?.[0] && handleFile(e.target.files[0])} />
                {file ? (
                  <div className="flex flex-col items-center gap-2">
                    <FileText size={36} className="text-green-500" />
                    <p className="font-medium text-gray-800">{file.name}</p>
                    <p className="text-sm text-gray-400">{(file.size / 1024).toFixed(0)} KB · Click to change</p>
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-2">
                    <Upload size={36} className="text-gray-400" />
                    <p className="font-medium text-gray-700">Drop a PDF here, or click to browse</p>
                    <p className="text-sm text-gray-400">Single or multi-page PDF up to 20MB</p>
                  </div>
                )}
              </div>
              {hasAI && (
                <div className="flex items-center gap-2 bg-blue-50 text-[#4272EF] text-sm px-4 py-2.5 rounded-lg">
                  <Sparkles size={15} />
                  AI will extract details and assign cost codes. Multi-invoice PDFs are supported.
                </div>
              )}
              {error && <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>}
              <button onClick={handleUpload} disabled={!file || uploading}
                className="w-full py-2.5 rounded-lg text-sm font-medium text-white disabled:opacity-50 transition-colors flex items-center justify-center gap-2"
                style={{ backgroundColor: "#4272EF" }}>
                {uploading ? <><Loader2 size={16} className="animate-spin" /> Uploading…</> : "Upload & Continue"}
              </button>
            </div>
          )}

          {step === "extracting" && (
            <div className="py-12 text-center">
              <Loader2 size={40} className="animate-spin mx-auto mb-4" style={{ color: "#4272EF" }} />
              <h2 className="text-lg font-semibold text-gray-900 mb-2">Reading invoice…</h2>
              <p className="text-gray-500 text-sm">AI is extracting details. Multi-invoice PDFs will show each separately.</p>
            </div>
          )}

          {step === "review" && (
            <form onSubmit={handleSave} className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-semibold text-gray-900">
                  Review & Save
                  {invoiceItems.length > 1 && (
                    <span className="ml-2 text-sm font-normal text-gray-500">
                      — {invoiceItems.length} invoices found
                    </span>
                  )}
                </h2>
              </div>

              {invoiceItems.map((item, idx) => (
                <InvoiceCard
                  key={idx}
                  item={item}
                  idx={idx}
                  total={invoiceItems.length}
                  projects={projects}
                  costCodes={costCodes}
                  vendors={vendors}
                  expanded={expandedSet.has(idx)}
                  onToggle={() => toggleExpanded(idx)}
                  onChange={(field, value) => setItemField(idx, field, value)}
                  onCreateVendor={handleCreateVendor}
                />
              ))}

              {error && (
                <div className="flex items-start gap-2 text-sm text-red-700 bg-red-50 rounded-lg px-3 py-2">
                  <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                  {error}
                </div>
              )}
              <div className="flex gap-3 pt-2">
                <button type="submit" disabled={saving}
                  className="flex-1 py-2 px-4 rounded-lg text-sm font-medium text-white disabled:opacity-50 transition-colors"
                  style={{ backgroundColor: "#4272EF" }}>
                  {saving
                    ? "Saving…"
                    : invoiceItems.length > 1
                      ? `Save All ${invoiceItems.length} Invoices`
                      : "Save Invoice"}
                </button>
                <Link href="/invoices" className="px-4 py-2 border border-gray-300 rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-50 transition-colors">
                  Cancel
                </Link>
              </div>
            </form>
          )}
        </div>
      </div>

      {/* PDF viewer panel */}
      {showPdf && <PdfPane objectUrl={objectUrl} fileName={file.name} />}
    </div>
  );
}
