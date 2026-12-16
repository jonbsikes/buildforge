import { fetchAll } from "@/lib/supabase/batch";
import ReportSwitcher from "@/components/reports/ReportSwitcher";
import { createClient } from "@/lib/supabase/server";
import Header from "@/components/layout/Header";
import ReportsClient from "../ReportsClient";


export default async function ReportsPage() {
  const supabase = await createClient();

  const [
    { data: projects },
    { data: projectCostCodes },
    { data: lineItems },
  ] = await Promise.all([
    supabase.from("projects").select("id, name, status").order("name"),
    fetchAll((from, to) => supabase
      .from("project_cost_codes")
      .select("id, project_id, budgeted_amount, cost_codes ( id, code, name, category )").order("id").range(from, to)),
    fetchAll((from, to) => supabase
      .from("invoice_line_items")
      .select("project_id, cost_code, amount, invoices!inner ( status )")
      .in("invoices.status", ["approved", "released", "cleared"]).order("id").range(from, to)),
  ]);

  return (
    <>
      <Header title="Reports Overview" />
      <main className="flex-1 p-4 lg:p-6 overflow-auto">
        <ReportSwitcher />
        <ReportsClient
          projects={projects ?? []}
          projectCostCodes={(projectCostCodes ?? []) as never}
          lineItems={(lineItems ?? []) as never}
        />
      </main>
    </>
  );
}
