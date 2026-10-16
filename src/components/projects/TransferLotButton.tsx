"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowRightLeft } from "lucide-react";
import { transferLot } from "@/app/actions/lot-transfers";
import { useToast } from "@/components/ui/Toast";

// Current per-lot allocation (CLAUDE.md, as of 2026-05-04). Excludes
// refundable items like utility deposits. Editable in the dialog.
const DEFAULT_LOT_AMOUNT = 16350.49;

interface LandDevProject {
  id: string;
  name: string;
}

interface Props {
  projectId: string;
  projectAddress: string | null;
  defaultLotNumber: string | null;
  landDevProjects: LandDevProject[];
}

/**
 * "Transfer Lot" dialog for home construction projects. Posts the
 * conventional lot-transfer JE (DR 1210 cc 34 on this home / CR 1230 cc 126
 * on the land dev project) via the transferLot server action — replaces the
 * hand-written SQL described in CLAUDE.md "Manual JE conventions".
 */
export default function TransferLotButton({ projectId, projectAddress, defaultLotNumber, landDevProjects }: Props) {
  const [open, setOpen] = useState(false);
  const [sourceProjectId, setSourceProjectId] = useState(landDevProjects[0]?.id ?? "");
  const [lotNumber, setLotNumber] = useState(defaultLotNumber ?? "");
  const [amount, setAmount] = useState(String(DEFAULT_LOT_AMOUNT));
  const [entryDate, setEntryDate] = useState(() => new Date().toISOString().split("T")[0]);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const router = useRouter();
  const toast = useToast();

  if (landDevProjects.length === 0) return null;

  const parsedAmount = Number(amount);
  const amountValid = Number.isFinite(parsedAmount) && parsedAmount > 0;
  const sourceName = landDevProjects.find((p) => p.id === sourceProjectId)?.name ?? "";

  function handleSubmit() {
    setError(null);
    startTransition(async () => {
      const result = await transferLot({
        homeProjectId: projectId,
        sourceProjectId,
        lotNumber,
        amount: parsedAmount,
        entryDate,
      });
      if (result.error) {
        setError(result.error);
        return;
      }
      toast.success(`Lot transfer posted (${result.reference})`);
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-gray-500 hover:text-[#4272EF] hover:bg-blue-50 border border-gray-200 rounded-lg transition-colors"
      >
        <ArrowRightLeft size={13} />
        Transfer Lot
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40" onClick={() => !isPending && setOpen(false)} />
          <div className="relative bg-white rounded-xl shadow-xl p-6 max-w-md w-full">
            <h2 className="text-base font-semibold text-gray-900 mb-1">Transfer Lot</h2>
            <p className="text-xs text-gray-400 mb-4">
              Moves the lot cost from the development&rsquo;s CIP into this home&rsquo;s WIP
              (DR 1210 cc 34 / CR 1230 cc 126).
            </p>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1">From development</label>
                <select
                  value={sourceProjectId}
                  onChange={(e) => setSourceProjectId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#4272EF]/40 focus:border-[#4272EF] bg-white"
                >
                  {landDevProjects.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-500 mb-1">Lot number</label>
                  <input
                    type="text"
                    value={lotNumber}
                    onChange={(e) => setLotNumber(e.target.value)}
                    placeholder="e.g. 14"
                    className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#4272EF]/40 focus:border-[#4272EF]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-500 mb-1">Entry date</label>
                  <input
                    type="date"
                    value={entryDate}
                    onChange={(e) => setEntryDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#4272EF]/40 focus:border-[#4272EF]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1">Amount</label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400">$</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="w-full pl-7 pr-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#4272EF]/40 focus:border-[#4272EF] tabular-nums"
                  />
                </div>
                <p className="text-[11px] text-gray-400 mt-1">
                  Per-lot allocation, excluding refundable items (utility deposits).
                </p>
              </div>

              {lotNumber.trim() && projectAddress && (
                <div className="bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 text-xs text-gray-600">
                  <span className="font-medium text-gray-700">Lot {lotNumber.trim()} → {projectAddress}</span>
                  {sourceName && <span className="block text-gray-400 mt-0.5">from {sourceName}</span>}
                </div>
              )}

              {error && <p className="text-xs text-red-600">{error}</p>}
            </div>

            <div className="flex gap-3 justify-end mt-5">
              <button
                onClick={() => setOpen(false)}
                disabled={isPending}
                className="px-4 py-2 text-sm border border-gray-300 text-gray-600 rounded-lg hover:bg-gray-50 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleSubmit}
                disabled={isPending || !lotNumber.trim() || !amountValid || !sourceProjectId}
                className="px-4 py-2 text-sm bg-[#4272EF] text-white rounded-lg hover:bg-[#3461d6] transition-colors disabled:opacity-60"
              >
                {isPending ? "Posting…" : "Post Transfer"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
