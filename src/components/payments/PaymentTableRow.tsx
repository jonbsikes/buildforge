"use client";

import { type PaymentRow } from "@/app/actions/payments";
import { Check, X, ChevronDown, ChevronRight, Banknote, Link2, Tag } from "lucide-react";
import ConfirmButton from "@/components/ui/ConfirmButton";
import StatusBadge from "@/components/ui/StatusBadge";
import { fmt, fmtDate, STATUS_KIND, METHOD_LABELS } from "./payment-register-shared";

// ---------------------------------------------------------------------------
// PaymentTableRow
// ---------------------------------------------------------------------------

export default function PaymentTableRow({
  payment: p,
  expanded,
  onToggle,
  onClear,
  onVoid,
  MethodIcon,
}: {
  payment: PaymentRow;
  expanded: boolean;
  onToggle: () => void;
  onClear: () => void;
  onVoid: () => Promise<unknown> | unknown;
  MethodIcon: typeof Banknote;
}) {
  const discountAmt = p.discount_amount ?? 0;
  const creditsAmt = p.credits_applied ?? 0;
  const netAmt = p.amount - discountAmt - creditsAmt;

  return (
    <>
      <tr
        className={`border-b border-gray-100 hover:bg-gray-50/50 cursor-pointer ${
          p.status === "void" ? "opacity-50" : ""
        }`}
        onClick={onToggle}
      >
        <td className="px-3 py-3">
          {(p.invoices.length > 0 || p.credits.length > 0) && (
            expanded ? (
              <ChevronDown size={14} className="text-gray-400" />
            ) : (
              <ChevronRight size={14} className="text-gray-400" />
            )
          )}
        </td>
        <td className="px-3 py-3 font-mono text-gray-700">
          {p.payment_number || "\u2014"}
        </td>
        <td className="px-3 py-3">
          <span className="inline-flex items-center gap-1.5 text-gray-600">
            <MethodIcon size={14} />
            {METHOD_LABELS[p.payment_method] ?? p.payment_method}
          </span>
        </td>
        <td className="px-3 py-3 font-medium text-gray-900">
          <span>{p.payee}</span>
          {p.draw_id && (
            <a
              href={`/draws/${p.draw_id}`}
              onClick={(e) => e.stopPropagation()}
              className="inline-flex items-center gap-1 ml-2 px-1.5 py-0.5 bg-blue-50 text-[#4272EF] rounded text-[10px] font-medium hover:bg-blue-100 transition-colors"
              title="View linked draw request"
            >
              <Link2 size={10} />
              Draw
            </a>
          )}
        </td>
        <td className="px-3 py-3 text-right font-mono text-gray-900">
          {fmt(p.amount)}
        </td>
        <td className="px-3 py-3 text-right font-mono">
          {discountAmt > 0 ? (
            <span className="text-green-600 inline-flex items-center gap-0.5">
              <Tag size={10} />
              ({fmt(discountAmt)})
            </span>
          ) : (
            <span className="text-gray-300">{"\u2014"}</span>
          )}
        </td>
        <td className="px-3 py-3 text-right font-mono">
          {creditsAmt > 0 ? (
            <span className="text-blue-600 inline-flex items-center gap-0.5">
              <Tag size={10} />
              ({fmt(creditsAmt)})
            </span>
          ) : (
            <span className="text-gray-300">{"\u2014"}</span>
          )}
        </td>
        <td className="px-3 py-3 text-right font-mono font-semibold text-gray-900">
          {fmt(netAmt)}
        </td>
        <td className="px-3 py-3 text-gray-600">{fmtDate(p.payment_date)}</td>
        <td className="px-3 py-3 text-gray-600">
          {fmtDate(p.cleared_date)}
        </td>
        <td className="px-3 py-3">
          <StatusBadge status={STATUS_KIND[p.status] ?? "neutral"} size="sm" className="capitalize">
            {p.status}
          </StatusBadge>
        </td>
        <td className="px-3 py-3 text-xs text-gray-500 capitalize">
          {p.funding_source.replace("_", " ")}
        </td>
        <td className="px-3 py-3 text-center text-gray-500">
          {p.invoices.length}
        </td>
        <td className="px-3 py-3">
          <div
            className="flex items-center gap-1"
            onClick={(e) => e.stopPropagation()}
          >
            {p.status === "outstanding" && (
              <button
                onClick={onClear}
                title="Mark Cleared"
                className="p-1.5 text-green-600 hover:bg-green-50 rounded-md transition-colors"
              >
                <Check size={14} />
              </button>
            )}
            {p.status !== "void" && (
              <ConfirmButton
                trigger={<X size={14} />}
                title="Void this payment?"
                body="This will reverse all GL entries and revert linked invoices to Approved."
                confirmLabel="Void"
                tone="danger"
                onConfirm={onVoid}
                triggerClassName="p-1.5 text-red-500 hover:bg-red-50 rounded-md transition-colors"
                ariaLabel="Void Payment"
              />
            )}
          </div>
        </td>
      </tr>
      {/* Expanded: linked invoices + applied credits */}
      {expanded &&
        p.invoices.map((inv) => (
          <tr
            key={inv.id}
            className="bg-gray-50/70 border-b border-gray-100 text-xs"
          >
            <td />
            <td />
            <td />
            <td className="px-3 py-2 text-gray-600">
              {inv.project_name ?? "No project"}{" "}
              {inv.cost_code && (
                <span className="text-gray-400">/ Code {inv.cost_code}</span>
              )}
            </td>
            <td className="px-3 py-2 text-right font-mono text-gray-600">
              {fmt(inv.amount)}
            </td>
            <td />
            <td />
            <td />
            <td className="px-3 py-2 text-gray-500 font-mono" colSpan={2}>
              Inv #{inv.invoice_number ?? "\u2014"}
            </td>
            <td colSpan={4} />
          </tr>
        ))}
      {expanded &&
        p.credits.map((c) => (
          <tr
            key={c.id}
            className="bg-blue-50/40 border-b border-gray-100 text-xs"
          >
            <td />
            <td />
            <td />
            <td className="px-3 py-2 text-blue-700">
              <span className="inline-flex items-center gap-1">
                <Tag size={10} />
                Credit {c.credit_number ? `#${c.credit_number}` : ""}
                {c.reason && (
                  <span className="text-gray-400 ml-1">/ {c.reason}</span>
                )}
              </span>
            </td>
            <td className="px-3 py-2 text-right font-mono text-blue-700">
              ({fmt(c.amount_applied)})
            </td>
            <td />
            <td />
            <td />
            <td className="px-3 py-2 text-gray-500 font-mono" colSpan={2}>
              {c.credit_date ? fmtDate(c.credit_date) : ""}
            </td>
            <td colSpan={4} />
          </tr>
        ))}
    </>
  );
}
