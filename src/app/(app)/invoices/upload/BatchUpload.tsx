"use client";

import { useState, useRef } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Upload, FileText, Sparkles, Loader2, CheckCircle2, XCircle, AlertTriangle, X } from "lucide-react";
import {
  Project,
  Props,
  BatchStatus,
  BatchItem,
  isPDF,
  fileSizeOk,
  MULTI_PROJECT,
  uploadAndExtract,
} from "./upload-shared";

// ─── Batch upload flow ────────────────────────────────────────────────────────

const STATUS_ICON: Record<BatchStatus, React.ReactNode> = {
  queued:     <div className="w-4 h-4 rounded-full border-2 border-gray-300" />,
  uploading:  <Loader2 size={16} className="animate-spin text-[#4272EF]" />,
  extracting: <Loader2 size={16} className="animate-spin text-amber-500" />,
  done:       <CheckCircle2 size={16} className="text-green-500" />,
  error:      <XCircle size={16} className="text-red-500" />,
};

const STATUS_LABEL: Record<BatchStatus, string> = {
  queued: "Queued", uploading: "Uploading…", extracting: "Extracting…", done: "Done", error: "Error",
};

export default function BatchUpload({ projects, vendors, hasAI }: Props) {
  const router = useRouter();
  const supabase = createClient();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [projectId, setProjectId] = useState(MULTI_PROJECT);
  const [dragging, setDragging] = useState(false);
  const [items, setItems] = useState<BatchItem[]>([]);
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function addFiles(files: FileList | File[]) {
    const valid: File[] = [];
    const errs: string[] = [];
    Array.from(files).forEach((f) => {
      if (!isPDF(f)) errs.push(`${f.name}: not a PDF`);
      else if (!fileSizeOk(f)) errs.push(`${f.name}: over 20MB`);
      else valid.push(f);
    });
    if (errs.length) setError(errs.join("; ")); else setError(null);
    if (valid.length) setItems((prev) => [...prev, ...valid.map((f) => ({ file: f, status: "queued" as BatchStatus }))]);
  }

  function removeItem(idx: number) { setItems((prev) => prev.filter((_, i) => i !== idx)); }
  function updateItem(idx: number, patch: Partial<BatchItem>) {
    setItems((prev) => prev.map((item, i) => i === idx ? { ...item, ...patch } : item));
  }

  async function handleRun() {
    if (!items.length) return;
    setRunning(true);
    setError(null);
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { router.push("/login"); return; }

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.status === "done") continue;
      updateItem(i, { status: hasAI ? "extracting" : "uploading" });
      try {
        const { invoiceCount } = await uploadAndExtract(supabase, item.file, projectId, hasAI, user.id, projects);
        updateItem(i, { status: "done", invoiceCount });
      } catch (err) {
        updateItem(i, { status: "error", error: (err as Error).message });
      }
    }
    setRunning(false);
    setDone(true);
  }

  const allDone = items.length > 0 && items.every((it) => it.status === "done" || it.status === "error");
  const doneCount = items.filter((it) => it.status === "done").length;
  const totalInvoices = items.filter((it) => it.status === "done").reduce((sum, it) => sum + (it.invoiceCount ?? 1), 0);
  const errorCount = items.filter((it) => it.status === "error").length;

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-6 space-y-5">
      <h2 className="text-lg font-semibold text-gray-900">Multiple Files</h2>

      {!running && !done && (
        <>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Project (applies to all)</label>
            <select value={projectId} onChange={(e) => setProjectId(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#4272EF]">
              <option value={MULTI_PROJECT}>Multiple Projects — AI will assign each invoice</option>
              <option value="">— G&A (no project) —</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>

          <div
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files); }}
            onClick={() => fileInputRef.current?.click()}
            className={`border-2 border-dashed rounded-xl p-8 text-center cursor-pointer transition-colors ${dragging ? "border-[#4272EF] bg-blue-50" : "border-gray-300 hover:border-gray-400"}`}
          >
            <input ref={fileInputRef} type="file" accept=".pdf,application/pdf" multiple className="hidden"
              onChange={(e) => e.target.files && addFiles(e.target.files)} />
            <Upload size={32} className="text-gray-400 mx-auto mb-2" />
            <p className="font-medium text-gray-700">Drop PDFs here, or click to browse</p>
            <p className="text-sm text-gray-400 mt-1">Select multiple files · PDFs up to 20MB each</p>
          </div>

          {error && <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>}

          {items.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-medium text-gray-500 uppercase">{items.length} file{items.length !== 1 ? "s" : ""} selected</p>
              <div className="border border-gray-200 rounded-lg divide-y divide-gray-100">
                {items.map((item, i) => (
                  <div key={i} className="flex items-center gap-3 px-3 py-2.5">
                    <FileText size={16} className="text-gray-400 shrink-0" />
                    <span className="flex-1 text-sm text-gray-800 truncate">{item.file.name}</span>
                    <span className="text-xs text-gray-400">{(item.file.size / 1024).toFixed(0)} KB</span>
                    <button type="button" onClick={() => removeItem(i)} className="text-gray-300 hover:text-red-400 transition-colors">
                      <X size={14} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {hasAI && items.length > 0 && (
            <div className="flex items-center gap-2 bg-blue-50 text-[#4272EF] text-sm px-4 py-2.5 rounded-lg">
              <Sparkles size={15} />
              {projectId === MULTI_PROJECT
                ? "AI will assign each invoice to the correct project. Multi-invoice PDFs produce separate records."
                : "AI will extract details from each file automatically."}
            </div>
          )}

          <button onClick={handleRun} disabled={items.length === 0}
            className="w-full py-2.5 rounded-lg text-sm font-medium text-white disabled:opacity-50 transition-colors"
            style={{ backgroundColor: "#4272EF" }}>
            Upload {items.length > 0 ? `${items.length} File${items.length !== 1 ? "s" : ""}` : "Files"}
          </button>
        </>
      )}

      {(running || done) && (
        <div className="space-y-4">
          <div className="border border-gray-200 rounded-lg divide-y divide-gray-100">
            {items.map((item, i) => (
              <div key={i} className="flex items-center gap-3 px-3 py-2.5">
                <div className="shrink-0">{STATUS_ICON[item.status]}</div>
                <span className="flex-1 text-sm text-gray-800 truncate">{item.file.name}</span>
                <span className={`text-xs font-medium ${item.status === "done" ? "text-green-600" : item.status === "error" ? "text-red-500" : item.status === "queued" ? "text-gray-400" : "text-[#4272EF]"}`}>
                  {item.status === "done" && item.invoiceCount && item.invoiceCount > 1
                    ? `Done (${item.invoiceCount} invoices)`
                    : STATUS_LABEL[item.status]}
                </span>
                {item.status === "error" && item.error && (
                  <span className="text-xs text-red-400 max-w-[160px] truncate" title={item.error}>{item.error}</span>
                )}
              </div>
            ))}
          </div>

          {allDone && (
            <div className={`flex items-center gap-2 px-4 py-3 rounded-lg text-sm ${errorCount > 0 ? "bg-amber-50 text-amber-800" : "bg-green-50 text-green-800"}`}>
              {errorCount > 0 ? <AlertTriangle size={15} /> : <CheckCircle2 size={15} />}
              {doneCount} file{doneCount !== 1 ? "s" : ""} processed
              {totalInvoices !== doneCount ? ` → ${totalInvoices} invoices created` : " successfully"}
              {errorCount > 0 ? `, ${errorCount} failed` : ""}.
            </div>
          )}

          {allDone && (
            <button onClick={() => router.push("/invoices")}
              className="w-full py-2.5 rounded-lg text-sm font-medium text-white transition-colors"
              style={{ backgroundColor: "#4272EF" }}>
              Go to Accounts Payable
            </button>
          )}

          {!allDone && (
            <div className="flex items-center justify-center gap-2 text-sm text-gray-500">
              <Loader2 size={14} className="animate-spin" />
              Processing {items.find((it) => it.status === "uploading" || it.status === "extracting")?.file.name ?? ""}…
            </div>
          )}
        </div>
      )}
    </div>
  );
}
