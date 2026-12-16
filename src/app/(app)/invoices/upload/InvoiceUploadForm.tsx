"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Upload } from "lucide-react";
import { Props } from "./upload-shared";
import SingleUpload from "./SingleUpload";
import BatchUpload from "./BatchUpload";
import ManualEntry from "./ManualEntry";

// ─── Main export ──────────────────────────────────────────────────────────────

type Mode = "single" | "batch" | "manual";

export default function InvoiceUploadForm(props: Props) {
  const searchParams = useSearchParams();
  const initialMode: Mode =
    searchParams.get("mode") === "batch" ? "batch"
    : searchParams.get("mode") === "manual" ? "manual"
    : "single";
  const [mode, setMode] = useState<Mode>(initialMode);

  const maxWidth =
    mode === "single" ? "none"
    : mode === "manual" ? "48rem"
    : "42rem";

  return (
    <main className="flex-1 p-4 lg:p-6 overflow-auto">
      <div className="mx-auto" style={{ maxWidth }}>
        <Link href="/invoices" className="inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 mb-6">
          <ArrowLeft size={15} /> Accounts Payable
        </Link>

        <div className="flex gap-1 bg-gray-100 rounded-lg p-1 mb-6 w-fit">
          <button onClick={() => setMode("manual")}
            className={`px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${mode === "manual" ? "bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-700"}`}>
            Manual Entry
          </button>
          <button onClick={() => setMode("single")}
            className={`px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${mode === "single" ? "bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-700"}`}>
            Upload PDF
          </button>
          <button onClick={() => setMode("batch")}
            className={`px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${mode === "batch" ? "bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-700"}`}>
            Multiple Files
          </button>
        </div>

        {mode === "single" && <SingleUpload {...props} />}
        {mode === "batch" && <BatchUpload {...props} />}
        {mode === "manual" && <ManualEntry {...props} />}
      </div>
    </main>
  );
}
