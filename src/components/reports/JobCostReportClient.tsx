"use client";

import { fetchAll } from "@/lib/supabase/batch";
import { useEffect, useState, useMemo } from "react";
import { createClient } from "@/lib/supabase/client";
import { FileDown } from "lucide-react";
import ReportExportButtons from "@/components/ui/ReportExportButtons";

function fmt(n: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);
}

interface Project {
  id: string;
  name: string;
  project_type: string;
  subdivision: string | null;
  status: string;
  home_size_sf: number | null;
}

// Home-construction cost-code buckets used for the $/SF rows.
// Everything not listed here counts as direct construction.
const LOT_CODES = new Set(["34"]);
const FINANCING_CODES = new Set(["35", "36", "122"]); // closing cost, origination fee, loan interest
const OPERATING_CODES = new Set(["96", "97", "98", "99"]);

function fmtPerSf(n: number | null) {
  if (n == null || !isFinite(n)) return "—";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2 }).format(n);
}

interface CostCode {
  id: string;
  code: string;
  name: string;
  project_type: string | null;
}

// cost_code (string) → { projectId → actual amount }
type ActualsMap = Record<string, Record<string, number>>;

const STATUS_LABELS: Record<string, string> = {
  active: "In Progress",
  completed: "Completed",
  pre_construction: "Pre-Construction",
  on_hold: "On Hold",
  planning: "Planning",
  cancelled: "Cancelled",
};

const TYPE_LABELS: Record<string, string> = {
  home_construction: "Home Construction",
  land_development: "Land Development",
};

export default function JobCostReportClient() {
  const [allProjects, setAllProjects] = useState<Project[]>([]);
  const [costCodes, setCostCodes] = useState<CostCode[]>([]);
  const [actuals, setActuals] = useState<ActualsMap>({});
  const [loading, setLoading] = useState(true);
  const [dataLoading, setDataLoading] = useState(false);

  // Filters
  const [projectType, setProjectType] = useState<string>("home_construction");
  const [subdivision, setSubdivision] = useState<string>("all");
  const [status, setStatus] = useState<string>("active");

  // Load projects and cost codes on mount
  useEffect(() => {
    const supabase = createClient();
    Promise.all([
      supabase
        .from("projects")
        .select("id, name, project_type, subdivision, status, home_size_sf")
        .in("project_type", ["home_construction", "land_development"])
        .order("name"),
      supabase
        .from("cost_codes")
        .select("id, code, name, project_type")
        .eq("is_active", true)
        .order("sort_order"),
    ]).then(([projRes, ccRes]) => {
      setAllProjects(projRes.data ?? []);
      setCostCodes(ccRes.data ?? []);
      setLoading(false);
    });
  }, []);

  // Derive filter options
  const subdivisions = useMemo(() => {
    const subs = new Set<string>();
    allProjects
      .filter((p) => p.project_type === projectType && p.subdivision)
      .forEach((p) => subs.add(p.subdivision!));
    return Array.from(subs).sort();
  }, [allProjects, projectType]);

  const statuses = useMemo(() => {
    const s = new Set<string>();
    allProjects
      .filter((p) => p.project_type === projectType)
      .forEach((p) => s.add(p.status));
    return Array.from(s).sort();
  }, [allProjects, projectType]);

  // Filtered projects
  const filteredProjects = useMemo(() => {
    return allProjects.filter((p) => {
      if (p.project_type !== projectType) return false;
      if (status !== "all" && p.status !== status) return false;
      if (subdivision !== "all" && p.subdivision !== subdivision) return false;
      return true;
    });
  }, [allProjects, projectType, status, subdivision]);

  // Filtered cost codes for the selected type
  const filteredCostCodes = useMemo(() => {
    return costCodes.filter((cc) => cc.project_type === projectType);
  }, [costCodes, projectType]);

  // Reset subdivision when type changes
  useEffect(() => {
    setSubdivision("all");
  }, [projectType]);

  // Build cost_code_id → code lookup
  const ccIdToCode = useMemo(() => {
    const map: Record<string, string> = {};
    for (const cc of costCodes) map[cc.id] = cc.code;
    return map;
  }, [costCodes]);

  // Fetch actuals when filtered projects change
  useEffect(() => {
    if (filteredProjects.length === 0) {
      setActuals({});
      return;
    }
    setDataLoading(true);
    const supabase = createClient();
    const projectIds = filteredProjects.map((p) => p.id);

    Promise.all([
      // Invoice line items
      fetchAll((from, to) => supabase
        .from("invoice_line_items")
        .select("cost_code, amount, project_id, invoice:invoices!inner(status)")
        .in("project_id", projectIds)
        .in("invoice.status", ["approved", "released", "cleared"]).order("id").range(from, to)),
      // Journal entry lines (manual JEs, lot costs, etc.)
      fetchAll((from, to) => supabase
        .from("journal_entry_lines")
        .select("cost_code_id, project_id, debit, credit, journal_entry:journal_entries!inner(status, source_type)")
        .in("project_id", projectIds)
        .not("cost_code_id", "is", null).order("id").range(from, to)),
    ]).then(([invRes, jeRes]) => {
      const map: ActualsMap = {};

      // Add invoice line item actuals
      for (const row of invRes.data ?? []) {
        if (!row.cost_code || !row.project_id) continue;
        if (!map[row.cost_code]) map[row.cost_code] = {};
        map[row.cost_code][row.project_id] =
          (map[row.cost_code][row.project_id] ?? 0) + (row.amount ?? 0);
      }

      // Add JE-based actuals (skip invoice approvals to avoid double-counting
      // with invoice_line_items above). invoice_payment is NOT excluded so
      // that early-pay discount credits to WIP — which carry a cost_code_id
      // pointing at the paying invoice's dominant code — correctly reduce JC
      // to match BS WIP. Standard payment legs hit AP/Cash/2050 and have no
      // cost_code_id, so the cost_code_id IS NOT NULL filter naturally skips
      // them.
      for (const row of jeRes.data ?? []) {
        const je = row.journal_entry as { status: string; source_type: string } | null;
        if (!je || je.status !== "posted") continue;
        if (je.source_type === "invoice_approval") continue;
        if (!row.cost_code_id || !row.project_id) continue;

        const code = ccIdToCode[row.cost_code_id];
        if (!code) continue;

        const amount = (row.debit ?? 0) - (row.credit ?? 0);
        if (amount === 0) continue;

        if (!map[code]) map[code] = {};
        map[code][row.project_id] = (map[code][row.project_id] ?? 0) + amount;
      }

      setActuals(map);
      setDataLoading(false);
    });
  }, [filteredProjects, ccIdToCode]);

  // Build table data
  const rows = useMemo(() => {
    return filteredCostCodes.map((cc) => {
      const projectActuals: Record<string, number> = actuals[cc.code] ?? {};
      const total = Object.values(projectActuals).reduce((s, v) => s + v, 0);
      return { code: cc.code, name: cc.name, projectActuals, total };
    });
  }, [filteredCostCodes, actuals]);

  // Only show rows that have at least one non-zero actual, or show all if nothing has actuals
  const visibleRows = useMemo(() => {
    const withActuals = rows.filter((r) => Math.abs(r.total) > 0.005);
    return withActuals.length > 0 ? withActuals : rows;
  }, [rows]);

  // Project totals
  const projectTotals = useMemo(() => {
    const totals: Record<string, number> = {};
    for (const p of filteredProjects) {
      totals[p.id] = visibleRows.reduce(
        (s, r) => s + (r.projectActuals[p.id] ?? 0),
        0
      );
    }
    return totals;
  }, [filteredProjects, visibleRows]);

  const grandTotal = Object.values(projectTotals).reduce((s, v) => s + v, 0);

  // $/SF metrics (home construction only). Mirrors the manual cost summary:
  //  - Direct construction: excludes lot, financing and operating codes
  //  - Direct + financing + operating: everything except the lot
  //  - All-in: everything including the lot
  const perSf = useMemo(() => {
    if (projectType !== "home_construction") return null;
    const sumWhere = (pid: string | null, pred: (code: string) => boolean) =>
      visibleRows.reduce((s, r) => {
        if (!pred(r.code)) return s;
        return s + (pid ? (r.projectActuals[pid] ?? 0) : r.total);
      }, 0);
    const calc = (pid: string | null, sf: number | null) => {
      const lot = sumWhere(pid, (c) => LOT_CODES.has(c));
      const fin = sumWhere(pid, (c) => FINANCING_CODES.has(c));
      const ops = sumWhere(pid, (c) => OPERATING_CODES.has(c));
      const all = pid ? (projectTotals[pid] ?? 0) : grandTotal;
      const direct = all - lot - fin - ops;
      const div = (n: number) => (sf && sf > 0 ? n / sf : null);
      return { sf, direct: div(direct), exLot: div(all - lot), allIn: div(all) };
    };
    const byProject: Record<string, ReturnType<typeof calc>> = {};
    let totalSf = 0;
    let anySf = false;
    for (const p of filteredProjects) {
      byProject[p.id] = calc(p.id, p.home_size_sf);
      if (p.home_size_sf && p.home_size_sf > 0) {
        totalSf += p.home_size_sf;
        anySf = true;
      }
    }
    return { byProject, total: calc(null, anySf ? totalSf : null) };
  }, [projectType, visibleRows, filteredProjects, projectTotals, grandTotal]);

  function exportCSV() {
    const headers = [
      "Code",
      "Description",
      ...filteredProjects.map((p) => `"${p.name}"`),
      "Total",
    ];
    const lines = [
      headers.join(","),
      ...visibleRows.map((r) =>
        [
          r.code,
          `"${r.name}"`,
          ...filteredProjects.map((p) => (r.projectActuals[p.id] ?? 0).toFixed(2)),
          r.total.toFixed(2),
        ].join(",")
      ),
      [
        "",
        "TOTAL",
        ...filteredProjects.map((p) => (projectTotals[p.id] ?? 0).toFixed(2)),
        grandTotal.toFixed(2),
      ].join(","),
      ...(perSf
        ? [
            ["", "Heated SF", ...filteredProjects.map((p) => p.home_size_sf ?? ""), perSf.total.sf ?? ""].join(","),
            ...(
              [
                ["direct", "Direct construction $/SF (excl. lot, financing, operating)"],
                ["exLot", "Direct + financing + operating $/SF (excl. lot)"],
                ["allIn", "All-in $/SF (incl. lot)"],
              ] as const
            ).map(([k, label]) =>
              [
                "",
                `"${label}"`,
                ...filteredProjects.map((p) => perSf.byProject[p.id]?.[k]?.toFixed(2) ?? ""),
                perSf.total[k]?.toFixed(2) ?? "",
              ].join(",")
            ),
          ]
        : []),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `job-cost-comparison-${TYPE_LABELS[projectType]?.replace(/\s+/g, "-") ?? projectType}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  if (loading) return <div className="text-center py-16 text-gray-400 text-sm">Loading…</div>;

  return (
    <div className="max-w-full mx-auto space-y-4">
      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <select
          value={projectType}
          onChange={(e) => setProjectType(e.target.value)}
          className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm bg-white"
        >
          {Object.entries(TYPE_LABELS).map(([val, label]) => (
            <option key={val} value={val}>{label}</option>
          ))}
        </select>

        {projectType === "home_construction" && subdivisions.length > 0 && (
          <select
            value={subdivision}
            onChange={(e) => setSubdivision(e.target.value)}
            className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm bg-white"
          >
            <option value="all">All Subdivisions</option>
            {subdivisions.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        )}

        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm bg-white"
        >
          <option value="all">All Statuses</option>
          {statuses.map((s) => (
            <option key={s} value={s}>{STATUS_LABELS[s] ?? s}</option>
          ))}
        </select>

        <div className="ml-auto flex items-center gap-2">
          <ReportExportButtons
            slug="job-cost"
            params={{
              projectType,
              subdivision: subdivision !== "all" ? subdivision : undefined,
              status: status !== "all" ? status : undefined,
            }}
          />
          <button
            onClick={exportCSV}
            disabled={filteredProjects.length === 0}
            className="flex items-center gap-1.5 px-3 py-1.5 border border-gray-200 rounded-lg text-xs font-medium text-gray-600 hover:bg-gray-50 transition-colors disabled:opacity-40"
          >
            <FileDown size={13} /> CSV
          </button>
        </div>
      </div>

      {/* Results info */}
      <p className="text-xs text-gray-400">
        {filteredProjects.length} project{filteredProjects.length !== 1 ? "s" : ""}
      </p>

      {/* Table */}
      <div className="bg-white rounded-xl border border-gray-200">
        {dataLoading ? (
          <div className="text-center py-16 text-gray-400 text-sm">Loading…</div>
        ) : filteredProjects.length === 0 ? (
          <div className="text-center py-16 text-gray-400 text-sm">No projects match the selected filters.</div>
        ) : (
          <div className="overflow-x-auto lg:overflow-visible">
            <table className="w-full text-sm">
              {/* Sticky header: <main> is the scroll container, so the project
                  names stay pinned at the top while the filters scroll away. */}
              <thead className="sticky top-0 z-20 shadow-[0_1px_0_0_#e5e7eb]">
                <tr className="bg-gray-50">
                  <th className="px-4 py-2.5 text-xs font-medium text-gray-400 uppercase tracking-wide text-left sticky left-0 bg-gray-50 z-10 min-w-[200px]">
                    Description
                  </th>
                  {filteredProjects.map((p) => (
                    <th
                      key={p.id}
                      className="px-4 py-2.5 text-xs font-semibold text-gray-700 uppercase tracking-wide text-right whitespace-nowrap min-w-[120px] bg-gray-50"
                    >
                      {p.name}
                    </th>
                  ))}
                  <th className="px-4 py-2.5 text-xs font-semibold text-gray-700 uppercase tracking-wide text-right min-w-[120px] bg-gray-50">
                    Total
                  </th>
                </tr>
                {perSf && (
                  <tr className="bg-gray-50 border-b border-gray-200">
                    <td className="px-4 pb-2 text-xs text-gray-500 sticky left-0 bg-gray-50 z-10">Heated SF</td>
                    {filteredProjects.map((p) => (
                      <td key={p.id} className="px-4 pb-2 text-right text-xs text-gray-600 tabular-nums bg-gray-50">
                        {p.home_size_sf ? p.home_size_sf.toLocaleString("en-US") : "—"}
                      </td>
                    ))}
                    <td className="px-4 pb-2 text-right text-xs font-medium text-gray-700 tabular-nums bg-gray-50">
                      {perSf.total.sf ? perSf.total.sf.toLocaleString("en-US") : "—"}
                    </td>
                  </tr>
                )}
              </thead>
              <tbody className="divide-y divide-gray-50">
                {visibleRows.map((r) => (
                  <tr key={r.code} className="hover:bg-gray-50 transition-colors">
                    <td className="px-4 py-2 text-gray-800 sticky left-0 bg-white z-10">
                      <span className="text-xs font-mono text-gray-400 mr-2">{r.code}</span>
                      {r.name}
                    </td>
                    {filteredProjects.map((p) => {
                      const val = r.projectActuals[p.id] ?? 0;
                      return (
                        <td key={p.id} className="px-4 py-2 text-right text-gray-700 tabular-nums">
                          {Math.abs(val) > 0.005 ? fmt(val) : <span className="text-gray-200">—</span>}
                        </td>
                      );
                    })}
                    <td className="px-4 py-2 text-right font-medium text-gray-900 tabular-nums">
                      {Math.abs(r.total) > 0.005 ? fmt(r.total) : <span className="text-gray-200">—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-gray-200 bg-gray-50 font-semibold">
                  <td className="px-4 py-3 text-sm text-gray-700 sticky left-0 bg-gray-50 z-10">
                    Total
                  </td>
                  {filteredProjects.map((p) => (
                    <td key={p.id} className="px-4 py-3 text-right text-gray-900 tabular-nums">
                      {fmt(projectTotals[p.id] ?? 0)}
                    </td>
                  ))}
                  <td className="px-4 py-3 text-right text-gray-900 tabular-nums">
                    {fmt(grandTotal)}
                  </td>
                </tr>
                {perSf &&
                  (
                    [
                      { key: "direct", label: "Direct construction $/SF", note: "excl. lot, financing, operating" },
                      { key: "exLot", label: "Direct + financing + operating $/SF", note: "excl. lot" },
                      { key: "allIn", label: "All-in $/SF", note: "incl. lot" },
                    ] as const
                  ).map((m) => (
                    <tr key={m.key} className="bg-blue-50/40 border-t border-gray-100 text-sm">
                      <td className="px-4 py-2 text-gray-700 sticky left-0 bg-blue-50/40 z-10">
                        {m.label}
                        <span className="ml-2 text-xs text-gray-400">{m.note}</span>
                      </td>
                      {filteredProjects.map((p) => (
                        <td key={p.id} className="px-4 py-2 text-right text-gray-800 tabular-nums">
                          {fmtPerSf(perSf.byProject[p.id]?.[m.key] ?? null)}
                        </td>
                      ))}
                      <td className="px-4 py-2 text-right font-medium text-gray-900 tabular-nums">
                        {fmtPerSf(perSf.total[m.key])}
                      </td>
                    </tr>
                  ))}
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
