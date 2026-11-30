import { useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  Cell,
  Line,
  LineChart,
  ResponsiveContainer,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
} from "recharts";
import AdminCard from "./AdminCard";
import { getAdminAnalytics } from "../../services/adminService";
import { visitorGrowth } from "../../utils/visitorGrowth";
let cached, cachedReload;
function history(reload) {
  if (!cached || cachedReload !== reload) {
    cachedReload = reload;
    cached = getAdminAnalytics("180d", { refresh: reload > 0 }).catch(
      (error) => {
        cached = null;
        throw error;
      },
    );
  }
  return cached;
}
const display = (value) =>
  value === null ? "Unavailable" : value.toLocaleString();
export default function VisitorGrowth({ reload = 0 }) {
  const [report, setReport] = useState(null),
    [error, setError] = useState(""),
    [days, setDays] = useState(90),
    [group, setGroup] = useState("month");
  useEffect(() => {
    let active = true;
    setError("");
    history(reload)
      .then((data) => {
        if (active) setReport(data);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [reload]);
  if (error)
    return (
      <AdminCard className="p-6">
        <h2 className="text-2xl font-light text-[#202620]">Visitor Growth</h2>
        <p role="alert" className="mt-3 text-sm text-[#687169]">
          Growth history unavailable. {error}
        </p>
      </AdminCard>
    );
  if (!report)
    return (
      <AdminCard className="p-6">
        <p role="status" className="text-sm text-[#687169]">
          Loading visitor growth…
        </p>
      </AdminCard>
    );
  const result = visitorGrowth(report, days, group),
    available = result.first
      ? Math.round(
          (Date.parse(report.window.end) - Date.parse(result.first)) / 86400000,
        )
      : 0;
  const axes = (
    <>
      <CartesianGrid vertical={false} stroke="#e4e7e1" strokeDasharray="3 3" />
      <XAxis
        dataKey="label"
        tick={{ fill: "#687169", fontSize: 10 }}
        minTickGap={30}
        tickLine={false}
        axisLine={false}
      />
      <YAxis
        allowDecimals={false}
        tick={{ fill: "#687169", fontSize: 11 }}
        width={45}
        tickLine={false}
        axisLine={false}
      />
      <Tooltip
        contentStyle={{
          background: "#fffefa",
          borderColor: "#d9ded5",
          borderRadius: 8,
        }}
        formatter={(value) => [display(value), "Visits"]}
      />
    </>
  );
  return (
    <section aria-labelledby="visitor-growth-title" className="grid gap-4">
      <div>
        <h2
          id="visitor-growth-title"
          className="text-2xl font-light text-[#202620]"
        >
          Visitor Growth
        </h2>
        <p className="mt-1 text-sm text-[#687169]">
          UTC calendar days. Comparisons use the last 30 complete days and the
          preceding 30 days.
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        {[
          ["Last 30 days", display(result.recent)],
          ["Preceding 30 days", display(result.previous)],
          [
            "Change",
            result.change === null
              ? result.previous === 0 && result.recent !== null
                ? "No prior traffic"
                : "Unavailable"
              : (result.change > 0 ? "↑ " : result.change < 0 ? "↓ " : "") +
                Math.abs(result.change).toFixed(1) +
                "%",
          ],
        ].map(([label, value]) => (
          <AdminCard key={label} className="p-5">
            <p className="text-xs font-semibold uppercase tracking-wide text-[#647064]">
              {label}
            </p>
            <p
              className={
                "mt-3 text-2xl " +
                (label === "Change" && result.change < 0
                  ? "text-[#9a3a3a]"
                  : "text-[#365d3c]")
              }
            >
              {value}
            </p>
          </AdminCard>
        ))}
      </div>
      <AdminCard className="p-4 sm:p-6">
        <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <h3 className="font-serif text-xl text-[#202620]">
            Aggregated visits
          </h3>
          <div className="flex flex-wrap gap-3">
            <label className="grid gap-1 text-sm text-[#526052]">
              History
              <select
                className="admin-select"
                value={available < 90 ? 180 : days}
                onChange={(e) => setDays(Number(e.target.value))}
              >
                {available >= 90 && (
                  <option value={90}>3 months (90 days)</option>
                )}
                <option value={180}>
                  {available >= 179
                    ? "6 months (180 days)"
                    : "Available history (up to 6 months)"}
                </option>
              </select>
            </label>
            <label className="grid gap-1 text-sm text-[#526052]">
              Group by
              <select
                className="admin-select"
                value={group}
                onChange={(e) => setGroup(e.target.value)}
              >
                <option value="week">Week</option>
                <option value="month">Month</option>
              </select>
            </label>
          </div>
        </div>
        <div className="h-72 min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={result.bars}>
              {axes}
              <Bar dataKey="visits" name="Visits" radius={[4, 4, 0, 0]}>
                {result.bars.map((b) => (
                  <Cell
                    key={b.timestamp}
                    fill={b.partial ? "#abbdaa" : "#496a50"}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
        <p className="mt-3 text-xs leading-5 text-[#687169]">
          * Pale bars are partial periods or contain unreported days. They show
          reported visits only. Weeks begin Monday. Periods beyond retained
          history are unavailable.
        </p>
      </AdminCard>
      <AdminCard className="p-4 sm:p-6">
        <h3 className="mb-4 font-serif text-xl text-[#202620]">
          Rolling 30-day visits
        </h3>
        <div className="h-72 min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={result.rolling.map((r) => ({ ...r, label: r.timestamp }))}
            >
              {axes}
              <Line
                type="monotone"
                dataKey="visits"
                stroke="#496a50"
                strokeWidth={2.5}
                dot={false}
                connectNulls={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
        <p className="mt-3 text-xs leading-5 text-[#687169]">
          Each point includes that completed UTC day and its preceding 29 days.
          Gaps mean a complete 30-day total is unavailable.
        </p>
      </AdminCard>
      <p className="text-xs leading-5 text-[#687169]">
        {result.first
          ? "First reported day in retained history: " + result.first + ". "
          : "No retained visits reported. "}
        Missing days are not counted as zero.{" "}
        {report.sampling?.sampled
          ? "Cloudflare sampling makes these figures estimates. "
          : ""}
        Figures are rounded to whole visits. No local traffic archive is
        currently stored.
      </p>
    </section>
  );
}
