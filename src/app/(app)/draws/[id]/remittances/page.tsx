import { createClient } from "@/lib/supabase/server";
import { notFound } from "next/navigation";
import { drawDisplayName } from "@/lib/draws";
import RemittanceActions from "@/components/draws/RemittanceActions";


interface Props {
  params: Promise<{ id: string }>;
}

function fmt(n: number | null) {
  if (n == null) return "—";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);
}

function fmtDate(d: string | null) {
  if (!d) return "—";
  const [y, m, day] = d.split("-");
  return `${parseInt(m)}/${parseInt(day)}/${y}`;
}

export default async function RemittancesPage({ params }: Props) {
  const { id } = await params;
  const supabase = await createClient();

  const [{ data: draw }, { data: vendorPayments }] = await Promise.all([
    supabase
      .from("loan_draws")
      .select("id, draw_number, draw_date, status, notes, contacts(id, name)")
      .eq("id", id)
      .single(),
    supabase
      .from("vendor_payments")
      .select("id, vendor_id, vendor_name, amount, check_number, payment_date, status")
      .eq("draw_id", id)
      .order("vendor_name"),
  ]);

  if (!draw) notFound();
  if (draw.status !== "funded" && draw.status !== "paid") {
    return (
      <div className="p-8 text-center text-gray-500">
        Remittances are only available after a draw is funded.
      </div>
    );
  }

  if (!vendorPayments || vendorPayments.length === 0) {
    return (
      <div className="p-8 text-center text-gray-500">
        No vendor payment records found for this draw.
      </div>
    );
  }

  const vpIds = vendorPayments.map((vp) => vp.id);

  type VendorCreditRow = {
    id: string;
    vendor_id: string;
    credit_date: string;
    credit_number: string | null;
    amount: number | string;
    applied_amount: number | string | null;
    reason: string | null;
  };
  type RemittanceInvoice = {
    id: string;
    invoice_number: string | null;
    invoice_date: string | null;
    amount: number | null;
    cost_codes: { description: string } | null;
    projects: { name: string; address: string | null } | null;
  };

  // Fetch available vendor credits — informational, applied at payment time
  const vendorIds = Array.from(
    new Set(
      vendorPayments
        .map((vp) => vp.vendor_id)
        .filter((v): v is string => !!v)
    )
  );

  // Invoice links and vendor credits are independent — fetch them together.
  const [{ data: links }, { data: availableCredits }] = await Promise.all([
    supabase
      .from("vendor_payment_invoices")
      .select(`
      vendor_payment_id,
      invoices (
        id, invoice_number, invoice_date, amount,
        cost_codes ( description:name ),
        projects ( name, address )
      )
    `)
      .in("vendor_payment_id", vpIds),
    vendorIds.length
      ? supabase
          .from("vendor_credits")
          .select("id, vendor_id, credit_date, credit_number, amount, applied_amount, reason")
          .in("vendor_id", vendorIds)
          .eq("status", "available")
          .order("credit_date")
      : Promise.resolve({ data: [] as VendorCreditRow[] }),
  ]);

  // Group invoice links by vendor_payment_id
  const invoicesByVp = new Map<string, RemittanceInvoice[]>();
  for (const link of links ?? []) {
    const inv = link.invoices as RemittanceInvoice | null;
    if (!inv) continue;
    if (!invoicesByVp.has(link.vendor_payment_id)) {
      invoicesByVp.set(link.vendor_payment_id, []);
    }
    invoicesByVp.get(link.vendor_payment_id)!.push(inv);
  }


  type CreditRow = {
    id: string;
    credit_date: string;
    credit_number: string | null;
    remaining: number;
    reason: string | null;
  };
  const creditsByVendor = new Map<string, CreditRow[]>();
  for (const c of (availableCredits ?? []) as VendorCreditRow[]) {
    const remaining = Number(c.amount ?? 0) - Number(c.applied_amount ?? 0);
    if (remaining <= 0.005) continue;
    if (!creditsByVendor.has(c.vendor_id)) creditsByVendor.set(c.vendor_id, []);
    creditsByVendor.get(c.vendor_id)!.push({
      id: c.id,
      credit_date: c.credit_date,
      credit_number: c.credit_number ?? null,
      remaining,
      reason: c.reason ?? null,
    });
  }

  const lender = draw.contacts as { id: string; name: string } | null;
  const drawName = drawDisplayName(draw.draw_date);

  return (
    <>
      <style>{`
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { background: #fff; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }
        .no-print { margin-bottom: 24px; }
        @media print {
          .no-print { display: none !important; }
          .page-break { page-break-after: always; }
        }
        @page {
          size: letter portrait;
          margin: 0.65in 0.75in;
        }
        .remittance-page {
          max-width: 7in;
          margin: 0 auto;
          padding: 40px 48px;
        }
        .remittance-page + .remittance-page {
          margin-top: 0;
        }
        .header {
          display: flex;
          align-items: center;
          gap: 16px;
          padding-bottom: 14px;
          border-bottom: 2.5px solid #1e293b;
          margin-bottom: 20px;
        }
        .header img { height: 70px; width: auto; object-fit: contain; }
        .header-text { flex: 1; }
        .header-title { font-size: 16pt; font-weight: 700; color: #1e293b; }
        .header-sub { font-size: 10pt; color: #64748b; margin-top: 4px; }
        .section-label {
          font-size: 8.5pt;
          text-transform: uppercase;
          letter-spacing: .05em;
          color: #94a3b8;
          margin-bottom: 4px;
        }
        .vendor-name { font-size: 14pt; font-weight: 700; color: #1e293b; margin-bottom: 12px; }
        .info-grid {
          display: grid;
          grid-template-columns: 1fr 1fr 1fr;
          gap: 0 16px;
          margin-bottom: 20px;
        }
        .info-item p:first-child { font-size: 8pt; text-transform: uppercase; letter-spacing: .05em; color: #94a3b8; margin-bottom: 3px; }
        .info-item p:last-child { font-size: 11pt; font-weight: 600; color: #1e293b; }
        table { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
        th {
          text-align: left;
          font-size: 8pt;
          text-transform: uppercase;
          letter-spacing: .05em;
          color: #94a3b8;
          padding: 6px 8px;
          border-bottom: 2px solid #e2e8f0;
        }
        td { padding: 7px 8px; font-size: 10pt; border-bottom: 1px solid #f1f5f9; color: #334155; }
        tfoot td { font-weight: 700; border-top: 2px solid #1e293b; border-bottom: none; padding-top: 10px; font-size: 11pt; color: #1e293b; }
        .signature-block {
          margin-top: 32px;
          padding-top: 20px;
          border-top: 1px solid #e2e8f0;
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 24px;
        }
        .sig-line {
          border-bottom: 1.5px solid #94a3b8;
          height: 36px;
          margin-bottom: 4px;
        }
        .sig-label { font-size: 8pt; color: #94a3b8; text-transform: uppercase; letter-spacing: .05em; }
        .footer {
          margin-top: 24px;
          padding-top: 10px;
          border-top: 1px solid #e2e8f0;
          display: flex;
          justify-content: space-between;
          font-size: 8pt;
          color: #94a3b8;
        }
      `}</style>

      <div style={{ padding: "24px 32px" }}>
        <RemittanceActions
          drawId={id}
          vendorCount={vendorPayments.length}
          lenderName={lender?.name ?? ""}
        />

        {vendorPayments.map((vp, idx) => {
          const invoices = invoicesByVp.get(vp.id) ?? [];
          const invoiceTotal = invoices.reduce((s, inv) => s + (inv.amount ?? 0), 0);
          const vpVendorId = vp.vendor_id;
          const credits = vpVendorId ? creditsByVendor.get(vpVendorId) ?? [] : [];
          const creditsTotal = credits.reduce((s, c) => s + c.remaining, 0);
          const netAfterCredits = Math.max(0, vp.amount - creditsTotal);
          const isLast = idx === vendorPayments.length - 1;

          return (
            <div
              key={vp.id}
              className={`remittance-page${!isLast ? " page-break" : ""}`}
              style={{ borderTop: idx > 0 ? "none" : undefined }}
            >
              {/* Header */}
              <div className="header">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/prairie-sky-logo.png" alt="Prairie Sky" />
                <div className="header-text">
                  <div className="header-title">Check Remittance</div>
                  <div className="header-sub">Prairie Sky, LLC</div>
                </div>
              </div>

              {/* Vendor info */}
              <div className="vendor-name">{vp.vendor_name}</div>

              <div className="info-grid">
                <div className="info-item">
                  <p>Check Number</p>
                  <p>{vp.check_number ? `#${vp.check_number}` : "—"}</p>
                </div>
                <div className="info-item">
                  <p>Payment Date</p>
                  <p>{fmtDate(vp.payment_date)}</p>
                </div>
                <div className="info-item">
                  <p>Check Amount</p>
                  <p>{fmt(vp.amount)}</p>
                </div>
              </div>

              {/* Invoice detail table */}
              {invoices.length > 0 && (
                <>
                  <p className="section-label" style={{ marginBottom: "8px" }}>Invoices Covered by This Check</p>
                  <table>
                    <thead>
                      <tr>
                        <th>Project / Address</th>
                        <th>Invoice #</th>
                        <th>Date</th>
                        <th>Category</th>
                        <th style={{ textAlign: "right" }}>Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {invoices.map((inv) => (
                        <tr key={inv.id}>
                          <td>{inv.projects?.address ?? inv.projects?.name ?? "—"}</td>
                          <td>{inv.invoice_number ?? "—"}</td>
                          <td>{fmtDate(inv.invoice_date)}</td>
                          <td>{inv.cost_codes?.description ?? "—"}</td>
                          <td style={{ textAlign: "right" }}>{fmt(inv.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr>
                        <td colSpan={4}>Total</td>
                        <td style={{ textAlign: "right" }}>{fmt(invoiceTotal)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </>
              )}

              {/* Available vendor credits */}
              {credits.length > 0 && (
                <>
                  <p className="section-label" style={{ marginBottom: "8px" }}>Available Vendor Credits</p>
                  <table>
                    <thead>
                      <tr>
                        <th>Credit #</th>
                        <th>Date</th>
                        <th>Reason</th>
                        <th style={{ textAlign: "right" }}>Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {credits.map((c) => (
                        <tr key={c.id}>
                          <td>{c.credit_number ? `#${c.credit_number}` : "—"}</td>
                          <td>{fmtDate(c.credit_date)}</td>
                          <td>{c.reason ?? "—"}</td>
                          <td style={{ textAlign: "right", color: "#b91c1c" }}>
                            ({fmt(c.remaining)})
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr>
                        <td colSpan={3}>Net If All Credits Applied</td>
                        <td style={{ textAlign: "right" }}>{fmt(netAfterCredits)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </>
              )}

              {/* Footer */}
              <div className="footer">
                <span>{vp.vendor_name} · Prairie Sky, LLC</span>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}
