import {queueCertificateSentConfirmation} from './certificate-notifications';
import {dismissApprovedReport} from './approval-paperwork';
import {bulkClearApprovals} from './bulk-clear-approvals';
import {bonusClosingDay} from './bonus-closing';
import {currentSurveysSQL} from './survey-records';
import {displayDate} from "./display-date";
import {resetJobSchedule} from "./schedule-reset";
import {salesResultEmail} from "./sales-result-email";
import { allowedCityChoice, cityDropdownChoices } from "./dropdown-cleanup";
import { readProfileDetails } from "./account-profile";
import {addressKey} from "./routing/address";
import { certificateEmailHtml, certificateSnapshot, validCertificateMethod } from "./job-certificate";
import { jobCertificatePdfBase64 } from "./job-certificate-pdf";
import { reorderOperation } from "@/lib/reorder-requests";
import { canAddJobPhotos, jobPhotoKinds } from "./job-photo-access";
import { linkedAccountValues, linkedPermitFields, linkedPermitValues, preferredLinkedPermit } from "./linked-account";
import { canChangeJobPaymentMethod, certificatePaymentMethod, isPurchaseOrder, resolvedPaymentMethod } from "./payment-status";
import {
  remainingWorkdays,
  movedInstallEnd,
  hourLabel,
  installAppointments,
} from "./install-calendar";
import { storedObject, storedSalesRep } from "./stored-data";
import { database } from "@/db/raw";
import type {Database} from "@/db/adapter";
import {
  ApiError,
  Member,
  hasJobEditPermission,
  type DashboardStep,
} from "@/lib/access";
import { saveLeadRenovation } from "./lead-renovation";
import {
  normalizeStoredCustomerFields,
  fieldsSchema,
  paymentTypeSchema,
  scheduleSchema,
  receiveSchema,
  receiveItemsSchema,
  allowedMaterials,
  requestSchema,
  surveySchema,
  configSchema,
  date as scheduleDate,
  optionalDate,
  localDay,
  aging,
  dayDifference,
  bonusMetrics,
  bonusPeriod,
} from "./operations";
import { env } from "./server-env";
import { reportSchema, reportDraftSchema, reportError, installerJob } from "./installer-workflow";
import { deliverPush } from "./push";
import { incompleteSince } from "./job-workflow";
import { z } from "zod";
export const reviewer = (m: Member) => ["admin", "supervisor"].includes(m.role);
function normalizedSurvey(row: any) {
  let ratings = row?.ratings;
  try {
    if (typeof ratings === "string") ratings = JSON.parse(ratings);
  } catch {
    ratings = [];
  }
  return {
    ...row,
    completed_on: String(row?.completed_on || ""),
    ratings: [0, 1, 2, 3].map((i) =>
      typeof ratings?.[i] === "number" && Number.isFinite(ratings[i])
        ? ratings[i]
        : null,
    ),
  };
}
function withCustomerRecord(j: any, r: any) {
  const record = r == null ? {} : storedObject(r);
  const permitNumber = j.permitNumber ?? record.permitNumber ?? "";
  const permitReceived =
    j.permitReceived ??
    (["received", "issued", "approved"].includes(
      String(record.permitStatus || "").toLowerCase(),
    ) &&
      !!permitNumber);
  return {
    ...j,
    paymentMethod: resolvedPaymentMethod(j, record),
    amount:
      typeof j.amount === "number" && Number.isFinite(j.amount)
        ? j.amount
        : null,
    history: Array.isArray(j.history) ? j.history.filter((entry: any) => typeof entry?.text === "string") : [],
    incompleteSince: j.incompleteSince || incompleteSince(j) || "",
    salesRep: [j.salesRep, record.salesRep].find(value => typeof value === "string" && value.trim()) || "",
    salesRepPhone: j.salesRepPhone || record.salesRepPhone || "",
    bay: j.bay || record.warehouseBay || "",
    customerEmail: j.customerEmail || record.email || "",
    permitNumber,
    permitReceived,
    buildingDepartment: j.buildingDepartment ?? record.permitAuthority ?? "",
    permitExpiration: j.permitExpiration ?? record.permitExpiration ?? "",
    buildingDepartmentPhone:
      j.buildingDepartmentPhone ?? record.buildingDepartmentPhone ?? "",
    privateProvider: j.privateProvider ?? record.privateProvider ?? false,
  };
}
// Read the linked group while link changes are serialized, then lock rows in ID order.
async function lockLinkedPermitAccounts(tx:Database, jobId:string) {
  const ids = new Set([jobId]);
  for (const id of ids) {
    const row = await tx.prepare("SELECT payload FROM jobs WHERE id=?").bind(id).first();
    const links = row ? storedObject(row.payload).linkedAccountIds : null;
    if (Array.isArray(links)) for (const linkedId of links) if (typeof linkedId === "string") ids.add(linkedId);
  }
  const accounts:any[] = [];
  for (const id of [...ids].sort()) {
    const row = await tx.prepare("SELECT payload FROM jobs WHERE id=? FOR UPDATE").bind(id).first();
    if (row && id !== jobId) accounts.push(storedObject(row.payload));
  }
  return accounts;
}

const assert = (yes: unknown, message: string, status = 403) => {
  if (!yes) throw new ApiError(status, message);
};
const parse = <T>(schema: z.ZodType<T>, value: unknown): T => {
  const p = schema.safeParse(value);
  if (!p.success)
    throw new ApiError(
      400,
      p.error.issues[0]
        ? `${p.error.issues[0].path.join(".") || "Form"}: ${p.error.issues[0].message}`
        : "Check the form.",
    );
  return p.data;
};
const choiceKey = (value: string) =>
  value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
const cleanChoice = (value: string) => value.trim().replace(/\s+/g, " ");
const allowedSalesRep = (name: string) =>
  !/^\d+$/.test(name.trim()) &&
  !/^christian rossi\s*\(inactive\)?$/i.test(name.trim()) &&
  choiceKey(name) !== "spenser smith";
function choiceName(current: string | undefined, next: string) {
  const clean = cleanChoice(next);
  if (!current) return clean;
  const score = (v: string) =>
    (/[a-z]/.test(v) ? 1 : 0) + (/[A-Z]/.test(v) ? 1 : 0);
  return score(clean) > score(current) ? clean : current;
}
function uniqueChoices(values: any[]) {
  const choices = new Map<string, string>();
  for (const raw of values)
    if (typeof raw === "string" && raw.trim()) {
      const key = choiceKey(raw);
      choices.set(key, choiceName(choices.get(key), raw));
    }
  return [...choices.values()].sort((a, b) => a.localeCompare(b));
}
export function installerVisible(m: Member, j: any, today = localDay()) {
  return (
    j.installerId === m.id ||
    j.operations?.additionalInstallations?.some((visit:any)=>visit.installerId===m.id) ||
    j.operations?.services?.some((s: any) => s.installerId === m.id)
  );
}
export function publicJob(m: Member, j: any) {
  if (m.role !== "installer") return j;
  j = {
    ...j,
    balanceDue: typeof j.amount === "number" ? j.amount : null,
    customerEmail: j.customerEmail || "",
  };
  return {
    ...installerJob(j),
    backordered: !!j.backordered,
    leadRenovationJob: !!j.leadRenovationJob,
    serviceCompletionJob: !!j.serviceCompletionJob,
    inspectionComplete: !!j.inspectionComplete,
    noPermitRequired: !!j.noPermitRequired,
    deliveryOnly: !!j.deliveryOnly,
    phone2: j.phone2 || "",
    phone3: j.phone3 || "",
    customerSuppliedPermit: !!j.customerSuppliedPermit,
    install: j.installerId === m.id ? j.install : "",
    canReport: installerVisible(m, j),
    salesRep: j.salesRep,
    salesRepPhone: j.salesRepPhone,
    salesRepEmail: j.salesRepEmail,
    received: j.received,
    bay: j.bay,
    city: j.city,
    state: j.state,
    zip: j.zip,
    materials: j.materials || [],
    product: j.product,
    windowCount: j.windowCount || 0,
    slidingDoors: j.slidingDoors || 0,
    entryDoorCount: j.entryDoorCount || 0,
    screenCount: j.screenCount || 0,
    buildingDepartment: j.buildingDepartment || "",
    permitExpiration: j.permitExpiration || "",
    buildingDepartmentPhone: j.buildingDepartmentPhone || "",
    privateProvider: !!j.privateProvider,
    installEnd: j.installerId === m.id ? j.installEnd : "",
    installTime: j.installTime || "",
    scheduleCompletedOn: j.scheduleCompletedOn || "",
    brand: j.brand || "",
    materialType: j.materialType || "",
    permitReceived: !!j.permitReceived,
    permitNumber: j.permitNumber || "",
    instructions: j.instructions,
    scheduleInstructions: j.scheduleInstructions || "",
    reorder: j.reorder || "",
    attachments: (j.attachments || []).filter((a: any) => a.kind !== "visit"),
    history: j.history || [],
    operations: {
      laborSheets: j.operations?.laborSheets || [],
      leadRenovation: j.operations?.leadRenovation,
      reorders: j.operations?.reorders || [],
      salesKeys: j.operations?.salesKeys,
      report: j.operations?.report,
      reportDraft: j.operations?.reportDraft,
      previousReports: j.operations?.previousReports || [],
      additionalInstallations: (j.operations?.additionalInstallations || []).filter((visit:any)=>(visit.installerId ?? j.installerId)===m.id),
      routing: j.operations?.routing || {},
      remoteCertificates: j.operations?.remoteCertificates || [],
      recoveredCertificates: j.operations?.recoveredCertificates || [],
      recoveredCertificatePhotos: j.operations?.recoveredCertificatePhotos || [],
      services: (j.operations?.services || []).filter(
        (s: any) => s.installerId === m.id,
      ),
    },
  };
}
// Older PROD transitions dropped the active report from the job payload.
async function recoverProductionCertificates(db: ReturnType<typeof database>, jobs: any[]) {
  const candidates = new Map<string, {job: any; submittedAt: string; review: any}>();
  for (const job of jobs) {
    const history = Array.isArray(job.history) ? job.history : [];
    if (!history.some((event: any) => event?.text === "Job moved to PROD; production aging started")) continue;
    const previous = job.operations?.previousReports;
    const saved = new Set([job.operations?.report, ...(Array.isArray(previous) ? previous : [])]
      .filter((report: any) => report?.certificate).map((report: any) => report.submittedAt || report.certificate.signedAt));
    let movedToProduction = false, review: any = null;
    for (const event of history) {
      const text = String(event?.text || "");
      if (text === "Job moved to PROD; production aging started") movedToProduction = true;
      if (text.startsWith("Installer report approved;") && movedToProduction) review = event;
      if (!text.startsWith("Installer submitted ") || !text.includes("with signed digital certificate")) continue;
      if (review && event.at && !saved.has(event.at))
        candidates.set(job.id + ":" + event.at, {job, submittedAt: event.at, review});
      movedToProduction = false;
      review = null;
    }
  }
  if (!candidates.size) return;
  const lookup = Array.from(candidates.values(), ({job, submittedAt}) => ({job_id: job.id, created: submittedAt}));
  // Pass pre-encoded JSON as text so postgres.js does not encode it again.
  const {results} = await db.prepare(
    "SELECT ir.job_id,ir.created,ir.payload FROM installer_reports ir JOIN json_to_recordset(?::text::json) AS lost(job_id text,created text) ON ir.job_id=lost.job_id AND ir.created=lost.created",
  ).bind(JSON.stringify(lookup)).all();
  for (const row of results) {
    const candidate = candidates.get(row.job_id + ":" + row.created);
    const report = storedObject(row.payload);
    if (!candidate || !report.certificate) continue;
    const {job, review} = candidate;
    job.operations ??= {};
    job.operations.recoveredCertificates ??= [];
    job.operations.recoveredCertificatePhotos ??= [];
    job.operations.recoveredCertificatePhotos.push(...(report.attachments || []));
    job.operations.recoveredCertificates.push({
      ...report.certificate, reviewedAt: review.at, reviewedBy: review.by,
    });
  }
}

export async function operationsData(
  m: Member,
  onStep: (step: DashboardStep) => void = () => {},
) {
  if(m.role==='warehouse')throw new ApiError(403,'Use the Warehouse workspace.');
  const db = database(),
    today = localDay();
  onStep("jobs-query");
  const rows = await db
    .prepare(
      "SELECT j.payload,j.version,c.payload AS record FROM jobs j LEFT JOIN customer_records c ON c.job_id=j.id ORDER BY j.updated DESC",
    )
    .all();
  onStep("jobs-decode");
  const all = rows.results.map((r: any) => ({
    ...withCustomerRecord(storedObject(r.payload), r.record),
    version: r.version,
  }));
  // A representative's saved contact is authoritative across their jobs.
  // Older job snapshots must not restore a typo or an intentionally cleared email.
  const savedSalesReps = (
    await db.prepare("SELECT payload FROM production.operations_config WHERE id LIKE 'sales-rep:%'").all()
  ).results.map((r:any)=>storedSalesRep(r.payload)).filter(rep => typeof rep.name === "string" && rep.name.trim());
  const salesRepContacts = new Map<string,any>(savedSalesReps.map((rep:any)=>[choiceKey(rep.name),rep]));
  for(const job of all){
    const contact=salesRepContacts.get(choiceKey(job.salesRep||''));
    if(typeof contact?.email==='string')job.salesRepEmail=contact.email;
  }
  onStep("installer-view");
  const visibleJobs = all.filter((j: any) => m.role !== "installer" || installerVisible(m, j));
  try {
    await recoverProductionCertificates(db, visibleJobs);
  } catch (error) {
    console.error("Historical certificate lookup failed", {
      code: error && typeof error === "object" && "code" in error ? error.code : undefined,
    });
  }
  const jobs = visibleJobs.map((j: any) => publicJob(m, j));
  onStep("team");
  const team =
    m.role === "installer"
      ? []
      : (
          await db
            .prepare(
              "SELECT id,name,role,active,installer_code FROM members ORDER BY name",
            )
            .all()
        ).results;
  const warnings: string[] = [];
  let surveys: any[] = [],
    config: any = null,
    metrics: any = null,
    crewColors: any = {};
  onStep("surveys");
  surveys =
    m.role === "installer"
      ? (
          await db
            .prepare(
              `SELECT * FROM (${currentSurveysSQL}) current_surveys WHERE installer_id=? ORDER BY completed_on DESC`,
            )
            .bind(m.id)
            .all()
        ).results
      : (
          await db
            .prepare(
              `SELECT * FROM (${currentSurveysSQL}) current_surveys ORDER BY completed_on DESC`,
            )
            .all()
        ).results;
  surveys = surveys.map(normalizedSurvey);
  if (m.role !== "installer") {
    onStep("bonus-settings");
    config = (
      await db
        .prepare("SELECT payload FROM production.operations_config WHERE id=?")
        .bind(bonusPeriod(today).end)
        .first()
    )?.payload;
    if (config != null) {
      try {
        const parsed = configSchema.safeParse(storedObject(config));
        if (!parsed.success) throw new TypeError("Invalid bonus settings");
        config = parsed.data;
      } catch {
        config = null;
        warnings.push(
          "Bonus settings need review. The bonus estimate is unavailable. Admin can correct the targets in Settings.",
        );
      }
    }
    onStep("bonus-metrics");
    metrics = bonusMetrics(all, surveys, config, today);
    onStep("crew-colors");
    const savedCrewColors = (
      await db
        .prepare("SELECT payload FROM production.operations_config WHERE id=?")
        .bind(`crew-colors:${m.id}`)
        .first()
    )?.payload;
    if (savedCrewColors != null) {
      try {
        const decoded = storedObject(savedCrewColors);
        crewColors =
          decoded && typeof decoded === "object" && !Array.isArray(decoded)
            ? decoded
            : {};
      } catch {
        crewColors = {};
        warnings.push(
          "Your saved crew colors could not be read. Choose the colors again and save them.",
        );
      }
    }
    if (!reviewer(m)) {
      delete metrics.estimate;
      config = null;
    }
  } else metrics = bonusMetrics([], surveys, null, today);
  onStep("settings-history");
  const bonusConfigs =
    m.role === "admin"
      ? (
          await db
            .prepare(
              "SELECT payload FROM production.operations_config WHERE id NOT LIKE 'crew-colors:%' AND id NOT LIKE 'certificate-link:%' AND id NOT LIKE 'route-plan:%' AND id NOT LIKE 'routing-warehouse:%' ORDER BY id DESC",
            )
            .all()
        ).results.flatMap((r: any) => {
          try {
            const parsed = configSchema.safeParse(storedObject(r.payload));
            return parsed.success ? [parsed.data] : [];
          } catch {
            return [];
          }
        })
      : [];
  let bonusSnapshots: any[] = [];
  if (reviewer(m)) {
    try {
      bonusSnapshots = (
        await db
          .prepare(
            "SELECT payload FROM production.bonus_snapshots ORDER BY period_end DESC",
          )
          .all()
      ).results.map((r: any) => storedObject(r.payload));
    } catch {
      warnings.push(
        "Bonus history is unavailable. Check the bonus snapshot migration.",
      );
    }
  }
  const daysOff = (
    await db
      .prepare(
        "SELECT payload FROM production.operations_config WHERE id LIKE 'day-off:%'",
      )
      .all()
  ).results
    .map((r: any) => storedObject(r.payload))
    .filter((r: any) => m.role !== "installer" || r.installerId === m.id);
  const savedDepartments =
    m.role === "installer"
      ? []
      : (
          await db
            .prepare(
              "SELECT payload FROM production.operations_config WHERE id LIKE 'building-department:%'",
            )
            .all()
        ).results.map((r: any) => storedObject(r.payload).name);
  const buildingDepartments =
    m.role === "installer"
      ? []
      : uniqueChoices([
          ...savedDepartments,
          ...all.map((j: any) => j.buildingDepartment),
        ]);
  const savedCities =
    m.role === "installer"
      ? []
      : (
          await db
            .prepare(
              "SELECT payload FROM production.operations_config WHERE id LIKE 'city:%'",
            )
            .all()
        ).results.map((r: any) => storedObject(r.payload).name);
  const cities =
    m.role === "installer"
      ? []
      : cityDropdownChoices([...savedCities, ...all.map((j: any) => j.city)]);
  const salesReps: any[] = [];
  if (m.role !== "installer") {
    const saved = savedSalesReps;
    const byName = new Map<string, any>();
    for (const j of all) {
      if (j.salesRep?.trim()) {
        const name = cleanChoice(j.salesRep),
          key = choiceKey(name),
          previous = byName.get(key);
        byName.set(key, {
          name: choiceName(previous?.name, name),
          phone: previous?.phone || j.salesRepPhone || "",
          email: previous?.email || j.salesRepEmail || "",
        });
      }
    }
    for (const rep of saved)
      if (rep.name) {
        const name = cleanChoice(rep.name),
          key = choiceKey(name),
          previous = byName.get(key);
        byName.set(key, {
          name: choiceName(previous?.name, name),
          phone: rep.phone || previous?.phone || "",
          email: rep.email ?? previous?.email ?? "",
        });
      }
    salesReps.push(
      ...Array.from(byName.values())
        .filter((rep) => allowedSalesRep(rep.name) && !saved.some((entry:any)=>choiceKey(entry.name||"")===choiceKey(rep.name)&&(entry.inactive||entry.deleted)))
        .sort((a, b) => a.name.localeCompare(b.name)),
    );
  }
  const ownProfile = await db
    .prepare("SELECT profile_details,installer_code FROM members WHERE id=?")
    .bind(m.id)
    .first();
  if (ownProfile)
    ownProfile.profile_details = readProfileDetails(ownProfile.profile_details);
  return {
    leadInstallers: reviewer(m)?(await db.prepare("SELECT id,name,active,profile_details,installer_code FROM members WHERE role='installer' ORDER BY name").all()).results.map((row:any)=>{const p=readProfileDetails(row.profile_details);return {id:row.id,name:row.name,active:row.active,renovatorName:p.leadInstallerName||row.name,renovatorId:p.contractorNumber||row.installer_code||'',epaCertification:p.epaCertification||''};}):[],
    leadProfile: {
      savedDrawnSignature:
        ownProfile?.profile_details?.savedDrawnSignature || "",
      renovatorName: ownProfile?.profile_details?.leadInstallerName || m.name,
      renovatorId:
        ownProfile?.profile_details?.contractorNumber ||
        ownProfile?.installer_code ||
        "",
      epaCertification: ownProfile?.profile_details?.epaCertification || "",
      savedSignature: ownProfile?.profile_details?.savedSignature || "",
    },
    cities,
    salesReps,
    buildingDepartments,
    daysOff,
    bonusSnapshots,
    warnings,
    bonusConfigs,
    me: m,
    jobs,
    team,
    today,
    metrics,
    surveys,
    config: reviewer(m) ? config : null,
    crewColors,
    canEdit: hasJobEditPermission(m),
    canReview: reviewer(m),
  };
}

// Drafts deliberately update the latest locked job instead of requiring the
// page's version. A background save must not fail just because another photo
// or the customer signature was saved a moment earlier.
export async function saveReportDraft(m: Member, input: any) {
  if (m.role === "warehouse") throw new ApiError(403, "Use the Warehouse workspace.");
  const certificateOnly = input.certificateOnly === true;
  const draft = parse(reportDraftSchema, certificateOnly ? {...input.data, attachments: []} : input.data),
    db = database(),
    at = new Date().toISOString();
  return db.transaction(async (tx) => {
    const row = await tx
      .prepare("SELECT payload,version FROM jobs WHERE id=? FOR UPDATE")
      .bind(String(input.jobId || ""))
      .first();
    assert(row, "Job not found.", 404);
    const j = storedObject(row.payload),
      o = j.operations || {};
    assert(
      reviewer(m) || (m.role === "installer" && installerVisible(m, j)),
      "Only the assigned installer, Field Supervisor or Administrator can save this completion draft.",
    );
    assert(!o.report?.pending, "A completed report is already awaiting review.", 409);
    assert(!draft.backordered || (draft.status === "Incomplete" && j.stage !== "SVC"), "Backorders apply only to incomplete installation results.", 400);
    const expectedType = j.stage === "SVC" ? "Service" : draft.status;
    assert(!draft.omitLabor || j.stage === "SVC", "Labor can only be omitted for service work.", 400);
    assert(!draft.omitLabor || !(o.laborSheets || []).some((s:any) => s.status === "Submitted"), "Return the submitted labor sheet before omitting labor.", 409);
    if (certificateOnly) assert(draft.certificate?.confirmed, "Accept the certificate before saving sign-off.", 400);
    if (draft.certificate)
      assert(
        draft.certificate.type === expectedType,
        `Complete the digital ${expectedType.toLowerCase()} certificate.`,
        400,
      );
    const rejectedPhotos: typeof draft.attachments = [];
    for (const a of draft.attachments || []) {
      const file = await tx
        .prepare("SELECT * FROM attachment_uploads WHERE key=? AND status='ready'")
        .bind(a.key)
        .first();
      if (!(
        a.key.startsWith(`jobs/${j.id}/${a.kind}/`) &&
          file?.job_id === j.id &&
          file?.kind === a.kind &&
          file?.member_id === m.id
      )) rejectedPhotos.push(a);
    }
    o.reportDraft = {
      ...draft,
      // Sign-off can precede photos and does not replace saved uploads.
      attachments: certificateOnly ? (o.reportDraft?.attachments || []) : (draft.attachments || []).filter(a => !rejectedPhotos.includes(a)),
      savedAt: at,
      savedBy: m.id,
      savedByName: m.name,
    };
    j.operations = o;
    await tx
      .prepare("UPDATE jobs SET payload=?,version=version+1,updated=? WHERE id=?")
      .bind(JSON.stringify(j), at, j.id)
      .run();
    return { draft: o.reportDraft, rejectedPhotos, version: Number(row.version) + 1 };
  });
}
// All job changes lock the row and compare versions inside one transaction. Side effects are queued with the change.
export async function operation(m: Member, input: any) {
  if(m.role==='warehouse')throw new ApiError(403,'Use the Warehouse workspace.');
  const db = database(),
    at = new Date().toISOString(),
    today = localDay(),
    push: string[] = [],
    emails: string[] = [];
  const action = String(input.action || "");
  if (action === "bulkClearApprovals") return bulkClearApprovals(m, input.data?.selected, at);
  if (action === "linkAccount" || action === "unlinkAccount") {
    assert(hasJobEditPermission(m), "Job editing permission required.");
    const source = parse(z.string().uuid(), input.jobId);
    const byCustomerId = action === "linkAccount" && input.data?.targetCustomerId !== undefined;
    await db.transaction(async (tx) => {
      await tx.prepare('SELECT pg_advisory_xact_lock(820261029)').first();
      let target: string;
      if (byCustomerId) {
        const customerId = parse(z.string().trim().min(1).max(80), input.data.targetCustomerId);
        const matches = (await tx.prepare("SELECT id FROM jobs WHERE payload::jsonb->>'number'=? LIMIT 2").bind(customerId).all()).results;
        assert(matches.length > 0, "Customer ID not found. Check the number and try again.", 404);
        assert(matches.length === 1, "More than one account has that Customer ID. Resolve the duplicate before linking.", 409);
        target = matches[0].id;
      } else {
        target = parse(z.string().uuid(), input.data?.targetId);
      }
      assert(source !== target, "Choose a different account.", 400);
      // Lock both rows in a stable order to prevent cross-link deadlocks.
      const ids = [source, target].sort(),
        rows: any[] = [];
      for (const id of ids)
        rows.push(
          await tx
            .prepare("SELECT payload,version FROM jobs WHERE id=? FOR UPDATE")
            .bind(id)
            .first(),
        );
      assert(
        rows.every(Boolean),
        "Account not found. Refresh the job list.",
        404,
      );
      assert(
        rows[ids.indexOf(source)].version === input.version,
        "This job changed. Refresh and try again.",
        409,
      );
      let permit:Record<string,any> = {}, copied:Record<string,any> = {};
      if (action === "linkAccount") {
        const fromIndex = ids.indexOf(target), currentIndex = ids.indexOf(source);
        const readAccount = async (index:number) => withCustomerRecord(storedObject(rows[index].payload),
          (await tx.prepare("SELECT payload FROM customer_records WHERE job_id=?").bind(ids[index]).first())?.payload);
        const from = await readAccount(fromIndex), current = await readAccount(currentIndex);
        permit = preferredLinkedPermit(from, current);
        if (!byCustomerId) {
          copied = linkedAccountValues(from, ["admin", "production_assistant"].includes(m.role));
          for (const key of linkedPermitFields) delete copied[key];
        }
      }
      for (let i = 0; i < ids.length; i++) {
        const job = storedObject(rows[i].payload), other = ids[1 - i];
        const links = new Set<string>(Array.isArray(job.linkedAccountIds) ? job.linkedAccountIds : []);
        if (action === "linkAccount") {
          links.add(other);
          const values = ids[i] === source ? {...copied,...permit} : permit;
          // Validate only copied fields so legacy workflow status codes remain intact.
          for (const [key, value] of Object.entries(values)) {
            job[key] = parse((fieldsSchema.shape as any)[key], value === null && key !== "amount" && key !== "contractAmount" ? undefined : value);
          }
        } else links.delete(other);
        job.linkedAccountIds = [...links];
        const otherJob = storedObject(rows[1 - i].payload);
        job.history = [
          {
            at,
            by: m.name,
            text: `${action === "linkAccount" ? "Linked" : "Unlinked"} customer account #${otherJob.number}${action === "linkAccount" ? (byCustomerId ? "; shared permit details" : ids[i] === source ? "; copied account information and permit details" : "") : ""}`,
          },
          ...(job.history || []),
        ];
        await tx
          .prepare(
            "UPDATE jobs SET payload=?,version=version+1,updated=? WHERE id=?",
          )
          .bind(JSON.stringify(job), at, ids[i])
          .run();
      }
    });
    return;
  }
  if (action === "dayOff") {
    assert(
      m.role === "installer" || hasJobEditPermission(m),
      "Job editing permission required.",
    );
    const v = parse(
      z.object({
        installerId: z.string(),
        date: optionalDate,
        off: z.boolean(),
      }),
      input.data,
    );
    assert(v.date, "Choose a date.", 400);
    assert(
      m.role !== "installer" || v.installerId === m.id,
      "You may only change your own days off.",
    );
    await db.transaction(async (tx) => {
      const crew = await tx
        .prepare(
          "SELECT name FROM members WHERE id=? AND role='installer' AND active=1 FOR UPDATE",
        )
        .bind(v.installerId)
        .first();
      assert(crew, "Select an active installer.", 400);
      if (v.off) {
        const jobs = (
          await tx.prepare("SELECT payload FROM jobs").all()
        ).results.map((r: any) => storedObject(r.payload));
        assert(
          !jobs.some(
            (j: any) =>
              (j.installerId === v.installerId &&
                installAppointments(j, [v.date!]).length) ||
              (j.operations?.services || []).some(
                (s: any) =>
                  s.installerId === v.installerId && s.date === v.date,
              ),
          ),
          "A job is already scheduled on this date. Have the office reschedule it before marking the day off.",
          409,
        );
      }
      const key = `day-off:${v.installerId}:${v.date}`;
      if (v.off)
        await tx
          .prepare(
            "INSERT INTO production.operations_config(id,payload,updated_by,updated) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET payload=EXCLUDED.payload,updated_by=EXCLUDED.updated_by,updated=EXCLUDED.updated",
          )
          .bind(
            key,
            JSON.stringify({
              installerId: v.installerId,
              date: v.date,
              crew: crew.name,
            }),
            m.id,
            at,
          )
          .run();
      else
        await tx
          .prepare("DELETE FROM production.operations_config WHERE id=?")
          .bind(key)
          .run();
    });
    return;
  }
  if (action === "configure") {
    assert(m.role === "admin", "Administrator access required.");
    const c = parse(configSchema, input.data);
    await db
      .prepare(
        "INSERT INTO production.operations_config (id,payload,updated_by,updated) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET payload=EXCLUDED.payload,updated_by=EXCLUDED.updated_by,updated=EXCLUDED.updated",
      )
      .bind(c.period, JSON.stringify(c), m.id, at)
      .run();
    return;
  }
  if(action==='deleteSurvey'){
    assert(m.role==='admin','Administrator access required.');
    const v=parse(z.object({id:z.string().min(1),expectedDate:z.string(),expectedRatings:z.array(z.number().nullable()).length(4)}),input.data);
    await db.transaction(async tx=>{
      const old=await tx.prepare('SELECT * FROM production.operations_surveys WHERE id=? FOR UPDATE').bind(v.id).first();assert(old,'Survey not found.',404);
      const previous=normalizedSurvey(old);assert(previous.completed_on===v.expectedDate&&JSON.stringify(previous.ratings)===JSON.stringify(v.expectedRatings),'This survey changed. Refresh and review the latest values.',409);
      await tx.prepare('INSERT INTO account_audit(id,actor_id,member_id,action,created) VALUES(?,?,?,?,?)').bind(crypto.randomUUID(),m.id,old.installer_id,JSON.stringify({action:'GQ survey deleted',survey:previous}),at).run();
      await tx.prepare('DELETE FROM production.operations_surveys WHERE id=?').bind(v.id).run();
    });return;
  }
  if (action === "editSurvey") {
    assert(m.role === "admin", "Administrator access required.");
    const v = parse(
      z.object({
        id: z.string().min(1),
        completedOn: optionalDate,
        ratings: z.array(z.number().int().min(1).max(5).nullable()).length(4),
        reason: z.string().trim().min(1).max(1000),
        expectedDate: z.string(),
        expectedRatings: z.array(z.number().nullable()).length(4),
      }),
      input.data,
    );
    assert(
      v.completedOn && v.completedOn <= today,
      "Enter a valid survey date that is not in the future.",
      400,
    );
    assert(
      v.ratings.some((x) => x !== null),
      "Enter at least one rating.",
      400,
    );
    await db.transaction(async (tx) => {
      const old = await tx
        .prepare(
          "SELECT * FROM production.operations_surveys WHERE id=? FOR UPDATE",
        )
        .bind(v.id)
        .first();
      assert(old, "Survey not found.", 404);
      const previous = normalizedSurvey(old);
      assert(
        previous.completed_on === v.expectedDate &&
          JSON.stringify(previous.ratings) ===
            JSON.stringify(v.expectedRatings),
        "This survey changed. Refresh and review the latest values.",
        409,
      );
      await tx
        .prepare(
          "UPDATE production.operations_surveys SET ratings=?::jsonb,completed_on=? WHERE id=?",
        )
        .bind(JSON.stringify(v.ratings), v.completedOn, v.id)
        .run();
      await tx
        .prepare(
          "INSERT INTO account_audit(id,actor_id,member_id,action,created) VALUES(?,?,?,?,?)",
        )
        .bind(
          crypto.randomUUID(),
          m.id,
          old.installer_id,
          JSON.stringify({
            action: "GQ survey edited",
            surveyId: v.id,
            reason: v.reason,
            before: {
              ratings: previous.ratings,
              completedOn: previous.completed_on,
            },
            after: { ratings: v.ratings, completedOn: v.completedOn },
          }),
          at,
        )
        .run();
    });
    return;
  }
  if (action === "survey") {
    assert(reviewer(m), "Field supervisor or administrator access required.");
    const s = parse(surveySchema, input.data);
    assert(s.completedOn <= today, "Survey date cannot be in the future.", 400);
    assert(
      await db
        .prepare("SELECT id FROM members WHERE id=? AND role='installer'")
        .bind(s.installerId)
        .first(),
      "Select an installer.",
      400,
    );
    await db.transaction(async tx => {
    await tx.prepare('SELECT pg_advisory_xact_lock(820261021)').run();
    const existing = await tx.prepare('SELECT id FROM production.operations_surveys WHERE TRIM(customer_id)=? LIMIT 1').bind(s.customerId.trim()).first();
    assert(!existing,'A quality survey has already been recorded for this customer. An administrator can edit the existing score for a resurvey.',409);
    const r = await tx
      .prepare(
        "INSERT INTO production.operations_surveys (id,external_id,customer_id,installer_id,completed_on,ratings,entered_by,created) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(external_id) DO NOTHING",
      )
      .bind(
        crypto.randomUUID(),
        s.externalId,
        s.customerId.trim(),
        s.installerId,
        s.completedOn,
        JSON.stringify(s.ratings),
        m.id,
        at,
      )
      .run();
    assert(
      r.meta.changes,
      "That survey reference has already been recorded.",
      409,
    );
    });
    return;
  }
  if (action === "crewColors") {
    assert(
      m.role !== "installer",
      "Installer accounts cannot change crew colors.",
    );
    const colors = parse(
      z.record(z.string(), z.string().regex(/^#[0-9a-f]{6}$/i)),
      input.data,
    );
    const installers = (
      await db
        .prepare("SELECT id FROM members WHERE role='installer' AND active=1")
        .all()
    ).results.map((v: any) => v.id);
    assert(
      Object.keys(colors).every((id) => installers.includes(id)),
      "Crew colors may only be assigned to active installers.",
      400,
    );
    await db
      .prepare(
        "INSERT INTO production.operations_config (id,payload,updated_by,updated) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET payload=EXCLUDED.payload,updated_by=EXCLUDED.updated_by,updated=EXCLUDED.updated",
      )
      .bind(`crew-colors:${m.id}`, JSON.stringify(colors), m.id, at)
      .run();
    return;
  }
  if (action === "agingDates") {
    assert(reviewer(m), "Field Supervisor or Administrator access required.");
    const batch = parse(
      z.object({
        reference: z.string().trim().min(1).max(500),
        rows: z
          .array(
            z.object({
              id: z.string().uuid(),
              version: z.number().int(),
              key: z.enum(["received", "installed", "incompleteSince"]),
              date: optionalDate,
            }),
          )
          .min(1)
          .max(100),
      }),
      input.data,
    );
    assert(
      new Set(batch.rows.map((r) => r.id)).size === batch.rows.length,
      "Each job may appear only once.",
      400,
    );
    await db.transaction(async (tx) => {
      for (const r of [...batch.rows].sort((a, b) =>
        a.id.localeCompare(b.id),
      )) {
        assert(
          r.date && r.date <= today,
          "Enter valid dates no later than today.",
          400,
        );
        const row = await tx
          .prepare("SELECT payload,version FROM jobs WHERE id=? FOR UPDATE")
          .bind(r.id)
          .first();
        assert(
          row && row.version === r.version,
          "A job changed. Refresh the date editor and review your entries before retrying.",
          409,
        );
        const job = storedObject(row.payload);
        const expected =
          job.stage === "Received"
            ? "received"
            : ["Production", "InProgress"].includes(job.stage)
              ? "installed"
              : job.stage === "Incomplete"
                ? "incompleteSince"
                : null;
        assert(
          r.key === expected && !isPurchaseOrder(job),
          "Only the current aging date of an eligible job may be edited here.",
          400,
        );
        const old = job[r.key];
        job[r.key] = r.date;
        if (r.key === "incompleteSince") job.reorderDate = r.date;
        job.history = [
          {
            at,
            by: m.name,
            text: `Aging date corrected: ${r.key} ${old || "unknown"} → ${r.date}. Source: ${batch.reference}`,
          },
          ...(job.history || []),
        ];
        await tx
          .prepare(
            "UPDATE jobs SET payload=?,version=version+1,updated=? WHERE id=?",
          )
          .bind(JSON.stringify(job), at, r.id)
          .run();
      }
    });
    return;
  }
  if (action === "create" && input.data.serviceCompletionJob === true) {
    assert(hasJobEditPermission(m), "Job editing permission required.");
    const number = parse(z.string().trim().min(1).max(80), input.data.number);
    const existing = await db
      .prepare("SELECT id,version FROM jobs WHERE payload::jsonb->>'number'=?")
      .bind(number)
      .all();
    assert(
      existing.results.length <= 1,
      "Multiple accounts match this Customer ID. Open the correct job file.",
      409,
    );
    if (existing.results.length) {
      const row = existing.results[0];
      return operation(m, {
        action: "serviceIntake",
        jobId: row.id,
        version: row.version,
        data: input.data,
      });
    }
  }
  await db.transaction(async (tx) => {
    if(['create','edit','permit'].includes(action))await tx.prepare('SELECT pg_advisory_xact_lock(820261029)').first();
    let linkedPermitAccounts:any[] = [];
    if (action === "permit") {
      assert(hasJobEditPermission(m), "Job editing permission required.");
      linkedPermitAccounts = await lockLinkedPermitAccounts(tx, String(input.jobId || ""));
    }
    let j: any,
      version = 0;
    if (action === "create") {
      assert(
        hasJobEditPermission(m),
        "Your account needs job editing permission.",
      );
      const requestedLink = parse(
        z.string().trim().max(80).default(""),
        input.data.linkedCustomerId,
      );
      let inherited: any = {};
      if (requestedLink) {
        const matches = (
          await tx
            .prepare(
              "SELECT j.payload,c.payload AS record FROM jobs j LEFT JOIN customer_records c ON c.job_id=j.id WHERE j.payload::jsonb->>'number'=?",
            )
            .bind(requestedLink)
            .all()
        ).results;
        assert(
          matches.length === 1,
          matches.length
            ? "More than one account has that Customer ID. Link the specific job after saving."
            : "Customer ID not found. Correct it or leave the link field blank.",
          400,
        );
        inherited = linkedAccountValues(
          withCustomerRecord(
            storedObject(matches[0].payload),
            matches[0].record,
          ),
        );
      }
      // Submitted form values win, allowing review and corrections before saving.
      const f = parse(
        fieldsSchema,
        normalizeStoredCustomerFields({
          ...inherited,
          ...input.data,
          ...(input.data.serviceCompletionJob === true ? { amount: 0 } : {}),
        }),
      );
      // Serialize manual customer creation; older duplicate IDs remain readable for reconciliation.
      await tx.prepare("LOCK TABLE jobs IN SHARE ROW EXCLUSIVE MODE").run();
      assert(
        !(await tx
          .prepare("SELECT id FROM jobs WHERE payload::jsonb->>'number'=?")
          .bind(f.number)
          .first()),
        "This customer ID already exists. Open its job file.",
        409,
      );
      j = {
        ...f,
        id: crypto.randomUUID(),
        attachments: [],
        history: [],
        operations: {},
        install: "",
        installerId: null,
      };
      const linkedCustomerId = parse(
        z.string().trim().max(80).default(""),
        input.data.linkedCustomerId,
      );
      if (linkedCustomerId) {
        assert(
          linkedCustomerId !== f.number,
          "Link to a different customer ID.",
          400,
        );
        const matches = (
          await tx
            .prepare(
              "SELECT id,payload FROM jobs WHERE payload::jsonb->>'number'=?",
            )
            .bind(linkedCustomerId)
            .all()
        ).results;
        assert(
          matches.length === 1,
          matches.length
            ? "More than one account has that Customer ID. Link the specific job after saving."
            : "Customer ID not found. Correct it or leave the link field blank.",
          400,
        );
        const target = matches[0],
          other = storedObject(target.payload);
        Object.assign(other, preferredLinkedPermit(j, inherited));
        j.linkedAccountIds = [target.id];
        other.linkedAccountIds = [
          ...new Set([...(other.linkedAccountIds || []), j.id]),
        ];
        other.history = [
          { at, by: m.name, text: `Linked customer account #${f.number}` },
          ...(other.history || []),
        ];
        j.history = [
          {
            at,
            by: m.name,
            text: `Linked customer account #${linkedCustomerId}`,
          },
        ];
        await tx
          .prepare(
            "UPDATE jobs SET payload=?,version=version+1,updated=? WHERE id=?",
          )
          .bind(JSON.stringify(other), at, target.id)
          .run();
      }
      assert(
        f.stage === "Ordered",
        "New customer jobs must begin in ORD status.",
        400,
      );
      assert(
        !f.noPermitRequired || !f.permitReceived,
        "Choose No Permit Required or Permit Received, not both.",
        400,
      );
      assert(
        !f.permitReceived || !!f.permitNumber,
        "Enter a permit number when Permit Received is checked.",
        400,
      );
      if (input.data.materialReceipt) {
        const receipt = parse(receiveItemsSchema, input.data.materialReceipt);
        assert(
          receipt.received <= today,
          "Materials received date cannot be in the future.",
          400,
        );
        assert(
          receipt.materials.every((v) =>
            allowedMaterials(f.product || "Windows").includes(v.materialType),
          ),
          "Windows/SPD, Entry Doors, and Diamond Screens must be received on separate accounts.",
          400,
        );
        Object.assign(j, {
          received: receipt.received,
          stage: "Received",
          materials: receipt.materials,
          bay: receipt.materials.map((v) => v.bay).join(", "),
          brand: receipt.materials[0].brand,
          materialType: receipt.materials[0].materialType,
        });
      } else {
        j.received = "";
      }
      if (f.serviceCompletionJob) {
        j.stage = "SVC";
        j.amount = 0;
        j.received = "";
        j.installed = "";
        j.incompleteSince = "";
        j.operations.historicalCompletion = true;
      }
      assert(
        [f.received, f.installed, f.incompleteSince].every(
          (d) => !d || d <= today,
        ),
        "Historical dates cannot be in the future.",
        400,
      );
    } else {
      const row = await tx
        .prepare("SELECT payload,version FROM jobs WHERE id=? FOR UPDATE")
        .bind(String(input.jobId || ""))
        .first();
      assert(row, "Job not found.", 404);
      j = JSON.parse(row.payload);
      version = row.version;
      j = withCustomerRecord(
        j,
        (
          await tx
            .prepare("SELECT payload FROM customer_records WHERE job_id=?")
            .bind(j.id)
            .first()
        )?.payload,
      );
      if(j.salesRep?.trim()){
        const contactRow=await tx.prepare("SELECT payload FROM production.operations_config WHERE id=?")
          .bind("sales-rep:"+choiceKey(j.salesRep)).first();
        const contact=contactRow?storedSalesRep(contactRow.payload):null;
        if(typeof contact?.email==='string')j.salesRepEmail=contact.email;
      }
      assert(
        // Reports append a new result to the locked, current job; they do not
        // replace job information. Draft/photo/labor saves may advance its
        // version while the installer is completing the form. The report
        // branch below rechecks assignment, pending results and all inputs.
        action === "report" || input.version === version,
        "This job changed. Refresh and try again.",
        409,
      );
      assert(
        m.role !== "installer" || installerVisible(m, j),
        "This job is not assigned to you.",
      );
    }
    const o = j.operations || {};
    j.operations = o;
    let history = action;
    const startProduction = () => {
      if (o.report) o.previousReports = [...(o.previousReports || []), o.report];
      o.report = null;
      j.stage = "Production";
      j.installed = today;
      history = "Job moved to PROD; production aging started";
    };
    const alert = async (recipient: string, message: string) => {
      if (!recipient) return;
      const id = crypto.randomUUID();
      await tx
        .prepare(
          "INSERT INTO notifications(id,recipient_id,job_id,message,created,push_status) VALUES(?,?,?,?,?,'pending')",
        )
        .bind(id, recipient, j.id, message, at)
        .run();
      push.push(id);
    };
    const notifyReport = async (message: string, certificate?:any, measurementSurvey?: {stars:number;notes?:string}) => {
      const branded = certificate ? salesResultEmail(j,certificate,env.APP_URL || "https://productiondesk.app", measurementSurvey) : null;
      await alert(j.supervisorId, message);
      if (j.salesRepEmail) {
        const id = crypto.randomUUID();
        await tx
          .prepare(
            "INSERT INTO production.operations_email(id,recipient,subject,body,status,created,updated) VALUES(?,?,?,?,?,?,?)",
          )
          .bind(
            id,
            j.salesRepEmail,
            branded?.subject || `Production Desk · ${j.customer} · Job ${j.number}`,
            branded?.html || message + "\n\nContact the field supervisor for details.",
            "pending",
            at,
            at,
          )
          .run();
        emails.push(id);
      }
    };
    const installer = async (id: string) => {
      const v = await tx
        .prepare(
          "SELECT id,name FROM members WHERE id=? AND role='installer' AND active=1 FOR UPDATE",
        )
        .bind(id)
        .first();
      assert(v, "Select an active installer.", 400);
      return v;
    };
    const checkSupervisor = async () => {
      if (j.installerId) {
        const crew = await tx
          .prepare(
            "SELECT supervisor_id FROM members WHERE id=? AND role='installer'",
          )
          .bind(j.installerId)
          .first();
        assert(
          crew?.supervisor_id,
          "Assign a Field Supervisor in the installer profile first.",
          400,
        );
        j.supervisorId = crew.supervisor_id;
      } else if (!j.supervisorId) {
        j.supervisor = "";
        return;
      }
      const s = await tx
        .prepare(
          "SELECT id,name FROM members WHERE id=? AND role IN ('admin','supervisor') AND active=1",
        )
        .bind(j.supervisorId)
        .first();
      assert(s, "Select an active field supervisor or administrator.", 400);
      j.supervisor = s.name;
    };
    const checkAvailability = async (
      id: string,
      start: string,
      end = start,
    ) => {
      const off = (
        await tx
          .prepare(
            "SELECT payload FROM production.operations_config WHERE id LIKE ?",
          )
          .bind(`day-off:${id}:%`)
          .all()
      ).results.map((r: any) => storedObject(r.payload));
      assert(
        !off.some(
          (r: any) =>
            installAppointments({ install: start, installEnd: end }, [r.date])
              .length,
        ),
        "This installer is marked NOT WORKING on one of the selected dates. Choose another day or installer.",
        409,
      );
    };
    const checkOverlap = (others: any[], start: string, end: string) => {
      assert(!others.some(visit => start <= (visit.installEnd || visit.install) && end >= visit.install),
        "These dates overlap another appointment for this job.", 400);
    };
    const confirmSchedule = async (s: any) => {
      const additional = o.additionalInstallations || [];
      const replaceIndex = s.replaceDate ? additional.findIndex((visit:any)=>visit.install===s.replaceDate) : -1;
      const add = s.dateAction === "add";
      const secondary = add || replaceIndex >= 0;
      const end = s.endDate || s.date;
      assert(!s.replaceDate || replaceIndex >= 0, "That appointment no longer exists. Refresh and try again.", 409);
      if (secondary && s.workType !== "Completion") {
        assert(j.install, "Schedule the original installation before adding another date.", 400);
      }
      const otherVisits = [...(secondary && j.install ? [j] : []), ...additional.filter((_:any,index:number)=>index!==replaceIndex)];
      checkOverlap(otherVisits, s.date, end);
      if (secondary) {
        const crew = s.installerId ? await installer(s.installerId) : null;
        if (crew) await checkAvailability(crew.id,s.date,end);
        const visit = {...(s.workType || additional[replaceIndex]?.workType ? {workType:s.workType || additional[replaceIndex].workType} : {}),installerId:s.installerId,crew:crew?.name||"Unassigned",supervisorId:crew?.supervisor_id||"",install:s.date,installEnd:end,installTime:s.time||"",installPeriod:s.period,stopNumber:s.stop,scheduleInstructions:s.additionalInstructions||""};
        o.additionalInstallations = add ? [...additional,visit] : additional.map((old:any,index:number)=>index===replaceIndex?visit:old);
        o.pendingSchedule = null;
        if (!add) o.routing = {};
        if(s.installerId && end>=today) await alert(s.installerId,`Job #${j.number}: additional appointment scheduled for ${s.date}.`);
        return;
      }
      if (j.stage === "Closed") j.stage = "SVC";
      const i = s.installerId ? await installer(s.installerId) : null;
      if (i) {
        await checkAvailability(i.id, s.date, s.endDate || s.date);
        j.installerId = i.id;
        await checkSupervisor();
      } else {
        j.installerId = "";
        j.supervisorId = "";
        j.supervisor = "";
      }
      o.routing = {};
      j.install = s.date;
      j.installEnd = s.endDate || s.date;
      j.installTime = s.time || "";
      j.scheduleCompletedOn = "";
      j.installPeriod = s.time
        ? Number(s.time.slice(0, 2)) < 12
          ? "AM"
          : "PM"
        : s.period;
      j.stopNumber = s.stop;
      j.crew = i?.name || "Unassigned";
      j.scheduleInstructions = s.additionalInstructions || "";
      if (s.instructions !== undefined) j.instructions = s.instructions;
      o.pendingSchedule = null;
      if(m.id!==i?.id) await alert(m.id, `✓ ${j.customer} (#${j.number}) saved to the schedule for ${s.date}.`);
      if (i && (s.endDate || s.date) >= today)
        await alert(
          i.id,
          `Job #${j.number} added to your calendar for ${s.date}${s.endDate && s.endDate !== s.date ? " through " + s.endDate : ""} ${s.time ? hourLabel(s.time) : s.period}, stop ${s.stop}: ${j.customer}.`,
        );
    };
    const addService = async (r: any, id: string) => {
      assert(["Closed", "SVC"].includes(j.stage), "Only COMP or SVC jobs can schedule service.", 400);
      const i = await installer(r.installerId || "");
      await checkAvailability(i.id, r.serviceDate);
      o.services = [
        ...(o.services || []),
        {
          id,
          date: r.serviceDate,
          period: r.period,
          installerId: i.id,
          crew: i.name,
          details: r.details,
        },
      ];
      j.stage = "SVC";
      o.pendingSchedule = null;
      await alert(
        i.id,
        `Service for job #${j.number}: ${r.serviceDate} ${r.period}. ${r.details}`,
      );
    };
    const edit = () =>
      assert(
        hasJobEditPermission(m),
        "Your account needs job editing permission.",
      );
    const validateSchedule = async (s: { installerId?: string; date: string; endDate?: string }) => {
      if (s.installerId) {
        const schedulingCrew = await tx
          .prepare(
            "SELECT supervisor_id FROM members WHERE id=? AND role='installer' AND active=1",
          )
          .bind(s.installerId)
          .first();
        assert(
          schedulingCrew?.supervisor_id,
          "Assign a Field Supervisor in the installer profile first.",
          400,
        );
        const schedulingSupervisor = await tx
          .prepare(
            "SELECT id FROM members WHERE id=? AND role IN ('admin','supervisor') AND active=1",
          )
          .bind(schedulingCrew.supervisor_id)
          .first();
        assert(
          schedulingSupervisor,
          "Installer needs an active Field Supervisor.",
          400,
        );
      } else
        assert(
          ["admin", "supervisor", "production_assistant"].includes(m.role),
          "Select an installer. Only Admin, Field Supervisors and Production Assistants can schedule without a crew.",
          400,
        );
      assert(
        !s.endDate ||
          s.endDate === s.date ||
          remainingWorkdays(s.date, s.endDate) > 0,
        "Select a multi-day range that includes a weekday.",
        400,
      );
      assert(
        j.serviceCompletionJob ||
          j.noPermitRequired ||
          (j.permitReceived && j.permitNumber),
        "Mark No Permit Required, or enter Permit Received and a permit number before scheduling.",
        400,
      );
    };
    const scheduleJob = async (payload: any) => {
      edit();
      const s = parse(scheduleSchema, payload);
      await validateSchedule(s);
      for (const a of s.salesPhotos || []) {
        const file = await tx
          .prepare(
            "SELECT * FROM attachment_uploads WHERE key=? AND status='ready'",
          )
          .bind(a.key)
          .first();
        assert(
          file?.job_id === j.id &&
            file?.member_id === m.id &&
            file?.kind === "photos",
          "Upload sales photos for this job before scheduling.",
          400,
        );
        j.attachments = [
          ...(j.attachments || []).filter((v: any) => v.key !== a.key),
          a,
        ];
        o.salesKeys = [...new Set([...(o.salesKeys || []), a.key])];
      }
      await confirmSchedule(s);
      history = `${s.dateAction === "add" ? "Added appointment for" : s.replaceDate ? "Rescheduled appointment for" : "Scheduled"} ${s.date}${s.endDate && s.endDate !== s.date ? " through " + s.endDate : ""} ${s.time ? hourLabel(s.time) : s.period}, stop ${s.stop}${(dayDifference(j.received, s.date) ?? 0) > 30 ? "; beyond 30 days received" : ""}`;
    };
    if (["create", "edit"].includes(action) && input.data.assignedInstallerId) {
      assert(hasJobEditPermission(m), "Job editing permission required.");
      const id = parse(z.string().uuid(), input.data.assignedInstallerId);
      const crew = await installer(id);
      if (j.installerId !== id) {
        if (j.install)
          await checkAvailability(id, j.install, j.installEnd || j.install);
        j.installerId = id;
        j.crew = crew.name;
        if (j.install)
          await alert(
            id,
            `Job #${j.number} assigned to your calendar for ${j.install}.`,
          );
      }
    }
    if (action === "create") {
      assert(
        j.product === "Diamond Screens" || !j.screenCount,
        "Screen quantities require a Diamond Screens account.",
        400,
      );
      assert(
        !(j.product === "Windows" && j.entryDoorCount > 0) &&
          !(
            j.product !== "Windows" &&
            (j.windowCount > 0 || j.slidingDoors > 0)
          ) &&
          !(j.product === "Diamond Screens" && j.entryDoorCount > 0),
        "Windows/SPD, Entry Doors, and Diamond Screens require separate accounts.",
        400,
      );
      await checkSupervisor();
      history = "Customer created manually";
    } else if (action === "serviceIntake") {
      edit();
      assert(
        ["Closed", "SVC"].includes(j.stage),
        "This ID belongs to an active job. Open its file instead of creating a historical service job.",
        409,
      );
      assert(
        j.amount === 0,
        "This existing account is not paid in full. Review its balance in the job file.",
        409,
      );
      j.serviceCompletionJob = true;
      j.stage = "SVC";
      if (input.data.instructions !== undefined)
        j.instructions = parse(z.string().max(10000), input.data.instructions);
      if (input.data.inspectionComplete !== undefined)
        j.inspectionComplete = parse(
          z.boolean(),
          input.data.inspectionComplete,
        );
      history = "Existing completed account opened for service";
    } else if (action === "edit") {
      edit();
      assert(
        input.data.supervisorId === undefined ||
          input.data.supervisorId === j.supervisorId,
        "Change Field Supervisor in the installer profile.",
        400,
      );
      assert(
        canChangeJobPaymentMethod(m.role) ||
          input.data.paymentMethod === undefined ||
          input.data.paymentMethod === (j.paymentMethod || ""),
        "Only an Administrator, Field Supervisor or Production Assistant may change the payment method.",
      );
      assert(
        input.data.serviceCompletionJob === undefined,
        "Use Service/Completion Job when adding an older account.",
        400,
      );
      const schema = fieldsSchema.omit({
        serviceCompletionJob: true,
        number: true,
        stage: true,
        received: true,
        installed: true,
        incompleteSince: true,
        permitReceived: true,
        permitNumber: true,
        noPermitRequired: true,
      });
      for (const k of ["contractAmount", "amount"])
        assert(
          ["admin", "production_assistant"].includes(m.role) ||
            input.data[k] === undefined,
          "Only an Administrator or Production Assistant may edit protected job amounts.",
        );
      const oldMethod = j.paymentMethod || "";
      const oldMoney = { contractAmount: j.contractAmount, amount: j.amount };
      for (const k of [
        "stage",
        "received",
        "installed",
        "incompleteSince",
        "permitReceived",
        "permitNumber",
        "noPermitRequired",
      ])
        assert(
          input.data[k] === undefined,
          "Use the protected workflow actions for price, balance, permit and status changes.",
          400,
        );
      const f = parse(schema, {
        ...normalizeStoredCustomerFields(j),
        ...input.data,
      });
      assert(
        f.product === "Diamond Screens" || !f.screenCount,
        "Screen quantities require a Diamond Screens account.",
        400,
      );
      assert(
        !(f.product === "Windows" && (f.entryDoorCount || 0) > 0) &&
          !(
            f.product !== "Windows" &&
            ((f.windowCount || 0) > 0 || (f.slidingDoors || 0) > 0)
          ) &&
          !(f.product === "Diamond Screens" && (f.entryDoorCount || 0) > 0),
        "Windows/SPD, Entry Doors, and Diamond Screens require separate accounts.",
        400,
      );
      assert(
        (j.materials || []).every((v: any) =>
          allowedMaterials(f.product || "Windows").includes(v.materialType),
        ),
        "Received materials require a separate account for this account type.",
        400,
      );
      assert(
        !f.reorderDate || f.reorderDate <= today,
        "Reorder Date cannot be in the future.",
        400,
      );
      assert(!j.backordered || !input.data.received,"Use Materials Received and confirm the full order before marking a backordered job RCVD.",400);
      const oldReorder = j.reorderDate;
      Object.assign(j, f);
      if (j.stage === "Incomplete" && f.reorderDate)
        j.incompleteSince = f.reorderDate;
      if (
        j.importSource &&
        ["windowCount", "slidingDoors", "entryDoorCount"].some(
          (k) => k in input.data,
        ) &&
        j.windowCount + j.slidingDoors + j.entryDoorCount > 0
      )
        j.importSource.unitsUnconfirmed = false;
      await checkSupervisor();
      history =
        "Customer and job information updated" +
        (oldMethod !== j.paymentMethod ? ". Payment method changed from " + (oldMethod || "unassigned") + " to " + (j.paymentMethod || "unassigned") : "") +
        (["contractAmount", "amount"] as const)
          .filter((k) => oldMoney[k] !== j[k])
          .map(
            (k) =>
              `; ${k === "amount" ? "Balance due" : "Job amount"} ${oldMoney[k] ?? "unknown"} → ${j[k] ?? "unknown"}`,
          )
          .join("") +
        (f.reorderDate && oldReorder !== f.reorderDate
          ? `; Reorder Date ${oldReorder || "not recorded"} → ${f.reorderDate}; INC aging uses this date.`
          : "");
    } else if (action === "agingDate") {
      assert(reviewer(m), "Field supervisor or administrator access required.");
      const d = parse(
        z.object({
          date: optionalDate,
          reference: z.string().trim().min(1).max(500),
        }),
        input.data,
      );
      assert(
        d.date && d.date <= today,
        "Enter a verified date no later than today.",
        400,
      );
      const key =
        j.stage === "Incomplete"
          ? "incompleteSince"
          : ["Production", "InProgress"].includes(j.stage)
            ? "installed"
            : j.stage === "Received"
              ? "received"
              : null;
      assert(
        key && !j[key],
        "Only an unconfirmed aging date can be entered here.",
        400,
      );
      j[key!] = d.date;
      history = `Verified ${key}: ${d.date}. Source: ${d.reference}`;
    } else if (action === "payment") {
      assert(m.role === "admin", "Only an Administrator may record payments.");
      const paymentType = parse(
        paymentTypeSchema,
        input.data.paymentType,
      );
      const amount = parse(
          z.number().finite().positive().multipleOf(0.01),
          input.data.paymentAmount,
        ),
        reference = parse(
          z.string().trim().max(300).default(""),
          input.data.reference,
        );
      assert(
        j.amount != null && amount <= j.amount,
        "Enter a payment no greater than the balance due. Reconcile an unknown balance first.",
        400,
      );
      const remaining = Math.round((j.amount - amount) * 100) / 100;
      history = `Payment ${amount}. Amount due ${j.amount} → ${remaining}. Payment type: ${paymentType}.${reference ? " Payment reference: " + reference : ""}`;
      j.amount = remaining;
      j.paymentMethod = paymentType;
    } else if (action === "balance") {
      assert(m.role === "admin", "Administrator access required.");
      const amount = parse(
        z.number().finite().min(0).multipleOf(0.01),
        input.data.amount,
      );
      const reference = parse(
        z.string().trim().max(300).default(""),
        input.data.reference,
      );
      history = `Balance reconciled ${j.amount ?? "unknown"} → ${amount}. ${reference ? "Source: " + reference : "Updated by Administrator"}`;
      j.amount = amount;
    } else if (action === "resetSchedule") {
      const r=parse(z.object({target:z.string().min(1).max(200),reason:z.string().trim().min(1,"Enter a reset reason.").max(2000)}),input.data);
      try {const result=resetJobSchedule(j,r.target,r.reason,m,at);history=result.text;await alert(result.removed.installerId,`Job #${j.number}: ${history}`);}catch(error){throw new ApiError(400,(error as Error).message);}
    } else if (action === "editScheduleInstructions") {
      edit();
      const {instructions, serviceId, installationDate} = parse(z.object({
        instructions: z.string().trim().max(4000),
        serviceId: z.string().min(1).optional(),
        installationDate: optionalDate,
      }), input.data);
      if (serviceId) {
        const visit = (o.services || []).find((entry: any) => entry.id === serviceId);
        assert(visit, "Service appointment no longer exists. Refresh and try again.", 409);
        visit.details = instructions;
        for (const request of o.requests || []) if (request.id === serviceId) request.details = instructions;
      } else if (installationDate) {
        const visit = j.install === installationDate ? j : (o.additionalInstallations || []).find((entry: any) => entry.install === installationDate);
        assert(visit, "Appointment no longer exists. Refresh and try again.", 409);
        visit.scheduleInstructions = instructions;
      } else {
        j.instructions = instructions;
      }
      history = serviceId ? "Service appointment instructions updated from schedule." : "Job instructions updated from schedule.";
    } else if (action === "moveSchedule") {
      edit();
      // Resolve the original appointment from the locked job. The calendar only supplies dates.
      const { from, date, serviceId } = parse(z.object({
        from: scheduleDate, date: scheduleDate, serviceId: z.string().min(1).optional(),
      }).strict(), input.data);
      assert(from !== date, "Select a different date.", 400);
      const installations = [j, ...(o.additionalInstallations || [])].filter(v => v.install);
      const visit = serviceId
        ? (o.services || []).find((v: any) => v.id === serviceId && v.date === from)
        : installations.find(v => v.install === from);
      assert(visit, "That appointment no longer exists. Refresh and try again.", 409);
      const crewId = visit.installerId ?? j.installerId ?? "";
      let end = date;
      if (serviceId) {
        assert(crewId, "Assign an installer to the service appointment first.", 400);
        await installer(crewId);
        await checkAvailability(crewId, date);
        visit.date = date;
        for (const request of o.requests || []) {
          if (request.id === serviceId) request.serviceDate = date;
        }
        if (o.routing?.[from]) delete o.routing[from][serviceId];
      } else {
        assert(!visit.scheduleCompletedOn, "Completed appointments cannot be moved.", 409);
        const newEnd = movedInstallEnd(from, visit.installEnd, date);
        if (!newEnd) throw new ApiError(400, "Choose a weekday to start a multi-day job.");
        end = newEnd;
        await validateSchedule({ installerId: crewId, date, endDate: end });
        checkOverlap(installations.filter(v => v !== visit), date, end);
        if (crewId) {
          await installer(crewId);
          await checkAvailability(crewId, date, end);
        }
        // Only the moved visit loses its old route positions.
        for (const key of Object.keys(o.routing || {})) {
          if (key >= from && key <= (visit.installEnd || from)) delete o.routing[key].installation;
        }
        visit.install = date;
        visit.installEnd = end;
      }
      const kind = serviceId ? "Service" : visit.workType === "Completion" ? "Completion" : "Installation";
      history = kind + " moved from " + displayDate(from) + " to " + displayDate(date)
        + (end !== date ? " through " + displayDate(end) : "") + ".";
      if (crewId && end >= today) await alert(crewId, "Job #" + j.number + ": " + history);
    } else if (action === "editServiceSchedule") {
      edit();
      const v=parse(z.object({
        id:z.string().min(1),date:optionalDate,period:z.enum(["AM","PM"]),
        installerId:z.string().uuid(),instructions:z.string().trim().min(1).max(4000),
      }),input.data);
      const visit=(o.services||[]).find((entry:any)=>entry.id===v.id);
      assert(visit,"Service appointment no longer exists. Refresh and try again.",409);
      assert(v.date,"Select a date.",400);
      const crew=await installer(v.installerId);
      await checkAvailability(crew.id,v.date!);
      const previous={...visit};
      Object.assign(visit,{date:v.date,period:v.period,installerId:crew.id,crew:crew.name,details:v.instructions});
      if(o.routing?.[previous.date])delete o.routing[previous.date][visit.id];
      for(const request of o.requests||[])if(request.id===visit.id)Object.assign(request,{serviceDate:v.date,period:v.period,installerId:crew.id,details:v.instructions});
      history=`Service appointment updated: ${previous.date} → ${v.date}; installer ${previous.crew || "Unassigned"} → ${crew.name}.`;
      if(previous.installerId!==crew.id)await alert(previous.installerId,`Job #${j.number}: service appointment reassigned to ${crew.name}.`);
      await alert(crew.id,`Job #${j.number}: service appointment updated to ${v.date} ${v.period}. ${v.instructions}`);
    } else if (action === "schedule") {
      await scheduleJob(input.data);
    } else if (action === "approveSchedule" || action === "rejectSchedule") {
      assert(
        reviewer(m),
        "Field supervisor or administrator approval required.",
      );
      assert(o.pendingSchedule, "No schedule request is pending.", 409);
      if (action === "approveSchedule") {
        await confirmSchedule(o.pendingSchedule);
        history = "Schedule beyond 30 days approved";
      } else {
        o.pendingSchedule = null;
        history = "Schedule request declined";
      }
    } else if (action === "clearReceived") {
      assert(m.role === 'admin','Only an Administrator may clear the received date.');
      assert(j.stage === 'Received','Only an RCVD job can be returned to ORD by clearing its received date.',400);
      const reason=parse(z.string().trim().max(1000).default(''),input.data?.reason);
      const previous=j.received||'unknown';
      j.received='';j.stage='Ordered';o.routing={};
      history='Administrator cleared received date '+previous+' and returned job to ORD.'+(reason?' Reason: '+reason:'');
    } else if (action === "receive") {
      edit();
      assert(!j.backordered || input.data.allProductsReceived === true,"Confirm that all backordered products are received and usable.",400);
      const r = input.data.materials
        ? parse(receiveItemsSchema, input.data)
        : (() => {
            const legacy = parse(receiveSchema, input.data);
            return { received: legacy.received, materials: [legacy] };
          })();
      assert(
        r.received <= today,
        "Materials received date cannot be in the future.",
        400,
      );
      assert(
        r.materials.every((v) =>
          allowedMaterials(j.product || "Windows").includes(v.materialType),
        ),
        "Windows/SPD, Entry Doors, and Diamond Screens must be received on separate accounts.",
        400,
      );
      j.backordered = false;
      j.materials = r.materials;
      j.bay = r.materials.map((v) => v.bay).join(", ");
      j.brand = r.materials[0].brand;
      j.materialType = r.materials[0].materialType;
      if (j.stage === "Ordered") {
        j.received = r.received;
        j.stage = "Received";
      } else {
        if (j.received && j.received !== r.received) {
          const reason = parse(
            z.string().trim().min(1, "Enter a source or reason when correcting the received date.").max(500).default(""),
            input.data.reference,
          );
          j.history = [
            {
              at,
              by: m.name,
              text: `Original received date corrected: ${j.received || "unknown"} → ${r.received}. Source: ${reason}`,
            },
            ...(j.history || []),
          ];
        }
        j.received = r.received;
      }
      history = `Received materials updated: ${r.materials.map((v) => `${v.materialType}, ${v.brand}, bay ${v.bay}`).join("; ")}`;
    } else if (action === "permit") {
      edit();
      const p = parse(
        z.object({
          inspectionComplete: z.boolean().default(false),
          noPermitRequired: z.boolean().default(false),
          received: z.boolean(),
          receivedDate: optionalDate.optional(),
          number: z.string().trim().max(150),
          buildingDepartment: z.string().trim().max(200).default(""),
          expiration: optionalDate,
          buildingDepartmentPhone: z.string().trim().max(50).default(""),
          privateProvider: z.boolean().default(false),
          customerSuppliedPermit: z.boolean().default(false),
        }),
        input.data,
      );
      assert(
        !p.noPermitRequired || !p.received,
        "Choose No Permit Required or Permit Received, not both.",
        400,
      );
      j.inspectionComplete = p.inspectionComplete;
      j.noPermitRequired = p.noPermitRequired;
      assert(
        !p.received || p.number,
        "Enter the permit number when Permit Received is checked.",
        400,
      );
      j.customerSuppliedPermit = p.customerSuppliedPermit;
      j.permitExpiration = p.expiration;
      j.buildingDepartmentPhone = p.buildingDepartmentPhone;
      j.privateProvider = p.privateProvider;
      j.buildingDepartment = p.buildingDepartment;
      assert(!p.receivedDate || p.receivedDate <= today, "Permit received date cannot be in the future.", 400);
      if (!p.received) j.permitReceivedDate = "";
      else if (p.receivedDate !== undefined) j.permitReceivedDate = p.receivedDate;
      j.permitReceived = p.received;
      j.permitNumber = p.number;
      const permit = linkedPermitValues(j);
      for (const account of linkedPermitAccounts) {
        if (Object.entries(permit).every(([key, value]) => account[key] === value)) continue;
        Object.assign(account, permit);
        account.history = [{at,by:m.name,text:`Permit details copied from linked account #${j.number}`}, ...(account.history || [])];
        await tx.prepare("UPDATE jobs SET payload=?,version=version+1,updated=? WHERE id=?")
          .bind(JSON.stringify(account), at, account.id).run();
      }
      history = p.noPermitRequired
        ? "No Permit Required"
        : p.received
          ? `Permit received: ${p.number}`
          : "Permit marked not received";
    } else if (action === "start") {
      assert(reviewer(m), "Field supervisor or administrator access required.");
      assert(
        j.stage === "Received" && j.install,
        "Schedule the RCVD job before moving it to PROD.",
        400,
      );
      assert(!o.report?.pending, "Review the installer submission before changing status.", 409);
      startProduction();
    } else if (action === "adminResult") {
      assert(m.role === "admin", "Administrator access required.");
      const result = parse(
        z.object({
          target: z.enum(["Closed", "Incomplete"]),
          confirmed: z.literal(true),
          reason: z.string().trim().min(1).max(1000),
          reorder: z.string().trim().max(4000).default(""),
          reorderDate: optionalDate,
          noReorderRequired: z.boolean().default(false),
        }),
        input.data,
      );
      const previous = j.stage;
      if (result.target === "Incomplete" && !result.noReorderRequired) {
        const reorder = result.reorder || String(j.reorder || "").trim(),
          reorderDate = result.reorderDate || j.reorderDate || "";
        assert(reorder, "Enter reorder information before moving to INC.", 400);
        assert(
          reorderDate && reorderDate <= today,
          "Enter the actual reorder date before moving to INC.",
          400,
        );
        j.reorder = reorder;
        j.reorderDate = reorderDate;
      }
      if (result.target === "Incomplete" && result.noReorderRequired) j.reorderRequired = false;
      j.stage = result.target;
      if (j.stage === "Closed") j.scheduleCompletedOn = today;
      else {
        j.incompleteSince = result.noReorderRequired ? today : j.reorderDate;
        j.scheduleCompletedOn = "";
      }
      if (o.report?.pending)
        o.report = {
          ...o.report,
          pending: false,
          approved: false,
          superseded: true,
          reviewedBy: m.name,
          reviewedAt: at,
        };
      o.pendingSchedule = null;
      o.adminResult = {
        target: result.target,
        by: m.id,
        name: m.name,
        at,
        reason: result.reason,
        requirementsOverridden: true,
      };
      history = `Administrator override: ${previous} → ${result.target === "Closed" ? "COMP" : "INC"} without required completion evidence.${result.target === "Incomplete" ? ` Reorder date: ${j.reorderDate}.` : ""} Reason: ${result.reason}`;
      await notifyReport(
        `Job #${j.number}: Administrator ${m.name} moved this job to ${result.target === "Closed" ? "COMP" : "INC"}. ${result.reason}`,
      );
      await alert(
        j.installerId,
        `Job #${j.number}: Administrator moved this job to ${result.target === "Closed" ? "COMP" : "INC"}.`,
      );
    } else if (action === "status") {
      assert(reviewer(m), "Field supervisor or administrator access required.");
      const target = parse(
        z.enum(["Production", "InProgress", "Received"]),
        input.data.target,
      );
      if (target === "Received") {
        assert(
          m.role === "admin",
          "Only an Administrator may return a job to RCVD.",
        );
        assert(
          ["Production", "InProgress"].includes(j.stage),
          "Only a PROD or IN PROGRESS job can return to RCVD.",
          400,
        );
        assert(j.received, "Record a received date first.", 400);
        const reason = parse(
          z.string().trim().max(1000).default(""),
          input.data.reason,
        );
        const previous = j.stage,
          dates = j.install
            ? `${j.install} through ${j.installEnd || j.install}`
            : "none";
        if (o.report)
          o.previousReports = [
            ...(o.previousReports || []),
            {
              ...o.report,
              pending: false,
              superseded: true,
              supersededAt: at,
              supersededBy: m.name,
            },
          ];
        o.report = null;
        o.pendingSchedule = null;
        j.stage = "Received";
        j.installed = "";
        j.install = "";
        j.installEnd = "";
        o.additionalInstallations = [];
        j.installTime = "";
        j.installPeriod = "";
        j.scheduleCompletedOn = "";
        history = `Administrator returned ${previous} to RCVD; canceled installation ${dates}; original received date ${j.received} retained.${reason ? " Reason: " + reason : ""}`;
        await alert(
          j.installerId,
          `Job #${j.number}: installation canceled and returned to RCVD.${reason ? " " + reason : ""}`,
        );
      } else if (target === "Production") {
        assert(
          !o.report?.pending,
          "Review the installer submission before changing status.",
          409,
        );
        assert(
          j.stage === "Received" && j.install,
          "Schedule the RCVD job before moving it to PROD.",
          400,
        );
        startProduction();
      } else {
        assert(
          !o.report?.pending,
          "Review the installer submission before changing status.",
          409,
        );
        assert(
          ["Production", "InProgress"].includes(j.stage),
          "Only a PROD job can be marked IN PROGRESS.",
          400,
        );
        j.stage = "InProgress";
        history = "Multi-day installation marked IN PROGRESS";
      }
    } else if (action === "leadRenovation") {
      assert(
        reviewer(m) || (m.role === "installer" && installerVisible(m, j)),
        "Only an assigned installer or FS/Admin may complete this form.",
      );
      await saveLeadRenovation(tx, j, m, input.data, at);
      history = "Lead Renovation Procedures Record "+(o.leadRenovation?.signedByStaff?"completed for "+o.leadRenovation.renovatorName+" and signed by FS/Admin ":"signed by ")+m.name;
    } else if (action === "reorderRequest") {
      history = await reorderOperation({
        tx,
        j,
        m,
        data: input.data,
        at,
        alert,
        assigned: installerVisible(m, j),
      });
    } else if (action === "addNote") {
      assert(["admin", "supervisor", "production_assistant", "office", "installer"].includes(m.role), "Job access required.");
      const text = parse(z.string().trim().min(1).max(4000), input.data.text);
      history = "Note: " + text;
    } else if (action === "jobPhotos") {
      assert(
        canAddJobPhotos(m, j, today),
        "Only an assigned installer, Field Supervisor or Administrator may add photos to this job in its current status.",
      );
      const attachments = parse(
        z
          .array(
            z.object({
              key: z.string().max(250),
              name: z.string().min(1).max(255),
              kind: z.enum(jobPhotoKinds),
            }),
          )
          .min(1)
          .max(100),
        input.data.attachments,
      );
      for (const a of attachments) {
        const file = await tx
          .prepare(
            "SELECT * FROM attachment_uploads WHERE key=? AND status='ready'",
          )
          .bind(a.key)
          .first();
        assert(
          a.key.startsWith(`jobs/${j.id}/${a.kind}/`) &&
            file?.job_id === j.id &&
            file?.kind === a.kind &&
            file?.member_id === m.id,
          "Upload each photo to this job before saving it.",
          400,
        );
      }
      const keys = new Set(attachments.map((a) => a.key));
      j.attachments = [
        ...(j.attachments || []).filter((a: any) => !keys.has(a.key)),
        ...attachments.map((a) => ({
          ...a,
          source: "job",
          uploadedBy: m.name,
          uploadedAt: at,
        })),
      ];
      history = `Added ${attachments.length} job photo(s) in ${j.stage} status`;
    } else if (action === "attach") {
      edit();
      const a = parse(
        z.object({
          key: z.string(),
          name: z.string().max(255),
          kind: z.literal("photos"),
        }),
        input.data,
      );
      const file = await tx
        .prepare(
          "SELECT * FROM attachment_uploads WHERE key=? AND status='ready'",
        )
        .bind(a.key)
        .first();
      assert(
        a.key.startsWith(`jobs/${j.id}/photos/`) && file?.job_id === j.id,
        "Upload the file before saving it.",
        400,
      );
      j.attachments = [
        ...(j.attachments || []).filter((v: any) => v.key !== a.key),
        a,
      ];
      o.salesKeys = [...new Set([...(o.salesKeys || []), a.key])];
      history = "Sales handoff file added";
    } else if (action === "issue") {
      assert(m.role === "installer", "Installer access required.");
      const text = parse(z.string().trim().min(1).max(4000), input.data.text);
      o.issues = [
        { id: crypto.randomUUID(), text, by: m.name, at },
        ...(o.issues || []),
      ];
      await alert(j.supervisorId, `⚠ Job #${j.number}: ${text}`);
      history = "Installer reported an issue: " + text;
    } else if (action === "report") {
      assert(
        reviewer(m) || (m.role === "installer" && installerVisible(m, j)),
        "Only the assigned installer, Field Supervisor or Administrator can submit a report.",
      );
      assert(
        !j.leadRenovationJob ||
          m.role !== "installer" ||
          (o.leadRenovation?.signedBy === m.id || (o.leadRenovation?.signedByStaff && o.leadRenovation?.installerId === m.id)),
        "Complete and sign the Lead Renovation Procedures Record first.",
        400,
      );
      assert(
        !o.report?.pending,
        "A report is already awaiting Field Supervisor approval. Wait for it to be reviewed before submitting another result.",
        409,
      );
      const r = parse(reportSchema, { ...input.data, jobId: j.id, version });
      assert(!r.backordered || (r.status === "Incomplete" && j.stage !== "SVC"), "Backorders apply only to incomplete installation results.", 400);
      assert(!j.backordered || r.status === "Incomplete", "Confirm all backordered products received before submitting Complete.", 400);
      if(j.backordered && r.status === "Incomplete")r.backordered=true;
      const expectedCertificateType = j.stage === "SVC" ? "Service" : r.status;
      assert(!r.omitLabor || j.stage === "SVC", "Labor can only be omitted for service work.", 400);
      assert(!r.omitLabor || !(o.laborSheets || []).some((s:any) => s.status === "Submitted"), "Return the submitted labor sheet before omitting labor.", 409);
      assert(
        r.certificate.type === expectedCertificateType,
        `Complete the digital ${expectedCertificateType.toLowerCase()} certificate.`,
        400,
      );
      assert(
        r.installed <= today,
        "Installation date cannot be in the future.",
        400,
      );
      assert(
        !(
          typeof j.amount === "number" &&
          (r.certificate.paymentAmount ?? 0) > j.amount
        ),
        "Payment acknowledged cannot exceed the current balance.",
        400,
      );
      if (expectedCertificateType !== "Service") {
        assert(validCertificateMethod(r.certificate.paymentMethod ?? "", certificatePaymentMethod(j)),
          "Select a valid payment method on the certificate.", 400);
      }
      const paidByCheck = r.certificate.paymentMethod === "Check" && (r.certificate.paymentAmount ?? 0) > 0;
      if (!paidByCheck) r.attachments = r.attachments.filter(a=>a.kind !== "check");
      if (m.role === "installer" && paidByCheck) {
        assert(r.attachments.some(a=>a.kind === "check"), "Upload a photo of the check before submitting.", 400);
      }
      assert(!reportError(r), reportError(r), 400);
      const measurementSurvey = m.role === "installer" && expectedCertificateType !== "Service" ? r.measurementSurvey : undefined;
      if (m.role === "installer" && expectedCertificateType !== "Service") {
        assert(measurementSurvey, "Rate the sales rep’s measurements before submitting.", 400);
      }
      const hashes = new Set();
      for (const a of r.attachments) {
        const file = await tx
          .prepare(
            "SELECT * FROM attachment_uploads WHERE key=? AND status='ready'",
          )
          .bind(a.key)
          .first();
        assert(
          a.key.startsWith(`jobs/${j.id}/${a.kind}/`) &&
            file?.job_id === j.id &&
            file?.kind === a.kind &&
            file?.member_id === m.id,
          `An uploaded attachment is missing. Replace ${a.name} in the ${a.kind} photo slot and try again.`,
          400,
        );
        if (a.kind === "check") {
          assert(file.content_type?.startsWith("image/"), "Upload the check as a photo.", 400);
        }
        if (["front", "rear", "left", "right"].includes(a.kind)) {
          const hash = file?.sha256;
          assert(
            hash && !hashes.has(hash),
            "Upload four different exterior photos.",
            400,
          );
          hashes.add(hash);
        }
      }
      if (o.report)
        o.previousReports = [...(o.previousReports || []), o.report];
      const signingMember = await tx
        .prepare(
          "SELECT installer_code,profile_details FROM members WHERE id=?",
        )
        .bind(m.role === "installer" ? m.id : j.installerId || m.id)
        .first();
      const certificate = certificateSnapshot(
          j,
          m,
          r.certificate,
          signingMember,
          at,
        ),
        certificateEmailId = crypto.randomUUID();
      const certificateLabel =
        certificate.type === "Service"
          ? "Service Completion"
          : certificate.type === "Complete"
            ? "Completion"
            : "Incompletion";
      const pdfBase64 = await jobCertificatePdfBase64(certificate);
      const safeCustomerId = String(j.number).replace(/[^a-z0-9_-]+/gi, "-");
      const emailPackage = JSON.stringify({
        kind: "job-certificate",
        certificate,
        customerHistory: {
          jobId: j.id,
          by: m.name,
          text: `Signed ${certificateLabel.toLowerCase()} certificate emailed to ${certificate.customerEmail}`,
        },
        html: certificateEmailHtml(certificate),
        text: `Your signed Window World ${certificateLabel} Certificate is attached as a PDF. Window World Tampa Bay retains the signed electronic record with the job.`,
        filename: `Window-World-${certificateLabel.replaceAll(" ", "-")}-Certificate-${safeCustomerId}.pdf`,
        pdfBase64,
      });
      const report = {
        ...r,
        measurementSurvey: measurementSurvey && {...measurementSurvey, salesRep:j.salesRep || ""},
        certificate,
        certificateEmailId,
        installerId: m.role === "installer" ? m.id : j.installerId || m.id,
        installerName: m.role === "installer" ? m.name : j.crew || m.name,
        submittedBy: m.id,
        submittedByName: m.name,
        submittedAt: at,
        pending: true,
      };
      await tx
        .prepare(
          "INSERT INTO installer_reports(id,job_id,installer_id,supervisor_id,payload,created) VALUES(?,?,?,?,?,?)",
        )
        .bind(
          r.id,
          j.id,
          report.installerId,
          j.supervisorId,
          JSON.stringify(report),
          at,
        )
        .run();
      if(r.backordered){j.backordered=true;j.stage="Ordered";j.received="";j.incompleteSince="";}
      o.report = report;
      o.reportDraft = null;
      j.attachments = [...(j.attachments || []), ...r.attachments];
      history = `Installer submitted ${r.status} with signed digital certificate; awaiting approval` + (r.backordered ? "; product backordered; job stays ORD" : "");
      await tx
        .prepare(
          "INSERT INTO production.operations_email(id,recipient,subject,body,status,created,updated) VALUES(?,?,?,?,?,?,?)",
        )
        .bind(
          certificateEmailId,
          certificate.customerEmail,
          `Window World ${certificateLabel} Certificate · Customer ID ${j.number}`,
          emailPackage,
          "pending",
          at,
          at,
        )
        .run();
      emails.push(certificateEmailId);
      await notifyReport(
        `Job #${j.number}: ${r.status} submitted by ${m.name}. Field supervisor review required.`,
        certificate,
        measurementSurvey,
      );
    } else if (action === "reviewReport") {
      assert(reviewer(m), "Supervisor approval required.");
      assert(o.report?.pending, "No report is pending.", 409);
      const approve = parse(z.boolean(), input.data.approve);
      o.report = {
        ...o.report,
        pending: false,
        approved: approve,
        reviewedBy: m.name,
        reviewedAt: at,
        confirmed: approve,
        certificate: o.report.certificate
          ? { ...o.report.certificate, reviewedBy: m.name, reviewedAt: at }
          : undefined,
      };
      if (approve) {
        const noReorder = parse(z.boolean().default(j.reorderRequired === false), input.data.noReorderRequired);
        if (o.report.status === "Incomplete" && !o.report.backordered)
          j.reorderRequired = !noReorder;
        if (
          !noReorder && o.report.status === "Incomplete" && !o.report.backordered &&
          input.data.reorder !== undefined
        ) {
          j.reorder = parse(
            z.string().trim().min(1).max(4000),
            input.data.reorder,
          );
          j.reorderDate = parse(optionalDate, input.data.reorderDate);
          assert(
            j.reorderDate && j.reorderDate <= today,
            "Enter a reorder date no later than today.",
            400,
          );
        }
        assert(!reportError(o.report), reportError(o.report), 400);
        if (o.report.status === "Incomplete" && !o.report.backordered && !noReorder)
          assert(
            String(j.reorder || "").trim(),
            "Enter reorder information before approving an INC result.",
            400,
          );
        j.stage = o.report.backordered ? (j.backordered ? "Ordered" : j.stage) : o.report.status === "Complete" ? "Closed" : "Incomplete";
        if (j.stage === "Closed")
          j.scheduleCompletedOn = o.report.installed || today;
        if (j.stage === "Incomplete") j.incompleteSince = noReorder ? today : j.reorderDate || at;
        history = `Installer report approved; job moved to ${j.stage === "Closed" ? "COMP" : j.stage === "Ordered" ? "ORD" : j.stage === "Received" ? "RCVD" : "INC"}`;
        if (o.report.omitLabor && o.report.certificate?.type === "Service") {
          // Preserve this visit independently of future service reports.
          const packetJob = structuredClone({...j, operations: {...o, laborSheets: [], serviceNoLaborPackets: []}});
          o.serviceNoLaborPackets = [...(o.serviceNoLaborPackets || []), {
            id: o.report.id, approvedAt: at, approvedBy: m.name, packetJob,
          }];
          for (const sheet of o.laborSheets || []) {
            if (["Draft", "Returned"].includes(sheet.status)) sheet.status = "Replaced";
          }
          history += "; service correction — no labor payment requested";
        }
      } else history = "Installer report returned for correction";
      await alert(
        j.installerId,
        `Job #${j.number}: report ${approve ? `approved and moved to ${j.stage === "Closed" ? "COMP" : j.stage === "Ordered" ? "ORD" : j.stage === "Received" ? "RCVD" : "INC"}` : "returned for correction"}.`,
      );
    } else if (action === "dismissApproval") {
      assert(reviewer(m), "Supervisor or administrator access required.");
      assert(o.report?.approved, "Approve the result first.", 409);
      dismissApprovedReport(o, m.name, at);
      history = "Approved result and matching labor cleared from approvals; paperwork retained in Digital Documents";
    } else if (action === "confirmStatus") {
      assert(reviewer(m), "Supervisor or administrator access required.");
      assert(
        j.stage === "Production" && o.report?.approved && !o.report?.confirmed,
        "Approve an installer report while the job is in production first.",
        409,
      );
      assert(!reportError(o.report), reportError(o.report), 400);
      if (o.report.status === "Incomplete" && !o.report.backordered && j.reorderRequired !== false)
        assert(
          String(j.reorder || "").trim(),
          "Enter reorder information before approving INC.",
          400,
        );
      j.stage = o.report.backordered ? (j.backordered ? "Ordered" : j.stage) : o.report.status === "Complete" ? "Closed" : "Incomplete";
      if (j.stage === "Closed")
        j.scheduleCompletedOn = o.report.installed || today;
      if (j.stage === "Incomplete") j.incompleteSince = j.reorderDate || at;
      o.report.confirmed = true;
      history = `Official status confirmed: ${j.stage}`;
    } else if (action === "request") {
      edit();
      const r = parse(requestSchema, input.data);
      const id = crypto.randomUUID();
      if (r.type === "UTI")
        assert(
          j.amount === 0 && j.received,
          "UTI requires a $0 balance and receipt date.",
          400,
        );
      if (r.type === "COLL")
        assert(r.refused, "Confirm that payment was refused.", 400);
      if (r.type === "ACCRF")
        assert(
          r.amount !== undefined &&
            j.contractAmount != null &&
            j.amount != null,
          "Enter the revised contract price. Existing price and amount due must be known.",
          400,
        );
      if (r.type === "Service") {
        assert(["Closed", "SVC"].includes(j.stage), "Only COMP or SVC jobs can schedule service.", 400);
        assert(
          r.serviceDate && r.serviceDate >= today,
          "Select a future service date.",
          400,
        );
        await installer(r.installerId || "");
      }
      const adminCollection = m.role === "admin" && r.type === "COLL",
        serviceRequest = r.type === "Service",
        immediate = adminCollection || serviceRequest;
      o.requests = [
        {
          ...r,
          id,
          status: immediate ? "Approved" : "Pending",
          by: m.name,
          at,
          ...(immediate ? { reviewedBy: m.name, reviewedAt: at } : {}),
        },
        ...(o.requests || []),
      ];
      if (adminCollection) {
        j.stage = "COLL";
        o.pendingSchedule = null;
        j.install = "";
        history = `COLL approved by Administrator: ${r.details}`;
      } else if (serviceRequest) {
        await addService(r, id);
        history = `Service scheduled and added to calendar: ${r.serviceDate} ${r.period}. ${r.details}`;
      } else
        history = `${r.type} request submitted for administrator approval: ${r.details}`;
    } else if (action === "reviewRequest") {
      assert(m.role === "admin", "Administrator approval required.");
      const r = (o.requests || []).find((v: any) => v.id === input.data.id);
      assert(r && r.status === "Pending", "Request is no longer pending.", 409);
      const approve = parse(z.boolean(), input.data.approve);
      if (approve && r.type === "UTI") {
        assert(j.amount === 0, "A $0 balance is required.", 400);
        j.stage = "UTI";
        o.pendingSchedule = null;
        j.install = "";
      }
      if (approve && r.type === "COLL") {
        assert(r.refused, "Refused payment is required.", 400);
        j.stage = "COLL";
        o.pendingSchedule = null;
        j.install = "";
      }
      if (approve && r.type === "Service") {
        assert(
          r.serviceDate && r.serviceDate >= today,
          "The requested service date has passed. Submit a new request.",
          400,
        );
        await addService(r, r.id);
      }
      if (approve && r.type === "ACCRF") {
        assert(
          j.contractAmount != null && j.amount != null,
          "Reconcile price and balance first.",
          400,
        );
        const delta = Math.round((r.amount - j.contractAmount) * 100) / 100;
        assert(
          j.amount + delta >= 0,
          "This adjustment would create a credit. Reconcile it with the main system first.",
          400,
        );
        j.amount = Math.round((j.amount + delta) * 100) / 100;
        j.contractAmount = r.amount;
      }
      r.status = approve ? "Approved" : "Declined";
      r.reviewedBy = m.name;
      r.reviewedAt = at;
      history = `${r.type} ${r.status.toLowerCase()}`;
    } else if (action === "contactStart") {
      assert(reviewer(m) || m.role === "production_assistant" || m.role === "installer", "Job contact access required.");
      const data=parse(z.object({id:z.string().uuid(),method:z.enum(["Call","Text"]),phoneField:z.enum(["phone","phone2","phone3"])}),input.data);
      const number=String(j[data.phoneField]||"");
      assert(number.replace(/\D/g,"").length>=10,"Select a valid saved customer phone number.",400);
      assert(!(o.contacts||[]).some((c:any)=>c.id===data.id),"Contact already recorded.",409);
      o.contacts=[{...data,number,at,by:m.name,byId:m.id},...(o.contacts||[])];
      history=`${data.method} initiated to ${data.phoneField==="phone"?"Ph#1":data.phoneField==="phone2"?"Ph#2":"Ph#3"} (${number}). Outcome not yet confirmed.`;
    } else if (action === "contactOutcome") {
      assert(reviewer(m) || m.role === "production_assistant", "Staff access required.");
      const data=parse(z.object({id:z.string().uuid(),outcome:z.string().min(1).max(100),note:z.string().max(2000).default("")}),input.data);
      const contact=(o.contacts||[]).find((c:any)=>c.id===data.id);
      assert(contact,"Contact attempt not found.",404);
      assert(contact.byId===m.id,"Only the person who initiated contact may confirm its outcome.",403);
      const choices=contact.method==="Call"?["Spoke with customer","Left voicemail","No answer","Wrong number","Canceled / not called"]:["Text sent","Customer replied","Canceled / not sent","Wrong number"];
      assert(choices.includes(data.outcome),"Select a valid contact outcome.",400);
      assert(!contact.outcome,"This contact outcome has already been saved.",409);
      Object.assign(contact,{outcome:data.outcome,note:(data.note || "").trim(),completedAt:at});
      history=`${contact.method} to ${contact.number}: ${data.outcome}${(data.note || "").trim()?". "+(data.note || "").trim():""} (confirmed by staff).`;
    } else if (action === "delete") {
      assert(m.role === "admin", "Administrator access required.");
      for (const table of [
        "customer_events",
        "customer_records",
        "installer_reports",
        "job_visits",
        "notifications",
        "attachment_uploads",
      ])
        await tx
          .prepare(`DELETE FROM ${table} WHERE job_id=?`)
          .bind(j.id)
          .run();
      await tx.prepare("DELETE FROM jobs WHERE id=?").bind(j.id).run();
      return;
    } else if (action !== "create") throw new ApiError(400, "Unknown action.");
    if (
      ["create", "edit", "serviceIntake"].includes(action) &&
      input.data.scheduleWork
    ) {
      const previousHistory = history;
      await scheduleJob(input.data.scheduleWork);
      history = previousHistory + "; " + history;
    }
    if (["create", "edit"].includes(action) && j.city?.trim() && allowedCityChoice(j.city)) {
      const name = cleanChoice(j.city);
      await tx
        .prepare(
          "INSERT INTO production.operations_config(id,payload,updated_by,updated) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET payload=EXCLUDED.payload,updated_by=EXCLUDED.updated_by,updated=EXCLUDED.updated",
        )
        .bind("city:" + choiceKey(name), JSON.stringify({ name }), m.id, at)
        .run();
    }
    if (["create", "edit"].includes(action) && j.salesRep?.trim()) {
      const rep = {
        name: cleanChoice(j.salesRep),
        phone: j.salesRepPhone || "",
        email: j.salesRepEmail || "",
      };
      const repId = "sales-rep:" + choiceKey(rep.name);
      const existing = await tx.prepare("SELECT payload FROM production.operations_config WHERE id=? FOR UPDATE").bind(repId).first();
      const saved = storedSalesRep(existing?.payload);
      const contact = {...rep, inactive: !!saved.inactive, deleted: !!saved.deleted};
      await tx
        .prepare(
          "INSERT INTO production.operations_config(id,payload,updated_by,updated) VALUES(?,?::text::jsonb,?,?) ON CONFLICT(id) DO UPDATE SET payload=CASE WHEN jsonb_typeof(production.operations_config.payload)='object' THEN production.operations_config.payload || (EXCLUDED.payload - 'inactive' - 'deleted') ELSE EXCLUDED.payload END,updated_by=EXCLUDED.updated_by,updated=EXCLUDED.updated",
        )
        .bind(repId, JSON.stringify(contact), m.id, at)
        .run();
    }
    if (
      ["create", "permit", "edit"].includes(action) &&
      j.buildingDepartment?.trim()
    ) {
      const name = cleanChoice(j.buildingDepartment);
      await tx
        .prepare(
          "INSERT INTO production.operations_config(id,payload,updated_by,updated) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET payload=EXCLUDED.payload,updated_by=EXCLUDED.updated_by,updated=EXCLUDED.updated",
        )
        .bind(
          "building-department:" + choiceKey(name),
          JSON.stringify({ name }),
          m.id,
          at,
        )
        .run();
    }
    if(j.routingLocation?.addressKey !== addressKey(j))j.routingLocation=null;
    j.history = [{ at, by: m.name, text: history }, ...(j.history || [])];
    if (version)
      await tx
        .prepare(
          "UPDATE jobs SET payload=?,version=version+1,updated=? WHERE id=?",
        )
        .bind(JSON.stringify(j), at, j.id)
        .run();
    else
      await tx
        .prepare("INSERT INTO jobs(id,payload,version,updated) VALUES(?,?,1,?)")
        .bind(j.id, JSON.stringify(j), at)
        .run();
  });
  // Send durable emails before slower device push deliveries can exhaust the request.
  for (const id of emails) await deliverOperationEmail(id);
  for (const id of push)
    try {
      await deliverPush(id);
    } catch {
      /* Durable in-app alert retained. */
    }
}
export async function deliverOperationEmail(id: string, sourceId = id) {
  const db = database(),
    r = await db
      .prepare("SELECT * FROM production.operations_email WHERE id=?")
      .bind(id)
      .first();
  if (!r) return "Email queue entry not found";
  const sendConfirmations=async()=>{try{const ids=await queueCertificateSentConfirmation(r);await Promise.all(ids.map(id=>deliverOperationEmail(id)));}catch{console.error('Certificate sent confirmation could not be queued',{emailId:id});}};
  if (r.status === "accepted") {await sendConfirmations();return "accepted";}
  let customerHistory: {jobId: string; by: string; text: string} | undefined;
  let status = "Not configured: " + [!env.RESEND_API_KEY && "RESEND_API_KEY", !env.ACCOUNT_EMAIL_FROM && "ACCOUNT_EMAIL_FROM"].filter(Boolean).join(", ");
  if (env.RESEND_API_KEY && env.ACCOUNT_EMAIL_FROM) {
    try {
      let certificatePackage: any = null,invitePackage:any=null;
      try {
        const parsed = typeof r.body === "object" ? r.body : JSON.parse(String(r.body));
        if (parsed?.kind === "certificate-invite" || parsed?.kind === "job-certificate")
          customerHistory = parsed.customerHistory;
        if(parsed?.kind==='certificate-invite'&&parsed.html)invitePackage=parsed;
        if (
          parsed?.kind === "job-certificate" &&
          parsed.html &&
          parsed.pdfBase64 &&
          parsed.filename
        )
          certificatePackage = parsed;
      } catch {
        /* Plain-text and legacy HTML email bodies are still supported. */
      }
      if (certificatePackage) {
        let snapshot = certificatePackage.certificate;
        if (!snapshot) {
          const rows = await db.prepare("SELECT payload FROM jobs WHERE CAST(payload AS text) LIKE ?").bind("%" + sourceId + "%").all();
          for (const row of rows.results) {
            const job = typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload;
            const reports = [job.operations?.report, ...(job.operations?.previousReports || [])];
            snapshot = reports.find((report:any) => report?.certificateEmailId === sourceId)?.certificate;
            if (snapshot) break;
          }
        }
        if (snapshot) certificatePackage.pdfBase64 = await jobCertificatePdfBase64(snapshot);
      }
      const html = String(r.body)
        .trimStart()
        .toLowerCase()
        .startsWith("<!doctype html>");
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(10000),
        headers: {
          Authorization: "Bearer " + env.RESEND_API_KEY,
          "Content-Type": "application/json",
          "Idempotency-Key": id,
        },
        body: JSON.stringify({
          from: env.ACCOUNT_EMAIL_FROM.includes("<") ? env.ACCOUNT_EMAIL_FROM.trim() : `Production Desk <${env.ACCOUNT_EMAIL_FROM.trim()}>`,
          to: [r.recipient],
          subject: r.subject,
          ...(certificatePackage
            ? {
                html: certificatePackage.html,
                text: certificatePackage.text,
                attachments: [
                  {
                    filename: certificatePackage.filename,
                    content: certificatePackage.pdfBase64,
                  },
                ],
              }
            : invitePackage
              ? {html:invitePackage.html,text:invitePackage.text}
              : html
              ? {
                  html: r.body,
                  text: "Your signed Window World job certificate is included in this email. Production Desk retains the signed electronic record.",
                }
              : { text: r.body }),
        }),
      });
      if (response.ok) { const result=await response.json(); status=result.id ? "accepted" : "Failed: Resend returned no email ID"; }
      else { const detail=await response.json().catch(()=>({message:"No response detail"})); status=`Failed (HTTP ${response.status}): ${String(detail.message || detail.name || "Resend rejected email").slice(0,500)}`; console.error("Operations email rejected",{emailId:id,status}); }
    } catch (error) {
      console.error("Operations email delivery failed", {emailId:id, error:String(error)});
      status = "Failed: delivery request did not complete. Check Vercel logs for email ID " + id;
    }
  }
  const at = new Date().toISOString();
  await db.transaction(async tx => {
    await tx.prepare("UPDATE production.operations_email SET status=?,updated=? WHERE id=? AND status<>'accepted'")
      .bind(status, at, id).run();
    if (status !== "accepted" || !customerHistory) return;
    const row = await tx.prepare("SELECT payload FROM jobs WHERE id=? FOR UPDATE")
      .bind(customerHistory.jobId).first();
    if (!row) return;
    const job = storedObject(row.payload);
    const history = job.history || [];
    if (history.some((event: any) => event.emailId === id)) return;
    job.history = [{at, by: customerHistory.by, text: customerHistory.text, emailId: id}, ...history];
    await tx.prepare("UPDATE jobs SET payload=?,version=version+1,updated=? WHERE id=?")
      .bind(JSON.stringify(job), at, customerHistory.jobId).run();
  });
  if(status==='accepted')await sendConfirmations();
  return status;
}

// Preserve the closing result once; repeated cron invocations cannot overwrite it.
export async function saveMonthEndBonusSnapshot(now = new Date()) {
  const day=bonusClosingDay(now);
  if(!day)return {saved:false,reason:"Outside bonus-month closing window"};
  const period=bonusPeriod(day),
    db = database();
  return db.transaction(async (tx) => {
    const existing = await tx
      .prepare(
        "SELECT payload FROM production.bonus_snapshots WHERE period_end=?",
      )
      .bind(period.end)
      .first();
    if (existing)
      return { saved: false, reason: "Already saved", period: period.end };
    const rows = await tx
      .prepare(
        "SELECT j.payload,c.payload AS record FROM jobs j LEFT JOIN customer_records c ON c.job_id=j.id",
      )
      .all();
    const jobs = rows.results.map((r: any) =>
      withCustomerRecord(storedObject(r.payload), r.record),
    );
    const surveys = (
      await tx.prepare(currentSurveysSQL).all()
    ).results.map(normalizedSurvey);
    const raw = (
      await tx
        .prepare("SELECT payload FROM production.operations_config WHERE id=?")
        .bind(period.end)
        .first()
    )?.payload;
    const config = raw == null ? null : parse(configSchema, storedObject(raw));
    // Freeze balances, aging and quality against the final day of this bonus period.
    const metrics = bonusMetrics(jobs, surveys, config, period.end);
    const aged = jobs.filter((j) => aging(j, day).aged);
    metrics.amount =
      Math.round(aged.reduce((sum, j) => sum + (j.amount ?? 0), 0) * 100) / 100;
    metrics.count = aged.length;
    metrics.missing = aged.filter((j) => j.amount == null).length;
    metrics.unknownDates = jobs.filter((j) => aging(j, day).missing).length;
    const index = (value: number, thresholds: number[]) =>
      value === 0
        ? 0
        : ((n: number) => (n < 0 ? 5 : n + 1))(
            thresholds.findIndex((n) => value <= n),
          );
    const tiers = config
      ? {
          dollars: index(metrics.amount, config.dollars),
          jobs: index(metrics.count, config.jobs),
          quality: ((n: number) => (n < 0 ? 5 : n))(
            config.quality.findIndex(
              (n) => metrics.score !== null && metrics.score >= n,
            ),
          ),
        }
      : null;
    const factor = [1.2, 1, 0.75, 0.5, 0.25, 0];
    const breakdown =
      config &&
      tiers &&
      metrics.score !== null &&
      !metrics.missing &&
      !metrics.unknownDates
        ? {
            dollars:
              config.payouts?.dollars[tiers.dollars] ??
              config.pool * 0.4 * factor[tiers.dollars],
            jobs:
              config.payouts?.jobs[tiers.jobs] ??
              config.pool * 0.2 * factor[tiers.jobs],
            quality:
              config.payouts?.quality[tiers.quality] ??
              config.pool * 0.4 * factor[tiers.quality],
          }
        : null;
    metrics.estimate = breakdown
      ? Math.round(
          (breakdown.dollars + breakdown.jobs + breakdown.quality) * 100,
        ) / 100
      : null;
    const payload = {
      period,
      capturedAt: now.toISOString(),
      asOf: day,
      metrics,
      config,
      tiers,
      breakdown,
    };
    const result = await tx
      .prepare(
        "INSERT INTO production.bonus_snapshots(period_end,payload) VALUES(?,?) ON CONFLICT(period_end) DO NOTHING",
      )
      .bind(period.end, JSON.stringify(payload))
      .run();
    return { saved: !!result.meta.changes, period: period.end };
  });
}


export async function startScheduledProduction(now = new Date()) {
  const date = new Intl.DateTimeFormat("en-CA", {timeZone:"America/New_York", year:"numeric", month:"2-digit", day:"2-digit"}).format(now);
  const hour = Number(new Intl.DateTimeFormat("en-US", {timeZone:"America/New_York", hour:"numeric", hourCycle:"h23"}).format(now));
  if (hour < 12) return {started: 0};
  const at = now.toISOString();
  return database().transaction(async tx => {
    const {results} = await tx.prepare(
      "SELECT id,payload FROM jobs WHERE payload::jsonb->>'stage'='Received' AND payload::jsonb->>'install'=? ORDER BY id FOR UPDATE",
    ).bind(date).all();
    let started = 0;
    for (const row of results) {
      const job = storedObject(row.payload);
      const operations = job.operations || (job.operations = {});
      if (operations.report?.pending || job.deliveryOnly || !job.installerId || !installAppointments(job,[date]).length) continue;
      if (operations.report) {
        operations.previousReports = [...(operations.previousReports || []), operations.report];
        operations.report = null;
      }
      job.stage = "Production";
      job.installed = date;
      job.history = [{at, by:"Production Desk", text:"Job automatically moved to PROD at the installation date’s noon cutoff; production aging started."}, ...(job.history || [])];
      await tx.prepare("UPDATE jobs SET payload=?,version=version+1,updated=? WHERE id=?").bind(JSON.stringify(job),at,row.id).run();
      started++;
    }
    return {started};
  });
}
