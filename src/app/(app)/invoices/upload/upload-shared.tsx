"use client";

import { createClient } from "@/lib/supabase/client";
import { Upload, FileText, Sparkles, AlertTriangle, ChevronDown, ChevronUp } from "lucide-react";
import type { ExtractedInvoiceData } from "@/app/api/invoices/extract/route";
import { saveInvoice } from "@/app/actions/invoices";

export interface CostCode { code: string; category: string; name: string; project_type: "home_construction" | "land_development" | "general_admin" | null; }
export interface Vendor { id: string; name: string; }
export interface Project {
  id: string;
  name: string;
  project_type: string;
  address?: string | null;
  subdivision?: string | null;
  block?: string | null;
  lot?: string | null;
}
export interface Props { projects: Project[]; costCodes: CostCode[]; vendors: Vendor[]; hasAI: boolean; }

export type SingleStep = "upload" | "extracting" | "review";

export type BatchStatus = "queued" | "uploading" | "extracting" | "done" | "error";
export interface BatchItem {
  file: File;
  status: BatchStatus;
  error?: string;
  invoiceCount?: number;
}

export interface InvoiceReviewItem {
  project_id: string;
  cost_code: string;          // primary code shown in review; written to line_items on save
  vendor: string;             // AI-extracted vendor name (display only)
  vendor_id: string;          // selected vendor from dropdown
  invoice_number: string;
  invoice_date: string;
  amount: string;
  due_date: string;
  ai_notes: string;
  ai_confidence: "high" | "medium" | "low" | "";
  line_items: { cost_code: string; description: string; amount: number }[];
  /** AI-extracted name that couldn't be resolved to a real vendor. Empty once user picks / creates. */
  vendor_unmatched_name: string;
  /** Cost codes from the extraction that don't exist in the master list. */
  invalid_cost_codes: string[];
}

// ─── helpers ─────────────────────────────────────────────────────────────────

export function isPDF(f: File) { return f.type.includes("pdf") || f.name.toLowerCase().endsWith(".pdf"); }
export function fileSizeOk(f: File) { return f.size <= 20 * 1024 * 1024; }

export const MULTI_PROJECT = "__multiple__";

export function emptyReviewItem(): InvoiceReviewItem {
  return { project_id: "", cost_code: "", vendor: "", vendor_id: "", invoice_number: "", invoice_date: "", amount: "", due_date: "", ai_notes: "", ai_confidence: "", line_items: [], vendor_unmatched_name: "", invalid_cost_codes: [] };
}

export function extractedToReviewItem(inv: ExtractedInvoiceData): InvoiceReviewItem {
  const vendorName = inv.vendor ?? "";
  // Vendor matching now happens server-side in /api/invoices/extract so both the
  // manual upload path and the Gmail ingestion path use the same algorithm.
  const vendorId = inv.vendor_id ?? "";
  const firstValidLine = (inv.line_items ?? []).find((li) => li.cost_code_valid);
  return {
    project_id: inv.project_id ?? "",
    cost_code: firstValidLine?.cost_code ?? inv.line_items?.[0]?.cost_code ?? "",
    vendor: vendorName,
    vendor_id: vendorId,
    invoice_number: inv.invoice_number ?? "",
    invoice_date: inv.invoice_date ?? "",
    amount: inv.total_amount != null ? String(inv.total_amount) : "",
    due_date: inv.due_date ?? "",
    ai_notes: inv.ai_notes ?? "",
    ai_confidence: inv.ai_confidence ?? "",
    line_items: (inv.line_items ?? []).map((li) => ({
      // Drop invalid codes so the reviewer is forced to pick from the dropdown
      // instead of silently carrying through an AI-invented code that would
      // fail validation at save time.
      cost_code: li.cost_code_valid ? li.cost_code : "",
      description: li.description ?? "",
      amount: li.amount ?? 0,
    })),
    vendor_unmatched_name: inv.vendor_unmatched_name ?? (vendorId ? "" : vendorName),
    invalid_cost_codes: inv.invalid_cost_codes ?? [],
  };
}

export async function uploadAndExtract(
  supabase: ReturnType<typeof createClient>,
  file: File,
  projectId: string,
  hasAI: boolean,
  userId: string,
  allProjects?: Project[],
): Promise<{ invoiceCount: number }> {
  const filePath = `${userId}/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
  const { error: uploadError } = await supabase.storage
    .from("invoices")
    .upload(filePath, file, { contentType: "application/pdf", upsert: false });
  if (uploadError) throw new Error(`Upload failed: ${uploadError.message}`);

  const isMulti = projectId === MULTI_PROJECT;

  if (!hasAI) {
    const { error } = await supabase.from("invoices").insert({
      project_id: isMulti ? null : (projectId || null),
      user_id: userId,
      file_path: filePath,
      file_name: file.name,
      processed: false,
      status: "pending_review",
      source: "upload",
    });
    if (error) throw new Error(`DB error: ${error.message}`);
    return { invoiceCount: 1 };
  }

  const fd = new FormData();
  fd.append("file", file);
  if (allProjects?.length) {
    fd.append("projects", JSON.stringify(allProjects.map((p) => ({
      id: p.id, name: p.name, type: p.project_type,
      address: p.address ?? null, subdivision: p.subdivision ?? null,
      block: p.block ?? null, lot: p.lot ?? null,
    }))));
  }
  const res = await fetch("/api/invoices/extract", { method: "POST", body: fd });
  const data = await res.json();
  if (data.error) throw new Error(data.error);

  const invoices: ExtractedInvoiceData[] = data.invoices ?? [];
  if (!invoices.length) throw new Error("No invoice data extracted");

  let created = 0;
  for (const inv of invoices) {
    // Fall back to the AI-matched project when the user didn't pick one —
    // otherwise the extraction's match was silently discarded and the AP list
    // showed a blank project until an edit/save round trip re-derived it.
    const resolvedProjectId = isMulti
      ? (inv.project_id || null)
      : (projectId || inv.project_id || null);

    // Stamp the dominant (largest valid-coded) line's cost code on the invoice
    // header — the AP list reads the header's cost_code_id, and saveInvoice/
    // updateInvoice do the same thing on their paths.
    const validLines = (inv.line_items ?? []).filter((li) => li.cost_code_valid && li.cost_code);
    const dominantLine = validLines.length
      ? validLines.reduce((max, li) => ((li.amount ?? 0) > (max.amount ?? 0) ? li : max))
      : null;
    let dominantCodeId: string | null = null;
    if (dominantLine) {
      const { data: codeRow } = await supabase
        .from("cost_codes")
        .select("id")
        .eq("code", String(parseInt(String(dominantLine.cost_code)) || 0))
        .is("user_id", null)
        .maybeSingle();
      dominantCodeId = codeRow?.id ?? null;
    }

    const projectName = resolvedProjectId
      ? allProjects?.find((p) => p.id === resolvedProjectId)?.name ?? null
      : null;
    const displayName = [
      inv.vendor || "Unknown Vendor",
      dominantLine?.cost_code ?? "—",
      projectName || "Company",
      inv.invoice_number || "—",
    ].join(" – ");

    const { data: record, error: insertError } = await supabase.from("invoices").insert({
      project_id: resolvedProjectId,
      cost_code_id: dominantCodeId,
      user_id: userId,
      file_path: filePath,
      file_name: displayName,
      vendor_id: inv.vendor_id || null,
      vendor: inv.vendor || null,
      invoice_number: inv.invoice_number || null,
      invoice_date: inv.invoice_date || null,
      due_date: (() => {
        let dd = inv.due_date || null;
        if (inv.invoice_date && dd) {
          const minDue = new Date(inv.invoice_date + "T00:00:00");
          minDue.setDate(minDue.getDate() + 7);
          const minDueStr = minDue.toISOString().split("T")[0];
          if (dd < minDueStr) dd = minDueStr;
        } else if (inv.invoice_date && !dd) {
          const minDue = new Date(inv.invoice_date + "T00:00:00");
          minDue.setDate(minDue.getDate() + 7);
          dd = minDue.toISOString().split("T")[0];
        }
        return dd;
      })(),
      amount: inv.total_amount || null,
      total_amount: inv.total_amount || null,
      ai_notes: inv.ai_notes || null,
      ai_confidence: inv.ai_confidence || null,
      processed: true,
      status: "pending_review",
      source: "upload",
    }).select("id").single();

    if (!insertError && record) {
      created++;
      const lineItems = inv.line_items?.length ? inv.line_items : [];
      if (lineItems.length) {
        await supabase.from("invoice_line_items").insert(
          lineItems.map((li) => ({
            invoice_id: record.id,
            // Drop invalid codes so reviewers see a blank code (not an
            // AI-invented one) and are forced to pick from the dropdown.
            cost_code: li.cost_code_valid ? li.cost_code : null,
            description: li.description || "",
            amount: li.amount || 0,
            project_id: resolvedProjectId,
          }))
        );
      }
    }
  }

  return { invoiceCount: created };
}

// ─── Confidence badge ─────────────────────────────────────────────────────────

export function ConfidenceBadge({ confidence }: { confidence: string }) {
  if (!confidence) return null;
  return (
    <span className={`inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full font-medium ${
      confidence === "high" ? "text-green-700 bg-green-50" :
      confidence === "medium" ? "text-amber-700 bg-amber-50" :
      "text-red-700 bg-red-50"}`}>
      <Sparkles size={11} /> AI {confidence} confidence
    </span>
  );
}

// ─── Single invoice review card ───────────────────────────────────────────────

export function InvoiceCard({
  item, idx, total, projects, costCodes, vendors, expanded, onToggle, onChange, onCreateVendor,
}: {
  item: InvoiceReviewItem;
  idx: number;
  total: number;
  projects: Project[];
  costCodes: CostCode[];
  vendors: Vendor[];
  expanded: boolean;
  onToggle: () => void;
  onChange: (field: keyof InvoiceReviewItem, value: string) => void;
  onCreateVendor: (idx: number) => void;
}) {
  const landCodes = costCodes.filter((c) => c.project_type === "land_development");
  const homeCodes = costCodes.filter((c) => c.project_type === "home_construction");
  const gaCodes   = costCodes.filter((c) => c.project_type === "general_admin");

  return (
    <div className={`border rounded-xl overflow-hidden ${item.ai_confidence === "low" ? "border-red-300" : "border-gray-200"}`}>
      <button type="button" onClick={onToggle}
        className="w-full flex items-center gap-3 px-4 py-3 bg-gray-50 hover:bg-gray-100 transition-colors text-left">
        {total > 1 && (
          <span className="text-xs font-semibold text-gray-500 uppercase shrink-0">Invoice {idx + 1} of {total}</span>
        )}
        <ConfidenceBadge confidence={item.ai_confidence} />
        {(item.vendor_id ? vendors.find((v) => v.id === item.vendor_id)?.name : item.vendor) && (
          <span className="text-sm font-medium text-gray-800 truncate">
            {item.vendor_id ? vendors.find((v) => v.id === item.vendor_id)?.name : item.vendor}
          </span>
        )}
        {item.invoice_number && <span className="text-xs text-gray-400">#{item.invoice_number}</span>}
        {item.amount && (
          <span className="ml-auto text-sm font-semibold text-gray-800 shrink-0">
            ${parseFloat(item.amount).toLocaleString("en-US", { minimumFractionDigits: 2 })}
          </span>
        )}
        <span className="text-gray-400 shrink-0 ml-2">{expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}</span>
      </button>

      {expanded && (
        <div className="p-4 space-y-4 border-t border-gray-100">
          {item.ai_confidence === "low" && (
            <div className="flex items-center gap-2 bg-red-50 text-red-700 text-sm px-3 py-2 rounded-lg">
              <AlertTriangle size={14} /> Low confidence — review all fields carefully before saving.
            </div>
          )}

          {!item.vendor_id && item.vendor_unmatched_name && (
            <div className="flex items-start gap-2 bg-red-50 border border-red-200 text-red-800 text-sm px-3 py-2 rounded-lg">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" />
              <div className="flex-1">
                <div className="font-medium">
                  Vendor &ldquo;{item.vendor_unmatched_name}&rdquo; is not in your vendor list.
                </div>
                <div className="text-xs mt-0.5">
                  Pick an existing vendor below, or{" "}
                  <button
                    type="button"
                    onClick={() => onCreateVendor(idx)}
                    className="underline font-medium"
                  >
                    create &ldquo;{item.vendor_unmatched_name}&rdquo; as a new vendor
                  </button>
                  {" "}before saving.
                </div>
              </div>
            </div>
          )}

          {item.invalid_cost_codes.length > 0 && (
            <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 text-amber-800 text-sm px-3 py-2 rounded-lg">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" />
              <div className="flex-1">
                <div className="font-medium">
                  Unknown cost code{item.invalid_cost_codes.length > 1 ? "s" : ""} from AI: {item.invalid_cost_codes.join(", ")}
                </div>
                <div className="text-xs mt-0.5">
                  Pick a valid cost code from the dropdown before saving.
                </div>
              </div>
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Project</label>
            <select value={item.project_id} onChange={(e) => onChange("project_id", e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#4272EF]">
              <option value="">— G&A (no project) —</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Vendor</label>
              <select value={item.vendor_id} onChange={(e) => onChange("vendor_id", e.target.value)}
                className={`w-full px-3 py-2 border rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#4272EF] ${!item.vendor_id && item.vendor ? "border-amber-400" : "border-gray-300"}`}>
                <option value="">— Select vendor —</option>
                {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select>
              <button type="button" onClick={() => onCreateVendor(idx)} className="mt-1 text-xs text-[#4272EF] hover:underline">
                + Create new vendor
              </button>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Invoice Number</label>
              <input type="text" value={item.invoice_number} onChange={(e) => onChange("invoice_number", e.target.value)}
                placeholder="e.g. INV-0042"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#4272EF]" />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Invoice Date</label>
              <input type="date" value={item.invoice_date} onChange={(e) => onChange("invoice_date", e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#4272EF]" />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Amount ($)</label>
              <input type="number" min="0" step="0.01" value={item.amount} onChange={(e) => onChange("amount", e.target.value)}
                placeholder="0.00"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#4272EF]" />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Due Date</label>
              <input type="date" value={item.due_date} onChange={(e) => onChange("due_date", e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#4272EF]" />
            </div>
            <div>
              <label className={`block text-sm font-medium mb-1 ${item.ai_confidence === "low" ? "text-red-600" : "text-gray-700"}`}>
                Cost Code {item.ai_confidence === "low" && "(⚠ review required)"}
              </label>
              <select value={item.cost_code} onChange={(e) => onChange("cost_code", e.target.value)}
                className={`w-full px-3 py-2 border rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#4272EF] ${item.ai_confidence === "low" ? "border-red-400" : "border-gray-300"}`}>
                <option value="">— Select cost code —</option>
                <optgroup label="Land Development">
                  {landCodes.map((c) => <option key={c.code} value={String(c.code)}>{c.code} — {c.name}</option>)}
                </optgroup>
                <optgroup label="Home Construction">
                  {homeCodes.map((c) => <option key={c.code} value={String(c.code)}>{c.code} — {c.name}</option>)}
                </optgroup>
                <optgroup label="General & Administrative">
                  {gaCodes.map((c) => <option key={c.code} value={String(c.code)}>{c.code} — {c.name}</option>)}
                </optgroup>
              </select>
            </div>
          </div>

          {item.line_items.length > 1 && (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">Line Items ({item.line_items.length})</label>
              <div className="border border-gray-200 rounded-lg overflow-hidden">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className="text-left px-3 py-2 font-medium text-gray-600">Code</th>
                      <th className="text-left px-3 py-2 font-medium text-gray-600">Description</th>
                      <th className="text-right px-3 py-2 font-medium text-gray-600">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {item.line_items.map((li, i) => (
                      <tr key={i} className="border-t border-gray-100">
                        <td className="px-3 py-2 text-gray-800">{li.cost_code}</td>
                        <td className="px-3 py-2 text-gray-600">{li.description}</td>
                        <td className="px-3 py-2 text-right text-gray-800">${li.amount.toLocaleString("en-US", { minimumFractionDigits: 2 })}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {item.ai_notes && (
            <div className="bg-gray-50 rounded-lg px-4 py-3 text-sm text-gray-600">
              <span className="font-medium text-gray-700">AI note: </span>{item.ai_notes}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── PDF viewer ───────────────────────────────────────────────────────────────

export function PdfPane({ objectUrl, fileName }: { objectUrl: string; fileName: string }) {
  return (
    <div className="flex-1 min-w-0 sticky top-6">
      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden flex flex-col" style={{ height: "calc(100vh - 120px)" }}>
        <div className="flex items-center gap-2 px-4 py-2.5 border-b border-gray-100 bg-gray-50 shrink-0">
          <FileText size={14} className="text-gray-400" />
          <span className="text-sm text-gray-700 truncate">{fileName}</span>
        </div>
        <iframe src={objectUrl} className="flex-1 w-full" title="Invoice PDF" />
      </div>
    </div>
  );
}

export function codesForProject(projectId: string, projects: Project[], costCodes: CostCode[]): CostCode[] {
  const proj = projects.find((p) => p.id === projectId);
  if (!proj) return costCodes.filter((c) => c.project_type === "general_admin");
  if (proj.project_type === "home_construction") return costCodes.filter((c) => c.project_type === "home_construction");
  if (proj.project_type === "land_development") return costCodes.filter((c) => c.project_type === "land_development");
  return costCodes;
}
