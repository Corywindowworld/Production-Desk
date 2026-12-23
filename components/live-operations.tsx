"use client";
import {serviceDeskEnabled} from "@/lib/service-desk-availability";
import {ClearableSearch} from "@/components/clearable-search";

import './operations-palette.css';
import {Dialog, DialogContent, DialogHeader, DialogTitle} from './ui/dialog';
import {LaborImport,LaborSheet} from './labor-paperwork';
import {ApprovalPrintButtons} from './approval-print-buttons';
import {approvedLaborToClear,approvedReordersToPrint,laborMatchesReport,clearableJobApprovals} from '@/lib/approval-paperwork';
import {ApprovedLaborSheets} from './approved-labor-sheets';
import {InventoryWorkspace} from './inventory-workspace';
import {openInAppDocument} from '@/lib/in-app-print';
import {BonusPlanner} from "./bonus-planner";
import {CompletionBatches} from './completion-batches';
import { printJobCertificate } from "@/lib/print-job-certificate";
import {CustomerAddress} from "./address-input";
import {RoutePlanner} from "./routing/route-planner";
import {PhotoUploadProgress} from "./upload-progress";
import { cityDropdownChoices, allowedCityChoice } from "@/lib/dropdown-cleanup";
import { LeadRenovation } from "./lead-renovation";
import { JobCertificateForm, SignedJobCertificate } from "./job-certificate";
import {CustomerContact} from "./customer-contact";
import {CertificateInvite} from "./certificate-invite";
import { DigitalDocuments } from "./digital-documents";
import { ReorderRequests } from "@/components/reorder-requests";
import { jobPhotoKinds } from "@/lib/job-photo-access";
import { linkedAccountValues } from "@/lib/linked-account";
import { MapDashboard } from "./location/map-dashboard";
import { TripShare } from "./location/trip-share";
import { canChangeJobPaymentMethod, displayedJobStatus, isPurchaseOrder } from "@/lib/payment-status";
import { useCallback, useEffect, useRef, useState } from "react";
import { useScheduleMove } from "./schedule-move";
import { printSchedule } from "@/lib/print-schedule";
import { displayDate, displayBonusDate } from "@/lib/display-date";
import {
  Clock,
  UsersRound,
  LayoutDashboard,
  CalendarDays,
  FolderOpen,
  Package,
  ClipboardCheck,
  MapPin,
  Star,
  Plug,
  Settings,
  ChevronLeft,
  ChevronRight,
  LogOut,
  Plus,
  X,
} from "lucide-react";
import {
  aging,
  addDays,
  localDay,
  dayDifference,
  allowedMaterials,
  paymentTypeSchema,
} from "@/lib/operations";
import {
  datesFor,
  moveCalendar,
  type ScheduleViewMode,
} from "@/app/operations-preview/schedule-view";
import { useSessionTheme } from "./account-theme";
import { AccountSettings } from "./account-settings";
import AccountManagement from "./account-management";
import { JobVisits } from "./job-visits";
import { ScheduledVisits } from "./scheduled-visits";
import { uploadAttachment } from "@/lib/upload-client";
import { requiredReportKinds, reportLabels } from "@/lib/installer-workflow";
import { installAppointments, hourLabel } from "@/lib/install-calendar";
import { AgingDateEditor } from "./aging-date-editor";
import { surveyDetails as linkedSurveyDetails } from "@/lib/survey-details";
import { AgingReport } from "./aging-report";
import { InstallerDirectory } from "./installer-directory";
import { SurveyDetails } from "./survey-details";
import { BonusSettings, BonusThresholds } from "./bonus-settings";
import { ReportImport } from "./report-import";
import { formatPhone } from "@/lib/phone";
import { LeadsScan } from "./leads-scan";
import {
  recordFields,
  profileFields,
  historyDateFields,
} from "@/lib/customer-record";
import "@/app/operations-preview/preview.css";
import "./live-operations.css";

const currency = (n: any) =>
  n == null
    ? "Not recorded"
    : new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
        maximumFractionDigits: 0,
      }).format(n);
const labels: Record<string, string> = {
  Received: "RCVD",
  Production: "PROD",
  InProgress: "IN PROGRESS",
  Incomplete: "INC",
  Closed: "COMP",
  Ordered: "ORD",
  UTI: "UTI",
  COLL: "COLL",
  SVC: "SVC",
};
const paymentLabels: Record<keyof typeof paymentTypeSchema.enum, string> = {
  FNC: "Finance (FNC)",
  CHK: "Check (CHK)",
  CC: "Credit Card (CC)",
  ACH: "ACH",
  AQUA: "Aqua Financing (AQUA)",
  PO: "Purchase Order (PO)",
};
const paymentMethods = paymentTypeSchema.options.map((id) => ({ id, name: paymentLabels[id] }));
const brands = [
  "Simonton",
  "Plygem",
  "Wincore",
  "Therma-Tru",
  "Eastern Architectural Systems",
  "Diamond Screens",
  "AMI",
  "CWS",
];
const materialTypes = ["Window", "SPD", "Entry Door", "Diamond Screen"];
const themeMarks: Record<string, [string, string]> = {
  lightning: ["/lightning.png", "Tampa Bay Lightning"],
  buccaneers: ["/buccaneers.png", "Tampa Bay Buccaneers"],
  creamsicle: ["/creamsicle.png", "Tampa Bay Buccaneers '76"],
  gators: ["/florida-gators-logo.png", "Florida Gators"],
  fsu: ["/fsu-logo.png", "Florida State Seminoles"],
  mexico: ["/flag-mx.svg", "Mexico"],
  brazil: ["/flag-br.svg", "Brazil"],
  cuba: ["/flag-cu.svg", "Cuba"],
  usa: ["/flag-us.svg", "United States"],
};
export async function liveApi(path: string, body?: any) {
  const response = await fetch(
    path,
    body === undefined
      ? { cache: "no-store" }
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  const data = await response.json();
  if (!response.ok) throw Error(data.error || "Request failed.");
  return data;
}
const field = (form: FormData, key: string) => String(form.get(key) || "");
const jobDate = (j: any) =>
  String(
    j.stage === "Incomplete"
      ? j.incompleteSince
      : ["Production", "InProgress"].includes(j.stage)
        ? j.installed
        : j.received || j.install || "9999-12-31",
  ).slice(0, 10);
function Form({
  onSave,
  children,
  submitLabel = "Save",
  resetOnSuccess = false,
  successMessage = "",
}: {
  successMessage?: string;
  submitLabel?: string;
  resetOnSuccess?: boolean;
  onSave: (v: FormData) => Promise<void>;
  children: React.ReactNode;
}) {
  const [saved, setSaved] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <form
      autoComplete="off"
      className="op-form"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget,
          data = new FormData(form);
        setError("");
        setSaved(false);
        setBusy(true);
        try {
          await onSave(data);
          setSaved(true);
          if (resetOnSuccess) form.reset();
        } catch (e) {
          setError((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <fieldset disabled={busy}>
        {children}
        {error && (
          <p className="op-red" role="alert">
            {error}
          </p>
        )}
        {saved && successMessage && (
          <p className="op-callout" role="status">
            ✓ {successMessage}
          </p>
        )}
        <button className="op-primary" disabled={busy}>
          {busy ? "Saving…" : submitLabel}
        </button>
      </fieldset>
    </form>
  );
}
function Input({
  name,
  label,
  value = "",
  type = "text",
  required = false,
  ...rest
}: any) {
  return (
    <label>
      {label}
      <input
        autoComplete="off"
        name={name}
        type={type}
        defaultValue={value ?? ""}
        required={required}
        {...rest}
      />
    </label>
  );
}
function Select({ name, label, value = "", items, required = true }: any) {
  return (
    <label>
      {label}
      <select name={name} defaultValue={value} required={required}>
        <option value="">
          {required ? "Select…" : "Unassigned / select later"}
        </option>
        {items.map((v: any) => (
          <option key={v.id ?? v} value={v.id ?? v}>
            {v.name ?? v}
          </option>
        ))}
      </select>
    </label>
  );
}
function Text({ name, label, value = "" }: any) {
  return (
    <label>
      {label}
      <textarea name={name} defaultValue={value} />
    </label>
  );
}
function QualityValue({ score }: any) {
  return (
    <span className={score != null && score < 3.6 ? "op-red" : "live-green"}>
      {score == null ? "Not recorded" : score.toFixed(2)}
      {score === 4 ? " ★" : ""}
      <small>
        {score == null
          ? ""
          : score < 3.6
            ? "Poor"
            : score < 3.7
              ? "Fair"
              : score < 3.8
                ? "Good"
                : "Outstanding"}
      </small>
    </span>
  );
}

export default function LiveOperations() {
  const [batchRequest, setBatchRequest] = useState<ApprovalSelection[]>([]);
  const [plannerOpen, setPlannerOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshNotice, setRefreshNotice] = useState("");
  const [settingsSection, setSettingsSection] = useState("Accounts"),
    [bonusOpen, setBonusOpen] = useState(false);
  const [savedNotice, setSavedNotice] = useState(""),
    [data, setData] = useState<any>(null),
    [error, setError] = useState(""),
    [tab, setTab] = useState("Overview"),
    [selected, setSelected] = useState<string | null>(null),
    [adding, setAdding] = useState(false),
    [collapsed, setCollapsed] = useState(false),
    [query, setQuery] = useState(""),
    [statusFilter, setStatusFilter] = useState("ALL"),
    [notices, setNotices] = useState<any[]>([]),
    [saving, setSaving] = useState(false);
  const { theme } = useSessionTheme(),
    mark = themeMarks[theme];
  const loadResult = useCallback(async () => {
    try {
      const [d, n] = await Promise.all([
        liveApi("/api/operations"),
        liveApi("/api/notifications"),
      ]);
      setData(d);
      setTab((prev) =>
        d.me.role === "installer" &&
        !["Overview", "Schedule", "Inventory", "Settings"].includes(prev)
          ? "Overview"
          : ["Connections"].includes(prev) && d.me.role !== "admin"
            ? "Overview"
            : prev,
      );
      setNotices(n.notifications);
      setError("");
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  }, []);
  const load = useCallback(async () => { await loadResult(); }, [loadResult]);
  const refresh = async () => {
    setRefreshing(true);
    setRefreshNotice("");
    try {
      const refreshed = await loadResult();
      setRefreshNotice(refreshed
        ? `✓ Updated at ${new Date().toLocaleTimeString([], {hour:"numeric",minute:"2-digit",second:"2-digit"})}`
        : "Refresh failed. Please try again.");
    } finally {
      setRefreshing(false);
    }
  };
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requested = params.get("tab");
    const initial = ["Aging reports","Job visits"].includes(requested||"") ? "Jobs" : requested;
    if (
      [
        "Overview",
        "Schedule",
        "Jobs",
        "Approvals",
        "Quality",
        "Installers",
        "Connections",
        "Inventory",
        "Settings",
      ].includes(initial || "")
    )
      setTab(initial!);
    if (params.get("job")) setSelected(params.get("job"));
    load();
    const routeRefresh=()=>{void load()};
    window.addEventListener("production-desk-route-applied",routeRefresh);
    const id = setInterval(() => {
      if (!document.hidden) load();
    }, 60000);
    return () => {clearInterval(id);window.removeEventListener("production-desk-route-applied",routeRefresh)};
  }, [load]);
  const change = async (action: string, values: any, job?: any) => {
    setSaving(true);
    try {
      await liveApi("/api/operations", {
        action,
        data: values,
        jobId: job?.id,
        version: job?.version,
      });
      await load();
      if (
        action === "schedule" ||
        (["create", "edit"].includes(action) && values.scheduleWork)
      )
        setSavedNotice("");
      else if (action === "deleteSurvey")
        setSavedNotice("✓ Survey deleted. Quality scores recalculated.");
      else if (action === "editSurvey")
        setSavedNotice("✓ Survey updated. Quality scores recalculated.");
      else if (action === "create") setSavedNotice("✓ Customer account saved.");
    } finally {
      setSaving(false);
    }
  };
  const clickAction = async (action: string, values: any, j: any) => {
    try {
      await change(action, values, j);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  if (!data)
    return (
      <main className="workspace">
        <h1>Production Desk</h1>
        <p role="status">{error || "Loading your workspace…"}</p>
        {error && <button onClick={load}>Try again</button>}
      </main>
    );
  const { me, jobs, team, today, metrics } = data,
    installer = me.role === "installer",
    review = data.canReview;
  const current = jobs.find((j: any) => j.id === selected),
    filtered = jobs.filter((j: any) =>
      [j.customer, j.number, j.address, j.crew]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
    );
  const nav: any[] = [
    ["Overview", LayoutDashboard],
    ["Schedule", CalendarDays],
    ...(["admin", "supervisor"].includes(me.role) ? [["Map", MapPin]] : []),
    ...(!installer
      ? [
          ["Jobs", FolderOpen],
          ["Approvals", ClipboardCheck],
          ["Quality", Star],
          ["Installers", UsersRound],
        ]
      : []),
    ["Inventory", Package],
    ...(me.role === "admin" ? [["Connections", Plug]] : []),
    ["Settings", Settings],
  ];
  const approvals = jobs.filter(
    (j: any) =>
      j.operations?.laborSheets?.some((sheet:any)=>sheet.status==="Submitted") ||
      approvedLaborToClear(j).length>0 ||
      j.operations?.pendingSchedule ||
      j.operations?.report?.pending ||
      (j.operations?.report?.approved && !j.operations?.report?.approvalDismissed) ||
      j.operations?.requests?.some((r: any) => r.status === "Pending"),
  );
  return (
    <div className={"op live-operations " + (collapsed ? "op-collapsed" : "")}>
      <aside className="op-sidebar">
        <a className="op-brand" href="/">
          <img
            className="op-ww-logo"
            src="/ww-round-logo.png"
            alt="Window World"
          />
          <div>
            PRODUCTION DESK<small>WINDOW WORLD · TAMPA BAY</small>
          </div>
        </a>
        {mark && (
          <button
            type="button"
            className="op-team-mark"
            aria-label="Return to dashboard home"
            onClick={() => {
              setSelected(null);
              setAdding(false);
              setTab("Overview");
            }}
          >
            <img src={mark[0]} alt={mark[1]} />
            <span>{mark[1]}</span>
          </button>
        )}
        <button
          className="op-collapse"
          onClick={() => setCollapsed(!collapsed)}
          aria-label={collapsed ? "Expand navigation" : "Collapse navigation"}
        >
          {collapsed ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}
        </button>
        <div className="op-side-label">FIELD OPERATIONS</div>
        <nav>
          {nav.map(([name, Icon]) => (
            <button
              key={name}
              className={tab === name ? "active" : ""}
              title={name === "Approvals" && me.role === "production_assistant" ? "Completion Batch" : name}
              onClick={() => setTab(name)}
            >
              <Icon size={19} />
              <span className="op-nav-label">{name === "Approvals" && me.role === "production_assistant" ? "Completion Batch" : name}</span>
            </button>
          ))}
        </nav>
        <div className="op-sidebar-bottom">
          {me.name}
          <br />
          {me.email}
        </div>
        <button
          className="op-collapse"
          onClick={async () => {
            await liveApi("/api/auth/logout", {});
            location.href = "/login";
          }}
        >
          <LogOut size={16} /> <span className="op-nav-label">Sign out</span>
        </button>
      </aside>
      <div className="op-main">
        <header className="op-toolbar">
          <span>
            Tampa Bay / <b>{tab === "Approvals" && me.role === "production_assistant" ? "Completion Batch" : tab}</b>
          </span>
          <span>
            {me.name} ·{" "}
            {installer
              ? "Installer"
              : me.role === "admin"
                ? "Administrator"
                : me.role === "supervisor"
                  ? "Field Supervisor"
                  : "Production Assistant"}
          </span>
        </header>
        <main className="op-content">
          {savedNotice && (
            <p className="op-callout" role="status">
              {savedNotice}{" "}
              <button type="button" onClick={() => setSavedNotice("")}>
                Dismiss
              </button>
            </p>
          )}
          {(data.warnings || []).map((warning: string) => (
            <div key={warning} className="op-notice" role="alert">
              {warning}
            </div>
          ))}
          {error && (
            <div className="op-notice op-red" role="alert">
              {error}
              <button onClick={() => setError("")}>Dismiss</button>
            </div>
          )}
          <div className="op-heading">
            <h1>{tab === "Overview" ? "Field Operations" : tab}</h1>{serviceDeskEnabled&&["admin","supervisor"].includes(me.role)&&<a className="live-button" href="/service">Service Desk</a>}
            <div style={{display:"flex",alignItems:"center",gap:12,flexWrap:"wrap"}}>
              <span role="status" aria-live="polite">{refreshing ? "Refreshing your workspace…" : refreshNotice}</span>
              <button className="live-button" onClick={refresh} disabled={refreshing} aria-busy={refreshing}>
                {refreshing ? "Refreshing…" : "Refresh"}
              </button>
            </div>
          </div>
          {tab === "Overview" && (
            <>
              {!!notices.length && (
                <details className="op-disclosure job-alert-menu">
                  <summary>Job alerts <span className="job-alert-count">{notices.length}</span></summary>
                  <div className="job-alert-toolbar">
                  <button
                    className="live-button"
                    disabled={saving}
                    onClick={async () => {
                      setSaving(true);
                      try {
                        await liveApi("/api/notifications", {
                          action: "clearAll",
                          ids: notices.map((n) => n.id),
                        });
                        await load();
                      } catch (e) {
                        setError((e as Error).message);
                      } finally {
                        setSaving(false);
                      }
                    }}
                  >
                    Clear all
                  </button></div>
                  <div className="job-alert-scroll" role="region" aria-label="Job alerts" tabIndex={0}>
                  {notices.map((n) => (
                    <div className="live-alert" key={n.id}>
                      <button onClick={() => setSelected(n.job_id)}>
                        {n.message}
                      </button>
                      <button
                        onClick={async () => {
                          try {
                            await liveApi("/api/notifications", {
                              id: n.id,
                              action: "read",
                            });
                            await load();
                          } catch (e) {
                            setError((e as Error).message);
                          }
                        }}
                      >
                        Dismiss
                      </button>
                    </div>
                  ))}</div>
                </details>
              )}
              {!installer && (
                <>
                  {review && (
                    <button
                      className="op-score live-bonus-summary"
                      onClick={() => setBonusOpen(true)}
                    >
                      <div>
                        <h2>Bonus Metrics</h2>
                        <p>
                          Bonus Period: {displayBonusDate(metrics.period.start)}{" "}
                          – {displayBonusDate(metrics.period.end)}
                        </p>
                        <small>View bonus tiers and thresholds →</small>
                      </div>
                      <div>
                        <span>Bonus Pool · Current estimate</span>
                        <strong>
                          {metrics.estimate == null
                            ? "Not available"
                            : currency(metrics.estimate)}
                        </strong>
                        <small>
                          {metrics.estimate == null
                            ? !data.config
                              ? "No thresholds saved for this period."
                              : !metrics.surveys
                                ? "Thresholds saved · waiting for this period’s Guild Quality surveys."
                                : metrics.score === null
                                  ? "Thresholds saved · incomplete Guild Quality categories."
                                  : metrics.unknownDates
                                    ? `Thresholds saved · ${metrics.unknownDates} jobs need aging dates.`
                                    : metrics.missing
                                      ? `Thresholds saved · ${metrics.missing} aged jobs need balances.`
                                      : "Open bonus metrics for details."
                            : "Before individual payout adjustments"}
                        </small>
                      </div>
                    </button>
                  )}
                  <div className="op-metrics">
                    <button
                      onClick={() => {
                        setQuery("");
                        setStatusFilter("AGED");
                        setTab("Jobs");
                      }}
                    >
                      <span>Aged amount due{review ? " · 40%" : ""}</span>
                      <strong>{currency(metrics.amount)}</strong>
                      <small>
                        {metrics.missing
                          ? `${metrics.missing} missing balances excluded`
                          : "Known balances"}
                        {metrics.unknownDates
                          ? ` · ${metrics.unknownDates} missing aging dates`
                          : ""}
                      </small>
                    </button>
                    <button
                      onClick={() => {
                        setQuery("");
                        setStatusFilter("AGED");
                        setTab("Jobs");
                      }}
                    >
                      <span>Aged jobs{review ? " · 20%" : ""}</span>
                      <strong>{metrics.count}</strong>
                      <small>Includes jobs with $0 due</small>
                    </button>
                    <button onClick={() => setTab("Quality")}>
                      <span>Guild Quality{review ? " · 40%" : ""}</span>
                      <strong>
                        <QualityValue score={metrics.score} />
                      </strong>
                      <small>{metrics.surveys} surveys in period</small>
                    </button>
                  </div>
                </>
              )}
              {installer ? (
                <>
                  <InstallerQualitySurveys
                    data={data}
                    onOpenJob={setSelected}
                  />
                  <Calendar
                    daysOff={data.daysOff}
                    saveDayOff={(v: any) => change("dayOff", v)}
                    team={[me]}
                    jobs={jobs}
                    installer
                    today={today}
                    onOpen={setSelected}
                  />
                </>
              ) : (
                <>
                  {data.canEdit && (
                    <div className="live-pipeline-action">
                      <button
                        className="op-primary"
                        onClick={() => setAdding(true)}
                      >
                        <Plus size={16} /> Add Customer
                      </button>
                    </div>
                  )}
                  <Calendar
                    daysOff={data.daysOff}
                    jobs={jobs}
                    today={today}
                    onOpen={setSelected}
                    crewColors={data.crewColors}
                    overview
                  />
                </>
              )}
            </>
          )}
          {tab === "Inventory" && (
            <InventoryWorkspace />
          )}
          {tab === "Map" && <MapDashboard />}
          {tab === "Schedule" && (
            <Calendar
              daysOff={data.daysOff}
              jobs={jobs}
              team={installer ? [me] : team}
              crewColors={data.crewColors}
              saveDayOff={
                data.canEdit || installer
                  ? (v: any) => change("dayOff", v)
                  : undefined
              }
              saveCrewColors={(colors: any) => change("crewColors", colors)}
              saveMove={data.canEdit && !installer ? (move: any, job: any) => change("moveSchedule", move, job) : undefined}
              saveInstructions={data.canEdit && !installer ? (job: any, instructions: string) =>
                change("editScheduleInstructions", { instructions, serviceId: job.serviceId, installationDate: job.instructionInstallationDate }, job) : undefined}
              installer={installer}
              today={today}
              onOpen={setSelected}
            />
          )}
          {tab === "Jobs" && (
            <>
              {(data.canEdit || review) && (
                <div className="live-pipeline-action">
                  {review && (
                    <button className="live-button" type="button" onClick={() => setPlannerOpen(true)}>
                      Bonus Planner
                    </button>
                  )}
                  {data.canEdit && (
                    <button className="op-primary" type="button" onClick={() => setAdding(true)}>
                      <Plus size={16} /> Add Customer
                    </button>
                  )}
                </div>
              )}
              <JobList
                allJobs={jobs}
                jobs={filtered}
                today={today}
                query={query}
                setQuery={setQuery}
                onOpen={setSelected}
                statusFilter={statusFilter}
                setStatusFilter={setStatusFilter}
              />
            </>
          )}
          {tab === "Approvals" && (
            <Approvals
              jobs={approvals}
              addToBatch={setBatchRequest}
              profile={data.leadProfile}
              reorderJobs={jobs}
              reload={load}
              me={me}
              review={review}
              saving={saving}
              change={change}
              onOpen={setSelected}
            />
          )}

          {tab === "Approvals" && me.role !== "installer" && <><LaborImport jobs={jobs} reload={load}/><CompletionBatches onOpen={setSelected} approvalSelection={batchRequest} onApprovalSelectionHandled={()=>setBatchRequest([])} paperworkRevision={jobs.map((j:any)=>j.id+":"+j.version).join(",")}/></>}

          {tab === "Quality" && (
            <Quality
              data={data}
              change={change}
              reload={load}
              onOpenJob={setSelected}
            />
          )}
          {tab === "Installers" && !installer && (
            <InstallerDirectory onSaved={load} />
          )}
          {tab === "Connections" && me.role === "admin" && <Connections />}
          {tab === "Settings" && (
            <section className="op-panel live-settings">
              {review&&<details className="op-disclosure"><summary>Update Aging Dates</summary><AgingDateEditor jobs={jobs} today={today} save={(values:any)=>change("agingDates",values)} onOpen={setSelected}/></details>}
              {me.role === "admin" ? (
                <>
                  <nav
                    className="live-settings-tabs"
                    aria-label="Settings sections"
                  >
                    <button
                      aria-pressed={settingsSection === "Accounts"}
                      onClick={() => setSettingsSection("Accounts")}
                    >
                      Accounts
                    </button>
                    <button
                      aria-pressed={settingsSection === "Bonus"}
                      onClick={() => setSettingsSection("Bonus")}
                    >
                      Bonus
                    </button>
                  </nav>
                  {settingsSection === "Accounts" ? (
                    <AccountManagement me={me} />
                  ) : (
                    <BonusSettings
                      data={data}
                      change={change}
                      onImported={load}
                    />
                  )}
                </>
              ) : (
                <>
                  <AccountSettings
                    id={me.id}
                    name={me.name}
                    email={me.email}
                    installer={installer}
                    onSaved={load}
                  />
                  <a className="live-button" href="/change-password">
                    Change password
                  </a>
                </>
              )}
            </section>
          )}
        </main>
      </div>
      {adding && (
        <Drawer title="Add Customer" onClose={() => setAdding(false)}>
          <CustomerForm
            jobs={data.jobs}
            cities={data.cities}
            salesReps={data.salesReps}
            allowUnassigned={["admin","supervisor","production_assistant"].includes(me.role)}
            departments={data.buildingDepartments}
            team={team}
            onSave={async (v: any) => {
              await change("create", v);
              setAdding(false);
            }}
          />
        </Drawer>
      )}
      {current && (
        <Drawer fullPage={["admin", "supervisor", "production_assistant"].includes(me.role)} title={["admin", "supervisor", "production_assistant"].includes(me.role) ? `${current.customer} · #${current.number}` : current.customer} onClose={() => setSelected(null)}>
          <JobFile
            key={current.id}
            reload={load}
            j={current}
            data={data}
            change={change}
            clickAction={clickAction}
            saving={saving}
            onOpen={setSelected}
          />
        </Drawer>
      )}
      {review && plannerOpen && (
        <Drawer fullPage title="Bonus Planner" onClose={()=>setPlannerOpen(false)}>
          <BonusPlanner jobs={jobs} surveys={data.surveys} config={data.config} today={today} metrics={metrics} />
        </Drawer>
      )}
      {bonusOpen && (
        <Drawer title="Bonus Metrics" onClose={() => setBonusOpen(false)}>
          <BonusThresholds
            config={data.config}
            period={metrics.period.end}
            onEdit={
              me.role === "admin"
                ? () => {
                    setBonusOpen(false);
                    setSettingsSection("Bonus");
                    setTab("Settings");
                  }
                : undefined
            }
          />
          <h3>Current estimate status</h3>
          <p>
            {data.config
              ? `Thresholds saved for ${displayBonusDate(data.config.period)}.`
              : `No saved thresholds for ${displayBonusDate(metrics.period.end)}. Importing a preview does not save settings.`}
          </p>
          {!metrics.surveys && (
            <p>
              No Guild Quality surveys are recorded for this bonus period yet.
            </p>
          )}
          {metrics.surveys > 0 && metrics.score === null && (
            <p>Guild Quality needs ratings in all four categories.</p>
          )}
          {metrics.unknownDates > 0 && (
            <p>
              {metrics.unknownDates} jobs need aging dates before a total can be
              calculated.
            </p>
          )}
          {metrics.missing > 0 && (
            <p>{metrics.missing} aged jobs need a balance due.</p>
          )}
          <h3>Saved month-end results</h3>
          {!(data.bonusSnapshots || []).length && (
            <p>No month-end results have been saved yet.</p>
          )}
          {(data.bonusSnapshots || []).map((s: any) => (
            <details key={s.period.end}>
              <summary>
                {displayBonusDate(s.period.start)} –{" "}
                {displayBonusDate(s.period.end)} ·{" "}
                {currency(s.metrics.estimate)}
              </summary>
              <p>Captured as of {displayDate(s.asOf)}</p>
              <p>
                Guild Quality: {s.metrics.score?.toFixed(2) ?? "Unavailable"} ·
                Aged jobs: {s.metrics.count} · Aged dollars:{" "}
                {currency(s.metrics.amount)}
              </p>
              <p>
                Aged dollars payout: {currency(s.breakdown?.dollars)} · Aged
                jobs payout: {currency(s.breakdown?.jobs)} · Quality payout:{" "}
                {currency(s.breakdown?.quality)}
              </p>
              <BonusThresholds config={s.config} period={s.period.end} />
            </details>
          ))}
        </Drawer>
      )}
    </div>
  );
}
function Drawer({ title, onClose, children, fullPage = false }: any) {
  useEffect(() => {
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const key = (e: KeyboardEvent) => {
      // Portaled forms handle Escape themselves; leave their parent job open.
      if (e.key === "Escape" && !e.defaultPrevented &&
          !document.querySelector('[data-slot="dialog-content"][data-state="open"]')) onClose();
    };
    document.addEventListener("keydown", key);
    return () => {
      document.body.style.overflow = before;
      document.removeEventListener("keydown", key);
    };
  }, [onClose]);
  return (
    <div className="op-overlay">
      <section
        className="op-detail"
        style={fullPage ? { width: "100%" } : undefined}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header>
          <h2>{title}</h2>
          <button aria-label="Close job file" onClick={onClose}>
            <X />
          </button>
        </header>
        <div className="op-detail-body">{children}</div>
      </section>
    </div>
  );
}
export function matchesJobFilter(
  j: any,
  today: string,
  statusFilter: string,
  statuses: Record<string, string>,
) {
  const a = aging(j, today);
  if (statusFilter === "ALL") return true;
  if (statusFilter === "AGED") return a.aged;
  if (statusFilter === "AGED_RCVD") return a.aged && j.stage === "Received";
  if (statusFilter === "AGED_INC") return a.aged && j.stage === "Incomplete";
  if (statusFilter === "AGED_PROD")
    return a.aged && ["Production", "InProgress"].includes(j.stage);
  return displayedJobStatus(j) === statuses[statusFilter];
}
function JobList({
  jobs,
  allJobs = jobs,
  today,
  query,
  setQuery,
  onOpen,
  statusFilter = "ALL",
  setStatusFilter,
}: any) {
  const statuses: Record<string, string> = {
    ORD: "Ordered",
    RCVD: "Received",
    PROD: "Production",
    "IN PROGRESS": "InProgress",
    INC: "Incomplete",
    COMP: "Closed",
    COLL: "COLL",
    UTI: "UTI",
    SVC: "SVC",
    PO: "PO",
  };
  const agedView = statusFilter.startsWith("AGED");
  const rows = jobs
    .filter(
      (j: any) => matchesJobFilter(j, today, statusFilter, statuses),
    )
    .sort(
      (a: any, b: any) =>
        jobDate(a).localeCompare(jobDate(b)) ||
        String(a.number).localeCompare(String(b.number)),
    );
  return (
    <section className="op-panel">
      <div className="op-section-head">
        <h2>Jobs</h2>
        <span>{rows.length} jobs</span>
      </div>
      {agedView && (
        <p className="op-callout">
          <strong>
            {currency(
              rows.reduce((sum: number, j: any) => sum + (j.amount ?? 0), 0),
            )}{" "}
            aged amount due
          </strong>{" "}
          · Sum of the {rows.length} jobs shown. PO, COLL, UTI and SVC are
          excluded. {query ? "Search is narrowing this total." : ""}
        </p>
      )}
      <div className="op-filters">
        <ClearableSearch onClear={() => setQuery("")}
          aria-label="Search jobs"
          placeholder="Customer, customer ID, address or installer…"
          value={query}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              const matches = allJobs.filter(
                (j: any) =>
                  String(j.number).trim() === query.trim().replace(/^#/, ""),
              );
              if (matches.length === 1) onOpen(matches[0].id);
            }
          }}
          onChange={(e) => setQuery(e.target.value)}
        />
        {setStatusFilter && (
          <select
            aria-label="Filter jobs by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="ALL">All statuses</option>
            <option value="AGED">All Aged</option>
            <option value="AGED_RCVD">Aged RCVD</option>
            <option value="AGED_INC">Aged INC</option>
            <option value="AGED_PROD">Aged PROD</option>
            {Object.keys(statuses)
              .map((s) => (
                <option key={s}>{s}</option>
              ))}
          </select>
        )}
      </div>
      <div className="live-pipeline-scroll">
        {rows.map((j: any) => {
          const a = aging(j, today);
          return (
            <button
              className={
                "op-job live-job " + (a.aged ? "live-aged" : "")
              }
              key={j.id}
              onClick={() => onOpen(j.id)}
            >
              <div>
                <small>#{j.number}</small>
                <strong>{j.customer}</strong>
                {j.deliveryOnly && (
                  <span className="live-delivery-badge">DELIVERY ONLY</span>
                )}
                <small>{j.address}</small>
              </div>
              <div>
                <span
                  className={
                    "op-badge " +
                    (a.aged
                      ? "danger"
                      : a.remaining != null && a.remaining < 8
                        ? "warn"
                        : "")
                  }
                >
                  {a.aged
                    ? `${labels[j.stage]} · ${a.days} days` +
                      (j.stage === "Received" && j.install ? ` · Scheduled ${displayDate(j.install)}` : "")
                    : a.remaining != null
                      ? `${a.remaining} days to Aged`
                      : labels[displayedJobStatus(j)] || displayedJobStatus(j)}
                </span>
                <small>
                  {j.operations?.report?.pending
                    ? "Report awaiting approval"
                    : labels[displayedJobStatus(j)] || displayedJobStatus(j)}
                </small>
              </div>
              <div>
                <strong>{currency(j.amount)}</strong>
                <small>
                  {isPurchaseOrder(j)
                    ? "PO · Excluded from aging"
                    : "Amount due"}
                </small>
              </div>
              <div>
                <span>{j.crew || "Unassigned"}</span>
                <small>
                  {j.install
                    ? `${displayDate(j.install)} ${j.installPeriod || ""}`
                    : "Not scheduled"}
                </small>
              </div>
            </button>
          );
        })}
        {!rows.length && <p className="op-empty">No jobs match this view.</p>}
      </div>
    </section>
  );
}
const emptyCrewColors = {};
function Calendar({
  jobs,
  daysOff = [],
  saveDayOff,
  team = [],
  crewColors = emptyCrewColors,
  saveCrewColors,
  saveInstructions,
  saveMove,
  installer,
  today,
  onOpen,
  overview = false,
}: any) {
  const [day, setDay] = useState(today),
    [view, setView] = useState<ScheduleViewMode>("Day"),
    [colors, setColors] = useState<any>(crewColors),
    [colorStatus, setColorStatus] = useState(""),
    [savingColors, setSavingColors] = useState(false),
    [printError, setPrintError] = useState("");
  useEffect(
    () =>
      setColors(crewColors && typeof crewColors === "object" ? crewColors : {}),
    [crewColors],
  );
  const dates = datesFor(day, overview ? "Day" : view);
  const move = useScheduleMove({ save: saveMove, daysOff, day, setDay, dates });
  const appointments = jobs.flatMap((j: any) => [
    ...installAppointments(j, dates).map((a: any) => ({
      ...a,
      service: a.workType !== "Completion" && j.stage === "SVC",
      details: a.scheduleInstructions || j.instructions,
      instructionInstallationDate: a.workType === "Completion" || (j.stage === "SVC" && a.scheduleInstructions) ? a.install : undefined,
    })),
    ...(j.operations?.services || []).map((s: any) => ({
      ...j,
      ...s,
      routeEta:j.operations?.routing?.[s.date]?.[s.id]?.etaMinutes,
      id: j.id,
      serviceId: s.id,
      service: true,
    })),
  ]);
  const persistColors = async () => {
    setSavingColors(true);
    setColorStatus("");
    try {
      await saveCrewColors(colors);
      setColorStatus("Crew colors saved for future calendar visits.");
    } catch (e) {
      setColorStatus((e as Error).message);
    } finally {
      setSavingColors(false);
    }
  };
  const printDay = () => {
    setPrintError("");
    try {
      printSchedule({
        jobs,
        daysOff,
        day,
        colors,
        view: overview ? "Day" : view,
      });
    } catch (e) {
      setPrintError((e as Error).message);
    }
  };
  const activeView = overview ? "Day" : view;
  return (
    <section className="op-panel">
      <div className="op-section-head" style={{ gap: 12, flexWrap: "wrap" }}>
        <button
          type="button"
          className="live-button"
          aria-label={"Previous " + activeView.toLowerCase()}
          onClick={() => setDay(moveCalendar(day, activeView, -1))}
        >
          <ChevronLeft size={20} />
        </button>
        <h2 style={{ flex: 1 }}>
          {overview
            ? day === today
              ? "Today's schedule"
              : "Schedule · " + displayDate(day)
            : installer
              ? "My schedule"
              : "Installation schedule"}
        </h2>
        <button type="button" className="live-button" onClick={printDay}>
          Print
        </button>
        <button
          type="button"
          className="live-button"
          aria-label={"Next " + activeView.toLowerCase()}
          onClick={() => setDay(moveCalendar(day, activeView, 1))}
        >
          <ChevronRight size={20} />
        </button>
      </div>
      <div className="op-schedule-actions">
        <button onClick={() => setDay(today)}>Today</button>
        <button onClick={() => setDay(addDays(today, 1))}>Tomorrow</button>
        <input
          aria-label="Calendar date"
          type="date"
          value={day}
          onChange={(e) => setDay(e.target.value || today)}
        />
        {!overview && (
          <>
            {(["Day", "Week", "Month"] as ScheduleViewMode[]).map((v) => (
              <button
                key={v}
                aria-pressed={view === v}
                onClick={() => setView(v)}
              >
                {v}
              </button>
            ))}
          </>
        )}
      </div>
      {!installer && !overview && saveDayOff && <RoutePlanner jobs={jobs} team={team} day={day} />}
      {printError && (
        <p role="alert" className="op-red">
          {printError}
        </p>
      )}
      {saveDayOff && (
        <details className="op-disclosure">
          <summary>
            {installer ? "Mark my days off" : "Mark installer not working"}
          </summary>
          <Form
            onSave={async (f) =>
              saveDayOff({
                installerId: field(f, "installerId"),
                date: field(f, "date"),
                off: field(f, "off") === "yes",
              })
            }
          >
            <Select
              label="Installer"
              name="installerId"
              items={team.filter(
                (m: any) => m.role === "installer" && m.active !== 0,
              )}
            />
            <Input
              label="Date"
              name="date"
              type="date"
              value={addDays(today, 1)}
              required
            />
            <Select
              label="Availability"
              name="off"
              value="yes"
              items={[
                { id: "yes", name: "Not working" },
                { id: "no", name: "Clear not-working notice" },
              ]}
            />
            <p>
              Days off block new assignments. If a job is already scheduled, it
              must be rescheduled before this day can be marked off.
            </p>
          </Form>
        </details>
      )}
      {!installer && !overview && (
        <>
          <p className="op-muted">
            {saveMove ? "Drag a job onto a date or select Move to choose another day." : "Open a job file to view appointment details."}
          </p>
          <details className="live-crew-colors">
            <summary>Crew calendar colors</summary>
            <div>
              {team
                .filter((m: any) => m.role === "installer" && m.active !== 0)
                .map((m: any) => (
                  <label key={m.id}>
                    <input
                      type="color"
                      value={colors[m.id] || "#2879c8"}
                      onChange={(e) => {
                        setColorStatus("");
                        setColors({ ...colors, [m.id]: e.target.value });
                      }}
                    />
                    {m.name}
                  </label>
                ))}
            </div>
            <button
              className="live-button"
              disabled={savingColors}
              onClick={persistColors}
            >
              {savingColors ? "Saving…" : "Save my crew colors"}
            </button>
            {colorStatus && <p role="status">{colorStatus}</p>}
          </details>
        </>
      )}
      {move.controls}
      <div
        className={
          "op-calendar-grid " + (view === "Day" ? "" : view.toLowerCase())
        }
      >
        {dates.map((d) => (
          <section className="op-calendar-day" key={d} {...move.target(d)}>
            <header>
              <strong>
                {new Intl.DateTimeFormat("en-US", {
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                  timeZone: "UTC",
                }).format(new Date(d + "T12:00Z"))}
              </strong>
            </header>
            {daysOff
              .filter((r: any) => r.date === d)
              .map((r: any) => (
                <div key={r.installerId} className="op-callout" role="note">
                  <strong>NOT WORKING</strong>
                  <p>
                    {installer
                      ? "You are marked as not working this day."
                      : r.crew}
                  </p>
                  {appointments.some(
                    (a: any) => a.date === d && a.installerId === r.installerId,
                  ) && (
                    <p className="op-red">
                      A job is still scheduled — contact the office to resolve
                      this.
                    </p>
                  )}
                </div>
              ))}
            {appointments
              .filter((j: any) => j.date === d)
              .sort(
                (a: any, b: any) =>
                  (
                    a.time || (a.period === "PM" ? "12:00" : "00:00")
                  ).localeCompare(
                    b.time || (b.period === "PM" ? "12:00" : "00:00"),
                  ) || (a.stop || 1) - (b.stop || 1),
              )
              .map((j: any, i: number) => (
                <article
                  key={j.id + (j.serviceId || j.install || i)}
                  className="crew-colored-job warehouse-calendar-card"
                  style={{
                    borderLeftColor: colors[j.installerId] || "#2879c8",
                    "--crew-color": colors[j.installerId] || "#2879c8",
                  } as React.CSSProperties}
                >
                  {move.handle(j)}
                  <button type="button" className="schedule-job-open" {...move.dragProps(j)} onClick={() => onOpen(j.id)}>
                  <b>
                    {j.time ? hourLabel(j.time) : j.period} ·{" "}
                    {j.workType === "Completion" ? `Completion · Stop ${j.stop || 1}` : j.service ? "Service" : `Stop ${j.stop || 1}`} · {j.crew}
                  </b>
                  <span>{j.customer} · CID #{j.number}</span>
                  {j.city && <small>{j.city}</small>}
                  {j.routeEta != null && <small>Route estimate: {Math.floor(j.routeEta/60)%12||12}:{String(j.routeEta%60).padStart(2,"0")} {j.routeEta<720?"AM":"PM"}</small>}
                  {j.deliveryOnly && (
                    <strong className="live-delivery-badge">
                      DELIVERY ONLY
                    </strong>
                  )}
                  <span className="op-badge">
                    {labels[displayedJobStatus(j)] || displayedJobStatus(j)}
                  </span>
                  {(installer || saveMove) && j.multi && !j.serviceId && (
                    <strong className="op-multi-day">
                      MULTI-DAY ({j.daysLeft})
                    </strong>
                  )}
                  </button>
                  <ScheduleInstructions key={j.serviceId || j.install} text={j.service || j.workType === "Completion" ? j.details : j.instructions} customer={j.customer} save={saveInstructions ? (value: string) => saveInstructions(j, value) : undefined} />
                </article>
              ))}
            {!appointments.some((j: any) => j.date === d) && (
              <small>No appointments.</small>
            )}
          </section>
        ))}
      </div>
    </section>
  );
}

function ScheduleInstructions({text, customer, save}: {text?: string; customer: string; save?: (value: string) => Promise<void>}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!save) return <small>{text}</small>;
  const start = () => { setError(""); setDraft(text || ""); };
  if (draft === null) return <div className="schedule-instructions" onDoubleClick={start}>
    <small>{text || "No instructions"}</small>
    <button type="button" onClick={start} aria-label={`Edit instructions for ${customer}`}>Edit</button>
  </div>;
  return <form className="schedule-instructions-editor" onSubmit={async event => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try { await save(draft); setDraft(null); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }}>
    <textarea aria-label={`Instructions for ${customer}`} autoFocus rows={3} maxLength={4000} value={draft} disabled={busy} onChange={event => setDraft(event.target.value)} />
    {error && <small role="alert" className="op-red">{error}</small>}
    <div className="op-schedule-actions">
      <button type="submit" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
      <button type="button" disabled={busy} onClick={() => setDraft(null)}>Cancel</button>
    </div>
  </form>;
}

function SalesRepresentative({ options = [], initial }: any) {
  const [rep, setRep] = useState(initial),
    [adding, setAdding] = useState(false);
  useEffect(() => {
    setRep(initial);
  }, [initial.name, initial.phone, initial.email]);
  const choices = [...options];
  if (rep.name && !choices.some((r: any) => r.name === rep.name))
    choices.push(rep);
  return (
    <fieldset className="live-intake-section">
      <legend>Sales representative</legend>
      <label>
        Sales representative
        <select
          value={adding ? "__new__" : rep.name}
          onChange={(e) => {
            const name = e.target.value;
            setAdding(name === "__new__");
            setRep(
              name === "__new__"
                ? { name: "", phone: "", email: "" }
                : choices.find((r: any) => r.name === name) || {
                    name: "",
                    phone: "",
                    email: "",
                  },
            );
          }}
        >
          <option value="">Select representative…</option>
          {choices.map((r: any) => (
            <option key={r.name} value={r.name}>
              {r.name}
            </option>
          ))}
          <option value="__new__">+ Add sales representative</option>
        </select>
      </label>
      {adding ? (
        <label>
          New sales representative
          <input
            name="salesRep"
            required
            maxLength={160}
            value={rep.name}
            onChange={(e) => setRep({ ...rep, name: e.target.value })}
          />
        </label>
      ) : (
        <input type="hidden" name="salesRep" value={rep.name} />
      )}
      <label>
        Sales rep phone
        <input
          name="salesRepPhone"
          type="tel"
          placeholder="(555)-555-5555"
          value={rep.phone}
          onChange={(e) =>
            setRep({ ...rep, phone: formatPhone(e.target.value) })
          }
        />
      </label>
      <label>
        Sales rep email (for job alerts)
        <input
          name="salesRepEmail"
          type="email"
          value={rep.email}
          onChange={(e) => setRep({ ...rep, email: e.target.value })}
        />
      </label>
      <small>
        Contact details are saved for this representative when you save the
        account.
      </small>
    </fieldset>
  );
}
type ApprovalSelection = {jobId:string; version:number; kind:'report'|'labor'|'reorder'; recordId?:string};
function Approvals({ jobs, reorderJobs, me, review, saving, change, onOpen, reload, profile, addToBatch }: any) {
  const [error, setError] = useState("");
  const [clearing,setClearing]=useState(false);
  const [selected,setSelected] = useState<Record<string,ApprovalSelection>>({});
  const [clearMessage,setClearMessage] = useState("");
  const selectionKey = (item:ApprovalSelection) => `${item.jobId}:${item.kind}:${item.recordId || ''}`;
  const select = (job:any,kind:ApprovalSelection['kind'],label:string,recordId?:string) => {
    const item = {jobId:job.id,version:job.version,kind,recordId};
    const key = selectionKey(item);
    return <input type="checkbox" aria-label={`Select ${label} for ${job.customer} #${job.number}`} style={{width:24,height:24,flexShrink:0}} checked={!!selected[key]} onClick={event=>event.stopPropagation()} disabled={saving||clearing} onChange={event=>{
      const checked = event.target.checked;
      setClearMessage("");
      setSelected(current=>{
        const next = {...current};
        if (checked) next[key] = item;
        else delete next[key];
        return next;
      });
    }}/>;
  };
  const clearSelected = async () => {
    setError("");setClearMessage("");setClearing(true);
    try {
      await change("bulkClearApprovals", {selected:Object.values(selected)});
      setSelected({});setClearMessage("Selected approvals cleared.");
    } catch (e) {setError((e as Error).message);}
    finally {setClearing(false);}
  };
  const [printing, setPrinting] = useState(false);
  const selectedApprovals = Object.values(selected);
  const selectedIds = new Set(selectedApprovals.map(item => item.jobId));
  const jobIds = Array.from(selectedIds);
  const reorderCount = selectedIds.size ? reorderJobs.reduce((count:number, job:any) =>
    selectedIds.has(job.id) ? count + approvedReordersToPrint(job).length : count, 0) : 0;
  const printDocuments = async () => {
    setPrinting(true);
    setError("");
    try {
      const response = await fetch('/api/approval-documents', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({jobIds}),
      });
      if (!response.ok) throw Error((await response.json()).error || 'Could not prepare the documents.');
      const url = URL.createObjectURL(await response.blob());
      openInAppDocument({url, title: 'Approval documents', onClose: () => URL.revokeObjectURL(url)});
    } catch (error) { setError((error as Error).message); }
    finally { setPrinting(false); }
  };
  const selectionCount = Object.keys(selected).length;
  const reorderApprovalJobs = review ? reorderJobs.filter((j:any)=>j.operations?.reorders?.some((r:any)=>!r.approvalDismissed)) : [];
  const approvalJobs = Array.from(new Map<string,any>([...jobs,...reorderApprovalJobs].map((j:any)=>[j.id,j])).values());
  const clearLabor=async(j:any,sheet:any)=>{setError('');setClearing(true);try{const r=await fetch('/api/labor',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'dismiss',jobId:j.id,version:j.version,sheetId:sheet.id})}),d=await r.json();if(!r.ok)throw Error(d.error||'Labor could not clear.');await reload();}catch(e){setError((e as Error).message);}finally{setClearing(false);}};
  const act = async (j: any, action: string, data: any) => {
    setError("");
    try {
      await change(action, data, j);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <section className="op-panel">
      <h2>Approvals</h2>
      {review && <div className="op-schedule-actions">
        <button type="button" className="live-button" disabled={!selectionCount||selectionCount>100||saving||clearing} onClick={()=>void clearSelected()}>Clear selected{selectionCount ? ` (${selectionCount})` : ''}</button>
        <button type="button" className="live-button" disabled={!jobIds.length||saving||clearing||printing} onClick={()=>addToBatch(selectedApprovals)}>Add to batching</button>
        <button type="button" className="live-button" disabled={!jobIds.length||jobIds.length>20||saving||clearing||printing} onClick={()=>void printDocuments()}>{printing ? 'Preparing documents…' : 'Print Documents'}</button>
        {jobIds.length<=20 && reorderCount>0 && <span role="status">
          Includes {reorderCount} approved reorder {reorderCount === 1 ? "form" : "forms"}
        </span>}
        {jobIds.length>20 && <span>Select up to 20 jobs to print.</span>}
        {selectionCount>0 && <button type="button" className="live-button" disabled={saving||clearing} onClick={()=>setSelected({})}>Deselect all</button>}
        {selectionCount>100 && <span>Select up to 100 items at a time.</span>}
        {clearMessage && <span role="status">{clearMessage}</span>}
      </div>}
      {error && (
        <p role="alert" className="op-red">
          {error}
        </p>
      )}
      {!approvalJobs.length && <p>No pending requests.</p>}
      {approvalJobs.map((j: any) => {
        const clearItems = clearableJobApprovals(j);
        const selectedItems = clearItems.filter(item=>selected[selectionKey(item)]).length;
        const report = j.operations.report;
        const showReport = report?.approved && (!report.approvalDismissed || j.operations.laborSheets?.some((sheet:any)=>sheet.status==="Submitted"));
        const labor = approvedLaborToClear(j);
        const matchingLabor = showReport && labor.some((sheet:any)=>laborMatchesReport(sheet,report));
        const standaloneLabor = labor.filter((sheet:any)=>!showReport || !laborMatchesReport(sheet,report));
        return (
        <details className="live-approval-card op-disclosure" key={j.id}>
          <summary>{review&&<input type="checkbox" aria-label={`Select job ${j.customer} #${j.number} to clear approvals`} title={clearItems.length?'Select reviewed paperwork to clear':'Approve paperwork before clearing'} style={{width:24,height:24,marginRight:12,verticalAlign:'middle'}} checked={clearItems.length>0&&selectedItems===clearItems.length} ref={node=>{if(node)node.indeterminate=selectedItems>0&&selectedItems<clearItems.length;}} disabled={!clearItems.length||saving||clearing} onClick={event=>event.stopPropagation()} onKeyDown={event=>event.stopPropagation()} onChange={event=>{
            const checked=event.target.checked;setClearMessage('');
            setSelected(current=>{const next={...current};for(const item of clearItems){const key=selectionKey(item);if(checked)next[key]=item;else delete next[key];}return next;});
          }}/>}<span>{j.customer} · #{j.number}</span></summary>
          <button className="live-button" onClick={() => onOpen(j.id)}>
            View job
          </button>
          {(showReport || report?.pending) && <details className="op-disclosure">
            <summary>Completion · {report?.status}{report?.pending ? " · Awaiting approval" : " · Approved"}</summary>
          {showReport && <div className="op-schedule-actions">
            {review && select(j,"report",matchingLabor ? "approved result and labor" : "approved result")}
            <strong>Approved · {report.status}{matchingLabor ? " + Labor" : ""}</strong>
            {report.certificate && <button className="live-button" onClick={()=>printJobCertificate(report.certificate)}>Print Certificate</button>}
            <ApprovalPrintButtons j={j} report={report} onError={setError}/>
            {review && <button className="live-button" disabled={saving||clearing} onClick={()=>act(j,"dismissApproval",{})}>Clear from list</button>}
          </div>}
          {j.operations.report?.measurementSurvey && <p><strong>Sales rep measurements</strong> · {j.operations.report.measurementSurvey.stars} out of 5 stars{j.operations.report.measurementSurvey.notes && <><br/>{j.operations.report.measurementSurvey.notes}</>}</p>}
          {j.operations.report?.pending && (
            <section>
              <h4>
                {j.operations.report.status} result ·{" "}
                {j.operations.report.submittedByName || j.crew}
              </h4>
              <p>{j.operations.report.notes}</p>
              <p>{j.operations.report.reason}</p>{j.operations.report.backordered&&<p className="op-callout">Product backordered — no reorder form required. Job remains ORD until the full order is received.</p>}
              {j.operations.report.omitLabor && <p className="op-callout">Service correction: no labor payment requested. Approving this result will omit the labor sheet from the Completion Desk batch.</p>}
              <SignedJobCertificate
                record={j.operations.report.certificate}
                defaultOpen
              />
              <Gallery attachments={j.operations.report.attachments || []} />
              {review && (
                <>
                  <Form
                    submitLabel="Approve result"
                    onSave={async (f) =>
                      change(
                        "reviewReport",
                        {
                          approve: true,
                          ...(j.operations.report.status === "Incomplete" && !j.operations.report.backordered
                            ? {
                                noReorderRequired: f.has("noReorderRequired"),
                                reorder: field(f, "reorder"),
                                reorderDate: field(f, "reorderDate"),
                              }
                            : {}),
                        },
                        j,
                      )
                    }
                  >
                    {j.operations.report.status === "Incomplete" && !j.operations.report.backordered && (
                      <>
                        <IncompleteReorderFields j={j} />
                      </>
                    )}
                    <p>
                      Approve this result and move to{" "}
                      {j.operations.report.status === "Complete"
                        ? "COMP"
                        : j.operations.report.backordered ? "ORD" : "INC"}
                      .
                    </p>
                  </Form>
                  <button
                    className="live-button"
                    disabled={saving}
                    onClick={() => act(j, "reviewReport", { approve: false })}
                  >
                    Deny result
                  </button>
                </>
              )}
            </section>
          )}
          </details>}
          {review && j.operations?.laborSheets?.some((sheet:any)=>sheet.status==="Submitted") &&
            <LaborSheet j={j} me={me} profile={profile} reload={reload} />}
          {standaloneLabor.map((sheet:any)=><div className="op-schedule-actions" key={sheet.id}>
            {review && select(j,"labor","approved labor sheet",sheet.id)}
            <strong>{sheet.approvedWithoutCertificate ? "Labor approved without certificate" : "Approved labor"} · {sheet.visitType||'Installation'}</strong>
            {sheet.packetJob?.operations?.report?.certificate && <button type="button" className="live-button" onClick={()=>{try{printJobCertificate(sheet.packetJob.operations.report.certificate);}catch(e){setError((e as Error).message);}}}>Print Certificate</button>}
            <ApprovalPrintButtons j={j} report={sheet.packetJob?.operations?.report} sheet={sheet} onError={setError}/>
            {review && <button type="button" className="live-button" disabled={saving||clearing} onClick={()=>void clearLabor(j,sheet)}>Clear labor from list</button>}
          </div>)}
          {review && j.operations?.reorders?.some((r:any)=>!r.approvalDismissed) &&
            <ReorderRequests approvalsOnly j={j} me={me} save={(action:string,values:any)=>change(action,values,j)} renderClearSelection={(r:any)=>select(j,'reorder','reorder',r.id)}/>}
          {j.operations.pendingSchedule && (
            <section>
              <h4>Schedule request</h4>
              <p>
                {displayDate(j.operations.pendingSchedule.date)} ·{" "}
                {j.operations.pendingSchedule.period}
              </p>
              {review && (
                <div className="op-schedule-actions">
                  <button
                    disabled={saving}
                    onClick={() => act(j, "approveSchedule", {})}
                  >
                    Approve
                  </button>
                  <button
                    disabled={saving}
                    onClick={() => act(j, "rejectSchedule", {})}
                  >
                    Deny
                  </button>
                </div>
              )}
            </section>
          )}
          {(j.operations.requests || [])
            .filter((r: any) => r.status === "Pending")
            .map((r: any) => (
              <section key={r.id}>
                <h4>{r.type} request</h4>
                <p>{r.details}</p>
                {r.type === "ACCRF" && (
                  <p>Proposed contract price: {currency(r.amount)}</p>
                )}
                {me.role === "admin" ? (
                  <div className="op-schedule-actions">
                    <button
                      disabled={saving}
                      onClick={() =>
                        act(j, "reviewRequest", { id: r.id, approve: true })
                      }
                    >
                      Approve
                    </button>
                    <button
                      disabled={saving}
                      onClick={() =>
                        act(j, "reviewRequest", { id: r.id, approve: false })
                      }
                    >
                      Deny
                    </button>
                  </div>
                ) : (
                  <p>Administrator approval required.</p>
                )}
              </section>
            ))}
        </details>
        );
      })}
    </section>
  );
}
function CityField({
  options = [],
  initial = "",
}: {
  options?: string[];
  initial?: string;
}) {
  const [city, setCity] = useState(initial),
    [adding, setAdding] = useState(false);
  useEffect(() => {
    setCity(initial);
    setAdding(false);
  }, [initial]);
  const choices = cityDropdownChoices([...options, city]);
  return (
    <div className="live-building-department">
      <label>
        City
        <select
          value={adding ? "__new__" : city}
          onChange={(e) => {
            const value = e.target.value;
            setAdding(value === "__new__");
            setCity(value === "__new__" ? "" : value);
          }}
        >
          <option value="">Select city…</option>
          {city && !allowedCityChoice(city) && (
            <option value={city} hidden disabled>
              {city} (saved value — choose a corrected city)
            </option>
          )}
          {choices.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
          <option value="__new__">+ Add city</option>
        </select>
      </label>
      {adding ? (
        <>
          <label>
            New city
            <input
              autoComplete="off"
              name="city"
              value={city}
              required
              maxLength={120}
              onChange={(e) => setCity(e.target.value)}
            />
          </label>
          <small>
            Saved to the shared city list when you save this account.
          </small>
        </>
      ) : (
        <input type="hidden" name="city" value={city} />
      )}
    </div>
  );
}
function BuildingDepartment({
  options = [],
  value = "",
}: {
  options?: string[];
  value?: string;
}) {
  const [selected, setSelected] = useState(value || ""),
    [adding, setAdding] = useState(false);
  const choices = Array.from(new Set([...options, value].filter(Boolean))).sort(
    (a, b) => a.localeCompare(b),
  );
  return (
    <div className="live-building-department">
      <label>
        Building Department
        <select
          name={adding ? undefined : "buildingDepartment"}
          value={adding ? "__new__" : selected}
          onChange={(e) => {
            setAdding(e.target.value === "__new__");
            if (e.target.value !== "__new__") setSelected(e.target.value);
          }}
        >
          <option value="">Select department…</option>
          {choices.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
          <option value="__new__">+ Add building department</option>
        </select>
      </label>
      {adding && (
        <>
          <Input
            name="buildingDepartment"
            label="New building department"
            required
            maxLength={200}
          />
          <small>Saved to the shared list when you save this form.</small>
        </>
      )}
    </div>
  );
}
function CustomerForm({
  j,
  jobs = [],
  team,
  onSave,
  admin = false,
  canEditPaymentMethod = admin,
  departments = [],
  salesReps = [],
  cities = [],
  allowUnassigned = false,
}: any) {
  const [serviceJob, setServiceJob] = useState(false),
    [fillSequence, setFillSequence] = useState(0),
    [linkDefaults, setLinkDefaults] = useState<any>({}),
    [linkDepartment, setLinkDepartment] = useState(""),
    [linkId, setLinkId] = useState(""),
    [scheduleNow, setScheduleNow] = useState(false),
    [multiSchedule, setMultiSchedule] = useState(false),
    [scanRep, setScanRep] = useState<any>(null),
    [scanCity, setScanCity] = useState<string | null>(null),
    [product, setProduct] = useState(j?.product || "Windows"),
    [noPermitRequired, setNoPermitRequired] = useState(false),
    [permitReceived, setPermitReceived] = useState(false),
    [materialsReceived, setMaterialsReceived] = useState(false),
    [materials, setMaterials] = useState<any[]>([
      { materialType: "Window", brand: "", bay: "" },
    ]);
  function fillLinked(source: any, form: HTMLFormElement | null) {
    const values = linkedAccountValues(source);
    setLinkDefaults(values);
    setFillSequence((v) => v + 1);
    setScanCity(values.city || "");
    setScanRep({
      name: values.salesRep || "",
      phone: values.salesRepPhone || "",
      email: values.salesRepEmail || "",
    });
    setLinkDepartment(values.buildingDepartment || "");
    setNoPermitRequired(!!values.noPermitRequired);
    setPermitReceived(!!values.permitReceived && !values.noPermitRequired);
    requestAnimationFrame(() => {
      for (const [name, value] of Object.entries(values)) {
        const el = form?.elements.namedItem(name);
        if (el instanceof HTMLInputElement && el.type === "checkbox")
          el.checked = !!value;
        else if (
          el instanceof HTMLInputElement ||
          el instanceof HTMLSelectElement ||
          el instanceof HTMLTextAreaElement
        )
          el.value = value == null ? "" : String(value);
      }
    });
  }
  return (
    <Form
      onSave={async (f) => {
        const keys = [
          "assignedInstallerId",
          "reorderDate",
          "lastEstimatedShipDate",
          "number",
          "firstName",
          "lastName",
          "address",
          "city",
          "state",
          "zip",
          "phone",
          "phone2",
          "phone3",
          "customerEmail",
          "product",
          "salesRep",
          "salesRepPhone",
          "salesRepEmail",
          "notes",
          "instructions",
          "reorder",
          "paymentMethod",
        ];
        const values: any = {
          ...linkDefaults,
          ...Object.fromEntries(keys.map((k) => [k, field(f, k)])),
        };
        values.routingLocation = field(f, "routingLocation") ? JSON.parse(field(f, "routingLocation")) : null;
        if (!j) {
          values.serviceCompletionJob = serviceJob;
          values.inspectionComplete = f.has("inspectionComplete");
          values.linkedCustomerId = linkId.trim();
          delete values.reorder;
          values.permitNumber = field(f, "permitNumber");
          values.buildingDepartment = field(f, "buildingDepartment");
          values.permitExpiration = field(f, "permitExpiration");
          values.noPermitRequired = noPermitRequired;
          values.permitReceived = permitReceived;
          values.privateProvider = f.has("privateProvider");
          values.customerSuppliedPermit = f.has("customerSuppliedPermit");
          if (materialsReceived) {
            values.materialReceipt = {
              received: field(f, "received"),
              materials,
            };
          }
        }
        values.leadRenovationJob = f.has("leadRenovationJob");
        values.deliveryOnly = f.has("deliveryOnly");
        values.customer = [values.firstName, values.lastName]
          .filter(Boolean)
          .join(" ");
        values.phone2 = formatPhone(values.phone2);
        values.phone3 = formatPhone(values.phone3);
        values.phone = formatPhone(values.phone);
        values.salesRepPhone = formatPhone(values.salesRepPhone);
        values.screenCount = Number(field(f, "screenCount") || 0);
        values.windowCount = Number(field(f, "windowCount") || 0);
        values.slidingDoors = Number(field(f, "slidingDoors") || 0);
        values.entryDoorCount = Number(field(f, "entryDoorCount") || 0);
        if (!j || admin) {
          values.amount =
            field(f, "amount") === "" ? null : Number(field(f, "amount"));
          values.contractAmount =
            field(f, "contractAmount") === ""
              ? null
              : Number(field(f, "contractAmount"));
        }
        if (!j) {
          values.stage = "Ordered";
          values.received = "";
          values.installed = "";
          values.incompleteSince = "";
        } else values.number = j.number;
        if (j && !canEditPaymentMethod) delete values.paymentMethod;
        if (serviceJob && !j) values.amount = 0;
        if (scheduleNow)
          values.scheduleWork = {
            date: field(f, "scheduleDate"),
            endDate: multiSchedule
              ? field(f, "scheduleEnd")
              : field(f, "scheduleDate"),
            period: field(f, "schedulePeriod"),
            time: field(f, "scheduleTime"),
            installerId: field(f, "assignedInstallerId"),
            stop: Number(field(f, "scheduleStop")),
            additionalInstructions: field(f, "scheduleInstructions"),
          };
        await onSave(values);
      }}
    >
      <div
        style={{
          gridColumn: "1 / -1",
          display: "flex",
          flexWrap: "wrap",
          gap: "10px 22px",
          alignItems: "center",
        }}
      >
        <label
          className="op-check"
          title="Requires an installer-signed Lead Renovation Procedures Record."
        >
          <input
            type="checkbox"
            name="leadRenovationJob"
            defaultChecked={!!j?.leadRenovationJob}
          />
          Lead Renovation Job
        </label>
        {!j && (
          <label
            className="op-check"
            title="Previously completed and paid in full; creates a service job."
          >
            <input
              type="checkbox"
              checked={serviceJob}
              onChange={(e) => setServiceJob(e.target.checked)}
            />
            Service/Completion Job
          </label>
        )}
        <label className="op-check" title="Product delivery only.">
          <input
            name="deliveryOnly"
            type="checkbox"
            defaultChecked={!!j?.deliveryOnly}
          />
          Delivery Only
        </label>
      </div>
      <LeadsScan
        team={team}
        customerNumber={j?.number}
        onApply={(values: any) => {
          if (values.city) setScanCity(values.city);
          if (values.salesRep)
            setScanRep({
              name: values.salesRep,
              phone: values.salesRepPhone || "",
              email: values.salesRepEmail || "",
            });
          if (values.product) setProduct(values.product);
          if (!j)
            setMaterials([
              {
                materialType: allowedMaterials(values.product || product)[0],
                brand: values.brand || "",
                bay: values.bay || "",
              },
            ]);
        }}
      />
      <Input
        label="Customer ID (separate IDs for Windows and Entry Doors)"
        name="number"
        value={j?.number}
        required
        disabled={!!j}
        onBlur={(e: any) => {
          if (serviceJob && !j) {
            const matches = jobs.filter(
              (v: any) => String(v.number) === e.target.value.trim(),
            );
            if (matches.length === 1)
              fillLinked(matches[0], e.target.closest("form"));
          }
        }}
      />
      {!j && (
        <label>
          Link to existing Customer ID (optional)
          <input
            name="linkedCustomerId"
            value={linkId}
            onChange={(e) => {
              const id = e.target.value;
              setLinkId(id);
              const matches = jobs.filter(
                (v: any) => String(v.number) === id.trim(),
              );
              if (matches.length === 1)
                fillLinked(matches[0], e.currentTarget.closest("form"));
            }}
            placeholder="Enter the other account’s Customer ID"
          />
          {linkId.trim() && (
            <>
              <small>
                {jobs
                  .filter((v: any) => String(v.number) === linkId.trim())
                  .map(
                    (v: any) => `${v.customer} · ${v.product} · ${v.address}`,
                  )
                  .join("; ") ||
                  "No matching account found. Check the Customer ID."}
              </small>
              <small>
                Matching account information fills automatically. Review the
                copied amounts and permit details before saving. Product
                information stays unchanged.
              </small>
            </>
          )}
        </label>
      )}
      <Input
        label="First Name"
        name="firstName"
        value={
          j?.firstName ||
          (j?.customer?.includes(",")
            ? j.customer.split(",").slice(1).join(",").trim()
            : j?.customer?.split(" ")[0]) ||
          ""
        }
        required
      />
      <Input
        label="Last Name"
        name="lastName"
        value={
          j?.lastName ||
          (j?.customer?.includes(",")
            ? j.customer.split(",")[0].trim()
            : j?.customer?.split(" ").slice(1).join(" ")) ||
          ""
        }
        required
      />
      <CustomerAddress initial={j} onCity={setScanCity} />
      <CityField
        key={"city:" + fillSequence + ":" + scanCity}
        options={cities}
        initial={scanCity ?? j?.city ?? ""}
      />
      <Input label="State" name="state" value={j?.state || "FL"} required />
      <Input
        label="ZIP code"
        name="zip"
        value={j?.zip}
        pattern="[0-9]{5}(-[0-9]{4})?"
        required
      />
      <Input
        label="Phone"
        name="phone"
        value={j?.phone}
        type="tel"
        placeholder="(555)-555-5555"
        onInput={(e: any) =>
          (e.currentTarget.value = formatPhone(e.currentTarget.value))
        }
        onBlur={(e: any) => (e.target.value = formatPhone(e.target.value))}
      />
      {["phone2", "phone3"].map((key, i) => (
        <Input
          key={key}
          label={"Ph#" + (i + 2)}
          name={key}
          value={j?.[key]}
          type="tel"
          placeholder="(555)-555-5555"
          onInput={(e: any) =>
            (e.currentTarget.value = formatPhone(e.currentTarget.value))
          }
        />
      ))}
      <Input
        label="Customer email"
        name="customerEmail"
        value={j?.customerEmail}
        type="email"
      />
      <label>
        Account type
        <select
          name="product"
          value={product}
          onChange={(e) => {
            setProduct(e.target.value);
            setMaterials([
              {
                materialType: allowedMaterials(e.target.value)[0],
                brand: "",
                bay: "",
              },
            ]);
          }}
        >
          {["Windows", "Entry Doors", "Diamond Screens"].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
      </label>
      {product === "Windows" && (
        <>
          <Input
            label="Number of windows"
            name="windowCount"
            value={j?.windowCount || 0}
            type="number"
            min="0"
            max="999"
          />
          <Input
            label="Sliding Patio Doors (SPD)"
            name="slidingDoors"
            value={j?.slidingDoors || 0}
            type="number"
            min="0"
            max="999"
          />
        </>
      )}
      {product === "Entry Doors" && (
        <Input
          label="Number of entry doors"
          name="entryDoorCount"
          value={j?.entryDoorCount || 0}
          type="number"
          min="0"
          max="999"
        />
      )}
      {product === "Diamond Screens" && (
        <Input
          label="Number of Screens"
          name="screenCount"
          value={j?.screenCount || 0}
          type="number"
          min="0"
          max="999"
        />
      )}
      {!j || canEditPaymentMethod ? (
        <Select
          label="Payment method"
          name="paymentMethod"
          value={j?.paymentMethod}
          items={paymentMethods}
          required={false}
        />
      ) : (
        <p>
          Payment method: {j.paymentMethod || "Not recorded"} · An Administrator, Field Supervisor or Production Assistant may change this.
        </p>
      )}
      <p>Field Supervisor is assigned through the installer profile.</p>
      {!j && (
        <>
          <fieldset className="live-intake-section">
            <legend>Permit Received</legend>
            {serviceJob && (
              <label className="op-check">
                <input name="inspectionComplete" type="checkbox" />
                Inspection Complete
              </label>
            )}
            <div className="live-permit-options">
              <label>
                <input
                  type="checkbox"
                  checked={noPermitRequired}
                  onChange={(e) => {
                    setNoPermitRequired(e.target.checked);
                    if (e.target.checked) setPermitReceived(false);
                  }}
                />{" "}
                No Permit Required
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={permitReceived}
                  onChange={(e) => {
                    setPermitReceived(e.target.checked);
                    if (e.target.checked) setNoPermitRequired(false);
                  }}
                />{" "}
                Permit Received
              </label>
              <label>
                <input type="checkbox" name="privateProvider" /> Private
                Provider
              </label>
              <label>
                <input type="checkbox" name="customerSuppliedPermit" /> Customer
                Supplied
              </label>
            </div>
            <Input
              label="Permit number"
              name="permitNumber"
              required={permitReceived}
            />
            <BuildingDepartment
              key={"department:" + fillSequence + ":" + linkDepartment}
              options={departments}
              value={linkDepartment}
            />
            <Input
              label="Permit expiration date"
              name="permitExpiration"
              type="date"
            />
          </fieldset>
          <fieldset className="live-intake-section">
            <legend>Materials Received</legend>
            <div className="live-received-options">
              <label className="live-inline-check">
                <input
                  type="checkbox"
                  checked={materialsReceived}
                  onChange={(e) => setMaterialsReceived(e.target.checked)}
                />{" "}
                Materials Received
              </label>
              <Input
                label="Received date"
                name="received"
                type="date"
                max={localDay()}
                required={materialsReceived}
                disabled={!materialsReceived}
              />
            </div>
            {materialsReceived ? (
              <>
                <MaterialRows
                  rows={materials}
                  setRows={setMaterials}
                  product={product}
                />
              </>
            ) : (
              <p className="op-muted">
                This job will begin in ORD. Recording materials here starts it
                in RCVD.
              </p>
            )}
          </fieldset>
        </>
      )}
      {(!j || admin) && (
        <>
          <Input
            label="Job amount (contract price)"
            name="contractAmount"
            value={j?.contractAmount}
            type="number"
            min="0"
            step=".01"
          />
          <Input
            label="Balance due"
            name="amount"
            value={serviceJob ? 0 : j?.amount}
            disabled={serviceJob}
            type="number"
            min="0"
            step=".01"
          />
          <p>
            These are independent amounts. Changing the job amount does not
            automatically change the balance due.
          </p>
        </>
      )}
      <Select
        label="Installer (Contractor in Leads)"
        name="assignedInstallerId"
        value={j?.installerId || ""}
        required={false}
        items={team.filter(
          (m: any) => m.role === "installer" && m.active !== 0,
        )}
      />
      <fieldset className="live-intake-section">
        <legend>Schedule Work</legend>
        <Text
          label="Job instructions (visible to installer)"
          name="instructions"
          value={j?.instructions}
        />
        <label className="live-inline-check">
          <input
            type="checkbox"
            checked={scheduleNow}
            onChange={(e) => setScheduleNow(e.target.checked)}
          />
          Schedule this job when saving
        </label>
        {scheduleNow && (
          <>
            <label className="live-inline-check">
              <input
                type="checkbox"
                checked={multiSchedule}
                onChange={(e) => setMultiSchedule(e.target.checked)}
              />
              Multi-day (weekdays only)
            </label>
            <Input
              label={multiSchedule ? "Start date" : "Install date"}
              name="scheduleDate"
              type="date"
              value={j?.install || localDay()}
              required
            />
            {multiSchedule && (
              <Input
                label="End date"
                name="scheduleEnd"
                type="date"
                value={j?.installEnd || j?.install || localDay()}
                required
              />
            )}
            <Select
              label="AM / PM"
              name="schedulePeriod"
              value={j?.installPeriod || "AM"}
              items={["AM", "PM"]}
            />
            <Select
              label="Start time (optional)"
              name="scheduleTime"
              required={false}
              value={j?.installTime || ""}
              items={Array.from({ length: 24 }, (_, hour) => {
                const id = String(hour).padStart(2, "0") + ":00";
                return { id, name: hourLabel(id) };
              })}
            />
            <Input
              label="Stop number"
              name="scheduleStop"
              type="number"
              min="1"
              max="99"
              value={j?.stopNumber || 1}
              required
            />
            <Text
              label="Additional scheduling instructions"
              name="scheduleInstructions"
              value={j?.scheduleInstructions}
            />
            <p className="op-muted">
              {serviceJob
                ? "Historical service jobs do not require receiving dates or original permit documents."
                : "Permit Received and a permit number, or No Permit Required, must be recorded."}{" "}
              {allowUnassigned
                ? "You can leave the installer unassigned and add one later."
                : "Select an installer above."}
            </p>
          </>
        )}
      </fieldset>
      <Input
        label="Reorder Date (starts INC aging)"
        name="reorderDate"
        type="date"
        max={localDay()}
        value={j?.reorderDate}
      />
      <Input
        label="Last Estimated Ship Date"
        name="lastEstimatedShipDate"
        type="date"
        value={j?.lastEstimatedShipDate}
      />
      <SalesRepresentative
        key={"sales-rep:" + fillSequence}
        options={salesReps}
        initial={
          scanRep || {
            name: j?.salesRep || "",
            phone: j?.salesRepPhone || "",
            email: j?.salesRepEmail || "",
          }
        }
      />
      <Text label="Sales Notes" name="notes" value={j?.notes} />
      {j && (
        <Text label="Reorder information" name="reorder" value={j?.reorder} />
      )}
    </Form>
  );
}
function JobFile({ j, data, change, clickAction, saving, onOpen, reload }: any) {
  const { me, team, today } = data,
    isInstaller = me.role === "installer",
    review = data.canReview,
    staffLayout = ["admin", "supervisor", "production_assistant"].includes(me.role),
    o = j.operations || {},
    [editing, setEditing] = useState(false),
    [uploadError, setUploadError] = useState(""),
    [uploading, setUploading] = useState(false),
    [reorderPrompt, setReorderPrompt] = useState(0),
    [laborOpen, setLaborOpen] = useState(false),
    [visitRevision, setVisitRevision] = useState(0),
    [workspaceTab, setWorkspaceTab] = useState("completion");
  const noOp = useCallback(() => {}, []);
  const act = (a: string, v: any = {}) => clickAction(a, v, j);
  const save = async (a: string, v: any) => {
    await change(a, v, j);
    if (isInstaller && a === "report" && v.status === "Incomplete" && !v.backordered) {
      setWorkspaceTab("reorders");
      setReorderPrompt((n) => n + 1);
    }
  };
  const inactiveSalesRep = /\binactive\b/i.test(j.salesRep || "");
  const jobSurveys = (data.surveys || [])
    .map((s: any) => linkedSurveyDetails(s, [j]))
    .filter((s: any) => s.job);
  if (isInstaller) j.certificateProfile = data.leadProfile;
  const completionSection = (isInstaller || review) && (
            <details open={isInstaller || undefined} className="op-disclosure live-completion">
              <summary>Completion Certificate {o.report?.pending ? "✓" : ""}</summary>
              <p>
                Select Complete or Incomplete and upload every required photo
                and certificate. Additional photos are optional.
              </p>
              {o.report?.pending ? (
                <>
                  <p className="op-callout">
                    ✓ {o.report.status} result sent — your report was submitted
                    and is waiting for Field Supervisor approval.
                  </p>
                  {o.report.omitLabor && <p>No labor payment requested for this service correction.</p>}
                  {isInstaller &&
                    o.report.status === "Incomplete" && !o.report.backordered &&
                    !(o.reorders || []).some(
                      (r: any) =>
                        r.status !== "Declined" &&
                        r.submittedAt >= o.report.submittedAt,
                    ) && (
                      <div className="op-callout" role="status">
                        <strong>Next step: Complete the reorder form.</strong>
                        <p>
                          Enter the items needed and attach issue photos for
                          your Field Supervisor.
                        </p>
                        <button
                          type="button"
                          className="op-primary"
                          onClick={() => {
                            setWorkspaceTab("reorders");
                            setReorderPrompt((n) => n + 1);
                          }}
                        >
                          Complete reorder form
                        </button>
                      </div>
                    )}
                </>
              ) : j.canReport || review ? (
                <>
                  {o.report?.approved && (
                    <p className="op-callout">
                      Your previous report was approved. You may submit a new
                      result for this visit.
                    </p>
                  )}
                  <InstallerReport
                    key={o.report?.id || "new"}
                    isInstaller={isInstaller}
                    j={j}
                    save={save}
                    reload={reload}
                  />
                </>
              ) : (
                <p className="op-muted">
                  Only an assigned installer, Field Supervisor or Administrator
                  can submit this job’s result.
                </p>
              )}
            </details>
          );
  const customerRecord = !isInstaller && (
    <details className="op-disclosure">
      <summary>Customer record and contact notes</summary>
      <ProjectRecord j={j} />
    </details>
  );
  const documents = (
    <section aria-label="Customer documents" style={{ marginBlock: 16 }}>
      <DigitalDocuments j={j} />
    </section>
  );
  const paperwork = (
    <>
      <ApprovedLaborSheets j={j} />
      <LaborSheet j={j} me={me} profile={data.leadProfile} reload={reload} />
      {(j.leadRenovationJob || o.leadRenovation || review) && (
        <LeadRenovation
          j={j}
          me={me}
          profile={data.leadProfile}
          installers={data.leadInstallers || []}
          save={save}
        />
      )}
    </>
  );
  const salesNotes = (
    <>
      <h3>Sales Notes</h3>
      <p className="op-instructions">{j.notes || "No sales notes recorded."}</p>
      {data.canEdit && (
        <details className="op-disclosure">
          <summary>Add or update Sales Notes</summary>
          <Form
            onSave={async (f) => save("edit", { notes: field(f, "notes") })}
          >
            <Text name="notes" label="Sales Notes" value={j.notes} />
          </Form>
        </details>
      )}
    </>
  );
  const salesPhotos = (
    <>
      <h3>Sales Photos</h3>
      <Gallery
        attachments={(j.attachments || []).filter(
          (a: any) =>
            o.salesKeys?.includes(a.key) ||
            (!o.salesKeys && a.kind === "photos" && a.source !== "job"),
        )}
      />
      {data.canEdit && (
        <label className="live-upload">
          {uploading ? "Uploading…" : "Add missing sales photo or document"}
          <input
            aria-label="Add sales photo or document"
            type="file"
            disabled={uploading}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              setUploading(true);
              setUploadError("");
              try {
                const a = await uploadAttachment(j.id, "photos", file);
                await save("attach", a);
              } catch (e) {
                setUploadError((e as Error).message);
              } finally {
                setUploading(false);
              }
            }}
          />
        </label>
      )}
      {uploadError && (
        <p role="alert" className="op-red">
          {uploadError}
        </p>
      )}
    </>
  );
  const schedule = data.canEdit && (
    <details className="op-disclosure">
      <summary>{staffLayout ? "Installation Date" : "3. Schedule Work"} {j.install ? `✓ ${staffLayout ? displayDate(j.install) : ""}` : ""}</summary>
      {o.pendingSchedule && (
        <div className="op-callout">
          <p>
            Pending: {o.pendingSchedule.date}
            {o.pendingSchedule.endDate &&
            o.pendingSchedule.endDate !== o.pendingSchedule.date
              ? " – " + o.pendingSchedule.endDate
              : ""}{" "}
            {o.pendingSchedule.time
              ? hourLabel(o.pendingSchedule.time)
              : o.pendingSchedule.period}{" "}
            · Requested by {o.pendingSchedule.requestedBy}
          </p>
          {review && (
            <div className="op-schedule-actions">
              <button
                disabled={saving}
                onClick={() => act("approveSchedule")}
              >
                Approve schedule
              </button>
              <button
                disabled={saving}
                onClick={() => act("rejectSchedule")}
              >
                Decline
              </button>
            </div>
          )}
        </div>
      )}
      <ScheduleForm
        installationOnly={staffLayout}
        allowUnassigned={["admin","supervisor","production_assistant"].includes(me.role)}
        j={j}
        team={team}
        today={today}
        save={save}
      />
      {['admin','supervisor','production_assistant'].includes(me.role) && (j.install || o.pendingSchedule || o.services?.length > 0) && <details className="op-disclosure"><summary>Remove from Schedule / Customer Reset</summary><p>Select the appointment to remove and enter the reason for the reset. The account and its documents remain available.</p><Form submitLabel="Remove from Schedule" successMessage="Appointment removed from the schedule. Reset reason saved to job history." onSave={async f=>save('resetSchedule',{target:field(f,'target'),reason:field(f,'reason')})}><label>Appointment<select name="target" required>{(j.install||o.pendingSchedule)&&<option value="installation">Installation · {j.install||o.pendingSchedule.date}</option>}{(o.additionalInstallations||[]).map((visit:any)=><option key={visit.install} value={"installation:"+visit.install}>Installation · {displayDate(visit.install)}</option>)}{(o.services||[]).map((appointment:any)=><option key={appointment.id} value={appointment.id}>Service · {appointment.date} · {appointment.crew}</option>)}</select></label><label>Why is this job being reset?<textarea name="reason" required maxLength={2000} placeholder="Enter the customer reset or scheduling reason…" /></label></Form></details>}
    </details>
  );
  const workspace = (
    <section
      aria-label="Job workspace"
      style={{
        marginTop: 20,
        border: "1px solid #dce3ea",
        borderRadius: 12,
        padding: 12,
      }}
    >
      <div
        role="tablist"
        aria-label="Job sections"
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 6,
          marginBottom: 14,
        }}
      >
        {[
          { id: "completion", label: isInstaller ? "Completion Certificate" : "Job Visit & Completion" },
          {
            id: "reorders",
            label:
              "Reorders" +
              (o.reorders?.length ? " (" + o.reorders.length + ")" : ""),
          },
          ...(!staffLayout ? [
            { id: "documents", label: "Digital Documents" },
            { id: "notes", label: "Notes & History" },
          ] : []),
          { id: "history", label: staffLayout ? "Other" : "Payments & Other" },
        ].map((t) => (
          <button
            type="button"
            role="tab"
            key={t.id}
            id={"job-tab-" + j.id + "-" + t.id}
            aria-selected={workspaceTab === t.id}
            aria-controls={"job-panel-" + j.id + "-" + t.id}
            onClick={() => setWorkspaceTab(t.id)}
            onKeyDown={(e) => {
              if (
                ["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)
              ) {
                e.preventDefault();
                const buttons = Array.from(
                  e.currentTarget.parentElement!.querySelectorAll<HTMLButtonElement>(
                    '[role="tab"]',
                  ),
                );
                const index = buttons.indexOf(e.currentTarget);
                const next =
                  e.key === "Home"
                    ? 0
                    : e.key === "End"
                      ? buttons.length - 1
                      : (index +
                          (e.key === "ArrowRight" ? 1 : -1) +
                          buttons.length) %
                        buttons.length;
                buttons[next].click();
                buttons[next].focus();
              }
            }}
            style={{
              flex: "1 1 140px",
              padding: "10px 12px",
              border:
                "1px solid " +
                (workspaceTab === t.id ? "#174e7a" : "#cad6e3"),
              borderRadius: 8,
              background: workspaceTab === t.id ? "#174e7a" : "transparent",
              color: workspaceTab === t.id ? "#fff" : "inherit",
              fontWeight: 650,
              cursor: "pointer",
            }}
          >
            {t.label}
            {t.id === "completion" && o.report?.pending ? " · Pending" : ""}
          </button>
        ))}
      </div>
      <section
        role="tabpanel"
        id={"job-panel-" + j.id + "-completion"}
        aria-labelledby={"job-tab-" + j.id + "-completion"}
        hidden={workspaceTab !== "completion"}
        style={{ display: workspaceTab === "completion" ? "block" : "none" }}
      >
        {isInstaller && completionSection}
        {!isInstaller && <section className="op-disclosure" aria-label="Job visits">
          <h3>Job Visits</h3>
          {review && <ScheduledVisits job={j} onSaved={()=>setVisitRevision(v=>v+1)} />}
          <details style={{marginTop:12}}>
            <summary>Previous Job Visits</summary>
            <JobVisits key={visitRevision} jobId={j.id} onBusy={noOp} onEditing={noOp} />
          </details>
        </section>}
        {!staffLayout && paperwork}
        {!isInstaller && completionSection}
        {staffLayout && data.canEdit && <CertificateInvite key={j.id} j={j} onSent={reload} />}
        <InstallationPhotos operations={o} />
        {me.role === "admin" && <AdminResultForm j={j} save={save} />}
        <details className="op-disclosure">
          <summary>Submitted Job Result</summary>
          {o.report && (
            <>
              <p>
                ✓ {o.report.status} result sent ·{" "}
                {o.report.pending
                  ? "Awaiting supervisor review"
                  : o.report.approved
                    ? "Approved and status updated"
                    : "Returned for correction"}
              </p>
              <p>{o.report.reason}</p>
              <p>{o.report.notes}</p>
              {review && o.report.pending && (
                <div className="op-schedule-actions">
                  <button
                    disabled={saving}
                    onClick={() => act("reviewReport", { approve: true })}
                  >
                    Approve and move to{" "}
                    {o.report.status === "Complete" ? "COMP" : "INC"}
                  </button>
                  <button
                    disabled={saving}
                    onClick={() => act("reviewReport", { approve: false })}
                  >
                    Return for correction
                  </button>
                </div>
              )}
            </>
          )}
        </details>
      </section>
      <section
        role="tabpanel"
        id={"job-panel-" + j.id + "-reorders"}
        aria-labelledby={"job-tab-" + j.id + "-reorders"}
        hidden={workspaceTab !== "reorders"}
        style={{ display: workspaceTab === "reorders" ? "block" : "none" }}
      >
        {" "}
        <ReorderRequests
          j={j}
          me={me}
          save={save}
          openRequest={reorderPrompt}
        />
        <details className="op-disclosure">
          <summary>Reorder information</summary>
          <p>Reorder date: {displayDate(j.reorderDate) || "Not recorded"}</p>
          <p className="op-instructions">
            {j.reorder || "No reorder notes recorded."}
          </p>
          {data.canEdit && (
            <Form
              onSave={async (f) =>
                save("edit", {
                  reorder: field(f, "reorder"),
                  reorderDate: field(f, "reorderDate"),
                })
              }
            >
              <Input
                name="reorderDate"
                label="Reorder Date · starts INC aging"
                type="date"
                value={j.reorderDate}
                max={today}
              />
              <Text
                name="reorder"
                label="Reorder information"
                value={j.reorder}
              />
            </Form>
          )}
        </details>
      </section>
      {!staffLayout && (
        <>
          <section role="tabpanel" id={"job-panel-" + j.id + "-documents"}
            aria-labelledby={"job-tab-" + j.id + "-documents"} hidden={workspaceTab !== "documents"}>
            {documents}
          </section>
          <section role="tabpanel" id={"job-panel-" + j.id + "-notes"}
            aria-labelledby={"job-tab-" + j.id + "-notes"} hidden={workspaceTab !== "notes"}>
            {workspaceTab === "notes" && <JobNotesHistory key={visitRevision} j={j} save={save} />}
            {customerRecord}
          </section>
        </>
      )}
      <section
        role="tabpanel"
        id={"job-panel-" + j.id + "-history"}
        aria-labelledby={"job-tab-" + j.id + "-history"}
        hidden={workspaceTab !== "history"}
        style={{ display: workspaceTab === "history" ? "block" : "none" }}
      >
        {!isInstaller && (
          <button type="button" className="live-button" onClick={() => setLaborOpen(true)}>
            Complete Labor Sheet
          </button>
        )}
        {staffLayout && <LinkedAccounts key={j.id} j={j} jobs={data.jobs} canEdit={data.canEdit} save={save} onOpen={onOpen} />}
        {staffLayout && paperwork}
        {me.role === "admin" && (
          <details className="op-disclosure">
            <summary>Payments</summary>
            <PaymentForm j={j} save={save} />
          </details>
        )}
        <details className="op-disclosure">
          <summary>Guild Quality surveys · {jobSurveys.length}</summary>
          {jobSurveys.length ? (
            jobSurveys.map((s: any) => (
              <article className="op-appointment" key={s.id || s.external_id}>
                <strong>
                  {s.score == null ? "Not scored" : s.score.toFixed(2)}
                </strong>
                <span>
                  {displayDate(s.completed_on)} ·{" "}
                  {team.find((m: any) => m.id === s.installer_id)?.name ||
                    j.crew ||
                    "Installer not recorded"}
                </span>
                <small>
                  {s.ratings
                    .map((v: number | null) =>
                      v == null ? "—" : v.toFixed(0),
                    )
                    .join(" · ")}{" "}
                  (0–4)
                </small>
              </article>
            ))
          ) : (
            <p className="op-muted">
              No Guild Quality survey is linked to Customer ID #{j.number}.
            </p>
          )}
        </details>
      </section>
    </section>
  );
  const installationInfo = (
    <>
      {data.canEdit && (
        <>
          <details className="op-disclosure">
            <summary>{staffLayout ? "RCVD Info" : "1. Enter RCVD info"} {j.received ? `✓ ${staffLayout ? displayDate(j.received) : ""}` : ""}</summary>
            <ReceiveForm key={j.received || "unreceived"} j={j} save={save} />
            {me.role==='admin'&&j.stage==='Received'&&<details className="op-disclosure"><summary>Clear received date / Return to ORD</summary><p>Remove the materials received date and return this job to Ordered.</p><Form submitLabel="Clear received date and move to ORD" successMessage="Received date cleared. Job returned to ORD." onSave={async f=>save('clearReceived',{reason:field(f,'reason')})}><label>Reason (optional)<textarea name="reason" maxLength={1000}/></label></Form></details>}
          </details>
        </>
      )}
      <details className="op-disclosure">
        <summary>
          {staffLayout ? "Permit Info" : "2. Permit"} {j.permitReceived || j.noPermitRequired ? "✓" : ""} {staffLayout && [displayDate(j.permitReceivedDate), j.permitNumber && `Permit #${j.permitNumber}`, j.buildingDepartment].filter(Boolean).map(value => ` · ${value}`).join("")}
        </summary>
        <PermitDetails j={j} />
        {data.canEdit && (
          <PermitForm
            key={j.version}
            j={j}
            save={save}
            showReceivedDate={staffLayout}
            alwaysOpen={staffLayout}
            departments={data.buildingDepartments}
          />
        )}
      </details>
      {schedule}
    </>
  );
  return (
    <>
      {isInstaller && <>
        <CustomerContact key={"contact:"+j.id} j={j} save={save} logOnly />
        <TripShare key={j.id} jobId={j.id} phone={j.phone} phone2={j.phone2} phone3={j.phone3}
          logText={phoneField => save("contactStart", {id: crypto.randomUUID(), method: "Text", phoneField})} />
      </>}
      <Dialog open={laborOpen} onOpenChange={setLaborOpen}>
        <DialogContent style={{width:'96vw',maxWidth:1150,maxHeight:'92dvh',overflowY:'auto'}}>
          <DialogHeader><DialogTitle>Complete Labor Sheet · {j.customer} · #{j.number}</DialogTitle></DialogHeader>
          <LaborSheet standalone j={j} me={me} profile={data.leadProfile} reload={reload}/>
        </DialogContent>
      </Dialog>
      {j.deliveryOnly && (
        <div className="live-delivery-banner" role="note">
          DELIVERY ONLY — Product delivery only
        </div>
      )}
      {staffLayout ? <h3>Customer Information</h3> : <>
      <p>Installer: {j.crew || "Not assigned"}</p>
      <p>
        Reorder Date: {displayDate(j.reorderDate) || "Not recorded"} · Last
        Estimated Ship Date:{" "}
        {displayDate(j.lastEstimatedShipDate) || "Not recorded"}
      </p>
      <p>Load ID brands: {j.loadBrands || "Not recorded"}</p>
      <p>
        <span className="op-badge">
          {labels[displayedJobStatus(j)] || displayedJobStatus(j)}
        </span>{" "}
        Customer ID #{j.number}
      </p>
      </>}
      <a
        href={
          "https://www.google.com/maps/search/?api=1&query=" +
          encodeURIComponent(
            [j.address, j.city, j.state, j.zip].filter(Boolean).join(", "),
          )
        }
        target="_blank"
        rel="noreferrer"
      >
        {[j.address, j.city, j.state, j.zip].filter(Boolean).join(", ")} ↗
      </a>
      <div className="op-detail-status">
        <div>
          <small>Customer phone</small>
          {isInstaller
            ? <span>{formatPhone(j.phone || "") || "Not recorded"}</span>
            : <a href={"tel:" + j.phone}>{formatPhone(j.phone || "") || "Not recorded"}</a>}
        </div>
        {["phone2", "phone3"].map(
          (key, i) =>
            j[key] && (
              <div key={key}>
                <small>Ph#{i + 2}</small>
                {isInstaller ? <span>{formatPhone(j[key])}</span> : <a href={"tel:" + j[key]}>{formatPhone(j[key])}</a>}
              </div>
            ),
        )}
        {staffLayout && <>
          <div><small>Installer</small><strong>{j.crew || "Not assigned"}</strong></div>
          {j.reorderDate && <div><small>Reorder date</small><strong>{displayDate(j.reorderDate)}</strong></div>}
          <div><small>Load ID</small><strong>{j.loadBrands || "Not recorded"}</strong></div>
          {j.lastEstimatedShipDate && <div><small>Estimated ship date</small><strong>{displayDate(j.lastEstimatedShipDate)}</strong></div>}
          <div><small>Status</small><strong>{labels[displayedJobStatus(j)] || displayedJobStatus(j)}</strong></div>
        </>}
        {staffLayout && j.customerEmail && (
          <div>
            <small>Customer email</small>
            <a href={"mailto:" + j.customerEmail}>{j.customerEmail}</a>
          </div>
        )}
        <div>
          <small>Sales Rep</small>
          <strong>{j.salesRep || "Not recorded"}</strong>
          <br />
          <a href={"tel:" + j.salesRepPhone}>
            {formatPhone(j.salesRepPhone || "")}
          </a>
          {staffLayout && j.salesRepEmail && (
            <>
              <br />
              <a href={"mailto:" + j.salesRepEmail}>{j.salesRepEmail}</a>
            </>
          )}
        </div>
        <div>
          <small>Products</small>
          <strong>
            {j.importSource?.unitsUnconfirmed
              ? `Report units: ${j.importSource.units} — window/SPD breakdown not confirmed. `
              : ""}
            {j.windowCount || 0} windows · {j.slidingDoors || 0} SPD ·{" "}
            {j.entryDoorCount || 0} entry doors · {j.screenCount || 0} screens
          </strong>
          <br />
          <small>
            {j.materials?.length
              ? j.materials
                  .map(
                    (r: any) => `${r.materialType} · ${r.brand} · Bay ${r.bay}`,
                  )
                  .join("; ")
              : j.brand || "Brand not recorded"}
          </small>
        </div>
        <div>
          <small>Payment method</small>
          <strong>
            {paymentMethods.find((p) => p.id === j.paymentMethod)?.name ||
              j.paymentMethod ||
              "Not recorded"}
          </strong>
        </div>
        <div>
          <small>Materials Received</small>
          <strong>{displayDate(j.received) || "Not received"}</strong>
          <small>Bay</small>
          <strong>{j.bay || "No bay recorded"}</strong>
        </div>
        <div>
          <small>Appointment</small>
          <strong>
            {j.install
              ? `${displayDate(j.install)}${j.installEnd && j.installEnd !== j.install ? " – " + displayDate(j.installEnd) : ""} ${j.installTime ? hourLabel(j.installTime) : j.installPeriod || ""} · Stop ${j.stopNumber || 1}`
              : "Not scheduled"}
          </strong>
        </div>
        {!isInstaller && (
          <div>
            <small>Amount due / Contract price</small>
            <strong>
              {currency(j.amount)} / {currency(j.contractAmount)}
            </strong>
          </div>
        )}
      </div>
      {j.importSource && (
        <p className="op-callout">
          Imported from {j.importSource.file}, page {j.importSource.page}. Names
          and notes may be clipped in the source. Missing address, permit,
          product breakdown and assignments need review.{" "}
          {j.stage === "Incomplete" && !j.incompleteSince
            ? "INC entry date is unconfirmed; excluded from aged totals until verified."
            : ""}
        </p>
      )}
      {data.canEdit && (
        <button className="live-button" onClick={() => setEditing(!editing)}>
          {editing ? "Cancel editing" : "Update information"}
        </button>
      )}
      {editing && (
        <>
          <CustomerForm
            jobs={data.jobs}
            cities={data.cities}
            salesReps={data.salesReps}
            allowUnassigned={["admin","supervisor","production_assistant"].includes(me.role)}
            departments={data.buildingDepartments}
            key={j.version}
            j={j}
            team={team}
            admin={["admin", "production_assistant"].includes(me.role)}
            canEditPaymentMethod={canChangeJobPaymentMethod(me.role)}
            onSave={async (v: any) => {
              await save("edit", v);
              setEditing(false);
            }}
          />
          {me.role === "admin" && (
            <div className="live-danger-zone">
              <h3>Delete account</h3>
              <p>
                Permanently remove this customer job and its Production Desk
                records.
              </p>
              <button
                disabled={saving}
                onClick={() => {
                  if (
                    window.confirm(
                      "Are you sure you want to delete this account?",
                    )
                  )
                    act("delete");
                }}
              >
                Delete account
              </button>
            </div>
          )}
        </>
      )}
      {inactiveSalesRep && (
        <p className="live-inactive">Sales Rep · Inactive</p>
      )}
      {staffLayout && <>
        <CustomerContact j={j} save={save} />
        <TripShare key={j.id} jobId={j.id} phone={j.phone} phone2={j.phone2} phone3={j.phone3} />
      </>}
      {staffLayout ? <section className="digital-documents live-installation-info" aria-label="Installation information">{installationInfo}</section> : installationInfo}
      {staffLayout && <details className="op-disclosure"><summary>Sales</summary>{salesNotes}{salesPhotos}</details>}
      {staffLayout && data.canEdit && <details className="op-disclosure">
        <summary>Schedule Work</summary>
        <ScheduleFollowUp j={j} team={team} today={today} save={save} />
      </details>}
      {review && (
        <section className="live-status-control">
          <h3>Production status</h3>
          <p>
            Move a scheduled RCVD job to PROD to start its timer. Use IN
            PROGRESS only when installation lasts longer than one day. INC and
            COMP require an installer submission and Field Supervisor approval.
          </p>
          <StatusForm j={j} save={save} admin={me.role === "admin"} />
          {me.role === "admin" &&
            ["Production", "InProgress"].includes(j.stage) && (
              <details className="op-disclosure">
                <summary>Cancel installation / Return to RCVD</summary>
                <p>
                  Removes the installation from the calendar and resumes
                  received aging from the original received date. Uploaded
                  photos and prior reports are retained.
                </p>
                <Form
                  submitLabel="Return to RCVD"
                  onSave={async (f) =>
                    save("status", {
                      target: "Received",
                      reason: field(f, "reason"),
                    })
                  }
                >
                  <Text name="reason" label="Cancellation reason (optional)" />
                </Form>
              </details>
            )}
        </section>
      )}
      {review && aging(j, today).missing && (
        <details className="op-disclosure">
          <summary>Confirm missing aging date</summary>
          <p>
            Use the actual{" "}
            {j.stage === "Incomplete"
              ? "date the account entered INC"
              : j.stage === "Received"
                ? "materials received date"
                : "date production started"}
            . Do not substitute a scheduled appointment or reorder date.
          </p>
          <Form
            onSave={async (f) =>
              save("agingDate", {
                date: field(f, "date"),
                reference: field(f, "reference"),
              })
            }
          >
            <Input
              label="Verified aging start date"
              name="date"
              type="date"
              max={today}
              required
            />
            <Input
              label="Source / verification note"
              name="reference"
              required
            />
          </Form>
        </details>
      )}
      <h3>Job instructions</h3>
      <p className="op-instructions">
        {j.instructions || j.specialNotes || "No instructions recorded."}
      </p>
      {j.scheduleInstructions && (
        <p className="op-instructions">
          <strong>Schedule instructions:</strong> {j.scheduleInstructions}
        </p>
      )}

      {!staffLayout && salesPhotos}
      {!staffLayout && salesNotes}
      {!!o.issues?.length && (
        <section className="live-issues">
          <h3>! Reported issues</h3>
          {o.issues.map((i: any) => (
            <p key={i.id}>
              {i.text}
              <small>
                {i.by} · {new Date(i.at).toLocaleString()}
              </small>
            </p>
          ))}
        </section>
      )}
      {staffLayout && documents}
      {(isInstaller || staffLayout) && workspace}
      {!staffLayout && !isInstaller && (
        <details className="op-disclosure">
          <summary>Job documents & paperwork</summary>
          {workspace}
        </details>
      )}
      {!isInstaller && (
        <details className="op-disclosure">
          <summary>Service & status requests</summary>
          {data.canEdit && (
            <RequestForm
              stage={j.stage}
              team={team}
              save={save}
              admin={me.role === "admin"}
            />
          )}
          <div className="op-request-list">
            {(o.requests || []).map((r: any) => (
              <article key={r.id}>
                <strong>
                  {r.type} · {r.status}
                </strong>
                <p>{r.details}</p>
                {r.type === "Service" && (
                  <p>
                    {displayDate(r.serviceDate)} · {r.period} ·{" "}
                    {team.find((m: any) => m.id === r.installerId)?.name ||
                      "Assigned installer"}{" "}
                    ·{" "}
                    {r.status === "Approved"
                      ? "Added to calendar"
                      : "Awaiting approval"}
                  </p>
                )}
                {r.type === "ACCRF" && (
                  <p>Revised contract price: {currency(r.amount)}</p>
                )}
                {me.role === "admin" && r.status === "Pending" && (
                  <>
                    <button
                      disabled={saving}
                      onClick={() =>
                        act("reviewRequest", { id: r.id, approve: true })
                      }
                    >
                      Approve and move to{" "}
                      {r.type === "Service" ? "SVC" : r.type}
                    </button>
                    <button
                      disabled={saving}
                      onClick={() =>
                        act("reviewRequest", { id: r.id, approve: false })
                      }
                    >
                      Decline
                    </button>
                  </>
                )}
              </article>
            ))}
          </div>
        </details>
      )}
      {staffLayout && <JobNotesHistory key={visitRevision} j={j} save={save} />}
    </>
  );
}
function ScheduleFollowUp({j,team,today,save}:any){
  const [selected,setSelected]=useState("");
  const visits=[
    ...(j.operations?.additionalInstallations||[]).map((visit:any)=>({
      id:"completion:"+visit.install,type:"Completion",date:visit.install,endDate:visit.installEnd,
      period:visit.installPeriod||"AM",installerId:visit.installerId??j.installerId,
      instructions:visit.scheduleInstructions||"",stop:visit.stopNumber||1,
    })),
    ...(j.operations?.services||[]).map((visit:any)=>({
      ...visit,id:"service:"+visit.id,type:"Service",instructions:visit.details||"",
    })),
  ];
  const visit=visits.find((item:any)=>item.id===selected);
  return <>
    <label>Appointment<select value={selected} onChange={e=>setSelected(e.target.value)}>
      <option value="">Add new visit</option>
      {visits.map((item:any)=><option key={item.id} value={item.id}>{item.type} · {displayDate(item.date)}</option>)}
    </select></label>
    <FollowUpAppointmentForm key={selected+":"+j.version} j={j} team={team} today={today} visit={visit} save={save} />
  </>;
}
function FollowUpAppointmentForm({j,team,today,visit,save}:any){
  const [type,setType]=useState(visit?.type || (j.stage==="Closed" || j.stage==="SVC" ? "Service" : "Completion"));
  return <Form submitLabel={visit?"Save appointment changes":"Save"} successMessage={visit?"Appointment updated.":"Work added to the schedule."} onSave={async f=>{
    const date=field(f,"date"),instructions=field(f,"instructions"),period=field(f,"period"),installerId=field(f,"installerId");
    if(visit?.type==="Service"){
      await save("editServiceSchedule",{id:visit.id.slice("service:".length),date,period,installerId,instructions});
    }else if(type==="Service"){
      await save("request",{type:"Service",details:instructions,serviceDate:date,period,installerId});
    }else{
      await save("schedule",{date,endDate:field(f,"endDate")||date,workType:"Completion",dateAction:visit?"replace":"add",replaceDate:visit?.date||"",period,installerId,stop:visit?.stop||j.stopNumber||1,additionalInstructions:instructions});
    }
  }}>
    {visit ? <p>{visit.type} appointment</p> : <label>Work type<select value={type} onChange={e=>setType(e.target.value)}>
      <option>Completion</option>
      <option disabled={j.stage!=="Closed"&&j.stage!=="SVC"}>Service</option>
    </select></label>}
    <Input label="Date" name="date" type="date" value={visit?.date} min={visit?undefined:today} required />
    {visit?.endDate>visit?.date && <Input label="End date" name="endDate" type="date" value={visit.endDate} required />}
    <Select label="AM / PM" name="period" value={visit?.period||"AM"} items={["AM","PM"]} />
    <Select label="Assigned installer" name="installerId" value={visit?.installerId||j.installerId} items={team.filter((m:any)=>m.role==="installer"&&m.active!==0)} />
    <label>Instructions<textarea name="instructions" required maxLength={4000} defaultValue={visit?.instructions||""} /></label>
  </Form>;
}
function ScheduleForm({ j, team, today, save, allowUnassigned = false, installationOnly = false }: any) {
  const [day, setDay] = useState(installationOnly && j.install ? j.install : today),
    [multi, setMulti] = useState(!!(installationOnly && j.install && j.installEnd > j.install)),
    [end, setEnd] = useState(installationOnly ? j.installEnd || j.install || today : today),
    [files, setFiles] = useState<File[]>([]);
  const [dateAction,setDateAction]=useState("add"), [replaceDate,setReplaceDate]=useState("");
  const additional=j.operations?.additionalInstallations || [];
  const selectedVisit=additional.find((v:any)=>v.install===replaceDate)||j;
  const late = (dayDifference(j.received, day) || 0) > 30;
  return (
    <Form
      successMessage="Job saved to the schedule."
      onSave={async (f) => {
        const salesPhotos = [];
        for (const file of files)
          salesPhotos.push(await uploadAttachment(j.id, "photos", file));
        await save("schedule", {
          dateAction: !installationOnly && j.install ? dateAction : "replace",
          replaceDate: j.install && dateAction === "replace" ? replaceDate : "",
          salesPhotos,
          date: day,
          endDate: multi ? end : day,
          period: field(f, "time")
            ? Number(field(f, "time").slice(0, 2)) < 12
              ? "AM"
              : "PM"
            : field(f, "period"),
          time: field(f, "time"),
          installerId: field(f, "installerId"),
          stop: Number(field(f, "stop")),
          additionalInstructions: field(f, "additionalInstructions"),
          instructions: field(f, "instructions"),
        });
      }}
    >
      {!installationOnly && j.install && (
        <>
          <label>Schedule action<select value={dateAction} onChange={e=>{
            setDateAction(e.target.value);
            setReplaceDate("");
            setDay(e.target.value==="add" ? today : j.install);
            setEnd(e.target.value==="add" ? today : j.installEnd || j.install);
            setMulti(e.target.value==="replace" && !!j.installEnd && j.installEnd!==j.install);
          }}>
            <option value="add">Add a date and keep existing appointments</option>
            <option value="replace">Reschedule an existing appointment</option>
          </select></label>
          {dateAction==="replace" && !!additional.length && <label>Appointment to reschedule<select value={replaceDate} onChange={e=>{
            const visit=additional.find((v:any)=>v.install===e.target.value)||j;
            setReplaceDate(e.target.value);setDay(visit.install);setEnd(visit.installEnd||visit.install);setMulti(!!visit.installEnd&&visit.installEnd!==visit.install);
          }}>
            <option value="">{displayDate(j.install)} · Original appointment</option>
            {additional.map((v:any)=><option key={v.install} value={v.install}>{displayDate(v.install)}</option>)}
          </select></label>}
        </>
      )}
      <label className="op-check">
        <input
          type="checkbox"
          checked={multi}
          onChange={(e) => setMulti(e.target.checked)}
        />
        Multi-day
      </label>
      {multi && (
        <p className="op-muted">
          Scheduled Monday–Friday only. Weekends are skipped.
        </p>
      )}
      <label>
        {multi ? "Start date" : "Install date"}
        <input
          type="date"
          required
          value={day}
          onChange={(e) => {
            setDay(e.target.value);
            if (end < e.target.value) setEnd(e.target.value);
          }}
        />
      </label>
      {multi && (
        <label>
          End date
          <input
            type="date"
            min={day}
            value={end}
            required
            onChange={(e) => setEnd(e.target.value)}
          />
        </label>
      )}
      <Select
        label="AM / PM"
        name="period"
        key={"period:"+replaceDate}
        value={selectedVisit.installPeriod || "AM"}
        items={["AM", "PM"]}
      />
      <Select
        required={false}
        label="Start time (optional)"
        name="time"
        key={"time:"+replaceDate}
        value={selectedVisit.installTime || ""}
        items={[
          { id: "", name: "Use AM / PM window" },
          ...Array.from({ length: 24 }, (_, hour) => {
            const id = String(hour).padStart(2, "0") + ":00";
            return { id, name: hourLabel(id) };
          }),
        ]}
      />
      <Select
        required={!allowUnassigned}
        label={
          allowUnassigned ? "Installer (optional — assign later)" : "Installer"
        }
        name="installerId"
        value={j.installerId}
        items={team.filter(
          (m: any) => m.role === "installer" && m.active !== 0,
        )}
      />
      <Input
        label="Stop number"
        name="stop"
        type="number"
        min="1"
        max="99"
        key={"stop:"+replaceDate}
        value={selectedVisit.stopNumber || 1}
        required
      />
      {!installationOnly && (
      <label>
        Additional sales photos
        <input
          type="file"
          multiple
          accept="image/*"
          onChange={(e) => setFiles(Array.from(e.target.files || []))}
        />
      </label>
      )}
      <Text
        name="instructions"
        label="Job instructions (visible to installer)"
        value={j.instructions}
      />
      <Text
        name="additionalInstructions"
        label="Additional scheduling instructions"
        value={j.scheduleInstructions}
      />
      {!j.noPermitRequired && !(j.permitReceived && j.permitNumber) && (
        <p className="op-red">
          Mark No Permit Required, or enter Permit Received and a permit number
          before scheduling.
        </p>
      )}
      {day < today && (
        <p className="op-callout">
          Recording a past installation date. This does not change the job
          status or aging start date.
        </p>
      )}
      {late && (
        <p className="op-callout">
          This appointment is beyond 30 days received. Scheduling is allowed
          regardless of payment balance; the aging timer continues until the job
          status changes.
        </p>
      )}
    </Form>
  );
}
function StatusForm({ j, save, admin }: any) {
  if (j.operations?.report?.pending)
    return (
      <Form onSave={async () => save("reviewReport", { approve: true })}>
        <Select
          name="result"
          label="Approve installer result"
          value={j.operations.report.status}
          items={[
            {
              id: j.operations.report.status,
              name:
                j.operations.report.status === "Complete"
                  ? "COMP — Approve Complete report"
                  : "INC — Approve Incomplete report",
            },
          ]}
        />
        <p>
          ✓ Installer result received. Saving approves the submitted result and
          updates the job status.
        </p>
      </Form>
    );
  const canProd = j.stage === "Received" && !!j.install,
    canProgress = ["Production", "InProgress"].includes(j.stage);
  if (!canProd && !canProgress)
    return (
      <p className="op-muted">Schedule an RCVD job before moving it to PROD.</p>
    );
  return (
    <Form onSave={async (f) => save("status", { target: field(f, "target") })}>
      <Select
        name="target"
        label="New status"
        value={canProd ? "Production" : "InProgress"}
        items={[
          ...(canProd
            ? [{ id: "Production", name: "PROD — Start production timer" }]
            : []),
          ...(canProgress
            ? [
                {
                  id: "InProgress",
                  name: "IN PROGRESS — Multi-day installation",
                },
              ]
            : []),
          ...(admin && canProgress
            ? [
                {
                  id: "Received",
                  name: "RCVD — Cancel installation and return to received",
                },
              ]
            : []),
        ]}
      />
    </Form>
  );
}
function IncompleteReorderFields({j}:any){
  const [noReorder,setNoReorder]=useState(j.reorderRequired===false);
  return <>
    <label className="op-check"><input type="checkbox" name="noReorderRequired" checked={noReorder} onChange={e=>setNoReorder(e.target.checked)} />No reorder required — incomplete for another reason</label>
    {!noReorder && <>
      <Text name="reorder" label="Reorder information" value={j.reorder} />
      <Input name="reorderDate" label="Reorder date" type="date" max={localDay()} value={j.reorderDate} required />
    </>}
  </>;
}
function AdminResultForm({ j, save }: any) {
  const [target, setTarget] = useState("Incomplete");
  return (
    <details className="op-disclosure">
      <summary>Admin result override · INC / COMP</summary>
      <p>
        Move this job without the required photos or documents. A reason is
        required and the exception is recorded in job history.
      </p>
      <Form
        onSave={async (f) => {
          if (
            target === "Closed" &&
            !window.confirm("Are you sure you want to close this job?")
          )
            return;
          await save("adminResult", {
            target,
            noReorderRequired:f.has("noReorderRequired"),
            reason: field(f, "reason"),
            reorder: field(f, "reorder"),
            reorderDate: field(f, "reorderDate"),
            confirmed: true,
          });
        }}
      >
        <label>
          Result
          <select value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="Incomplete">INC — Mark incomplete</option>
            <option value="Closed">COMP — Close job</option>
          </select>
        </label>
        {target === "Incomplete" && (
          <IncompleteReorderFields j={j} />
        )}
        <Input
          name="reason"
          label={
            target === "Incomplete"
              ? "Required reason for moving to INC without photos"
              : "Reason for override"
          }
          required
        />
      </Form>
    </details>
  );
}
function MaterialRows({ rows, setRows, product }: any) {
  return (
    <>
      {rows.map((row: any, i: number) => (
        <div key={i} className="live-receipt-row">
          <label>
            Product type
            <select
              value={row.materialType}
              onChange={(e) =>
                setRows(
                  rows.map((r: any, n: number) =>
                    n === i
                      ? {
                          ...r,
                          materialType: e.target.value,
                          brand:
                            e.target.value === "Entry Door" ? "Therma-Tru" : "",
                        }
                      : r,
                  ),
                )
              }
            >
              {allowedMaterials(product).map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label>
            Brand
            <select
              required
              value={row.brand === "Thermatru" ? "Therma-Tru" : row.brand}
              onChange={(e) =>
                setRows(
                  rows.map((r: any, n: number) =>
                    n === i ? { ...r, brand: e.target.value } : r,
                  ),
                )
              }
            >
              <option value="">Select…</option>
              {(row.materialType === "Entry Door"
                ? ["Therma-Tru"]
                : brands.filter((v) => v !== "Therma-Tru")
              ).map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label>
            Bay location
            <input
              required
              value={row.bay}
              onChange={(e) =>
                setRows(
                  rows.map((r: any, n: number) =>
                    n === i ? { ...r, bay: e.target.value } : r,
                  ),
                )
              }
            />
          </label>
          {rows.length > 1 && (
            <button
              type="button"
              onClick={() =>
                setRows(rows.filter((_: any, n: number) => n !== i))
              }
            >
              Remove product
            </button>
          )}
        </div>
      ))}
      <button
        type="button"
        onClick={() =>
          setRows([
            ...rows,
            { materialType: allowedMaterials(product)[0], brand: "", bay: "" },
          ])
        }
        style={{
          border: "2px solid currentColor",
          borderRadius: 8,
          padding: "10px 16px",
          fontWeight: 700,
        }}
      >
        Add Product/Bay
      </button>
    </>
  );
}
function ReceiveForm({ j, save }: any) {
  const [received,setReceived]=useState(j.received || localDay());
  const correcting=j.stage !== "Ordered" && !!j.received && received !== j.received;
  const [rows, setRows] = useState<any[]>(
    j.materials?.length
      ? j.materials
      : [
          {
            materialType: j.materialType || allowedMaterials(j.product)[0],
            brand: j.brand || "",
            bay: j.bay || "",
          },
        ],
  );
  return (
    <Form
      onSave={async (f) =>
        save("receive", {
          received: field(f, "received"),
          materials: rows,
          allProductsReceived: f.has("allProductsReceived"),
          reference: field(f, "reference"),
        })
      }
    >
      <label>Materials Received date
        <input name="received" type="date" max={localDay()} required value={received} onChange={e=>setReceived(e.target.value)} />
      </label>
      <MaterialRows rows={rows} setRows={setRows} product={j.product} />
      {correcting && (
        <Input name="reference" label="Reason for changing received date" required />
      )}
      {j.backordered&&<label className="op-check"><input type="checkbox" name="allProductsReceived" required style={{width:26,height:26}}/>I confirm all products for this order, including backordered items, have been received and are usable.</label>}
    </Form>
  );
}
function PermitDetails({ j }: any) {
  return (
    <dl className="live-record">
      {[
        ["Inspection Complete", j.inspectionComplete ? "Yes" : "No"],
        ["No Permit Required", j.noPermitRequired ? "Yes" : "No"],
        ["Customer Supplied Permit", j.customerSuppliedPermit ? "Yes" : "No"],
        ["Permit number", j.permitNumber],
        ["Building Department", j.buildingDepartment],
        ["Expiration date", j.permitExpiration],
        [
          "Private Provider",
          j.privateProvider ? "Yes — virtual inspections" : "No",
        ],
      ].map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value || "Not recorded"}</dd>
        </div>
      ))}
    </dl>
  );
}
function PermitForm({ j, save, departments = [], showReceivedDate = false, alwaysOpen = false }: any) {
  const [noPermitRequired, setNoPermitRequired] = useState(
      !!j.noPermitRequired,
    ),
    [received, setReceived] = useState(!!j.permitReceived);
  const form = (
      <Form
        onSave={async (f) =>
          save("permit", {
            noPermitRequired,
            received,
            ...(showReceivedDate ? {receivedDate:field(f,"permitReceivedDate")} : {}),
            number: field(f, "permitNumber"),
            buildingDepartment: field(f, "buildingDepartment"),
            expiration: field(f, "permitExpiration"),
            buildingDepartmentPhone: j.buildingDepartmentPhone || "",
            inspectionComplete:
              j.serviceCompletionJob || ["SVC", "Closed"].includes(j.stage)
                ? f.has("inspectionComplete")
                : !!j.inspectionComplete,
            privateProvider: f.has("privateProvider"),
            customerSuppliedPermit: f.has("customerSuppliedPermit"),
          })
        }
      >
        <label className="op-check">
          <input
            type="checkbox"
            checked={noPermitRequired}
            onChange={(e) => {
              setNoPermitRequired(e.target.checked);
              if (e.target.checked) setReceived(false);
            }}
          />
          No Permit Required
        </label>
        {showReceivedDate && <Input label="Permit received date" name="permitReceivedDate" type="date" max={localDay()} value={received ? j.permitReceivedDate : ""} />}
        <Input
          name="permitNumber"
          label="Permit number"
          value={j.permitNumber}
          required={received}
        />
        <BuildingDepartment
          options={departments}
          value={j.buildingDepartment}
        />
        <Input
          name="permitExpiration"
          label="Expiration date"
          type="date"
          value={j.permitExpiration}
        />
        <label className="op-check">
          <input
            name="customerSuppliedPermit"
            type="checkbox"
            defaultChecked={!!j.customerSuppliedPermit}
          />
          Customer Supplied Permit
        </label>
        <label className="op-check">
          <input
            name="privateProvider"
            type="checkbox"
            defaultChecked={!!j.privateProvider}
          />
          Private Provider — virtual inspections
        </label>
        {(j.serviceCompletionJob || ["SVC", "Closed"].includes(j.stage)) && (
          <label className="op-check">
            <input
              name="inspectionComplete"
              type="checkbox"
              defaultChecked={!!j.inspectionComplete}
            />
            Inspection Complete
          </label>
        )}
        <label className="op-check">
          <input
            type="checkbox"
            checked={received}
            onChange={(e) => {
              setReceived(e.target.checked);
              if (e.target.checked) setNoPermitRequired(false);
            }}
          />
          Permit Received
        </label>
      </Form>
  );
  return alwaysOpen ? form : <details><summary>Update permit</summary>{form}</details>;
}
function RequestForm({ team, save, admin = false, stage }: any) {
  const [type, setType] = useState("UTI");
  return (
    <Form
      onSave={async (f) =>
        save("request", {
          type,
          details: field(f, "details"),
          refused: f.has("refused"),
          serviceDate: field(f, "serviceDate"),
          period: field(f, "period") || "AM",
          installerId: field(f, "installerId"),
          ...(type === "ACCRF" ? { amount: Number(field(f, "amount")) } : {}),
        })
      }
    >
      <label>
        Request type
        <select value={type} onChange={(e) => setType(e.target.value)}>
          {[
            "UTI",
            "COLL",
            ...(stage === "Closed" ? ["Service"] : []),
            "ACCRF",
          ].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
      </label>
      <Text label="Details / work instructions" name="details" />
      {type === "COLL" && (
        <label className="op-check">
          <input name="refused" type="checkbox" required />
          Customer refused payment
        </label>
      )}
      {type === "Service" && (
        <>
          <Input
            label="Service date"
            name="serviceDate"
            type="date"
            min={localDay()}
            required
          />
          <Select
            label="Period"
            name="period"
            value="AM"
            items={["AM", "PM"]}
          />
          <Select
            label="Assigned installer"
            name="installerId"
            items={team.filter(
              (m: any) => m.role === "installer" && m.active !== 0,
            )}
          />
        </>
      )}
      {type === "ACCRF" && (
        <Input
          label="Revised total contract price"
          name="amount"
          type="number"
          min="0"
          step=".01"
          required
        />
      )}
      <small>
        {type === "Service"
          ? "No Admin approval required. Saving moves this job to SVC and adds the service appointment to the calendar."
          : admin && type === "COLL"
            ? "Saving as Administrator immediately approves COLL, changes the job status, and removes it from aging."
            : `Administrator approval is required before this changes the job${type === "Service" ? " to SVC and adds the service appointment." : "."}`}
      </small>
    </Form>
  );
}
function JobNotesHistory({j,save}:any){
  const [addingNote,setAddingNote]=useState(false),[addingPhoto,setAddingPhoto]=useState(false),[visits,setVisits]=useState<any[]>([]),[visitError,setVisitError]=useState('');
  useEffect(()=>{let active=true;fetch('/api/job-visits?jobId='+encodeURIComponent(j.id),{cache:'no-store'}).then(async r=>{const d=await r.json();if(!r.ok)throw Error(d.error||'Visit photos could not load.');if(active)setVisits(d.visits||[])}).catch(e=>{if(active)setVisitError(e.message)});return ()=>{active=false}},[j.id,j.version]);
  const o=j.operations||{},files=[...(j.attachments||[]),...(o.report?.attachments||[]),...(o.reportDraft?.attachments||[]),...(o.previousReports||[]).flatMap((r:any)=>r.attachments||[]),...(o.reorders||[]).flatMap((r:any)=>r.attachments||r.photos||[]),...visits.flatMap((v:any)=>v.photos||[])];
  const pictures=[...new Map(files.filter((a:any)=>a.key&&a.kind!=="check"&&/\.(jpe?g|png|webp|gif|heic|heif)$/i.test(a.name||'')).map((a:any)=>[a.key,a])).values()];
  return <section>
    <h3>Notes & History</h3>
    <div style={{display:'flex',gap:12,flexWrap:'wrap',marginBottom:16}}>
      <button type="button" className="live-button" onClick={()=>setAddingNote(v=>!v)}>{addingNote?'Cancel Note':'Add Note'}</button>
      <button type="button" className="live-button" onClick={()=>setAddingPhoto(v=>!v)}>{addingPhoto?'Close Photo Upload':'Add Photo'}</button>
    </div>
    {addingNote&&<Form submitLabel="Save Note" successMessage="Note added to job history." onSave={async f=>{await save('addNote',{text:field(f,'text')});setAddingNote(false)}}><label>Note<textarea name="text" required maxLength={4000} placeholder="Add a note to this job…"/></label></Form>}
    {addingPhoto&&<JobPhotoUpload j={j} save={save}/>}
    <h4>Job history</h4>
    <div style={{maxHeight:420,overflowY:'auto'}}>
      {!(j.history||[]).length&&<p>No history yet.</p>}
      {(j.history||[]).map((h:any,i:number)=><p className="op-history" key={h.at+':'+i} style={{whiteSpace:'pre-wrap'}}>{h.text}<small>{h.by} · {new Date(h.at).toLocaleString('en-US',{timeZone:'America/New_York'})}</small></p>)}
    </div>
    <h4>Pictures ({pictures.length})</h4>
    {visitError&&<p role="alert">{visitError} Other account pictures are shown below.</p>}
    <Gallery attachments={pictures}/>
  </section>;
}
function InstallationPhotos({operations}:any) {
  const reports = [operations.report, ...(operations.previousReports || []), ...(operations.serviceVisitResults || [])];
  const files = [
    ...reports.filter(report => report?.certificate).flatMap(report => report.attachments || []),
    ...(operations.recoveredCertificatePhotos || []),
  ];
  const photos = Array.from(new Map(files
    .filter((file:any) => file.key && file.kind !== "check" && /\.(jpe?g|png|webp|gif|heic|heif|avif)$/i.test(file.name || ""))
    .map((file:any) => [file.key, file])).values());
  return <details className="op-disclosure">
    <summary>Installation Photos ({photos.length})</summary>
    {photos.length ? <Gallery attachments={photos} /> : <p>No installation photos submitted yet.</p>}
  </details>;
}
function Gallery({ attachments }: any) {
  const visible = attachments.filter((a:any)=>a.kind!=="check");
  return visible.length ? (
    <div className="op-gallery">
      {visible.map((a: any) => (
        <a
          key={a.key}
          href={"/api/attachments?key=" + encodeURIComponent(a.key)}
          target="_blank"
          rel="noreferrer"
        >
          {/\.(jpe?g|png|webp|gif|heic|heif)$/i.test(a.name||"") && <img src={"/api/attachments?key="+encodeURIComponent(a.key)} alt={a.name} loading="lazy" style={{display:"block",width:220,height:165,maxWidth:"100%",objectFit:"cover",borderRadius:10,marginBottom:8}} />}
          {a.name}
          <small>{a.kind}</small>
        </a>
      ))}
    </div>
  ) : (
    <p className="op-muted">No files yet.</p>
  );
}
function InstallerReport({ j, save, reload, isInstaller }: any) {
  const storedDraft = j.operations?.reportDraft,
    usableDraft = storedDraft && ["Complete", "Incomplete"].includes(storedDraft.status) ? storedDraft : null;
  const [status, setStatus] = useState(usableDraft?.status || "Complete"),
    [attachments, setAttachments] = useState<any[]>(usableDraft?.attachments || []),
    [certificate, setCertificate] = useState<any>(usableDraft?.certificate || null),
    [installed, setInstalled] = useState(usableDraft?.installed || localDay()),
    [reason, setReason] = useState(usableDraft?.reason || ""),
    [notes, setNotes] = useState(usableDraft?.notes || ""),
    [omitLabor, setOmitLabor] = useState(usableDraft?.omitLabor || false),
    [backordered,setBackordered]=useState(usableDraft?.backordered||j.backordered||false),
    [measurementSurvey,setMeasurementSurvey] = useState<{stars:number;notes:string}|undefined>(usableDraft?.measurementSurvey),
    [uploadCount, setUploadCount] = useState(0),
    [draftSaving, setDraftSaving] = useState(false),
    [draftMessage, setDraftMessage] = useState(usableDraft ? "Draft restored." : ""),
    [error, setError] = useState("");
  const stateRef = useRef({status,attachments,certificate,installed,reason,notes,omitLabor,backordered,measurementSurvey}),
    draftQueue = useRef<Promise<any>>(Promise.resolve()),
    draftSaveCount = useRef(0),
    acceptedCertificate = useRef(usableDraft?.certificate || null);
  stateRef.current = {status,attachments,certificate,installed,reason,notes,omitLabor,backordered,measurementSurvey};
  const busy = uploadCount > 0;
  const requirements = requiredReportKinds(status);
  const needsRating = isInstaller && j.stage !== "SVC";
  const paidByCheck = certificate?.paymentMethod === "Check" && Number(certificate.paymentAmount) > 0;
  const checkPhoto = attachments.find(a=>a.kind === "check");
  const photosReady = !busy && requirements.every(kind=>attachments.some(photo=>photo.kind===kind));
  const updateMeasurementSurvey = (rating:{stars:number;notes:string}) => {
    setMeasurementSurvey(rating);
    stateRef.current.measurementSurvey = rating;
  };
  const persistDraft = async (changes: Record<string, any> = {}, refresh = true, certificateOnly = false) => {
    Object.assign(stateRef.current, changes);
    draftSaveCount.current += 1;
    setDraftSaving(true);
    setDraftMessage("");
    const run = async () => {
      const current = stateRef.current;
      const result = await liveApi("/api/installer/report-draft", {
        jobId: j.id,
        certificateOnly,
        data: {
          ...current,
          // Only an accepted customer sign-off is durable. While the customer
          // is editing, keep the last accepted copy instead of storing an
          // incomplete certificate or losing the existing signature.
          certificate: current.certificate?.confirmed
            ? current.certificate
            : acceptedCertificate.current,
        },
      });
      const rejected = result.rejectedPhotos || [];
      if (rejected.length) {
        const keys = new Set(rejected.map((photo: any) => photo.key));
        const retained = stateRef.current.attachments.filter(photo => !keys.has(photo.key));
        stateRef.current.attachments = retained;
        setAttachments(retained);
        setError("Replace photos the draft could not verify: " + rejected.map((photo: any) => photo.name).join(", "));
      }
    };
    const pending = draftQueue.current.then(run, run);
    draftQueue.current = pending.catch(() => {});
    try {
      await pending;
      if (refresh) await reload();
      setDraftMessage("✓ Completion draft saved. You can leave this job and return later.");
    } finally {
      draftSaveCount.current -= 1;
      if (!draftSaveCount.current) setDraftSaving(false);
    }
  };
  const upload = async (kind: string, files: File[]) => {
    if (!files.length) return;
    setUploadCount(n=>n+files.length);setError("");
    let savedAny = false;
    await Promise.all(files.map(async file=>{try{const attachment=await uploadAttachment(j.id,kind,file);savedAny=true;const old=stateRef.current.attachments;const next=[...(["issue","photos"].includes(kind)?old:old.filter(v=>v.kind!==kind)),attachment];stateRef.current.attachments=next;setAttachments(next);await persistDraft({},false);}catch(e){setError(previous=>previous + (previous?"\n":"") + file.name + ": " + (e as Error).message);}finally{setUploadCount(n=>n-1);}}));
    if (savedAny) await reload();
  };
  return (
    <>
      <div className="live-requirements">
        <strong>{status} requires:</strong>
        <span>Signed digital certificate</span>
        <span>Front photo</span>
        <span>Back photo</span>
        <span>Left-side photo</span>
        <span>Right-side photo</span>
        {isInstaller && paidByCheck && <span>Check photo</span>}
        {status === "Incomplete" && <span>One or more issue photos</span>}
      </div>
      {usableDraft && <p className="op-callout">A saved completion draft was restored. The customer signature and previously uploaded photos are retained until this report is submitted.</p>}
      {draftMessage && <p role="status">{draftMessage}</p>}
      <Form submitLabel="Submit"
        onSave={async (f) => {
          if (busy) throw Error("Wait for the uploads to finish saving.");
          await draftQueue.current;
          const missing = requirements.find(
            (kind) => !attachments.some((a) => a.kind === kind),
          );
          if (missing)
            throw Error(
              `Add ${reportLabels[missing].toLowerCase()} before submitting.`,
            );
          if (
            !certificate?.customerSignatureDataUrl ||
            !certificate?.installerSignatureDataUrl ||
            !certificate?.confirmed
          )
            throw Error(
              "Complete the digital certificate and both signatures before submitting.",
            );
          if (isInstaller && paidByCheck && !checkPhoto) throw Error("Upload a photo of the check before submitting.");
          if (needsRating && !measurementSurvey?.stars) throw Error("Rate the sales rep’s measurements before submitting.");
          await save("report", {
            measurementSurvey: needsRating ? measurementSurvey : undefined,
            id: crypto.randomUUID(),
            omitLabor,
            backordered: status === "Incomplete" && (backordered||j.backordered),
            status,
            reason,
            notes,
            installed,
            attachments: paidByCheck ? attachments : attachments.filter(a=>a.kind !== "check"),
            certificate,
          });
        }}
      >
        <label>
          Job result
          <select
            value={status}
            disabled={busy}
            onChange={(e) => {
              const nextStatus=e.target.value,
                nextAttachments=attachments.filter((a) => nextStatus === "Incomplete" || a.kind !== "issue");
              setStatus(nextStatus);
              if(nextStatus!=="Incomplete"){setBackordered(false);stateRef.current.backordered=false;}
              setCertificate(null);
              acceptedCertificate.current=null;
              setAttachments(nextAttachments);
              stateRef.current={...stateRef.current,status:nextStatus,certificate:null,attachments:nextAttachments};
              void persistDraft().catch(e=>setError((e as Error).message));
            }}
          >
            <option>Complete</option>
            <option>Incomplete</option>
          </select>
        </label>
        <JobCertificateForm
          j={j}
          type={j.stage === "SVC" ? "Service" : status}
          profile={j.certificateProfile}
          initialValue={usableDraft?.certificate}
          onChange={setCertificate}
          onAccepted={async (accepted:any) => {
            setCertificate(accepted);
            acceptedCertificate.current=accepted;
            stateRef.current.certificate=accepted;
            await persistDraft({certificate:accepted}, true, true);
          }}
        />
        <Input
          name="installed"
          label="Installation date"
          type="date"
          value={installed}
          onChange={(e:any)=>{setInstalled(e.target.value);stateRef.current.installed=e.target.value}}
          max={localDay()}
          required
        />
        {status === "Incomplete" && (
          <>
            <label>Reason incomplete<textarea name="reason" required value={reason} onChange={e=>{setReason(e.target.value);stateRef.current.reason=e.target.value}} /></label>
            {!j.reorder && !backordered && (
              <p className="op-callout">
                After submitting this INC result, you’ll be prompted to complete
                the reorder form for Field Supervisor review.
              </p>
            )}
          </>
        )}
        {j.stage === "SVC" && <label style={{display:"flex",alignItems:"center",gap:12}}>
          <input type="checkbox" style={{width:24,height:24}} checked={omitLabor} disabled={draftSaving}
            onChange={e=>{const checked=e.target.checked;setOmitLabor(checked);void persistDraft({omitLabor:checked}).catch(e=>setError((e as Error).message));}} />
          No labor payment requested — correcting prior work. Omit the labor sheet for this service visit.
        </label>}
        <label>Installer notes<textarea name="notes" value={notes} onChange={e=>{setNotes(e.target.value);stateRef.current.notes=e.target.value}} /></label>

        {paidByCheck && <label>
          Check photo {isInstaller ? "(required)" : "(optional)"}
          <input type="file" accept="image/*" disabled={busy} onChange={event=>{
            const files = Array.from(event.target.files || []);
            event.target.value = "";
            void upload("check", files);
          }}/>
          <small>{checkPhoto ? "Check photo saved. Select another image to replace it." : "Take a clear picture of the check for the private job file."}</small>
        </label>}
        {requirements.map((kind) => (
          <label key={kind}>
            {reportLabels[kind]}
            <input
              type="file"
              multiple={kind === "issue"}
              accept="image/*,.pdf"
              onChange={(e) => {const files=Array.from(e.target.files||[]);e.target.value="";upload(kind,files);}}
            />
            <small>
              {attachments
                .filter((a) => a.kind === kind)
                .map((a) => a.name)
                .join(", ") || "Required"}
            </small>
          </label>
        ))}
        <label>
          Additional Photos (optional)
          <input
            type="file"
            multiple
            accept="image/*"
            onChange={(e) => {const files=Array.from(e.target.files||[]);e.target.value="";upload("photos",files);}}
          />
          <small>
            {attachments
              .filter((a) => a.kind === "photos")
              .map((a) => a.name)
              .join(", ") || "Optional"}
          </small>
        </label>
        {status === "Incomplete" && j.stage !== "SVC" && <label style={{display:"flex",alignItems:"center",gap:12}}><input type="checkbox" style={{width:26,height:26}} checked={backordered||j.backordered} disabled={draftSaving||busy||!!j.backordered} onChange={e=>{const checked=e.target.checked;setBackordered(checked);void persistDraft({backordered:checked}).catch(e=>setError((e as Error).message));}}/>Is the product backordered? No reorder form is required. This job stays ORD until all products are received.</label>}
        {needsRating && photosReady && <fieldset className="op-callout">
          <legend>Rate the sales rep’s measurements (required)</legend>
          <p>How accurate were the measurements for this installation? Your rating and notes go to the sales rep in the completion email.</p>
          <div style={{display:"flex",gap:12,flexWrap:"wrap"}}>
            {[1,2,3,4,5].map(stars=><label key={stars} style={{display:"inline-flex",alignItems:"center",gap:4}}>
              <input type="radio" name="measurement-stars" value={stars} required checked={measurementSurvey?.stars===stars} onChange={()=>{
                const rating={stars,notes:measurementSurvey?.notes || ""};
                updateMeasurementSurvey(rating);
                void persistDraft({measurementSurvey:rating},false).catch(e=>setError((e as Error).message));
              }}/><span aria-hidden="true" style={{color:stars<=(measurementSurvey?.stars||0)?"#986600":"inherit"}}>{stars<=(measurementSurvey?.stars||0)?"★":"☆"}</span><span>{stars} {stars===1?"star":"stars"}</span>
            </label>)}
          </div>
          <label>Measurement notes (optional)<textarea maxLength={2000} disabled={!measurementSurvey?.stars} value={measurementSurvey?.notes||""} onBlur={()=>{if(measurementSurvey)void persistDraft({measurementSurvey},false).catch(e=>setError((e as Error).message));}} onChange={e=>{if(measurementSurvey)updateMeasurementSurvey({...measurementSurvey,notes:e.target.value});}}/></label>
        </fieldset>}
        <PhotoUploadProgress jobId={j.id}/>{busy && <p role="status">{uploadCount} photo(s) uploading or queued. You can select more photos while these finish.</p>}
        {draftSaving && <p role="status">Saving completion draft…</p>}
        {error && <p className="op-red">{error}</p>}
      </Form>
    </>
  );
}
function Quality({ data, change, reload, onOpenJob }: any) {
  const [selectedInstaller, setSelectedInstaller] = useState<any>(null);
  const { team, surveys, metrics, canReview, me } = data;
  return (
    <>
      <section className="op-panel">
        <h2>Guild Quality Scores</h2>
        {me.role === "admin" && (
          <ReportImport kind="guild" onImported={reload} />
        )}
        <p>
          {displayBonusDate(metrics.period.start)} –{" "}
          {displayBonusDate(metrics.period.end)}
        </p>
        <div className="op-quality">
          {[
            "Installation Crew",
            "Quality of Workmanship",
            "Clean & Safe",
            "Installation Done Right",
          ].map((c, i) => (
            <div key={c}>
              <span>{c}</span>
              <strong>{metrics.categories[i]?.toFixed(2) ?? "—"}</strong>
            </div>
          ))}
        </div>
        {team
          .filter((m: any) => m.role === "installer")
          .map((m: any) => {
            const rows = surveys.filter(
              (s: any) =>
                s.installer_id === m.id &&
                s.completed_on >= metrics.period.start &&
                s.completed_on <= metrics.period.end,
            );
            const avg = [0, 1, 2, 3].map((i) => {
              const r = rows
                .map((s: any) => s.ratings[i])
                .filter((v: any) => v != null);
              return r.length
                ? r.reduce((sum: number, v: number) => sum + v - 1, 0) /
                    r.length
                : null;
            });
            const q = avg.every((v) => v !== null)
              ? avg.reduce((s: number, v: any) => s + v, 0) / 4
              : null;
            return (
              <div className="op-crew-surveys" key={m.id}>
                <button
                  className="op-appointment"
                  onClick={() =>
                    setSelectedInstaller(
                      selectedInstaller?.id === m.id ? null : m,
                    )
                  }
                  aria-expanded={selectedInstaller?.id === m.id}
                  aria-controls={"surveys-" + m.id}
                  aria-label={"View surveys for " + m.name}
                >
                  <strong>{m.name}</strong>
                  <QualityValue score={q} />
                </button>
                {selectedInstaller?.id === m.id && (
                  <div id={"surveys-" + m.id}>
                    <SurveyDetails
                      canEdit={me.role === "admin"}
                      onSave={(values: any) => change("editSurvey", values)}
                      onDelete={(values:any)=>change("deleteSurvey",values)}
                      installer={m}
                      surveys={surveys}
                      jobs={data.jobs}
                      period={metrics.period}
                      onOpenJob={onOpenJob}
                      onClose={() => setSelectedInstaller(null)}
                    />
                  </div>
                )}
              </div>
            );
          })}
      </section>
      {canReview && (
        <details className="op-disclosure">
          <summary>Record Guild Quality survey</summary>
          <p>
            Older jobs do not need to be in the system. Enter the original
            Customer ID and select the installer. The survey will link
            automatically if that customer account is added later.
          </p>
          <Form
            resetOnSuccess
            onSave={async (f) =>
              change("survey", {
                externalId: field(f, "externalId"),
                customerId: field(f, "customerId"),
                installerId: field(f, "installerId"),
                completedOn: field(f, "completedOn"),
                ratings: [0, 1, 2, 3].map((i) =>
                  field(f, "rating" + i) === ""
                    ? null
                    : Number(field(f, "rating" + i)),
                ),
              })
            }
          >
            <Input
              label="Unique Guild survey reference"
              name="externalId"
              required
            />
            <Input label="Customer ID" name="customerId" required />
            <Select
              label="Installer"
              name="installerId"
              items={team.filter((m: any) => m.role === "installer")}
            />
            <Input
              label="Survey completion date"
              name="completedOn"
              type="date"
              max={localDay()}
              required
            />
            {[
              "Installation Crew",
              "Workmanship",
              "Clean & Safe",
              "Done Right",
            ].map((v, i) => (
              <label key={v}>
                {v}
                <select name={"rating" + i}>
                  <option value="">No response</option>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n} stars
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <small>
              Original 1–5 stars. Each category is converted to 0–4 before
              averaging. The form clears after a successful save.
            </small>
          </Form>
        </details>
      )}
    </>
  );
}
function Visits({ onOpen }: any) {
  const [rows, setRows] = useState<any[]>([]),
    [q, setQ] = useState(""),
    [error, setError] = useState("");
  useEffect(() => {
    liveApi("/api/job-visits/recent")
      .then((d) => setRows(d.visits))
      .catch((e) => setError(e.message));
  }, []);
  return (
    <section className="op-panel">
      <h2>Recent job visits</h2>
      <ClearableSearch onClear={() => setQ("")}
        aria-label="Search visits"
        placeholder="Search customer or job ID"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      {error && <p className="op-red">{error}</p>}
      {rows
        .filter((r) =>
          [r.job.customer, r.job.number]
            .join(" ")
            .toLowerCase()
            .includes(q.toLowerCase()),
        )
        .map((r) => (
          <button
            className="op-appointment"
            key={r.visit.id}
            onClick={() => onOpen(r.job.id)}
          >
            <strong>{r.job.customer}</strong>
            <span>{r.visit.visitedOn} · Open job visits</span>
          </button>
        ))}
      {!rows.length && <p>No visits yet.</p>}
    </section>
  );
}
function Connections() {
  const [data, setData] = useState<any>(null),
    [error, setError] = useState("");
  const load = () =>
    liveApi("/api/operations/connections")
      .then(setData)
      .catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);
  return (
    <section className="op-panel">
      <h2>Connections</h2>
      {error && (
        <p role="alert" className="op-red">
          {error}
        </p>
      )}
      {data && (
        <>
          <p>Sales system: {data.salesIntegration}</p>
          <p>Guild Quality: {data.guildQuality}</p>
          <p>
            Email:{" "}
            {data.emailConfigured
              ? "Configured"
              : "Missing Vercel settings: " +
                (data.emailMissing || []).join(", ")}
          </p>
          <p>
            Phone push: {data.pushConfigured ? "Configured" : "Not configured"}
          </p>
          <p>Open Settings → Photo storage to check Supabase uploads.</p>
          <h3>Customer and sales email queue</h3>
          {data.emails.map((e: any) => (
            <div className="op-appointment" key={e.id}>
              <strong>
                {e.recipient}
                <small>{e.subject}</small>
              </strong>
              <span>
                {e.status === "accepted"
                  ? "Accepted by email provider"
                  : e.status}
              </span>
              {(e.status !== "accepted" ||
                e.subject.includes("Certificate")) && (
                <button
                  onClick={async () => {
                    try {
                      await liveApi("/api/operations", {
                        action: "retryEmail",
                        id: e.id,
                      });
                      load();
                    } catch (err) {
                      setError((err as Error).message);
                    }
                  }}
                >
                  {e.status === "accepted" ? "Resend certificate" : "Retry"}
                </button>
              )}
            </div>
          ))}
        </>
      )}
    </section>
  );
}
function ProjectRecord({ j }: any) {
  const [data, setData] = useState<any>(null),
    [editing, setEditing] = useState(false),
    [error, setError] = useState("");
  const load = () =>
    liveApi("/api/customer-records?jobId=" + j.id)
      .then(setData)
      .catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, [j.id]);
  const fields = [
    ...new Map(
      [...recordFields, ...profileFields, ...historyDateFields].map((v) => [
        v[0],
        v,
      ]),
    ).values(),
  ].filter(([k]) => !k.startsWith("permit") && k !== "inspectionDate");
  return (
    <>
      {error && <p className="op-red">{error}</p>}
      {data && (
        <>
          <p className="op-muted">
            Imported customer record. Its historical balance fields do not
            replace the operational amount due.
          </p>
          {j.importSource && (
            <p className="op-callout">
              Imported from {j.importSource.file}, page {j.importSource.page}.
              Names and notes may be clipped in the source. Missing address,
              permit, product breakdown and assignments need review.{" "}
              {j.stage === "Incomplete" && !j.incompleteSince
                ? "INC entry date is unconfirmed; excluded from aged totals until verified."
                : ""}
            </p>
          )}
          {data.canEdit && (
            <button
              className="live-button"
              onClick={() => setEditing(!editing)}
            >
              Update record
            </button>
          )}
          {editing ? (
            <Form
              onSave={async (f) => {
                const record = { ...data.record };
                fields.forEach(([k]) => (record[k] = field(f, k)));
                await liveApi("/api/customer-records", {
                  jobId: j.id,
                  version: data.version,
                  record,
                });
                await load();
                setEditing(false);
              }}
            >
              {fields.map(([k, label]) => (
                <Input key={k} name={k} label={label} value={data.record[k]} />
              ))}
            </Form>
          ) : (
            <dl className="live-record">
              {fields
                .filter(([k]) => data.record[k])
                .map(([k, label]) => (
                  <div key={k}>
                    <dt>{label}</dt>
                    <dd>{displayDate(data.record[k])}</dd>
                  </div>
                ))}
            </dl>
          )}
          {data.canEdit && (
            <Form
              onSave={async (f) => {
                await liveApi("/api/customer-records", {
                  jobId: j.id,
                  version: data.version,
                  note: field(f, "note"),
                  kind: "Contact",
                });
                await load();
              }}
            >
              <Text name="note" label="Add contact note" />
            </Form>
          )}
          {data.events.map((e: any) => (
            <p className="op-history" key={e.id}>
              {e.note}
              <small>
                {e.actor_name} · {displayDate(e.created)}
              </small>
            </p>
          ))}
        </>
      )}
    </>
  );
}

function PaymentForm({ j, save }: any) {
  const [mode, setMode] = useState("payment");
  return (
    <Form
      onSave={async (f) =>
        save(mode, {
          ...(mode === "payment"
            ? { paymentAmount: Number(field(f, "amount")) }
            : { amount: Number(field(f, "amount")) }),
          paymentType: field(f, "paymentType"),
        })
      }
    >
      <p>Current balance due: {currency(j.amount)}</p>
      <label>
        Action
        <select value={mode} onChange={(e) => setMode(e.target.value)}>
          <option value="payment">Record payment</option>
          <option value="balance">Reconcile balance from main system</option>
        </select>
      </label>
      <Input
        key={mode}
        name="amount"
        label={mode === "payment" ? "Payment amount" : "Correct balance due"}
        type="number"
        min={mode === "payment" ? ".01" : "0"}
        max={mode === "payment" && j.amount != null ? j.amount : undefined}
        step=".01"
        required
      />
      {mode === "payment" && (
        <Select
          name="paymentType"
          label="Payment type"
          value={j.paymentMethod}
          items={paymentMethods}
        />
      )}
    </Form>
  );
}
function InstallerQualitySurveys({ data, onOpenJob }: any) {
  const [open, setOpen] = useState(false),
    { me, surveys, metrics, jobs } = data;
  return (
    <section className="live-installer-quality" aria-label="My Guild Quality">
      <div className="op-metrics live-installer-score">
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-controls="installer-survey-results"
          aria-label="View my individual survey scores"
        >
          <span>Guild Quality</span>
          <strong>
            <QualityValue score={metrics.score} />
          </strong>
          <small>{metrics.surveys} surveys in period</small>
        </button>
      </div>
      {open && (
        <div id="installer-survey-results">
          <SurveyDetails
            installer={me}
            surveys={surveys}
            jobs={jobs}
            period={metrics.period}
            onOpenJob={onOpenJob}
            onClose={() => setOpen(false)}
          />
        </div>
      )}
    </section>
  );
}

function LinkedAccounts({ j, jobs, canEdit, save, onOpen }: any) {
  const [query, setQuery] = useState("");
  const linked = jobs.filter(
    (v: any) => v.id !== j.id && (j.linkedAccountIds || []).includes(v.id),
  );
  const customerId = query.trim();
  const matches = customerId ? jobs.filter((v:any)=>String(v.number) === customerId) : [];
  const match = matches.length === 1 ? matches[0] : null;
  return (
    <details className="op-disclosure">
      <summary>Linked customer accounts ({linked.length})</summary>
      <p>Link jobs for the same customer by entering the other Customer ID. Permit updates are shared across linked jobs.</p>
      {linked.map((v: any) => (
        <div key={v.id}>
          <button
            type="button"
            className="live-button"
            onClick={() => onOpen(v.id)}
          >
            #{v.number} · {v.customer} · {v.product}
          </button>
          {canEdit && (
            <Form
              onSave={async () => save("linkAccount", { targetId: v.id })}
              submitLabel="Copy account information again"
            >
              {null}
            </Form>
          )}
          {canEdit && (
            <Form
              onSave={async () => save("unlinkAccount", { targetId: v.id })}
              submitLabel="Unlink account"
            >
              {null}
            </Form>
          )}
        </div>
      ))}
      {canEdit && (
        <Form
          onSave={async () => {
            await save("linkAccount", {targetCustomerId:customerId});
            setQuery("");
          }}
          submitLabel="Link by Customer ID"
          successMessage="Accounts linked and permit details copied."
        >
          <label>Other Customer ID
            <input value={query} onChange={event=>setQuery(event.target.value)} maxLength={80} required placeholder="Enter the exact Customer ID" />
          </label>
          {match && match.id !== j.id && <p>{match.customer} · {match.product} · {match.address}{match.permitNumber ? ` · Permit #${match.permitNumber}` : ""}</p>}
          {match?.id === j.id && <p>Enter a different Customer ID.</p>}
          {matches.length > 1 && <p>Multiple accounts have this Customer ID. Resolve the duplicate before linking.</p>}
          {customerId && !matches.length && <p>No exact match in the job list.</p>}
          <small>The selected account’s permit details are copied to this job. If only this job has a permit, its details are copied to the other account.</small>
        </Form>
      )}
    </details>
  );
}

function JobPhotoUpload({ j, save }: any) {
  const [kind, setKind] = useState<string>("photos"),
    [photos, setPhotos] = useState<any[]>([]),
    [uploadCount, setUploadCount] = useState(0),
    [error, setError] = useState(""),
    [saved, setSaved] = useState(false);
  const busy = uploadCount > 0;
  return (
    <section className="live-completion">
      <h3>Add job photos</h3>
      <p>
        Save photos without submitting a completion report or changing job
        status.
      </p>
      <Form
        submitLabel="Save job photos"
        onSave={async () => {
          if (busy) throw Error("Wait for uploads to finish.");
          if (!photos.length) throw Error("Select at least one photo.");
          await save("jobPhotos", { attachments: photos });
          setPhotos([]);
          setSaved(true);
        }}
      >
        <label>
          Photo category
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value)}
          >
            {jobPhotoKinds.map((v) => (
              <option key={v} value={v}>
                {reportLabels[v]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Job photos
          <input
            type="file"
            multiple
            accept="image/*"
            onChange={async (e) => {
              const files = Array.from(e.target.files || []);
              e.target.value = "";
              if (!files.length) return;
              setUploadCount(n=>n+1);
              setError("");
              setSaved(false);
              try {
                for (const file of files) {
                  const a = await uploadAttachment(j.id, kind, file);
                  setPhotos((old) => [...old, a]);
                }
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setUploadCount(n=>n-1);
              }
            }}
          />
        </label>
        <PhotoUploadProgress jobId={j.id}/>
        {photos.map((a) => (
          <p key={a.key}>
            {a.name} · {reportLabels[a.kind as keyof typeof reportLabels]}{" "}
            <button
              type="button"
                onClick={() =>
                setPhotos((old) => old.filter((v) => v.key !== a.key))
              }
            >
              Remove
            </button>
          </p>
        ))}
        {busy && <p>Uploading…</p>}
        {error && (
          <p role="alert" className="op-red">
            {error}
          </p>
        )}
        {saved && <p role="status">✓ Job photos saved.</p>}
      </Form>
    </section>
  );
}
