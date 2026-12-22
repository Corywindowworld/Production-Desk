import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createServer } from "vite";
const pg = new PGlite();
for (const file of [
  "001_initial",
  "002_installer_quality",
  "003_account_permissions",
  "004_account_profiles",
  "005_account_theme",
  "006_more_themes",
  "007_customer_records",
  "008_live_operations",
  "008_live_operations",
  "009_tampa_themes",
  "010_bonus_snapshots",
  "011_installer_location",
  "011_installer_location",
  "012_survey_customer_id",
  "013_customer_tracking",
  "013_customer_tracking",
])
  await pg.exec(readFileSync(`supabase/migrations/${file}.sql`, "utf8"));
const wrap = (c) => ({
  query: async (sql, args) => {
    const r = await c.query(sql, args);
    return { rows: r.rows, changes: r.affectedRows ?? r.rows.length };
  },
  transaction: (fn) => c.transaction((tx) => fn(wrap(tx))),
});
const vite = await createServer({
  configFile: false,
  resolve: { alias: { "@": resolve(".") } },
  plugins: [
    {
      name: "live-test",
      enforce: "pre",
      resolveId(id) {
        if (id === "@/db/raw" || /\/db\/raw(?:\.ts)?$/.test(id)) return "\0db";
        if (/(?:\/|^)server-env(?:\.ts)?$/.test(id) || id === "./server-env")
          return "\0env";
        if (id === "./push" || id === "@/lib/push") return "\0push";
      },
      load(id) {
        if (id === "\0db")
          return "export const database=()=>globalThis.__liveDb";
        if (id === "\0env")
          return "export const env={BUCKET:{head:async key=>({customMetadata:{jobId:globalThis.__jobId,uploadedBy:globalThis.__installerId,sha256:key}})}}";
        if (id === "\0push") return "export async function deliverPush(){}";
      },
    },
  ],
  server: { middlewareMode: true, hmr: false },
});
const { createDatabase } = await vite.ssrLoadModule("/db/adapter.ts");
globalThis.__liveDb = createDatabase(wrap(pg));
const { operation, operationsData, saveReportDraft } = await vite.ssrLoadModule(
  "/lib/operations-store.ts",
);
const { localDay, addDays, aging, bonusPeriod, bonusMetrics } =
  await vite.ssrLoadModule("/lib/operations.ts");
const { requiredReportKinds, reportError } = await vite.ssrLoadModule(
  "/lib/installer-workflow.ts",
);
const admin = {
  id: "owner",
  name: "Admin",
  role: "admin",
  email: "admin@example.com",
  active: 1,
};
const fs = {
  id: crypto.randomUUID(),
  name: "Supervisor",
  role: "supervisor",
  can_edit_jobs: 1,
  active: 1,
};
const pa = {
  id: crypto.randomUUID(),
  name: "Assistant",
  role: "production_assistant",
  can_edit_jobs: 1,
  active: 1,
};
const installer = {
  id: crypto.randomUUID(),
  name: "Installer",
  role: "installer",
  active: 1,
};
globalThis.__installerId = installer.id;
for (const m of [admin, fs, pa, installer])
  await pg.query(
    "INSERT INTO production.members(id,name,email,role,active,can_edit_jobs) VALUES($1,$2,$3,$4,1,$5)",
    [m.id, m.name, m.id + "@example.com", m.role, m.can_edit_jobs || 0],
  );
await pg.query("UPDATE production.members SET supervisor_id=$2 WHERE id=$1", [
  installer.id,
  fs.id,
]);
const today = localDay();
let j;
async function reload() {
  j = (await operationsData(admin)).jobs[0];
  globalThis.__jobId = j.id;
  return j;
}
async function act(m, action, data = {}) {
  await operation(m, { action, jobId: j?.id, version: j?.version, data });
  return reload();
}
const signature =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
test('corrected sales rep email persists across jobs, unrelated saves and clearing', async()=>{
 const name='Email Correction Rep',ids=[];
 for(let i=0;i<2;i++){
  await operation(pa,{action:'create',data:{number:'REP-EMAIL-'+i,customer:'Rep Email Test '+i,address:'1 Test Street',amount:0,salesRep:name,salesRepEmail:'typo@example.com'}});
  ids.push((await operationsData(admin)).jobs.find(v=>v.number==='REP-EMAIL-'+i).id);
 }
 const current=async id=>(await operationsData(admin)).jobs.find(v=>v.id===id);
 const edit=async(id,data)=>operation(pa,{action:'edit',jobId:id,version:(await current(id)).version,data});
 await edit(ids[0],{salesRepEmail:'corrected@example.com'});
 for(const id of ids)assert.equal((await current(id)).salesRepEmail,'corrected@example.com');
 await edit(ids[1],{notes:'Unrelated update on an older account'});
 let data=await operationsData(admin);
 assert.equal(data.salesReps.find(r=>r.name===name).email,'corrected@example.com');
 for(const id of ids)assert.equal((await current(id)).salesRepEmail,'corrected@example.com');
 await edit(ids[0],{salesRepEmail:''});
 await edit(ids[1],{notes:'Keep an intentionally cleared email blank'});
 data=await operationsData(admin);
 assert.equal(data.salesReps.find(r=>r.name===name).email,'');
 for(const id of ids)assert.equal((await current(id)).salesRepEmail,'');
});
test('sales rep inactivity, reactivation and deletion persist through historical job edits', async()=>{
 const {salesRepData,saveSalesRep,deleteSalesRep}=await vite.ssrLoadModule('/lib/sales-reps.ts');
 const name='Lifecycle Test Rep';
 await operation(pa,{action:'create',data:{number:'REP-LIFECYCLE',customer:'Lifecycle Customer',address:'1 Test Street',amount:0,salesRep:name,salesRepEmail:'rep@example.com'}});
 const profile=async()=>(await salesRepData(admin)).salesReps.find(rep=>rep.name===name);
 const job=async()=>(await operationsData(admin)).jobs.find(job=>job.number==='REP-LIFECYCLE');
 const change=async inactive=>{const rep=await profile();await saveSalesRep(admin,{originalId:rep.id,revision:rep.revision,name:rep.name,phone:rep.phone,email:rep.email,inactive});};
 const edit=async()=>{const current=await job();await operation(pa,{action:'edit',jobId:current.id,version:current.version,data:{notes:'Historical job edited'}});};
 await change(true);
 assert.equal((await profile()).inactive,true);
 await edit();
 assert.equal((await profile()).inactive,true);
 assert.ok(!(await operationsData(admin)).salesReps.some(rep=>rep.name===name));
 await change(false);
 assert.ok((await operationsData(admin)).salesReps.some(rep=>rep.name===name));
 const rep=await profile();
 await assert.rejects(()=>deleteSalesRep(pa,{id:rep.id,revision:rep.revision}),/Administrator/);
 await deleteSalesRep(admin,{id:rep.id,revision:rep.revision});
 await edit();
 assert.equal(await profile(),undefined);
 assert.ok(!(await operationsData(admin)).salesReps.some(rep=>rep.name===name));
 assert.equal((await job()).salesRep,name);
 assert.equal((await job()).salesRepEmail,'rep@example.com');
});
const certificate = (type) => ({
  type,
  customerEmail: "customer@example.com",
  homeownerName: "Test Customer",
  completedWindows: type === "Incomplete" ? "Windows 1 through 4" : "",
  answers: Array(type === "Service" ? 4 : 7).fill(true),
  explanation: "",
  referencePermission: false,
  paymentAmount: 0,
  paymentMethod: "",
  paymentReference: "",
  cardLastFour: "",
  paymentDifferenceReason: "",
  customerSignatureDataUrl: signature,
  installerSignatureDataUrl: signature,
  confirmed: true,
});
test("credit card On File is accepted without last four and retained in certificate outputs", async () => {
  const {certificateInputSchema,certificateEmailHtml,certificateSnapshot}=await vite.ssrLoadModule('/lib/job-certificate.ts');
  const {jobCertificatePrintHtml}=await vite.ssrLoadModule('/lib/print-job-certificate.ts');
  const value={...certificate('Complete'),paymentAmount:20,paymentMethod:'Credit Card',cardOnFile:true,cardLastFour:''};
  const parsed=certificateInputSchema.parse(value);
  assert.equal(parsed.cardOnFile,true);
  assert.equal(certificateInputSchema.safeParse({...value,cardOnFile:false}).success,false);
  assert.equal(certificateInputSchema.safeParse({...value,paymentMethod:'Check'}).success,false);
  assert.equal(certificateInputSchema.safeParse({...value,type:'Service',answers:Array(4).fill(true)}).success,false);
  assert.match(certificateEmailHtml({...parsed,signedAt:new Date().toISOString()}),/Credit card: On File/);
  for(const type of ['Complete','Incomplete']){
    const record=certificateSnapshot({number:'123456',customer:'On File Customer',amount:100},installer,{...certificate(type),paymentMethod:'Credit Card',cardOnFile:true,cardLastFour:''},{},new Date().toISOString());
    const restored=JSON.parse(JSON.stringify(record));
    assert.equal(restored.cardOnFile,true);
    assert.match(jobCertificatePrintHtml(restored),/Credit card: On File/);
    assert.match(certificateEmailHtml(restored),/Credit card: On File/);
  }
});
test("live approvals, persistence, scopes and money", async () => {
  await act(pa, "create", {
    number: "LEGACY-1",
    salesRep: "Measurement Test Rep",
    salesRepEmail: "measurement-test@example.com",
    customer: "Test Customer",
    address: "123 Test Street",
    amount: 1000,
    contractAmount: 5000,
    supervisorId: fs.id,
  });
  assert.equal(j.stage, "Ordered");
  await assert.rejects(
    () =>
      act(pa, "schedule", {
        date: today,
        period: "AM",
        installerId: installer.id,
        stop: 1,
      }),
    /permit/i,
  );
  await assert.rejects(
    () =>
      act(pa, "receive", {
        received: today,
        materials: [
          { bay: "D-1", brand: "Thermatru", materialType: "Entry Door" },
        ],
      }),
    /separate accounts/i,
  );
  await act(pa, "receive", {
    received: addDays(today, -31),
    materials: [
      { bay: "A-12", brand: "Simonton", materialType: "Window" },
      { bay: "A-13", brand: "CWS", materialType: "SPD" },
    ],
  });
  assert.equal(j.stage, "Received");
  assert.equal(j.materials.length, 2);
  await assert.rejects(
    () =>
      act(pa, "schedule", {
        date: today,
        period: "AM",
        installerId: installer.id,
        stop: 1,
      }),
    /permit/i,
  );
  await act(pa, "permit", { received: true, number: "PERMIT-100" });
  await act(pa, "schedule", {
    date: today,
    period: "AM",
    installerId: installer.id,
    stop: 1,
  });
  assert.equal(j.install, today);
  assert.equal(j.amount, 1000);
  assert.equal(j.operations.pendingSchedule, null);
  assert.equal(aging(j, today).aged, true);
  await act(admin, "payment", {
    paymentType: "CHK",
    paymentAmount: 1000,
    reference: "Receipt #1",
  });
  const paData = await operationsData(pa);
  assert.equal(paData.config, null);
  assert.equal("estimate" in paData.metrics, false);
  const installerData = await operationsData(installer);
  assert.equal(installerData.jobs[0].amount, undefined);
  assert.equal(installerData.jobs[0].contractAmount, undefined);
  await act(fs, "start");
  assert.equal(j.stage, "Production");
  const kinds = ["front", "rear", "left", "right", "completion"];
  const attachments = kinds.map((kind) => ({
    key: `jobs/${j.id}/${kind}/${crypto.randomUUID()}`,
    name: kind + ".jpg",
    kind,
  }));
  for (const a of attachments)
    await pg.query(
      "INSERT INTO production.attachment_uploads(key,staging_key,job_id,kind,member_id,name,expires,status,sha256) VALUES($1,$1,$2,$3,$4,$5,0,'ready',$1)",
      [a.key, j.id, a.kind, installer.id, a.name],
    );
  await act(installer, "report", {
    measurementSurvey: {stars:5,notes:"Fits <1/8 inch"},
    id: crypto.randomUUID(),
    status: "Complete",
    reason: "",
    notes: "Done",
    installed: today,
    attachments,
    certificate: {...certificate("Complete"),paymentMethod:"Check"},
  });
  assert.equal(j.stage, "Production");
  assert.equal(j.operations.report.pending, true);
  const salesEmail=(await pg.query("SELECT body FROM production.operations_email WHERE subject LIKE '%Completion Results%' AND subject LIKE $1",['%Customer ID '+j.number])).rows[0];
  assert.match(salesEmail.body,/5 out of 5 stars/);
  assert.match(salesEmail.body,/Fits &lt;1\/8 inch/);
  const certificateEmail = (
    await pg.query("SELECT body FROM production.operations_email WHERE id=$1", [
      j.operations.report.certificateEmailId,
    ])
  ).rows[0];
  const certificatePackage = JSON.parse(certificateEmail.body);
  assert.equal(certificatePackage.kind, "job-certificate");
  assert.match(certificatePackage.filename, /Certificate-LEGACY-1\.pdf$/);
  assert.equal(
    Buffer.from(certificatePackage.pdfBase64, "base64")
      .subarray(0, 4)
      .toString(),
    "%PDF",
  );
  assert.equal(
    (
      await pg.query(
        "SELECT count(*)::integer AS count FROM production.notifications WHERE recipient_id=$1 AND message LIKE '%Field supervisor review required%'",
        [fs.id],
      )
    ).rows[0].count,
    1,
  );
  await assert.rejects(
    () => act(pa, "reviewReport", { approve: true }),
    /approval required/,
  );
  await act(fs, "reviewReport", { approve: true });
  assert.equal(j.stage, "Closed");
  assert.equal(j.operations.report.confirmed, true);
  assert.equal(j.scheduleCompletedOn, today);
  await act(fs, "edit", { notes: "New notes" });
  assert.equal(j.notes, "New notes");
  await assert.rejects(() => act(fs, "edit", { amount: 10 }), /protected/);
  await act(fs, "request", {
    type: "ACCRF",
    details: "Extra trim",
    amount: 5100,
  });
  const req = j.operations.requests[0];
  await assert.rejects(
    () => act(fs, "reviewRequest", { id: req.id, approve: true }),
    /Administrator/,
  );
  await act(admin, "reviewRequest", { id: req.id, approve: true });
  assert.equal(j.contractAmount, 5100);
  assert.equal(j.amount, 100);
  await assert.rejects(
    () =>
      operation(admin, {
        action: "edit",
        jobId: j.id,
        version: j.version - 1,
        data: { notes: "stale" },
      }),
    /changed/,
  );
  assert.ok(j.history.some((h) => h.text.includes("approved")));
  await act(pa, "request", {
    type: "Service",
    details: "Adjust lock",
    serviceDate: addDays(today, 2),
    installerId: installer.id,
    period: "PM",
  });
  assert.equal(j.operations.requests[0].status, "Approved");
  assert.equal(j.operations.services.length, 1);
  assert.equal(j.stage, "SVC");
  await act(admin, "payment", {
    paymentType: "CHK",
    paymentAmount: 100,
    reference: "Final payment",
  });
  await act(fs, "request", {
    type: "UTI",
    details: "Customer unavailable",
    paymentReference: "Final payment",
  });
  const uti = j.operations.requests[0];
  await assert.rejects(
    () => act(pa, "reviewRequest", { id: uti.id, approve: true }),
    /Administrator/,
  );
  await act(admin, "reviewRequest", { id: uti.id, approve: true });
  assert.equal(j.stage, "UTI");
  assert.equal(aging(j, today).aged, false);
  const survey = {
    externalId: "guild-survey-1",
    customerId: j.number,
    installerId: installer.id,
    completedOn: today,
    ratings: [5, 5, 5, 5],
  };
  await operation(fs, { action: "survey", data: survey });
  await assert.rejects(
    () => operation(fs, { action: "survey", data: survey }),
    /already/,
  );
  assert.equal((await operationsData(fs)).metrics.score, 4);
  const installerQuality = await operationsData(installer);
  assert.equal(installerQuality.metrics.score, 4);
  assert.equal(installerQuality.surveys.length, 1);
  assert.equal(installerQuality.surveys[0].installer_id, installer.id);
  await assert.rejects(
    () => operation(installer, { action: "configure", data: {} }),
    /Administrator/,
  );
  await assert.rejects(
    () => operation(installer, { action: "create", data: {} }),
    /permission/,
  );
  await operation(fs, {
    action: "crewColors",
    data: { [installer.id]: "#123abc" },
  });
  assert.equal((await operationsData(fs)).crewColors[installer.id], "#123abc");
  assert.deepEqual((await operationsData(admin)).crewColors, {});
});
test("supervisor status controls and administrator deletion", async () => {
  await act(pa, "create", {
    number: "LEGACY-DELETE",
    customer: "Delete Customer",
    address: "456 Test Street",
    amount: 0,
    contractAmount: 1000,
    supervisorId: fs.id,
  });
  await assert.rejects(
    () => act(pa, "status", { target: "Production", reason: "" }),
    /supervisor or administrator/i,
  );
  await act(pa, "receive", {
    received: today,
    bay: "B-2",
    brand: "CWS",
    materialType: "SPD",
  });
  await act(pa, "permit", { received: true, number: "PERMIT-200" });
  await act(pa, "schedule", {
    date: today,
    period: "AM",
    installerId: installer.id,
    stop: 2,
    additionalInstructions: "Side gate",
  });
  await act(fs, "status", { target: "Production" });
  assert.equal(j.stage, "Production");
  await act(fs, "status", { target: "InProgress" });
  assert.equal(j.stage, "InProgress");
  assert.equal(aging(j, today).kind, "Production");
  const incKinds = ["front", "rear", "left", "right", "issue", "incomplete"];
  const incAttachments = incKinds.map((kind) => ({
    key: `jobs/${j.id}/${kind}/${crypto.randomUUID()}`,
    name: kind + ".jpg",
    kind,
  }));
  for (const a of incAttachments)
    await pg.query(
      "INSERT INTO production.attachment_uploads(key,staging_key,job_id,kind,member_id,name,expires,status,sha256) VALUES($1,$1,$2,$3,$4,$5,0,'ready',$1)",
      [a.key, j.id, a.kind, installer.id, a.name],
    );
  await act(installer, "report", {
    measurementSurvey: {stars:5},
    id: crypto.randomUUID(),
    status: "Incomplete",
    reason: "Damaged sash",
    notes: "Return needed",
    installed: today,
    attachments: incAttachments,
    certificate: certificate("Incomplete"),
  });
  await assert.rejects(
    () => act(fs, "reviewReport", { approve: true }),
    /reorder information/i,
  );
  await act(fs, "edit", { reorder: "Order replacement sash" });
  await act(fs, "reviewReport", { approve: true });
  assert.equal(j.stage, "Incomplete");
  const id = j.id;
  await assert.rejects(() => act(fs, "delete"), /Administrator/);
  await act(admin, "delete");
  assert.equal(
    (await pg.query("SELECT id FROM production.jobs WHERE id=$1", [id])).rows
      .length,
    0,
  );
});
test("admin override and payment permissions", async () => {
  await act(pa, "create", {
    number: "ADMIN-OVERRIDE",
    customer: "Override test",
    address: "Test street",
    amount: 1000,
    contractAmount: 1000,
    supervisorId: fs.id,
    paymentMethod: "CHK",
  });
  for (const member of [fs, pa, installer])
    await assert.rejects(
      () =>
        act(member, "adminResult", {
          target: "Closed",
          confirmed: true,
          reason: "Legacy closeout",
        }),
      /Administrator|assigned/,
    );
  await assert.rejects(() =>
    act(admin, "adminResult", {
      target: "Closed",
      confirmed: false,
      reason: "Legacy closeout",
    }),
  );
  await assert.rejects(
    () =>
      act(admin, "adminResult", {
        target: "Incomplete",
        confirmed: true,
        reason: "",
      }),
    /reason|characters/i,
  );
  await assert.rejects(
    () =>
      act(admin, "adminResult", {
        target: "Incomplete",
        confirmed: true,
        reason: "Legacy incomplete",
      }),
    /reorder/i,
  );
  await assert.rejects(
    () => act({ ...fs, can_edit_jobs: 0 }, "edit", { paymentMethod: "PO" }),
    /editing permission/i,
  );
  await assert.rejects(
    () => act({ ...fs, role: "office" }, "edit", { paymentMethod: "PO" }),
    /payment method/i,
  );
  await act(fs, "edit", { notes: "No payment change" });
  assert.equal(j.paymentMethod, "CHK");
  await act(admin, "edit", { paymentMethod: "PO" });
  assert.equal(j.paymentMethod, "PO");
  await assert.rejects(
    () =>
      act(admin, "adminResult", {
        target: "Incomplete",
        confirmed: true,
        reason: "Historical job missing photos",
        reorder: "Replacement sash needed",
      }),
    /reorder date/i,
  );
  await act(admin, "adminResult", {
    target: "Incomplete",
    confirmed: true,
    reason: "Historical job missing photos",
    reorder: "Replacement sash needed",
    reorderDate: today,
  });
  assert.equal(j.stage, "Incomplete");
  assert.equal(j.reorder, "Replacement sash needed");
  assert.equal(j.reorderDate, today);
  assert.equal(j.incompleteSince, today);
  assert.equal(j.attachments.length, 0);
  assert.equal(aging(j, today).aged, false);
  assert.equal(aging(j, today).missing, false);
  await act(admin, "adminResult", {
    target: "Closed",
    confirmed: true,
    reason: "Verified closure in Leads",
  });
  assert.equal(j.stage, "Closed");
  assert.equal(j.scheduleCompletedOn, today);
  assert.ok(
    j.history.some(
      (h) =>
        h.text.includes("Administrator override") &&
        h.text.includes("Verified closure"),
    ),
  );
});
test("excluded jobs do not affect aging or missing-date totals", () => {
  for (const stage of [
    "Received",
    "Production",
    "InProgress",
    "Incomplete",
    "PO",
    "COLL",
    "UTI",
    "SVC",
  ]) {
    const job = {
      stage,
      paymentMethod: ["PO", "COLL", "UTI", "SVC"].includes(stage)
        ? "CHK"
        : "PO",
      amount: 9000,
      received: "2020-01-01",
      installed: "2020-01-01",
      incompleteSince: "2020-01-01",
    };
    assert.equal(aging(job, today).aged, false);
    assert.equal(aging(job, today).kind, null);
    const metrics = bonusMetrics([job], [], null, today);
    assert.equal(metrics.count, 0);
    assert.equal(metrics.amount, 0);
    assert.equal(metrics.unknownDates, 0);
  }
  for (const stage of ["SERV", "Service", "Collections", "Unable To Install"]) {
    const job = {
      stage,
      paymentMethod: "CHK",
      amount: 9000,
      received: "2020-01-01",
      installed: "2020-01-01",
      incompleteSince: "2020-01-01",
    };
    assert.equal(aging(job, today).aged, false);
    assert.equal(aging(job, today).kind, null);
  }
  const legacyCollection = {
    stage: "Incomplete",
    status: "COLL",
    paymentMethod: "CHK",
    amount: 9000,
    incompleteSince: "2020-01-01",
  };
  assert.equal(aging(legacyCollection, today).aged, false);
  assert.equal(bonusMetrics([legacyCollection], [], null, today).count, 0);
});
test("administrator COLL selection approves immediately and removes the job from aging", async () => {
  await act(pa, "create", {
    number: "ADMIN-COLL",
    customer: "Collection Customer",
    address: "789 Test Street",
    amount: 2500,
    contractAmount: 5000,
    supervisorId: fs.id,
  });
  await act(pa, "receive", {
    received: addDays(today, -40),
    materials: [{ bay: "C-4", brand: "Simonton", materialType: "Window" }],
  });
  assert.equal(aging(j, today).aged, true);
  await act(admin, "request", {
    type: "COLL",
    details: "Customer refused final payment",
    refused: true,
  });
  assert.equal(j.stage, "COLL");
  assert.equal(j.operations.requests[0].status, "Approved");
  assert.equal(aging(j, today).aged, false);
  const data = await operationsData(admin),
    saved = data.jobs.find((row) => row.number === "ADMIN-COLL");
  assert.ok(saved);
  assert.equal(aging(saved, today).aged, false);
});
test("Tampa themes persist and reorder editing updates INC aging", async () => {
  for (const theme of ["lightning", "buccaneers", "creamsicle"]) {
    await pg.query("UPDATE production.members SET theme=$1 WHERE id=$2", [
      theme,
      fs.id,
    ]);
    assert.equal(
      (
        await pg.query("SELECT theme FROM production.members WHERE id=$1", [
          fs.id,
        ])
      ).rows[0].theme,
      theme,
    );
  }
  await act(pa, "create", {
    number: "REORDER-EDIT",
    customer: "Reorder Test",
    address: "Test Street",
    amount: 100,
  });
  await act(admin, "adminResult", {
    target: "Incomplete",
    confirmed: true,
    reason: "Historical record",
    reorder: "Sash",
    reorderDate: today,
  });
  await act(pa, "edit", {
    reorder: "Replacement sash ordered",
    reorderDate: addDays(today, -46),
  });
  assert.equal(j.incompleteSince, addDays(today, -46));
  assert.equal(j.reorder, "Replacement sash ordered");
  assert.equal(aging(j, today).aged, true);
});
test("period and aging boundaries", () => {
  assert.deepEqual(bonusPeriod("2026-09-15"), {
    start: "2026-08-26",
    end: "2026-09-29",
  });
  assert.deepEqual(bonusPeriod("2026-09-30"), {
    start: "2026-09-30",
    end: "2026-10-27",
  });
  assert.equal(
    aging(
      { stage: "Received", received: addDays(today, -30), install: today },
      today,
    ).aged,
    false,
  );
  assert.equal(
    aging(
      { stage: "Received", received: addDays(today, -31), install: today },
      today,
    ).aged,
    true,
  );
  assert.equal(
    aging({ stage: "Incomplete", incompleteSince: addDays(today, -45) }, today)
      .aged,
    true,
  );
  assert.equal(
    aging({ stage: "UTI", received: addDays(today, -90) }, today).aged,
    false,
  );
  const m = bonusMetrics(
    [],
    [{ completed_on: today, ratings: [5, 5, 5, 5] }],
    null,
    today,
  );
  assert.equal(m.score, 4);
  assert.equal(m.estimate, null);
});
test("completion and incomplete evidence requirements", () => {
  assert.deepEqual(requiredReportKinds("Complete"), [
    "front",
    "rear",
    "left",
    "right",
  ]);
  assert.deepEqual(requiredReportKinds("Incomplete"), [
    "front",
    "rear",
    "left",
    "right",
    "issue",
  ]);
  const files = (kinds) => kinds.map((kind, i) => ({ kind, key: "file-" + i }));
  assert.equal(
    reportError({
      status: "Complete",
      reason: "",
      attachments: files(requiredReportKinds("Complete")),
      certificate: certificate("Complete"),
    }),
    "",
  );
  assert.equal(
    reportError({
      status: "Incomplete",
      reason: "Broken glass",
      attachments: files(requiredReportKinds("Incomplete")),
      certificate: certificate("Incomplete"),
    }),
    "",
  );
  assert.match(
    reportError({
      status: "Incomplete",
      reason: "",
      attachments: files(requiredReportKinds("Incomplete")),
      certificate: certificate("Incomplete"),
    }),
    /Explain/,
  );
  assert.match(
    reportError({
      status: "Incomplete",
      reason: "Broken glass",
      attachments: files(["front", "rear", "left", "right"]),
      certificate: certificate("Incomplete"),
    }),
    /photos of the issue/i,
  );
});
test("FS and Admin submit and approve their own closeout evidence", async () => {
  for (const [member, result] of [
    [fs, "Incomplete"],
    [admin, "Complete"],
  ]) {
    await act(pa, "create", {
      number: "STAFF-" + result,
      customer: "Staff report test",
      address: "123 Main",
      amount: 0,
      supervisorId: fs.id,
      paymentMethod: "AQUA",
    });
    await act(pa, "receive", {
      received: today,
      materials: [
        { bay: "A1", brand: "CWS", materialType: "Window" },
        { bay: "A2", brand: "CWS", materialType: "SPD" },
      ],
    });
    await act(pa, "receive", {
      received: today,
      materials: [{ bay: "A1", brand: "CWS", materialType: "Window" }],
    });
    assert.equal(j.materials.length, 1);
    await act(pa, "permit", {
      received: true,
      number: "P1",
      buildingDepartment: "City of Tampa",
    });
    await act(pa, "schedule", {
      date: today,
      period: "AM",
      installerId: installer.id,
      stop: 1,
    });
    await act(fs, "start");
    const view = (await operationsData(installer)).jobs.find(
      (v) => v.id === j.id,
    );
    assert.equal(view.buildingDepartment, "City of Tampa");
    assert.equal(view.paymentMethod, "AQUA");
    const attachments = requiredReportKinds(result).map((kind) => ({
      key: `jobs/${j.id}/${kind}/${crypto.randomUUID()}`,
      kind,
      name: kind + ".jpg",
    }));
    for (const a of attachments)
      await pg.query(
        "INSERT INTO production.attachment_uploads(key,staging_key,job_id,kind,member_id,name,expires,status,sha256) VALUES($1,$1,$2,$3,$4,$5,0,'ready',$1)",
        [a.key, j.id, a.kind, member.id, a.name],
      );
    const report = {
      id: crypto.randomUUID(),
      status: result,
      reason: "Damaged sash",
      notes: "Recorded by staff",
      installed: today,
      attachments,
      certificate: {...certificate(result),paymentMethod:"Aqua Financing"},
    };
    await assert.rejects(() => act(pa, "report", report), /Only the assigned/);
    await assert.rejects(
      () =>
        act(member, "report", { ...report, attachments: attachments.slice(1) }),
      /front/i,
    );
    await act(member, "report", report);
    assert.equal(j.operations.report.submittedBy, member.id);
    assert.equal(j.operations.report.installerId, installer.id);
    if (result === "Incomplete") {
      await assert.rejects(
        () => act(member, "reviewReport", { approve: true }),
        /reorder/i,
      );
      await act(member, "edit", { reorder: "Replacement sash ordered" });
    }
    await act(member, "reviewReport", { approve: true });
    assert.equal(j.stage, result === "Complete" ? "Closed" : "Incomplete");
  }
});
test("GQ imports are permission checked, converted once, deduplicated and conflict-safe", async () => {
  const { importGuild } = await vite.ssrLoadModule(
    "/lib/report-import-store.ts",
  );
  const rows = [
    {
      code: "C999",
      name: "Imported Crew",
      supervisor: fs.name,
      customerId: "1001",
      completedOn: today,
      ratings: [4, 3, 4, 4],
    },
  ];
  await assert.rejects(() => importGuild(fs, { rows }), /Administrator/);
  assert.deepEqual(await importGuild(admin, { rows }), {
    created: 1,
    inserted: 1,
    skipped: 0,
    reassigned: 0,
  });
  assert.deepEqual(await importGuild(admin, { rows }), {
    created: 0,
    inserted: 0,
    skipped: 1,
    reassigned: 0,
  });
  const crew = (
    await pg.query(
      "SELECT * FROM production.members WHERE installer_code='C999'",
    )
  ).rows[0];
  assert.equal(crew.supervisor_id, fs.id);
  assert.equal(
    (
      await pg.query(
        "SELECT * FROM production.credentials WHERE member_id=$1",
        [crew.id],
      )
    ).rows.length,
    0,
  );
  const survey = (
    await pg.query(
      "SELECT * FROM production.operations_surveys WHERE external_id LIKE 'gq:C999:%'",
    )
  ).rows[0];
  assert.deepEqual(survey.ratings, [5, 4, 5, 5]);
  const linked = crypto.randomUUID();
  await pg.query(
    "INSERT INTO production.members(id,name,email,role,installer_code,active) VALUES($1,$2,$3,'installer',NULL,1)",
    [linked, "Imported Crew", "linked@example.com"],
  );
  await pg.query(
    "INSERT INTO production.credentials(member_id,password_hash,must_change,generation) VALUES($1,'hash',0,1)",
    [linked],
  );
  const relinked = await importGuild(admin, {
    rows: rows.map((r) => ({ ...r, installerId: linked })),
  });
  assert.equal(relinked.reassigned, 1);
  assert.equal(
    (
      await pg.query(
        "SELECT installer_id FROM production.operations_surveys WHERE external_id LIKE 'gq:C999:%'",
      )
    ).rows[0].installer_id,
    linked,
  );
  assert.equal(
    (
      await pg.query(
        "SELECT installer_code FROM production.members WHERE id=$1",
        [linked],
      )
    ).rows[0].installer_code,
    "C999",
  );
  await assert.rejects(
    () => importGuild(admin, { rows: [{ ...rows[0], ratings: [0, 0, 0, 0] }] }),
    /Conflicting/,
  );
  assert.deepEqual(
    (
      await pg.query(
        "SELECT ratings FROM production.operations_surveys WHERE id=$1",
        [survey.id],
      )
    ).rows[0].ratings,
    [5, 4, 5, 5],
  );
});
test("bonus payout amounts use the selected category rows, including printed zero", () => {
  const config = {
    period: "2026-09-29",
    pool: 7667,
    dollars: [45735, 76225, 106715, 137206],
    jobs: [6, 12, 19, 25],
    quality: [3.8, 3.75, 3.7, 3.6, 3.5],
    payouts: {
      dollars: [3680, 3067, 2300, 1533, 767, 0],
      jobs: [1840, 1533, 1150, 767, 383, 0],
      quality: [3680, 3067, 2300, 1533, 0, 0],
    },
  };
  const surveys = [{ completed_on: "2026-09-01", ratings: [5, 5, 4, 4] }];
  const m = bonusMetrics([], surveys, config, "2026-09-17");
  assert.equal(m.score, 3.5);
  assert.equal(m.estimate, 5520);
  const score = bonusMetrics(
    [],
    [...surveys, { completed_on: "2026-08-25", ratings: [1, 1, 1, 1] }],
    config,
    "2026-09-17",
  );
  assert.equal(score.score, 3.5);
  assert.equal(score.surveys, 1);
});
test("admin and PA may correct job amounts; supervisors may not", async () => {
  await act(admin, "create", {
    number: "MONEY-CORRECTION",
    customer: "Money Test",
    address: "123 Test Street",
    amount: 100,
    contractAmount: 500,
  });
  await act(admin, "edit", { amount: 75.25, contractAmount: 450 });
  assert.equal(j.amount, 75.25);
  assert.equal(j.contractAmount, 450);
  assert.ok(j.history[0].text.includes("Balance due 100 → 75.25"));
  await act(pa, "edit", { amount: 75.25 });
  assert.equal(j.amount, 75.25);
  await assert.rejects(
    () => act(fs, "edit", { contractAmount: 1 }),
    /Administrator/,
  );
  await assert.rejects(() => act(admin, "edit", { amount: -1 }));
  await act(admin, "edit", { notes: "Keep financial values" });
  assert.equal(j.amount, 75.25);
});
test("Leads parser extracts address, bay and phones; conflicting digits are withheld", async () => {
  const { parseLeadsCustomerScan } = await vite.ssrLoadModule(
    "/lib/customer-scan.ts",
  );
  const { reconcileLeadsScans } = await vite.ssrLoadModule(
    "/lib/scan-consensus.ts",
  );
  const text =
    "Customer ID#: 506327 Job ID#: 510859\nSullivan, Steven Ph #1:813-765-0556\n4026 Priory Cir Ph #2:813-555-1111\nTampa, FL 33618\nBay:WHB Comp Contractor:C843-BDF Services LLC\nReOrd Date:8/26/2026\nLast Est Ship Date:9/21/2026\nContract Amt: $8,300.00\nBal Due: $0.00";
  const parsed = parseLeadsCustomerScan(text).values;
  assert.equal(parsed.address, "4026 Priory Cir");
  assert.equal(parsed.bay, "WHB");
  assert.equal(parsed.phone2, "(813)-555-1111");
  const same = reconcileLeadsScans([text, text, text]);
  assert.equal(same.values.number, "506327");
  assert.equal(same.values.reorderDate, "2026-08-26");
  const conflict = reconcileLeadsScans([
    text,
    text.replace("506327", "505327"),
    text,
  ]);
  assert.equal(conflict.values.number, undefined);
  assert.ok(conflict.warnings.some((w) => w.startsWith("number:")));
});
test("scheduling COMP becomes service, INC remains incomplete, and Other schedules service", async () => {
  await act(admin, "create", {
    number: "SERVICE-SCHEDULE",
    customer: "Service Customer",
    address: "123 Test Street",
    amount: 0,
    contractAmount: 100,
  });
  await act(admin, "permit", { received: true, number: "P-1" });
  await pg.query(
    "UPDATE production.jobs SET payload=jsonb_set(jsonb_set(payload::jsonb,'{stage}','\"Closed\"'),'{scheduleCompletedOn}',to_jsonb($2::text)) WHERE id=$1",
    [j.id, today],
  );
  await reload();
  const future = addDays(today, 3);
  await act(pa, "schedule", {
    date: future,
    period: "AM",
    installerId: installer.id,
    stop: 1,
  });
  assert.equal(j.stage, "SVC");
  assert.equal(j.scheduleCompletedOn, "");
  const { installAppointments } = await vite.ssrLoadModule(
    "/lib/install-calendar.ts",
  );
  assert.equal(installAppointments(j, [future]).length, 1);
  assert.equal(aging(j, today).aged, false);
  await pg.query(
    "UPDATE production.jobs SET payload=jsonb_set(payload::jsonb,'{stage}','\"Incomplete\"') WHERE id=$1",
    [j.id],
  );
  await reload();
  await act(pa, "schedule", {
    date: future,
    period: "PM",
    installerId: installer.id,
    stop: 1,
  });
  assert.equal(j.stage, "Incomplete");
  await assert.rejects(
    () =>
      act(admin, "request", {
        type: "Service",
        details: "Adjust lock",
        serviceDate: future,
        installerId: installer.id,
        period: "AM",
      }),
    /Only COMP or SVC/,
  );
  await pg.query(
    "UPDATE production.jobs SET payload=jsonb_set(payload::jsonb,'{stage}','\"Closed\"') WHERE id=$1",
    [j.id],
  );
  await reload();
  await act(fs, "request", {
    type: "Service",
    details: "Adjust lock",
    serviceDate: future,
    installerId: installer.id,
    period: "AM",
  });
  assert.equal(j.stage, "SVC");
  assert.equal(j.operations.requests[0].status, "Approved");
  assert.equal(j.operations.services.length, 1);
  assert.equal(j.operations.services[0].date, future);
  const view = await operationsData(installer);
  assert.equal(
    view.jobs.find((v) => v.id === j.id).operations.services.length,
    1,
  );
});
test("month-end snapshot export saves once and exposes history only to reviewers", async () => {
  const { saveMonthEndBonusSnapshot } = await vite.ssrLoadModule(
    "/lib/operations-store.ts",
  );
  assert.equal(
    (await saveMonthEndBonusSnapshot(new Date("2026-09-29T20:00:00Z"))).saved,
    false,
  );
  assert.equal(
    (await saveMonthEndBonusSnapshot(new Date("2026-09-30T03:59:00Z"))).saved,
    true,
  );
  assert.equal(
    (await saveMonthEndBonusSnapshot(new Date("2026-09-30T03:59:30Z"))).saved,
    false,
  );
  const snapshots = (await operationsData(admin)).bonusSnapshots;
  assert.equal(snapshots[0].period.end, "2026-09-29");
  assert.equal(snapshots[0].asOf, "2026-09-29");
  assert.ok((await operationsData(fs)).bonusSnapshots.length);
  assert.equal((await operationsData(pa)).bonusSnapshots.length, 0);
});
test("installer days off persist, stay private and block job and service assignments", async () => {
  const day = "2030-04-08";
  await operation(installer, {
    action: "dayOff",
    data: { installerId: installer.id, date: day, off: true },
  });
  assert.ok(
    (await operationsData(installer)).daysOff.some((r) => r.date === day),
  );
  await assert.rejects(
    () =>
      operation(installer, {
        action: "dayOff",
        data: { installerId: fs.id, date: day, off: true },
      }),
    /own/,
  );
  await act(admin, "create", {
    number: "DAY-OFF",
    customer: "Test",
    address: "123 Main",
    amount: 0,
  });
  await act(admin, "permit", { received: true, number: "P" });
  await assert.rejects(
    () =>
      act(pa, "schedule", {
        date: day,
        period: "AM",
        installerId: installer.id,
        stop: 1,
      }),
    /NOT WORKING/,
  );
  await assert.rejects(
    () =>
      act(fs, "schedule", {
        date: "2030-04-05",
        endDate: "2030-04-09",
        period: "AM",
        installerId: installer.id,
        stop: 1,
      }),
    /NOT WORKING/,
  );
  await pg.query(
    "UPDATE production.jobs SET payload=jsonb_set(payload::jsonb,'{stage}','\"Closed\"') WHERE id=$1",
    [j.id],
  );
  await reload();
  await assert.rejects(
    () =>
      act(admin, "request", {
        type: "Service",
        details: "Fix",
        serviceDate: day,
        installerId: installer.id,
        period: "AM",
      }),
    /NOT WORKING/,
  );
  await operation(installer, {
    action: "dayOff",
    data: { installerId: installer.id, date: day, off: false },
  });
  await act(pa, "schedule", {
    date: day,
    period: "AM",
    installerId: installer.id,
    stop: 1,
  });
  await assert.rejects(
    () =>
      operation(installer, {
        action: "dayOff",
        data: { installerId: installer.id, date: day, off: true },
      }),
    /already scheduled/,
  );
});
test("PA can schedule unassigned; office roles can assign later without changing date", async () => {
  await act(pa, "create", {
    number: "UNASSIGNED-TEST",
    customer: "Unassigned Test",
    address: "123 Main",
    amount: 0,
  });
  await act(pa, "permit", { received: true, number: "U1" });
  await act(pa, "schedule", {
    date: "2031-04-07",
    period: "AM",
    installerId: "",
    stop: 1,
  });
  assert.equal(j.installerId, "");
  assert.equal(j.crew, "Unassigned");
  assert.equal(j.install, "2031-04-07");
  assert.ok(!(await operationsData(installer)).jobs.some((x) => x.id === j.id));
  await act(fs, "edit", { assignedInstallerId: installer.id });
  assert.equal(j.installerId, installer.id);
  assert.equal(j.install, "2031-04-07");
  const { displayDate } = await vite.ssrLoadModule("/lib/display-date.ts");
  assert.equal(displayDate("2026-10-01"), "10/01/2026");
  assert.equal(displayDate(""), "");
});

test("multi-day schedules, permit details and payment permissions persist", async () => {
  await act(pa, "create", {
    number: "MULTI",
    supervisorId: fs.id,
    customer: "Multi day customer",
    address: "123 Test",
    amount: 100,
    permitNumber: "OPT",
    buildingDepartment: "Tampa",
    permitExpiration: "2027-01-01",
  });
  assert.equal(j.permitNumber, "OPT");
  assert.equal(j.permitExpiration, "2027-01-01");
  await act(pa, "receive", {
    received: today,
    materials: [{ bay: "A1", brand: "CWS", materialType: "Window" }],
  });
  await act(pa, "permit", {
    received: true,
    number: "OPT",
    buildingDepartment: "Tampa",
    expiration: "2027-01-01",
    buildingDepartmentPhone: "8135551234",
    privateProvider: true,
  });
  await assert.rejects(
    () => act(fs, "payment", { amount: 0, paymentType: "CHK" }),
    /Administrator/i,
  );
  await assert.rejects(
    () => act(pa, "payment", { amount: 0, paymentType: "CHK" }),
    /Administrator/i,
  );
  await act(admin, "payment", {
    paymentAmount: 100,
    paymentType: "FNC",
    reference: "Paid",
  });
  assert.equal(j.paymentMethod, "FNC");
  await assert.rejects(() =>
    act(fs, "schedule", {
      date: today,
      endDate: addDays(today, -1),
      period: "AM",
      installerId: installer.id,
      stop: 1,
    }),
  );
  await act(fs, "schedule", {
    date: today,
    endDate: addDays(today, 3),
    period: "AM",
    installerId: installer.id,
    stop: 1,
  });
  assert.equal(j.installEnd, addDays(today, 3));
  const view = (await operationsData(installer)).jobs.find(
    (v) => v.id === j.id,
  );
  assert.equal(view.installEnd, addDays(today, 3));
  assert.equal(view.privateProvider, true);
  assert.equal(view.permitExpiration, "2027-01-01");
});
test("installer profile ownership and inactivity are enforced", async () => {
  const { saveInstallerProfile, installerProfiles } = await vite.ssrLoadModule(
    "/lib/installer-directory.ts",
  );
  const p = {
    id: installer.id,
    name: "Updated Crew",
    leadInstallerName: "Lead Name",
    phone: "8135551234",
    address: "123 Main",
    contactEmail: "contact@example.com",
    emergencyContact: "Contact",
    emergencyPhone: "8135555678",
  };
  p.savedDrawnSignature=signature;
  await saveInstallerProfile(installer, p);
  const own = await installerProfiles(installer);
  assert.equal(own.installers.length, 1);
  assert.equal(own.installers[0].savedDrawnSignature,signature);
  assert.equal((await operationsData(installer)).leadProfile.savedDrawnSignature,signature);
  await assert.rejects(()=>saveInstallerProfile(installer,{...p,savedDrawnSignature:"not-a-signature"}),/installer profile/i);
  assert.equal(own.installers[0].leadInstallerName, "Lead Name");
  await assert.rejects(
    () => saveInstallerProfile(installer, { ...p, inactive: true }),
    /Only a Field/,
  );
  await assert.rejects(() => saveInstallerProfile(pa, p), /own installer/);
  await saveInstallerProfile(fs, { ...p, inactive: true });
  assert.equal(
    (await installerProfiles(fs)).installers.find((x) => x.id === installer.id)
      .active,
    0,
  );
  await reload();
  await assert.rejects(
    () =>
      act(fs, "schedule", {
        date: today,
        period: "AM",
        installerId: installer.id,
        stop: 1,
      }),
    /installer/i,
  );
  await saveInstallerProfile(admin, { ...p, inactive: false });
});
test("survey detail scores preserve zeros and only link unique customer IDs", async () => {
  const { surveyDetails } = await vite.ssrLoadModule("/lib/survey-details.ts");
  const survey = {
    external_id: "gq:C123:1001:2026-09-01",
    ratings: [1, 5, 5, 5],
  };
  assert.equal(surveyDetails(survey, []).score, 3);
  assert.equal(surveyDetails(survey, []).customerId, "1001");
  assert.deepEqual(
    surveyDetails({ ...survey, ratings: "[5,4,5,5]" }, []).ratings,
    [4, 3, 4, 4],
  );
  assert.equal(surveyDetails({ ...survey, ratings: null }, []).score, null);
  assert.equal(
    surveyDetails(survey, [{ id: "a", number: "1001" }]).job.id,
    "a",
  );
  assert.equal(
    surveyDetails(survey, [
      { id: "a", number: "1001" },
      { id: "b", number: "1001" },
    ]).job,
    null,
  );
});

test("payment amount subtracts exactly and rejects stale or excessive payments", async () => {
  await act(admin, "create", {
    number: "PAYMENT-NEW",
    customer: "Payment",
    address: "123 Street",
    supervisorId: fs.id,
    amount: 1000.25,
  });
  await assert.rejects(() =>
    act(admin, "payment", {
      amount: 200,
      paymentType: "CC",
      reference: "Old client",
    }),
  );
  await assert.rejects(() =>
    act(admin, "payment", {
      paymentAmount: 1001,
      paymentType: "CC",
      reference: "Too much",
    }),
  );
  await act(admin, "payment", {
    paymentAmount: 200.1,
    paymentType: "CC",
    reference: "Receipt",
  });
  assert.equal(j.amount, 800.15);
  const version = j.version;
  await act(admin, "payment", {
    paymentAmount: 800.15,
    paymentType: "CHK",
    reference: "Final",
  });
  assert.equal(j.amount, 0);
  await assert.rejects(
    () =>
      operation(admin, {
        action: "payment",
        jobId: j.id,
        version,
        data: { paymentAmount: 800.15, paymentType: "CHK", reference: "Retry" },
      }),
    /changed/,
  );
});
test("any status can be scheduled, hourly slots persist, only admin reverses PROD", async () => {
  await act(pa, "create", {
    number: "ANY-STATUS",
    customer: "Schedule",
    address: "123 Main",
    supervisorId: fs.id,
    amount: 0,
  });
  await act(pa, "permit", { received: true, number: "P2" });
  await act(pa, "schedule", {
    date: today,
    period: "AM",
    time: "09:00",
    installerId: installer.id,
    stop: 1,
  });
  assert.equal(j.stage, "Ordered");
  assert.equal(j.installTime, "09:00");
  await act(pa, "receive", {
    received: today,
    materials: [{ bay: "B1", brand: "CWS", materialType: "Window" }],
  });
  await act(fs, "start");
  await assert.rejects(
    () => act(fs, "status", { target: "Received" }),
    /Administrator/i,
  );
  await act(admin, "status", { target: "Received" });
  assert.equal(j.stage, "Received");
  assert.equal(j.received, today);
  assert.equal(j.install, "");
  await act(pa, "schedule", {
    date: today,
    period: "AM",
    time: "09:00",
    installerId: installer.id,
    stop: 1,
  });
  await act(fs, "start");
  for (const stage of [
    "Production",
    "InProgress",
    "Incomplete",
    "Closed",
    "COLL",
    "UTI",
    "SVC",
  ]) {
    await pg.query(
      "UPDATE production.jobs SET payload=(payload::jsonb || jsonb_build_object('stage',$1::text))::text WHERE id=$2",
      [stage, j.id],
    );
    await reload();
    await act(fs, "schedule", {
      date: today,
      endDate: addDays(today, 5),
      period: "PM",
      time: "14:00",
      installerId: installer.id,
      stop: 2,
    });
    assert.equal(j.stage, stage === "Closed" ? "SVC" : stage);
    assert.equal(j.installTime, "14:00");
    assert.equal(j.scheduleCompletedOn, "");
  }
  await assert.rejects(() =>
    act(fs, "schedule", {
      date: today,
      period: "PM",
      time: "14:30",
      installerId: installer.id,
      stop: 2,
    }),
  );
});
test("multi-day calendar skips weekends, counts inclusively and cuts off approved completion", async () => {
  const { installAppointments, remainingWorkdays } = await vite.ssrLoadModule(
    "/lib/install-calendar.ts",
  );
  const job = {
    install: "2026-09-18",
    installEnd: "2026-09-21",
    installTime: "09:00",
  };
  const dates = ["2026-09-18", "2026-09-19", "2026-09-20", "2026-09-21"];
  const rows = installAppointments(job, dates);
  assert.deepEqual(
    rows.map((x) => x.date),
    ["2026-09-18", "2026-09-21"],
  );
  assert.deepEqual(
    rows.map((x) => x.daysLeft),
    [2, 1],
  );
  assert.equal(remainingWorkdays("2026-09-18", "2026-09-25"), 6);
  assert.equal(
    installAppointments({ ...job, scheduleCompletedOn: "2026-09-18" }, dates)
      .length,
    1,
  );
  assert.equal(
    installAppointments(
      { ...job, operations: { report: { pending: true, status: "Complete" } } },
      dates,
    ).length,
    2,
  );
});
test("admin cancels production including pending reports and preserves received aging", async () => {
  await act(pa, "create", {
    number: "CANCEL-PROD",
    customer: "Canceled install",
    address: "1 Main",
    amount: 100,
    noPermitRequired: true,
  });
  const received = addDays(today, -35);
  await act(pa, "receive", {
    received,
    materials: [{ bay: "B1", brand: "CWS", materialType: "Window" }],
  });
  await act(pa, "schedule", {
    date: today,
    endDate: addDays(today, 4),
    period: "AM",
    installerId: installer.id,
    stop: 1,
  });
  await act(fs, "start");
  await act(fs, "status", { target: "InProgress" });
  await pg.query(
    "UPDATE production.jobs SET payload=(payload::jsonb||$2::jsonb)::text WHERE id=$1",
    [
      j.id,
      JSON.stringify({
        operations: {
          report: { pending: true, status: "Complete", id: "prior" },
        },
      }),
    ],
  );
  await reload();
  await assert.rejects(
    () => act(pa, "status", { target: "Received" }),
    /supervisor or administrator/i,
  );
  await assert.rejects(
    () => act(fs, "status", { target: "Received" }),
    /Administrator/,
  );
  await act(admin, "status", {
    target: "Received",
    reason: "Customer canceled appointment",
  });
  assert.equal(j.stage, "Received");
  assert.equal(j.received, received);
  assert.equal(j.installed, "");
  assert.equal(j.install, "");
  assert.equal(j.installEnd, "");
  assert.equal(j.operations.report, null);
  assert.equal(j.operations.previousReports[0].id, "prior");
  assert.equal(j.operations.previousReports[0].superseded, true);
  assert.equal(aging(j, today).aged, true);
  assert.ok(j.history[0].text.includes("Customer canceled appointment"));
  await assert.rejects(
    () => act(fs, "reviewReport", { approve: true }),
    /No report/,
  );
});
test("payments need no reference and remain admin-only", async () => {
  await act(admin, "create", {
    number: "PAY-NO-REFERENCE",
    customer: "Payment",
    address: "1 Main",
    amount: 100,
  });
  await assert.rejects(
    () => act(pa, "payment", { paymentAmount: 10, paymentType: "CHK" }),
    /Administrator/,
  );
  await act(admin, "payment", { paymentAmount: 25, paymentType: "CHK" });
  assert.equal(j.amount, 75);
  assert.ok(!j.history[0].text.includes("undefined"));
  await act(admin, "balance", { amount: 70 });
  assert.equal(j.amount, 70);
});
test("completion reports work in every assigned status and after a previous approved result", async () => {
  for (const stage of [
    "Ordered",
    "Received",
    "Production",
    "InProgress",
    "Incomplete",
    "SVC",
    "COLL",
    "UTI",
    "Closed",
  ]) {
    await act(pa, "create", {
      number: "REPORT-ANY-" + stage,
      customer: "Result test",
      address: "1 Main",
      amount: 0,
      assignedInstallerId: installer.id,
    });
    const operations = {
      report: {
        id: "old-report",
        status: "Incomplete",
        approved: true,
        pending: false,
      },
      ...(stage === "SVC"
        ? {
            services: [{ installerId: installer.id, date: addDays(today, -1) }],
          }
        : {}),
    };
    await pg.query(
      "UPDATE production.jobs SET payload=(payload::jsonb||$2::jsonb)::text WHERE id=$1",
      [
        j.id,
        JSON.stringify({
          stage,
          operations,
          ...(stage === "SVC" ? { installerId: null } : {}),
          reorder: "Replacement sash",
          reorderDate: today,
        }),
      ],
    );
    await reload();
    assert.equal(
      (await operationsData(installer)).jobs.find((x) => x.id === j.id)
        .canReport,
      true,
    );
    const status = stage === "Incomplete" ? "Incomplete" : "Complete";
    const kinds =
      status === "Incomplete"
        ? ["front", "rear", "left", "right", "issue", "incomplete"]
        : ["front", "rear", "left", "right", "completion"];
    const attachments = kinds.map((kind) => ({
      kind,
      name: kind + ".jpg",
      key: `jobs/${j.id}/${kind}/${crypto.randomUUID()}`,
    }));
    for (const a of attachments)
      await pg.query(
        "INSERT INTO production.attachment_uploads(key,staging_key,job_id,kind,member_id,name,expires,status,sha256) VALUES($1,$1,$2,$3,$4,$5,0,'ready',$1)",
        [a.key, j.id, a.kind, installer.id, a.name],
      );
    const report = {
      id: crypto.randomUUID(),
      status,
      reason: "Visit result",
      notes: "Follow-up",
      installed: today,
      attachments,
      certificate: certificate(stage === "SVC" ? "Service" : status),
      ...(stage !== "SVC" ? {measurementSurvey:{stars:5}} : {}),
    };
    await assert.rejects(
      () => act({ ...installer, id: "not-assigned" }, "report", report),
      /assigned/,
    );
    await act(installer, "report", report);
    assert.equal(j.stage, stage);
    assert.equal(j.operations.report.pending, true);
    assert.equal(j.operations.report.installerId, installer.id);
    assert.equal(j.operations.previousReports[0].id, "old-report");
    await assert.rejects(
      () => act(installer, "report", { ...report, id: crypto.randomUUID() }),
      /awaiting/,
    );
    await act(fs, "reviewReport", { approve: true });
    assert.equal(j.stage, status === "Complete" ? "Closed" : "Incomplete");
  }
});
test('service corrections can omit labor only after certificate review and retain their batch packet',async()=>{
  await pg.exec("DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF; IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF; END $$;");
  const {batchData,batchAction}=await vite.ssrLoadModule('/lib/completion-batches.ts');
  const {laborAction}=await vite.ssrLoadModule('/lib/labor-store.ts');
  const {laborReady,serviceLaborOmitted}=await vite.ssrLoadModule('/lib/labor.ts');
  const {certificateEmailHtml}=await vite.ssrLoadModule('/lib/job-certificate.ts');
  const {PDFDocument}=await import('pdf-lib');
  await act(pa,'create',{number:'SERVICE-NO-LABOR',customer:'Service correction',address:'1 Test Way',amount:0,assignedInstallerId:installer.id});
  const data={status:'Complete',reason:'',notes:'Correcting prior work',installed:today,attachments:[],certificate:certificate('Service'),omitLabor:true};
  await assert.rejects(()=>saveReportDraft(installer,{jobId:j.id,data}),/only.*service/);
  await pg.query("UPDATE production.jobs SET payload=(payload::jsonb||'{\"stage\":\"SVC\"}'::jsonb)::text WHERE id=$1",[j.id]);
  await reload();
  await saveReportDraft(installer,{jobId:j.id,data});await reload();
  assert.equal(j.operations.reportDraft.omitLabor,true);
  await assert.rejects(()=>laborAction(installer,{action:'start',jobId:j.id,version:j.version,visitType:'Service'}),/No labor payment/);
  await assert.rejects(()=>act(installer,'report',{...data,id:crypto.randomUUID()}),/front of house/i);
  for(const kind of ['front','rear','left','right']){
    const a={kind,name:kind+'.jpg',key:`jobs/${j.id}/${kind}/${crypto.randomUUID()}`};
    await pg.query("INSERT INTO production.attachment_uploads(key,staging_key,job_id,kind,member_id,name,expires,status,sha256) VALUES($1,$1,$2,$3,$4,$5,0,'ready',$1)",[a.key,j.id,kind,installer.id,a.name]);data.attachments.push(a);
  }
  await act(installer,'report',{...data,id:crypto.randomUUID()});
  assert.equal(j.operations.report.certificate.currentBalance,0);
  assert.equal(j.operations.report.certificate.remainingBalance,0);
  assert.match(certificateEmailHtml(j.operations.report.certificate),/Paid In Full \(PIF\).*\$0.00/);
  assert.ok(laborReady(j).missing.length);
  assert.ok((await batchData(pa)).jobs.find(x=>x.jobId===j.id).missing.length);
  await act(fs,'reviewReport',{approve:true});
  assert.deepEqual(laborReady(j).missing,[]);
  assert.equal(serviceLaborOmitted(j),true);
  const entry=(await batchData(pa)).jobs.find(x=>x.jobId===j.id);
  assert.ok(entry.laborId);assert.deepEqual(entry.missing,[]);
  const batch=await batchAction(pa,{items:[{jobId:j.id,laborId:entry.laborId}]});
  const file=await batchData(pa,batch.id);
  assert.equal((await PDFDocument.load(Buffer.from(file.pdf_base64,'base64'))).getPageCount(),2,'cover and service certificate only');
  await assert.rejects(()=>batchAction(pa,{items:[{jobId:j.id,laborId:entry.laborId}]}),/already in a batch/);
  await pg.query("UPDATE production.jobs SET payload=jsonb_set(jsonb_set(payload::jsonb,'{stage}','\"SVC\"'),'{operations,report}','null')::text WHERE id=$1",[j.id]);await reload();
  assert.equal(serviceLaborOmitted(j),false);
  assert.equal((await PDFDocument.load(Buffer.from((await batchData(pa,batch.id,true)).pdf_base64,'base64'))).getPageCount(),2);
});
test('job notes persist with authors and PA can add account photos',async()=>{
  await act(pa,'create',{number:'NOTES-HISTORY',customer:'Notes Customer',address:'1 Note Way',amount:0,assignedInstallerId:installer.id});
  await act(pa,'addNote',{text:'  Customer requested a morning call.  '});
  assert.equal(j.history[0].text,'Note: Customer requested a morning call.');
  assert.equal(j.history[0].by,pa.name);
  await assert.rejects(()=>act(installer,'addNote',{text:'   '}));
  await assert.rejects(()=>act({...installer,id:'unassigned'},'addNote',{text:'Not allowed'}),/not assigned/);
  await act(installer,'addNote',{text:'Confirmed with customer.'});
  assert.equal((await operationsData(installer)).jobs.find(x=>x.id===j.id).history[0].text,'Note: Confirmed with customer.');
  const a={kind:'photos',name:'note-photo.jpg',key:`jobs/${j.id}/photos/${crypto.randomUUID()}`};
  await pg.query("INSERT INTO production.attachment_uploads(key,staging_key,job_id,kind,member_id,name,expires,status,sha256) VALUES($1,$1,$2,$3,$4,$5,0,'ready',$1)",[a.key,j.id,a.kind,pa.id,a.name]);
  await act(pa,'jobPhotos',{attachments:[a]});
  assert.equal(j.attachments.find(x=>x.key===a.key).uploadedBy,pa.name);
  assert.equal(j.stage,'Ordered');
});
test("signed certificates and partial photos persist as a resumable completion draft", async () => {
  await act(pa, "create", {
    number: "REPORT-DRAFT",
    customer: "Draft Customer",
    address: "1 Draft Way",
    amount: 0,
    assignedInstallerId: installer.id,
  });
  const front = {
    kind: "front",
    name: "front.jpg",
    key: `jobs/${j.id}/front/${crypto.randomUUID()}`,
  };
  await pg.query(
    "INSERT INTO production.attachment_uploads(key,staging_key,job_id,kind,member_id,name,expires,status,sha256) VALUES($1,$1,$2,$3,$4,$5,0,'ready',$1)",
    [front.key, j.id, front.kind, installer.id, front.name],
  );
  const signed = certificate("Complete");
  const versionBeforeDraft = j.version;
  await saveReportDraft(installer, {
    jobId: j.id,
    data: {
      status: "Complete",
      reason: "",
      notes: "Returning for the remaining photos",
      installed: today,
      attachments: [front],
      certificate: signed,
    },
  });
  const restored = (await operationsData(installer)).jobs.find((x) => x.id === j.id)
    .operations.reportDraft;
  assert.equal(restored.certificate.customerSignatureDataUrl, signature);
  assert.equal(restored.attachments[0].key, front.key);
  const stalePhoto = {...front, key: `jobs/${j.id}/front/${crypto.randomUUID()}`};
  const signedAgain = {...signed, homeownerName: "Updated Customer"};
  const signOff = {jobId:j.id, data:{...restored, certificate:signedAgain, attachments:[stalePhoto]}};
  const {draft} = await saveReportDraft(installer, {...signOff, certificateOnly:true});
  assert.equal(draft.certificate.homeownerName, "Updated Customer");
  assert.deepEqual(draft.attachments, restored.attachments);
  const recovered = await saveReportDraft(installer, {...signOff, data:{...signOff.data, attachments:[front, stalePhoto]}});
  assert.deepEqual(recovered.rejectedPhotos, [stalePhoto]);
  assert.deepEqual(recovered.draft.attachments, restored.attachments);
  assert.equal(restored.notes, "Returning for the remaining photos");
  assert.ok(restored.savedAt);
  await assert.rejects(
    () => saveReportDraft(pa, { jobId: j.id, data: restored }),
    /assigned installer|Administrator/,
  );
  await reload();
  const otherKinds = ["rear", "left", "right"].map((kind) => ({
    kind,
    name: kind + ".jpg",
    key: `jobs/${j.id}/${kind}/${crypto.randomUUID()}`,
  }));
  for (const a of otherKinds)
    await pg.query(
      "INSERT INTO production.attachment_uploads(key,staging_key,job_id,kind,member_id,name,expires,status,sha256) VALUES($1,$1,$2,$3,$4,$5,0,'ready',$1)",
      [a.key, j.id, a.kind, installer.id, a.name],
    );
  const submission = {
    id: crypto.randomUUID(),
    status: "Complete",
    reason: "",
    notes: restored.notes,
    installed: today,
    attachments: [front, ...otherKinds],
    certificate: restored.certificate,
    measurementSurvey: {stars:4, notes:"Measurements matched"},
  };
  await assert.rejects(()=>operation(installer,{action:"report",jobId:j.id,version:versionBeforeDraft,data:{...submission,measurementSurvey:undefined}}),/Rate the sales rep/);
  await assert.rejects(()=>operation(installer,{action:"report",jobId:j.id,version:versionBeforeDraft,data:{...submission,measurementSurvey:{stars:6}}}),/5/);
  await operation(installer, {action:"report",jobId:j.id,version:versionBeforeDraft,data:submission});
  await reload();
  assert.equal(j.operations.report.pending, true);
  assert.equal(j.operations.reportDraft, null);
  assert.equal(j.operations.report.measurementSurvey.stars,4);
  assert.equal(j.operations.report.measurementSurvey.notes,"Measurements matched");
  await assert.rejects(
    () => operation(installer, {action:"report",jobId:j.id,version:versionBeforeDraft,data:{...submission,id:crypto.randomUUID()}}),
    /already awaiting Field Supervisor approval/,
  );
});
test("assigned installers save standalone photos in production and follow-up statuses", async () => {
  const { canAddJobPhotos } = await vite.ssrLoadModule(
    "/lib/job-photo-access.ts",
  );
  await act(pa, "create", {
    number: "FOLLOWUP-PHOTOS",
    customer: "Photos",
    address: "1 Main",
    amount: 0,
    assignedInstallerId: installer.id,
  });
  for (const stage of [
    "Production",
    "InProgress",
    "Incomplete",
    "SVC",
    "COLL",
    "UTI",
  ]) {
    await pg.query(
      "UPDATE production.jobs SET payload=(payload::jsonb||jsonb_build_object('stage',$2::text))::text WHERE id=$1",
      [j.id, stage],
    );
    await reload();
    const a = {
      key: `jobs/${j.id}/photos/${crypto.randomUUID()}`,
      name: "followup.jpg",
      kind: "photos",
    };
    await pg.query(
      "INSERT INTO production.attachment_uploads(key,staging_key,job_id,kind,member_id,name,expires,status,sha256) VALUES($1,$1,$2,$3,$4,$5,0,'ready',$1)",
      [a.key, j.id, a.kind, installer.id, a.name],
    );
    assert.equal(canAddJobPhotos(installer, j), true);
    await act(installer, "jobPhotos", { attachments: [a] });
    assert.equal(j.stage, stage);
    assert.ok(j.attachments.some((x) => x.key === a.key && x.source === "job"));
    assert.equal(j.operations.report, undefined);
    await assert.rejects(
      () => act(fs, "jobPhotos", { attachments: [a] }),
      /Upload each photo/,
    );
    assert.equal(canAddJobPhotos({ ...installer, id: "unassigned" }, j), false);
  }
  assert.equal(canAddJobPhotos(installer, { ...j, stage: "Closed" }), true);
  assert.equal(canAddJobPhotos(installer, { ...j, stage: "Received" }), true);
  assert.equal(
    canAddJobPhotos(installer, {
      ...j,
      stage: "SVC",
      installerId: "other",
      operations: { services: [{ installerId: installer.id, date: today }] },
    }),
    true,
  );
  await assert.rejects(
    () =>
      act(installer, "jobPhotos", {
        attachments: [
          {
            key: `jobs/${j.id}/photos/${crypto.randomUUID()}`,
            name: "missing.jpg",
            kind: "photos",
          },
        ],
      }),
    /Upload each photo/,
  );
});
test("stored objects support text and JSONB without silently dropping bad jobs", async () => {
  const { storedObject } = await vite.ssrLoadModule("/lib/stored-data.ts");
  assert.deepEqual(storedObject('{"number":"100"}'), { number: "100" });
  assert.deepEqual(storedObject({ number: "100" }), { number: "100" });
  for (const value of [null, "null", "[]", "invalid"])
    assert.throws(() => storedObject(value));
});
test("invalid bonus settings do not crash jobs or invent a payout", async () => {
  const id = bonusPeriod(today).end;
  const before = (
    await pg.query("SELECT * FROM production.operations_config WHERE id=$1", [
      id,
    ])
  ).rows[0];
  try {
    await pg.query(
      "INSERT INTO production.operations_config(id,payload,updated_by,updated) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO UPDATE SET payload=EXCLUDED.payload",
      [id, JSON.stringify({ period: id, pool: 10000 }), admin.id, today],
    );
    const steps = [];
    const data = await operationsData(admin, (step) => steps.push(step));
    assert.ok(data.jobs.length);
    assert.equal(data.metrics.estimate, null);
    assert.equal(data.config, null);
    assert.ok(data.warnings.some((w) => w.includes("Bonus settings")));
    assert.ok(steps.includes("jobs-decode"));
    assert.ok(steps.includes("bonus-metrics"));
    const stored = (
      await pg.query(
        "SELECT payload FROM production.operations_config WHERE id=$1",
        [id],
      )
    ).rows[0].payload;
    assert.deepEqual(stored, { period: id, pool: 10000 });
  } finally {
    if (before)
      await pg.query(
        "UPDATE production.operations_config SET payload=$2 WHERE id=$1",
        [id, JSON.stringify(before.payload)],
      );
    else
      await pg.query("DELETE FROM production.operations_config WHERE id=$1", [
        id,
      ]);
  }
});
test("only reviewers may confirm a missing aging date, and verified dates cannot be overwritten", async () => {
  await act(pa, "create", {
    number: "MISSING-DATE",
    customer: "Verify date",
    address: "123 Main",
    supervisorId: fs.id,
    amount: 100,
  });
  await pg.query(
    'UPDATE production.jobs SET payload=(payload::jsonb||\'{"stage":"Incomplete","incompleteSince":""}\'::jsonb)::text WHERE id=$1',
    [j.id],
  );
  await reload();
  await assert.rejects(
    () =>
      act(pa, "agingDate", {
        date: addDays(today, -50),
        reference: "Leads status audit",
      }),
    /supervisor/i,
  );
  await act(fs, "agingDate", {
    date: addDays(today, -50),
    reference: "Leads status audit",
  });
  assert.equal(aging(j, today).aged, true);
  await assert.rejects(
    () => act(admin, "agingDate", { date: today, reference: "New date" }),
    /unconfirmed/i,
  );
});
test("customer fields, permit flag, received corrections and bulk aging persist", async () => {
  await act(pa, "create", {
    number: "BULK-DATE",
    customer: "Jane Smith",
    firstName: "Jane",
    lastName: "Smith",
    phone2: "(813)-555-1234",
    phone3: "(813)-555-5678",
    address: "123 Main",
    amount: 100,
  });
  assert.equal(j.firstName, "Jane");
  assert.equal(j.phone2, "(813)-555-1234");
  assert.equal(j.supervisorId, "");
  const materials = [{ bay: "A1", brand: "Simonton", materialType: "Window" }];
  await act(pa, "receive", { received: today, materials });
  await assert.rejects(
    () => act(pa, "receive", { received: addDays(today, -2), materials }),
    /source or reason/i,
  );
  await act(pa, "receive", {
    received: addDays(today, -2),
    materials,
    reference: "Leads receipt",
  });
  assert.equal(j.received, addDays(today, -2));
  await act(pa, "permit", {
    received: true,
    number: "P123",
    customerSuppliedPermit: true,
  });
  assert.equal(j.customerSuppliedPermit, true);
  const batch = {
    reference: "Verified Leads report",
    rows: [
      {
        id: j.id,
        version: j.version,
        key: "received",
        date: addDays(today, -40),
      },
    ],
  };
  await assert.rejects(
    () => operation(pa, { action: "agingDates", data: batch }),
    /supervisor/i,
  );
  await operation(fs, { action: "agingDates", data: batch });
  await reload();
  assert.equal(j.received, addDays(today, -40));
  assert.equal(aging(j, today).aged, true);
  await assert.rejects(
    () => operation(fs, { action: "agingDates", data: batch }),
    /changed|refresh/i,
  );
  assert.match(j.history[0].text, /Verified Leads report/);
});
test("installer supervisor assignment is displayed and propagated to linked jobs", async () => {
  const { saveInstallerProfile, installerProfiles } = await vite.ssrLoadModule(
    "/lib/installer-directory.ts",
  );
  await act(admin, "create", {
    number: "CREW-ASSIGN",
    customer: "Crew Customer",
    address: "123 Main",
    amount: 0,
    assignedInstallerId: installer.id,
  });
  assert.equal(j.supervisorId, fs.id);
  const profile = (await installerProfiles(admin)).installers.find(
    (x) => x.id === installer.id,
  );
  assert.equal(profile.supervisorId, fs.id);
  const p = {
    id: installer.id,
    name: installer.name,
    leadInstallerName: "Lead",
    phone: "",
    address: "",
    contactEmail: "",
    emergencyContact: "",
    emergencyPhone: "",
    supervisorId: admin.id,
  };
  await assert.rejects(() => saveInstallerProfile(installer, p), /supervisor/i);
  await saveInstallerProfile(admin, p);
  await reload();
  assert.equal(j.supervisorId, admin.id);
  assert.equal(
    (await installerProfiles(admin)).installers.find(
      (x) => x.id === installer.id,
    ).supervisorId,
    admin.id,
  );
  await assert.rejects(
    () => act(fs, "edit", { supervisorId: fs.id }),
    /installer profile/i,
  );
});

test("admin zero-balance late override and historical schedules enforce permissions", async () => {
  await act(admin, "create", {
    number: "PAST-OVERRIDE",
    customer: "Test Past",
    address: "123 Main",
    amount: 0,
  });
  await act(pa, "receive", {
    received: addDays(today, -60),
    materials: [{ bay: "A1", brand: "Simonton", materialType: "Window" }],
  });
  await act(pa, "permit", { received: true, number: "PERMIT" });
  const schedule = {
    date: addDays(today, -10),
    period: "AM",
    installerId: installer.id,
    stop: 1,
    adminOverride: true,
  };
  await act(pa, "schedule", schedule);
  assert.equal(j.install, schedule.date);
  await act(admin, "schedule", schedule);
  assert.equal(j.install, schedule.date);
  assert.equal(j.operations.pendingSchedule, null);
  assert.equal(j.stage, "Received");
  assert.match(j.history[0].text, /Scheduled/);
  await act(admin, "balance", { amount: 5, reference: "test" });
  await act(admin, "schedule", schedule);
  assert.equal(j.amount, 5);
  assert.equal(j.install, schedule.date);
  await act(fs, "schedule", { ...schedule, date: today });
  assert.equal(j.install, today);
  assert.equal(j.amount, 5);
  assert.equal(j.stage, "Received");
  assert.equal(aging(j, today).aged, true);
  assert.match(j.history[0].text, /Scheduled/);
  await act(pa, "schedule", schedule);
  assert.equal(j.install, schedule.date);
  await act(fs, "schedule", { ...schedule, adminOverride: false });
  assert.equal(j.amount, 5);
});
test("PO aliases and imported codes exclude Freedom Square balance from all aging metrics", () => {
  for (const job of [
    { paymentMethod: "PO" },
    { paymentMethod: " p.o. " },
    { paymentMethod: "Purchase Order" },
    { importSource: { paymentCode: "PO" } },
  ]) {
    const record = {
      ...job,
      stage: "Incomplete",
      amount: 51012,
      incompleteSince: addDays(today, -90),
    };
    assert.equal(aging(record, today).aged, false);
    const m = bonusMetrics([record], [], null, today);
    assert.equal(m.amount, 0);
    assert.equal(m.count, 0);
    assert.equal(m.unknownDates, 0);
  }
  assert.equal(
    aging(
      {
        paymentMethod: "CHK",
        importSource: { paymentCode: "PO" },
        stage: "Incomplete",
        incompleteSince: addDays(today, -90),
      },
      today,
    ).aged,
    true,
  );
});

test("PO stored only in customer record is excluded in API totals and job display", async () => {
  await act(admin, "create", {
    number: "PO-RECORD",
    customer: "PO record",
    address: "123 Main",
    amount: 51012,
  });
  const id = j.id;
  await pg.query(
    "UPDATE production.jobs SET payload=(payload::jsonb||$2::jsonb)::text WHERE id=$1",
    [
      id,
      JSON.stringify({
        stage: "Incomplete",
        incompleteSince: addDays(today, -90),
        paymentMethod: " ",
      }),
    ],
  );
  await pg.query(
    "INSERT INTO production.customer_records(job_id,payload) VALUES($1,$2)",
    [id, JSON.stringify({ paymentMethod: "Purchase Order (PO)" })],
  );
  const data = await operationsData(admin),
    record = data.jobs.find((x) => x.id === id);
  assert.equal(record.paymentMethod, "PO");
  assert.equal(aging(record, today).aged, false);
  assert.equal(
    data.metrics.amount,
    bonusMetrics(
      data.jobs.filter((x) => x.id !== id),
      [],
      null,
      today,
    ).amount,
  );
  await act(admin, "edit", { paymentMethod: "CHK" });
  const changed = (await operationsData(admin)).jobs.find((x) => x.id === id);
  assert.equal(changed.paymentMethod, "CHK");
  assert.equal(aging(changed, today).aged, true);
});

test("PA role can create and schedule without legacy edit flag; delivery label reaches installer", async () => {
  const assistant = { ...pa, can_edit_jobs: 0 };
  assert.equal((await operationsData(assistant)).canEdit, true);
  await act(assistant, "create", {
    number: "DELIVERY-ONLY",
    customer: "Delivery customer",
    address: "123 Main",
    amount: 0,
    deliveryOnly: true,
  });
  assert.equal(j.deliveryOnly, true);
  await act(assistant, "permit", { received: true, number: "P123" });
  await act(assistant, "schedule", {
    date: today,
    period: "AM",
    installerId: installer.id,
    stop: 1,
  });
  const visible = (await operationsData(installer)).jobs.find(
    (x) => x.id === j.id,
  );
  assert.equal(visible.deliveryOnly, true);
  await assert.rejects(
    () =>
      act(assistant, "adminResult", {
        target: "Closed",
        reason: "test",
        confirmed: true,
      }),
    /Admin/i,
  );
  await act(assistant, "edit", { deliveryOnly: false });
  assert.equal(j.deliveryOnly, false);
});

test("legacy null optional fields do not prevent customer edits or change protected values", async () => {
  await act(admin, "create", {
    number: "LEGACY-NULL",
    customer: "Legacy Account",
    address: "123 Main",
    amount: null,
    contractAmount: null,
  });
  const id = j.id;
  const legacy = {
    supervisorId: null,
    brand: null,
    materialType: null,
    phone: null,
    salesRepEmail: null,
    reportedUnits: null,
    permitExpiration: null,
  };
  await pg.query(
    "UPDATE production.jobs SET payload=(payload::jsonb||$2::jsonb)::text WHERE id=$1",
    [id, JSON.stringify(legacy)],
  );
  await reload();
  await act(pa, "edit", { notes: "Customer supplied permit delayed" });
  assert.equal(j.notes, "Customer supplied permit delayed");
  assert.equal(j.supervisorId, "");
  assert.equal(j.brand, "");
  assert.equal(j.phone, "");
  assert.equal(j.reportedUnits, null);
  assert.equal(j.amount, null);
  assert.equal(j.contractAmount, null);
  assert.equal(j.stage, "Ordered");
  await assert.rejects(
    () => act(pa, "edit", { salesRepEmail: "not-an-email" }),
    /salesRepEmail/,
  );
  await assert.rejects(() => act(pa, "edit", { customer: null }), /customer/);
  await act(pa, "edit", { amount: 0 });
  assert.equal(j.amount, 0);
});

test("location permissions, scoped maps, private links and session revocation", async () => {
  const location = await vite.ssrLoadModule("/lib/location-store.ts");
  const { digest, randomToken, SESSION_COOKIE } = await vite.ssrLoadModule(
    "/lib/auth-session.ts",
  );
  const token = randomToken(),
    hash = await digest(token),
    now = Date.now();
  await pg.query(
    "INSERT INTO production.credentials(member_id,must_change,generation) VALUES($1,0,1) ON CONFLICT(member_id) DO UPDATE SET must_change=0,generation=1",
    [installer.id],
  );
  await pg.query(
    "INSERT INTO production.sessions(token_hash,member_id,generation,restricted,expires) VALUES($1,$2,1,0,$3)",
    [hash, installer.id, now + 3600000],
  );
  const req = new Request("https://productiondesk.app/api/location", {
    headers: { cookie: SESSION_COOKIE + "=" + token },
  });
  await pg.query(
    "UPDATE production.members SET supervisor_id=$2,active=1 WHERE id=$1",
    [installer.id, fs.id],
  );
  const identity = await location.locationIdentity(req);
  assert.equal(identity.id, installer.id);
  await assert.rejects(
    () => location.requireLocation(req, installer),
    /Location sharing/,
  );
  await assert.rejects(
    () =>
      location.savePosition(identity, {
        latitude: 91,
        longitude: 0,
        accuracy: 1,
        observedAt: now,
      }),
    /Invalid/,
  );
  await assert.rejects(
    () =>
      location.savePosition(identity, {
        latitude: 27,
        longitude: -82,
        accuracy: 1,
        observedAt: now - 600000,
      }),
    /outdated/,
  );
  await location.savePosition(identity, {
    latitude: 27.9,
    longitude: -82.5,
    accuracy: 15,
    observedAt: now,
  });
  await location.requireLocation(req, installer);
  assert.equal(
    (await location.mapLocations(fs)).find((x) => x.id === installer.id).status,
    "Sharing",
  );
  assert.ok(
    (await location.mapLocations({ ...fs, id: "different-supervisor" })).some(
      (x) => x.id === installer.id,
    ),
  );
  await assert.rejects(() => location.mapLocations(pa), /Supervisor/);
  await assert.rejects(() => location.mapLocations(installer), /Supervisor/);
  const device = await location.deviceToken(req);
  const bearer = new Request("https://productiondesk.app/api/location", {
    headers: { authorization: "Bearer " + device.token },
  });
  assert.equal((await location.locationIdentity(bearer)).id, installer.id);
  await assert.rejects(() => location.deviceToken(bearer), /register/);
  const jobId = crypto.randomUUID();
  await pg.query(
    "INSERT INTO production.jobs(id,payload,updated) VALUES($1,$2,$3)",
    [
      jobId,
      JSON.stringify({
        installerId: installer.id,
        customer: "Private name",
        address: "Private address",
      }),
      new Date().toISOString(),
    ],
  );
  await location.createShare(pa, jobId);
  await assert.rejects(
    () => location.createShare({ ...fs, id: "different-supervisor" }, jobId),
    /assigned/,
  );
  const share = await location.createShare(fs, jobId, 30);
  assert.equal(
    share.greeting,
    "Hi, this is Supervisor, our team is on the way to you now!",
  );
  const visible = await location.publicLocation(share.token);
  assert.deepEqual(
    Object.keys(visible).sort(),
    [
      "accuracy",
      "expires",
      "latitude",
      "longitude",
      "observedAt",
      "stale",
      "name",
      "photo",
      "arrivalAt",
      "stopNumber",
    ].sort(),
  );
  assert.equal(visible.latitude, 27.9);
  assert.ok(visible.arrivalAt > Date.now() + 29 * 60000);
  assert.ok(!("payload" in visible));
  await pg.query(
    "UPDATE production.installer_locations SET observed_at=$2 WHERE member_id=$1",
    [installer.id, now - 180000],
  );
  const stale = await location.publicLocation(share.token);
  assert.equal(stale.stale, true);
  assert.equal(stale.latitude, 27.9);
  await pg.query(
    "UPDATE production.installer_locations SET observed_at=$2 WHERE member_id=$1",
    [installer.id, now],
  );
  await location.revokeShare(installer, jobId);
  await assert.rejects(() => location.publicLocation(share.token), /ended/);
  const next = await location.createShare(installer, jobId);
  await pg.query("UPDATE production.jobs SET payload=$2 WHERE id=$1", [
    jobId,
    JSON.stringify({ installerId: "another-crew" }),
  ]);
  await assert.rejects(() => location.publicLocation(next.token), /ended/);
  await pg.query("UPDATE production.jobs SET payload=$2 WHERE id=$1", [
    jobId,
    JSON.stringify({ installerId: installer.id }),
  ]);
  await location.stopSharing(installer.id);
  await assert.rejects(() => location.locationIdentity(req), /Sign in/);
  await assert.rejects(() => location.locationIdentity(bearer), /Sign in/);
  await assert.rejects(() => location.publicLocation(next.token), /ended/);
  const stopped = (await location.mapLocations(admin)).find(
    (x) => x.id === installer.id,
  );
  assert.equal(stopped.status, "Not sharing");
  assert.equal(stopped.latitude, 27.9);
  assert.equal(stopped.stale, true);
});

test("customer creation records optional permit and material intake atomically", async () => {
  const base = {
    buildingDepartment: "Test County Building",
    city: "Palmetto",
    number: "INTAKE-NEW",
    customer: "Intake Customer",
    address: "1 Test Lane",
    amount: 0,
    permitReceived: true,
    permitNumber: "P-123",
    privateProvider: true,
    customerSuppliedPermit: true,
    materialReceipt: {
      received: today,
      materials: [
        { materialType: "Window", brand: "Simonton", bay: "A1" },
        { materialType: "SPD", brand: "Plygem", bay: "A2" },
      ],
    },
  };
  await operation(pa, { action: "create", data: base });
  const created = (await operationsData(admin)).jobs.find(
    (v) => v.number === base.number,
  );
  assert.ok(
    (await operationsData(pa)).buildingDepartments.includes(
      "Test County Building",
    ),
  );
  assert.ok((await operationsData(pa)).cities.includes("Palmetto"));
  assert.deepEqual((await operationsData(installer)).buildingDepartments, []);
  assert.equal(created.stage, "Received");
  assert.equal(created.received, today);
  assert.equal(created.materials.length, 2);
  assert.equal(created.bay, "A1, A2");
  assert.equal(created.permitReceived, true);
  assert.equal(created.privateProvider, true);
  assert.equal(created.customerSuppliedPermit, true);
  await assert.rejects(
    () =>
      operation(pa, {
        action: "create",
        data: { ...base, number: "BAD-PERMIT", permitNumber: "" },
      }),
    /permit number/i,
  );
  await assert.rejects(
    () =>
      operation(pa, {
        action: "create",
        data: {
          ...base,
          number: "BAD-MATERIAL",
          materialReceipt: {
            received: today,
            materials: [
              { materialType: "Entry Door", brand: "Thermatru", bay: "D1" },
            ],
          },
        },
      }),
    /separate accounts/i,
  );
  assert.ok(
    !(await operationsData(admin)).jobs.some(
      (v) => v.number === "BAD-MATERIAL" || v.number === "BAD-PERMIT",
    ),
  );
});

test("Leads customer column parses attached phone labels and address", async () => {
  const { parseLeadsCustomerScan } = await vite.ssrLoadModule(
    "/lib/customer-scan.ts",
  );
  const v = parseLeadsCustomerScan(
    "Customer ID#: 227190\nBozeman, David Phone #1:813-956-3247\n6647 Summer Cove Dr Ph#2:813-295-2895\nRiverview, FL 33578\nProduct: WIND",
  ).values;
  assert.equal(v.address, "6647 Summer Cove Dr");
  assert.equal(v.city, "Riverview");
  assert.equal(v.phone, "(813)-956-3247");
  assert.equal(v.phone2, "(813)-295-2895");
});

test("intake scheduling and reusable sales contacts are atomic and permission checked", async () => {
  const base = {
    number: "SCHEDULE-INTAKE",
    customer: "Schedule Intake",
    address: "2 Test Street",
    amount: 100,
    permitReceived: true,
    permitNumber: "P2",
    salesRep: "Rep Example",
    salesRepPhone: "(813)-555-1234",
    salesRepEmail: "rep@example.com",
    scheduleWork: {
      date: today,
      period: "AM",
      installerId: installer.id,
      stop: 1,
      instructions: "Use side entrance; protect floors.",
    },
  };
  await operation(pa, { action: "create", data: base });
  const data = await operationsData(admin),
    created = data.jobs.find((v) => v.number === base.number);
  assert.equal(created.instructions, "Use side entrance; protect floors.");
  assert.equal(
    (await operationsData(installer)).jobs.find((v) => v.id === created.id)
      .instructions,
    created.instructions,
  );
  assert.equal(created.install, today);
  assert.equal(created.installerId, installer.id);
  assert.equal(created.stage, "Ordered");
  assert.deepEqual(
    data.salesReps.find((v) => v.name === "Rep Example"),
    { name: "Rep Example", phone: "(813)-555-1234", email: "rep@example.com" },
  );
  assert.deepEqual((await operationsData(installer)).salesReps, []);
  await assert.rejects(
    () =>
      operation(pa, {
        action: "create",
        data: { ...base, number: "SCHEDULE-NO-PERMIT", permitReceived: false },
      }),
    /permit/i,
  );
  assert.ok(
    !(await operationsData(admin)).jobs.some(
      (v) => v.number === "SCHEDULE-NO-PERMIT",
    ),
  );
  await operation(pa, {
    action: "create",
    data: {
      ...base,
      number: "SCHEDULE-UNASSIGNED",
      scheduleWork: { ...base.scheduleWork, installerId: "" },
    },
  });
  assert.equal(
    (await operationsData(admin)).jobs.find(
      (v) => v.number === "SCHEDULE-UNASSIGNED",
    ).install,
    today,
  );
  await operation(fs,{action:'create',data:{...base,number:'FS-UNASSIGNED',scheduleWork:{...base.scheduleWork,installerId:''}}});
  assert.equal((await operationsData(admin)).jobs.find(v=>v.number==='FS-UNASSIGNED').crew,'Unassigned');
  const { displayBonusDate } = await vite.ssrLoadModule("/lib/display-date.ts");
  assert.equal(displayBonusDate("2026-09-29"), "September 29 2026");
});

test("weekly print includes Sunday through Saturday, scopes dates and escapes customer text", async () => {
  const { weeklyScheduleHtml } = await vite.ssrLoadModule(
    "/lib/print-schedule.ts",
  );
  const html = weeklyScheduleHtml({
    day: "2026-10-02",
    daysOff: [{ date: "2026-09-30", crew: "Crew off" }],
    jobs: [
      {
        id: "x",
        number: "PRINT-1",
        customer: "<script>bad</script>",
        install: "2026-09-28",
        installEnd: "2026-09-29",
        crew: "Crew A",
        stage: "Production",
      },
      { id: "y", customer: "OUTSIDE WEEK", install: "2026-10-05" },
    ],
  });
  assert.ok(html.includes("Sep 27, 2026"));
  assert.ok(html.includes("Oct 3, 2026"));
  assert.ok(!html.includes("OUTSIDE WEEK"));
  assert.ok(!html.includes("<script>bad</script>"));
  assert.equal((html.match(/#PRINT-1/g) || []).length, 2);
  assert.ok(html.includes("Crew off"));
  assert.ok(html.includes("size:letter landscape"));
  assert.ok(html.includes("width:100%"));
  assert.ok(!html.includes("sheet.style.zoom"));
});

test.after(async () => {
  await vite.close();
  await pg.close();
});

test("permit exemption, PA amount edits, and reciprocal customer links", async () => {
  await act(pa, "create", {
    number: "NO-PERMIT-A",
    customer: "Linked Customer",
    address: "123 Example",
    amount: 100,
    contractAmount: 200,
    noPermitRequired: true,
  });
  const a = j.id;
  await act(pa, "schedule", {
    date: today,
    period: "AM",
    installerId: "",
    stop: 1,
  });
  assert.equal(j.install, today);
  await act(pa, "edit", {
    amount: 80,
    contractAmount: 250,
    paymentMethod: "PO",
  });
  assert.equal(j.amount, 80);
  assert.equal(j.contractAmount, 250);
  assert.equal(j.paymentMethod, "PO");
  assert.equal(j.noPermitRequired, true);
  await assert.rejects(
    () =>
      act(pa, "permit", {
        noPermitRequired: true,
        received: true,
        number: "X",
      }),
    /not both/,
  );
  await act(pa, "permit", {
    noPermitRequired: false,
    received: false,
    number: "",
  });
  await assert.rejects(
    () =>
      act(pa, "schedule", {
        date: today,
        period: "AM",
        installerId: "",
        stop: 1,
      }),
    /permit/i,
  );
  await act(pa, "create", {
    number: "NO-PERMIT-B",
    customer: "Linked Customer",
    address: "123 Example",
    amount: 50,
  });
  const b = j.id;
  await act(pa, "linkAccount", { targetId: a });
  let jobs = (await operationsData(pa)).jobs;
  assert.ok(jobs.find((x) => x.id === a).linkedAccountIds.includes(b));
  assert.ok(jobs.find((x) => x.id === b).linkedAccountIds.includes(a));
  j = jobs.find((x) => x.id === a);
  await assert.rejects(
    () => act(installer, "linkAccount", { targetId: b }),
    /permission/,
  );
  await assert.rejects(
    () => act(pa, "linkAccount", { targetId: a }),
    /different/,
  );
  await act(pa, "unlinkAccount", { targetId: b });
  jobs = (await operationsData(pa)).jobs;
  assert.deepEqual(jobs.find((x) => x.id === a).linkedAccountIds, []);
  assert.deepEqual(jobs.find((x) => x.id === b).linkedAccountIds, []);
});

test("Add Customer links by exact customer ID and rolls back invalid links", async () => {
  await act(pa, "create", {
    number: "LINK-PARENT",
    customer: "Same customer",
    address: "1 Test",
    amount: 5,
  });
  const parent = j.id;
  await assert.rejects(
    () =>
      act(pa, "create", {
        number: "LINK-INVALID",
        customer: "Same customer",
        address: "1 Test",
        amount: 5,
        linkedCustomerId: "MISSING",
      }),
    /not found/,
  );
  assert.ok(
    !(await operationsData(pa)).jobs.some((x) => x.number === "LINK-INVALID"),
  );
  await act(pa, "create", {
    number: "LINK-CHILD",
    customer: "Same customer",
    address: "1 Test",
    amount: 10,
    linkedCustomerId: "LINK-PARENT",
  });
  const child = (await operationsData(pa)).jobs.find(
    (x) => x.number === "LINK-CHILD",
  ).id;
  const jobs = (await operationsData(pa)).jobs;
  assert.ok(jobs.find((x) => x.id === parent).linkedAccountIds.includes(child));
  assert.ok(jobs.find((x) => x.id === child).linkedAccountIds.includes(parent));
});
test("linked accounts copy details but preserve destination products, identity and workflow", async () => {
  await act(admin, "create", {
    number: "COPY-FROM",
    customer: "Jane Example",
    firstName: "Jane",
    lastName: "Example",
    address: "88 Example St",
    phone: "(813)-555-1234",
    phone2: "(813)-555-1235",
    city: "Tampa",
    state: "FL",
    zip: "33618",
    amount: 450,
    contractAmount: 900,
    paymentMethod: "CHK",
    noPermitRequired: true,
    privateProvider: true,
    customerSuppliedPermit: true,
    salesRep: "Rep One",
    salesRepPhone: "(813)-555-4444",
    notes: "Call ahead",
    instructions: "Use side entrance",
    windowCount: 8,
    product: "Windows",
  });
  const from = (await operationsData(admin)).jobs.find(
    (x) => x.number === "COPY-FROM",
  );
  await act(pa, "create", {
    number: "COPY-NEW",
    product: "Entry Doors",
    entryDoorCount: 2,
    linkedCustomerId: "COPY-FROM",
  });
  let to = (await operationsData(pa)).jobs.find((x) => x.number === "COPY-NEW");
  assert.equal(to.address, from.address);
  assert.equal(to.amount, 450);
  assert.equal(to.customer, from.customer);
  assert.equal(to.windowCount, 0);
  assert.equal(to.entryDoorCount, 2);
  assert.equal(to.product, "Entry Doors");
  assert.equal(to.stage, "Ordered");
  assert.equal(to.noPermitRequired, true);
  await operation(pa, {
    action: "edit",
    jobId: to.id,
    version: to.version,
    data: { address: "Different", amount: 1 },
  });
  to = (await operationsData(pa)).jobs.find((x) => x.id === to.id);
  await operation(pa, {
    action: "linkAccount",
    jobId: to.id,
    version: to.version,
    data: { targetId: from.id },
  });
  to = (await operationsData(pa)).jobs.find((x) => x.id === to.id);
  assert.equal(to.address, from.address);
  assert.equal(to.amount, 450);
  assert.equal(to.paymentMethod, "CHK");
  assert.equal(to.phone2, from.phone2);
  assert.equal(to.instructions, from.instructions);
  assert.equal(to.entryDoorCount, 2);
  assert.equal(to.number, "COPY-NEW");
  assert.equal(to.install, "");
  await operation(fs, {
    action: "linkAccount",
    jobId: to.id,
    version: to.version,
    data: { targetId: from.id },
  });
  const { linkedAccountValues } = await vite.ssrLoadModule(
    "/lib/linked-account.ts",
  );
  const values = linkedAccountValues({
    ...from,
    materials: [{ bay: "A" }],
    reorder: "product reorder",
    received: today,
    installerId: installer.id,
  });
  for (const key of [
    "number",
    "id",
    "version",
    "product",
    "windowCount",
    "entryDoorCount",
    "materials",
    "reorder",
    "received",
    "installerId",
    "stage",
    "history",
  ])
    assert.equal(values[key], undefined, key);
  assert.equal(linkedAccountValues(from, false).amount, undefined);
});

test("daily print scopes installs, service visits and days off to selected day", async () => {
  const { weeklyScheduleHtml } = await vite.ssrLoadModule(
    "/lib/print-schedule.ts",
  );
  const html = weeklyScheduleHtml({
    daily: true,
    day: "2026-10-07",
    daysOff: [
      { date: "2026-10-07", crew: "OFF TODAY" },
      { date: "2026-10-08", crew: "OFF TOMORROW" },
    ],
    jobs: [
      {
        id: "a",
        customer: "TODAY INSTALL",
        stage: "Production",
        install: "2026-10-06",
        installEnd: "2026-10-08",
      },
      {
        id: "b",
        customer: "TOMORROW ONLY",
        stage: "Production",
        install: "2026-10-08",
      },
      {
        id: "c",
        customer: "SERVICE TODAY",
        stage: "Incomplete",
        operations: {
          services: [{ date: "2026-10-07", crew: "Service Crew" }],
        },
      },
    ],
  });
  assert.ok(html.includes("Daily Schedule"));
  assert.ok(html.includes("@page{size:letter landscape;margin:0}"));
  assert.ok(html.includes("margin:14mm 14mm 14mm!important"));
  assert.ok(!html.includes("letter portrait"));
  assert.equal((html.match(/class="day"/g) || []).length, 1);
  for (const text of ["TODAY INSTALL", "SERVICE TODAY", "OFF TODAY"])
    assert.ok(html.includes(text));
  for (const text of ["TOMORROW ONLY", "OFF TOMORROW"])
    assert.ok(!html.includes(text));
});

test("active print view uses the same Day Week and Month dates as the screen", async () => {
  const { weeklyScheduleHtml } = await vite.ssrLoadModule(
    "/lib/print-schedule.ts",
  );
  const { datesFor } = await vite.ssrLoadModule(
    "/app/operations-preview/schedule-view.tsx",
  );
  for (const view of ["Day", "Week", "Month"]) {
    const dates = datesFor("2026-10-08", view);
    const html = weeklyScheduleHtml({
      view,
      day: "2026-10-08",
      jobs: [
        {
          id: "first",
          customer: "FIRST VISIBLE",
          stage: "Production",
          install: dates[0],
        },
        {
          id: "last",
          customer: "LAST VISIBLE",
          stage: "Production",
          install: dates.at(-1),
        },
        {
          id: "outside",
          customer: "OUTSIDE RANGE",
          stage: "Production",
          install: "2027-01-01",
        },
      ],
    });
    assert.equal((html.match(/class="day"/g) || []).length, dates.length);
    assert.ok(html.includes("FIRST VISIBLE"));
    assert.ok(html.includes("LAST VISIBLE"));
    assert.ok(!html.includes("OUTSIDE RANGE"));
  }
});

test("historical service intake defaults to zero balance, schedules, preserves existing account and inspection", async () => {
  const number = "HISTORICAL-SERVICE-1";
  await operation(pa, {
    action: "create",
    data: {
      number,
      customer: "Old Customer",
      address: "123 Old Street",
      serviceCompletionJob: true,
      inspectionComplete: true,
      amount: 999,
      contractAmount: 5000,
      scheduleWork: { date: today, period: "AM", installerId: "", stop: 1 },
    },
  });
  let job = (await operationsData(admin)).jobs.find((v) => v.number === number);
  assert.equal(job.stage, "SVC");
  assert.equal(job.amount, 0);
  assert.equal(job.received, "");
  assert.equal(job.inspectionComplete, true);
  assert.equal(job.install, today);
  assert.equal(aging(job, today).aged, false);
  const originalId = job.id;
  await operation(fs, {
    action: "create",
    data: {
      number,
      serviceCompletionJob: true,
      customer: "Do not overwrite",
      instructions: "Return for adjustment",
      scheduleWork: {
        date: addDays(today, 2),
        period: "PM",
        installerId: installer.id,
        stop: 2,
      },
    },
  });
  const matches = (await operationsData(admin)).jobs.filter(
    (v) => v.number === number,
  );
  assert.equal(matches.length, 1);
  job = matches[0];
  assert.equal(job.id, originalId);
  assert.equal(job.customer, "Old Customer");
  assert.equal(job.contractAmount, 5000);
  assert.equal(job.instructions, "Return for adjustment");
  assert.equal(job.install, addDays(today, 2));
  await operation(pa, {
    action: "permit",
    jobId: job.id,
    version: job.version,
    data: { received: false, number: "", inspectionComplete: true },
  });
  job = (await operationsData(admin)).jobs.find((v) => v.id === originalId);
  assert.equal(job.inspectionComplete, true);
  await assert.rejects(
    () =>
      operation(installer, {
        action: "create",
        data: { number: "DENIED-SERVICE", serviceCompletionJob: true },
      }),
    /permission/i,
  );
  await operation(pa, {
    action: "create",
    data: {
      number: "ACTIVE-SERVICE-CONFLICT",
      customer: "Active",
      address: "A",
      amount: null,
    },
  });
  await assert.rejects(
    () =>
      operation(fs, {
        action: "create",
        data: { number: "ACTIVE-SERVICE-CONFLICT", serviceCompletionJob: true },
      }),
    /active job/i,
  );
});

test("digital reorder submissions, chargebacks, corrections, tracking and photo ownership", async () => {
  await act(pa, "create", {
    number: "DIGITAL-REORDER",
    customer: "Reorder Customer",
    address: "123 Reorder St",
    amount: 0,
    noPermitRequired: true,
    assignedInstallerId: installer.id,
  });
  const jobId = j.id,
    photoKey = "jobs/" + j.id + "/issue/" + crypto.randomUUID();
  await pg.query(
    "INSERT INTO production.attachment_uploads(key,staging_key,job_id,kind,member_id,name,expires,status,sha256) VALUES($1,$2,$3,'issue',$4,'Issue.jpg',$5,'ready',$6)",
    [
      photoKey,
      "pending/" + crypto.randomUUID(),
      jobId,
      installer.id,
      Date.now() + 100000,
      "reorder-photo",
    ],
  );
  const data = {
    command: "submit",
    reason: "Window does not fit",
    remaining: "Replace this window",
    acknowledged: true,
    items: [
      {
        type: "Whole Window",
        window: "Living room 1",
        quantity: 1,
        orderedSize: "36 x 48",
        actualSize: "36 x 48",
        reorderSize: "35 x 47",
        photos: [{ key: photoKey, name: "Issue.jpg", kind: "issue" }],
      },
    ],
  };
  await assert.rejects(
    () => act(pa, "reorderRequest", data),
    /assigned installers/,
  );
  await assert.rejects(
    () =>
      act(installer, "reorderRequest", {
        ...data,
        items: [
          {
            ...data.items[0],
            photos: [
              {
                key: "jobs/" + j.id + "/issue/not-uploaded",
                name: "Fake",
                kind: "issue",
              },
            ],
          },
        ],
      }),
    /Upload photos/,
  );
  await act(installer, "reorderRequest", data);
  let r = j.operations.reorders[0];
  assert.equal(r.status, "Submitted");
  assert.equal(j.stage, "Ordered");
  assert.ok(j.attachments.some((a) => a.key === photoKey));
  await assert.rejects(
    () =>
      act(installer, "reorderRequest", {
        command: "review",
        id: r.id,
        decision: "Approved",
      }),
    /Supervisor/,
  );
  await assert.rejects(
    () =>
      act(fs, "reorderRequest", {
        command: "review",
        id: r.id,
        decision: "Approved",
        chargebacks: ["Installer"],
        chargebackNote: "",
        comment: "",
        reviewAcknowledged: true,
      }),
    /chargeback/,
  );
  await act(fs, "reorderRequest", {
    command: "review",
    id: r.id,
    decision: "Correction requested",
    chargebacks: [],
    chargebackNote: "",
    comment: "Confirm opening size",
    reviewAcknowledged: true,
  });
  await act(installer, "reorderRequest", {
    ...data,
    id: r.id,
    reason: "Opening measured and confirmed",
  });
  r = j.operations.reorders[0];
  assert.equal(r.revisions.length, 1);
  await act(fs, "reorderRequest", {
    command: "review",
    id: r.id,
    decision: "Approved",
    chargebacks: ["Factory"],
    chargebackNote: "Wrong size shipped",
    comment: "Verified",
    reviewAcknowledged: true,
  });
  await assert.rejects(
    () =>
      act(fs, "reorderRequest", {
        command: "track",
        id: r.id,
        status: "Received",
      }),
    /removed/,
  );
  assert.equal(j.operations.reorders[0].status, "Approved");
  assert.equal(j.reorderDate, today);
  assert.equal(j.stage, "Ordered");
  const { reorderPrintHtml } = await vite.ssrLoadModule(
    "/lib/print-reorder.ts",
  );
  const html = reorderPrintHtml(j, j.operations.reorders[0]);
  assert.ok(html.includes("Contractor Reorder Form"));
  assert.ok(html.includes("Wrong size shipped"));
  assert.ok(html.includes("view=reorder-photo&amp;key=" + encodeURIComponent(photoKey)));
});

test("FS reorders allow no photos; installer photos and Admin deletion are enforced", async () => {
  await act(pa, "create", {
    number: "REORDER-OPTIONS",
    customer: "Options",
    address: "123 Test",
    amount: 0,
    noPermitRequired: true,
    assignedInstallerId: installer.id,
  });
  const data = {
    command: "submit",
    reason: "Service replacement",
    acknowledged: true,
    items: [
      {
        type: "SPD",
        window: "Patio",
        quantity: 1,
        panelSide: "Left",
        panelOperation: "Inactive",
        photos: [],
      },
    ],
  };
  await assert.rejects(() => act(installer, "reorderRequest", data), /photo/i);
  await assert.rejects(
    () =>
      act(fs, "reorderRequest", {
        ...data,
        items: [{ ...data.items[0], panelSide: "Middle" }],
      }),
    /panel side/i,
  );
  await act(fs, "reorderRequest", data);
  let r = j.operations.reorders[0];
  assert.equal(r.items[0].panelSide, "Left");
  assert.equal(r.items[0].panelOperation, "Inactive");
  const { reorderPrintHtml } = await vite.ssrLoadModule(
    "/lib/print-reorder.ts",
  );
  const html = reorderPrintHtml(j, r);
  assert.ok(html.includes("Inactive"));
  assert.ok(html.includes("padding:0.6in 0.65in!important"));
  assert.ok(html.includes('class="customer-header"'));
  assert.ok(html.includes('class="check-box"'));
  await assert.rejects(
    () => act(fs, "reorderRequest", { command: "delete", id: r.id }),
    /Administrators/,
  );
  await assert.rejects(
    () => act(installer, "reorderRequest", { command: "delete", id: r.id }),
    /Supervisor/,
  );
  await act(admin, "reorderRequest", { command: "delete", id: r.id });
  assert.equal(j.operations.reorders.length, 0);
  assert.equal(j.operations.deletedReorders[0].id, r.id);
  await act(fs, "reorderRequest", {
    ...data,
    items: [
      {
        type: "Sash",
        window: "1",
        quantity: 1,
        serial: "ABC",
        position: "Middle",
        photos: [],
      },
    ],
  });
  assert.equal(j.operations.reorders[0].items[0].position, "Middle");
});
test("EAS and Therma-Tru brands save to material receipts", async () => {
  const { materialSchema, fieldsSchema } =
    await vite.ssrLoadModule("/lib/operations.ts");
  assert.equal(
    materialSchema.parse({
      materialType: "Window",
      brand: "Eastern Architectural Systems",
      bay: "A1",
    }).brand,
    "Eastern Architectural Systems",
  );
  assert.equal(
    materialSchema.parse({
      materialType: "Entry Door",
      brand: "Therma-Tru",
      bay: "D1",
    }).brand,
    "Therma-Tru",
  );
  assert.equal(fieldsSchema.shape.brand.parse("Therma-Tru"), "Therma-Tru");
});

test("whole window sizes preserve sixteenth fractions and reject invalid dimensions", async () => {
  const { reorderSubmission } = await vite.ssrLoadModule(
    "/lib/reorder-requests.ts",
  );
  const item = {
    type: "Whole Window",
    window: "1",
    quantity: 1,
    orderedSize: "36 1/16 x 48 15/16",
    actualSize: "36 x 48",
    reorderSize: "35 7/8 x 47 1/2",
    photos: [],
  };
  const data = { reason: "Size check", acknowledged: true, items: [item] };
  assert.equal(
    reorderSubmission.parse(data).items[0].orderedSize,
    item.orderedSize,
  );
  for (const invalid of ["36 1/32 x 48", "0 x 48", "36 x", "36 17/16 x 48"])
    assert.equal(
      reorderSubmission.safeParse({
        ...data,
        items: [{ ...item, reorderSize: invalid }],
      }).success,
      false,
    );
});

test("paper reorder layout uses internal print padding and preserves overflow items and notes", async () => {
  const { reorderPrintHtml } = await vite.ssrLoadModule(
    "/lib/print-reorder.ts",
  );
  const items = Array.from({ length: 9 }, (_, i) => ({
    type: "Sash",
    window: "Window " + i,
    quantity: 1,
    serial: "SERIAL-" + i,
    position: "Top",
    description: "Detail " + i,
    photos: [],
  }));
  const reason = "Long reason ".repeat(50);
  const html = reorderPrintHtml(
    { customer: "Test <Customer>", number: "123" },
    {
      items,
      reason,
      chargebacks: ["Factory"],
      submittedAt: "2026-10-08T19:00:00Z",
    },
  );
  assert.equal((html.match(/class="sheet form-sheet"/g) || []).length, 2);
  assert.ok(html.includes("Form page: 2 of 2"));
  assert.ok(html.includes("padding:0.6in 0.65in!important"));
  assert.ok(html.includes('class="parts-grid"'));
  assert.ok(html.includes("Screen Frames Only"));
  assert.ok(html.includes("Sashes Only"));
  assert.ok(html.includes("Frames Only"));
  assert.ok(html.includes("SERIAL-8"));
  assert.ok(html.includes(reason));
  assert.ok(html.includes("Test &lt;Customer&gt;"));
  assert.ok(html.includes("10/08/2026"));
  assert.ok(!html.includes("2026-10-08"));
  assert.ok(!html.includes("overflow:hidden"));
  assert.ok(!html.includes("height:11in"));
});

test("contractor profile, special shapes and FS direct approval update PROD to INC", async () => {
  const { saveInstallerProfile, installerProfiles } = await vite.ssrLoadModule(
    "/lib/installer-directory.ts",
  );
  const p = {
    id: installer.id,
    name: "Arch Crew",
    leadInstallerName: "Lead",
    phone: "",
    address: "",
    contactEmail: "",
    emergencyContact: "",
    emergencyPhone: "",
    contractorNumber: "c843",
  };
  await saveInstallerProfile(admin, p);
  assert.equal(
    (await installerProfiles(admin)).installers.find(
      (x) => x.id === installer.id,
    ).contractorNumber,
    "C843",
  );
  await assert.rejects(
    () => saveInstallerProfile(admin, { ...p, contractorNumber: "843" }),
    /Check/,
  );
  await act(pa, "create", {
    number: "ARCH-REORDER",
    customer: "Arch Customer",
    address: "1 Main",
    amount: 0,
    assignedInstallerId: installer.id,
  });
  await pg.query(
    "UPDATE production.jobs SET payload=(payload::jsonb || jsonb_build_object('stage','Production'))::text WHERE id=$1",
    [j.id],
  );
  await reload();
  const item = {
    type: "Whole Window",
    window: "Arch 1",
    quantity: 1,
    specialShape: true,
    orderedSize: "36 x 60",
    actualSize: "36 x 60",
    reorderSize: "35 1/2 x 59 1/2",
    orderedLegHeight: "40",
    actualLegHeight: "40",
    reorderLegHeight: "39 1/2",
    photos: [],
  };
  const data = {
    command: "submit",
    reason: "Arch replacement",
    acknowledged: true,
    chargebacks: ["Factory"],
    chargebackNote: "Warranty",
    items: [item],
  };
  await assert.rejects(
    () =>
      act(fs, "reorderRequest", {
        ...data,
        items: [{ ...item, reorderLegHeight: "" }],
      }),
    /leg height/i,
  );
  await assert.rejects(() => act(installer, "reorderRequest", data), /photo/i);
  await act(fs, "reorderRequest", data);
  const r = j.operations.reorders[0];
  assert.equal(r.returnDate, today);
  assert.equal(r.managerInitials, "S");
  assert.equal(r.status, "Approved");
  assert.equal(r.reviewedBy, fs.name);
  assert.equal(r.contractorNumber, "C843");
  assert.equal(r.contractorName, "Arch Crew");
  assert.equal(r.chargebackNote, "Warranty");
  assert.equal(j.stage, "Incomplete");
  assert.equal(j.reorderDate, today);
  assert.equal(j.incompleteSince, today);
  const { reorderPrintHtml } = await vite.ssrLoadModule(
    "/lib/print-reorder.ts",
  );
  const html = reorderPrintHtml(j, r);
  assert.ok(html.includes("C843"));
  assert.ok(html.includes("Leg 39 1/2"));
  assert.ok(html.includes("Special Shape"));
});
test("installer reorder approval sets reorder date and moves PROD to INC only after review", async () => {
  await act(pa, "create", {
    number: "INSTALLER-REORDER-INC",
    customer: "Customer",
    address: "1 Main",
    amount: 0,
    assignedInstallerId: installer.id,
  });
  await pg.query(
    "UPDATE production.jobs SET payload=(payload::jsonb || jsonb_build_object('stage','Production'))::text WHERE id=$1",
    [j.id],
  );
  await reload();
  const key = "jobs/" + j.id + "/issue/" + crypto.randomUUID();
  await pg.query(
    "INSERT INTO production.attachment_uploads(key,staging_key,job_id,kind,member_id,name,expires,status,sha256) VALUES($1,$2,$3,'issue',$4,'Issue.jpg',$5,'ready',$6)",
    [
      key,
      "pending/" + crypto.randomUUID(),
      j.id,
      installer.id,
      Date.now() + 100000,
      "photo",
    ],
  );
  await act(installer, "reorderRequest", {
    command: "submit",
    reason: "Broken sash",
    acknowledged: true,
    items: [
      {
        type: "Sash",
        window: "2",
        quantity: 1,
        serial: "123",
        position: "Top",
        photos: [{ key, name: "Issue.jpg", kind: "issue" }],
      },
    ],
  });
  assert.equal(j.stage, "Production");
  assert.equal(j.operations.reorders[0].status, "Submitted");
  await act(admin, "reorderRequest", {
    command: "review",
    id: j.operations.reorders[0].id,
    decision: "Approved",
    chargebacks: [],
    chargebackNote: "",
    comment: "",
    reviewAcknowledged: true,
  });
  assert.equal(j.stage, "Incomplete");
  assert.equal(j.reorderDate, today);
  assert.equal(j.incompleteSince, today);
});

test("Admin can revise a GQ survey without duplicates; audits and stale edit protection", async () => {
  const id = crypto.randomUUID();
  await pg.query(
    "INSERT INTO production.operations_surveys(id,external_id,customer_id,installer_id,completed_on,ratings,entered_by,created) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
    [
      id,
      "RESURVEY-TEST",
      "NOT-IMPORTED",
      installer.id,
      today,
      JSON.stringify([2, 3, 4, null]),
      admin.id,
      new Date().toISOString(),
    ],
  );
  const data = {
    id,
    completedOn: today,
    ratings: [5, 5, 5, 5],
    reason: "Customer resurvey",
    expectedDate: today,
    expectedRatings: [2, 3, 4, null],
  };
  for (const m of [installer, fs, pa])
    await assert.rejects(
      () => operation(m, { action: "editSurvey", data }),
      /Administrator/,
    );
  await assert.rejects(() =>
    operation(admin, {
      action: "editSurvey",
      data: { ...data, ratings: [6, 5, 5, 5] },
    }),
  );
  await operation(admin, { action: "editSurvey", data });
  const rows = (await operationsData(admin)).surveys.filter((s) => s.id === id);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].ratings, [5, 5, 5, 5]);
  assert.equal(rows[0].customer_id, "NOT-IMPORTED");
  const { surveyDetails } = await vite.ssrLoadModule("/lib/survey-details.ts");
  assert.equal(surveyDetails(rows[0], []).score, 4);
  await assert.rejects(
    () => operation(admin, { action: "editSurvey", data }),
    /changed/,
  );
  const audits = await pg.query(
    "SELECT action FROM production.account_audit WHERE actor_id=$1 AND action LIKE '%GQ survey edited%'",
    [admin.id],
  );
  assert.ok(
    audits.rows.some(
      (r) =>
        r.action.includes(id) &&
        r.action.includes("Customer resurvey") &&
        r.action.includes('"before"'),
    ),
  );
});

test("whole-window returned size flags normalize on save and print approval initials", async () => {
  await act(pa, "create", {
    number: "RETURN-SIZE-FLAGS",
    customer: "Return flags",
    address: "1 Main",
    amount: 0,
    assignedInstallerId: installer.id,
  });
  const item = {
    type: "Whole Window",
    window: "1",
    quantity: 1,
    orderedSize: "36 1/16 x 48",
    reorderSize: "35 x 47",
    photos: [],
  };
  const data = { command: "submit", reason: "Replacement", acknowledged: true };
  await assert.rejects(
    () => act(fs, "reorderRequest", { ...data, items: [item] }),
    /sizes/,
  );
  await act(fs, "reorderRequest", {
    ...data,
    items: [{ ...item, sameSizeAsOrder: true }],
  });
  let r = j.operations.reorders.at(-1);
  assert.equal(r.items[0].actualSize, item.orderedSize);
  assert.equal(r.managerInitials, "S");
  assert.equal(r.returnDate, today);
  await act(admin, "reorderRequest", {
    ...data,
    items: [
      {
        ...item,
        windowInstalled: true,
        sameSizeAsOrder: true,
        actualSize: "99 x 99",
      },
    ],
  });
  r = j.operations.reorders.at(-1);
  assert.equal(r.items[0].actualSize, "");
  assert.equal(r.items[0].sameSizeAsOrder, false);
  assert.equal(r.managerInitials, "A");
  assert.equal(r.returnDate, today);
  const { reorderPrintHtml } = await vite.ssrLoadModule(
    "/lib/print-reorder.ts",
  );
  assert.ok(reorderPrintHtml(j, r).includes("Installed — no return"));
});

test("lead renovation forms require EPA, installer signature and truthful review; preserve snapshots", async () => {
  await act(pa, "create", {
    number: "LEAD-FORM-1",
    customer: "Lead Customer",
    address: "12 Main St",
    city: "Tampa",
    state: "FL",
    zip: "33610",
    amount: 0,
    assignedInstallerId: installer.id,
    leadRenovationJob: true,
  });
  assert.equal(j.leadRenovationJob, true);
  await assert.rejects(() => act(installer, "report", {}), /Lead Renovation/);
  const data = {
    answers: Array(13).fill(true),
    signature: "Test Installer",
    signatureDataUrl: "data:image/png;base64,aGVsbG8=",
    confirmed: true,
    saveSignature: true,
  };
  await assert.rejects(
    () => act(pa, "leadRenovation", data),
    /assigned installer|FS\/Admin/,
  );
  await assert.rejects(
    () => act(installer, "leadRenovation", data),
    /EPA Certification/,
  );
  await pg.query(
    'UPDATE production.members SET profile_details=profile_details || \'{"epaCertification":"EPA-123"}\'::jsonb WHERE id=$1',
    [installer.id],
  );
  await assert.rejects(
    () => act(installer, "leadRenovation", { ...data, confirmed: false }),
    /Review every answer/,
  );
  await act(installer, "leadRenovation", {
    ...data,
    answers: data.answers.map((v, i) => (i === 3 ? false : v)),
  });
  assert.equal(j.operations.leadRenovation.customerId, "LEAD-FORM-1");
  assert.equal(j.operations.leadRenovation.epaCertification, "EPA-123");
  assert.equal(j.operations.leadRenovation.answers[3], false);
  const d = await operationsData(installer);
  assert.equal(d.leadProfile.savedSignature, "Test Installer");
  assert.equal(d.leadProfile.savedDrawnSignature, data.signatureDataUrl);
  assert.equal(d.jobs.find((x) => x.id === j.id).leadRenovationJob, true);
  assert.equal(
    d.jobs.find((x) => x.id === j.id).operations.leadRenovation.signedBy,
    installer.id,
  );
  await act(installer, "leadRenovation", data);
  assert.equal(j.operations.leadRenovationHistory.length, 1);
  assert.equal(j.operations.leadRenovationHistory[0].answers[3], false);
});
test("FS may supply serials during reorder approval", async () => {
  await act(pa, "create", {
    number: "REVIEW-SERIAL",
    customer: "Serial Customer",
    address: "1 Main",
    amount: 0,
    assignedInstallerId: installer.id,
  });
  const key = "jobs/" + j.id + "/issue/" + crypto.randomUUID();
  await pg.query(
    "INSERT INTO production.attachment_uploads(key,staging_key,job_id,kind,member_id,name,expires,status,sha256) VALUES($1,$2,$3,'issue',$4,'Issue.jpg',$5,'ready',$6)",
    [
      key,
      "pending/" + crypto.randomUUID(),
      j.id,
      installer.id,
      Date.now() + 100000,
      "serial-photo",
    ],
  );
  await act(installer, "reorderRequest", {
    command: "submit",
    reason: "Glass",
    acknowledged: true,
    items: [
      {
        type: "Whole Window",
        window: "1",
        quantity: 1,
        orderedSize: "36 x 48",
        reorderSize: "36 x 48",
        windowInstalled: true,
        photos: [{ key, name: "Issue.jpg", kind: "issue" }],
      },
    ],
  });
  await act(fs, "reorderRequest", {
    command: "review",
    id: j.operations.reorders[0].id,
    decision: "Approved",
    serials: ["SERIAL-123"],
    chargebacks: [],
    chargebackNote: "",
    comment: "",
    reviewAcknowledged: true,
  });
  assert.equal(j.operations.reorders[0].items[0].serial, "SERIAL-123");
});

test("EPA-only installer profile saves persist without rewriting assigned jobs", async () => {
  const { installerProfiles, saveInstallerProfile } = await vite.ssrLoadModule(
    "/lib/installer-directory.ts",
  );
  const p = (await installerProfiles(admin)).installers.find(
    (i) => i.id === installer.id,
  );
  const before = await pg.query(
    "SELECT id,version FROM production.jobs WHERE payload::jsonb->>'installerId'=$1 ORDER BY id",
    [installer.id],
  );
  const body = {
    id: p.id,
    name: p.name,
    phone: p.phone,
    leadInstallerName: p.leadInstallerName,
    address: p.address,
    contactEmail: p.contactEmail,
    emergencyContact: p.emergencyContact,
    emergencyPhone: p.emergencyPhone,
    contractorNumber: p.contractorNumber,
    epaCertification: "EPA-SAVED-456",
    photoDataUrl: p.photoDataUrl,
  };
  await saveInstallerProfile(admin, body);
  assert.equal(
    (await installerProfiles(admin)).installers.find(
      (i) => i.id === installer.id,
    ).epaCertification,
    "EPA-SAVED-456",
  );
  const after = await pg.query(
    "SELECT id,version FROM production.jobs WHERE payload::jsonb->>'installerId'=$1 ORDER BY id",
    [installer.id],
  );
  assert.deepEqual(after.rows, before.rows);
  await saveInstallerProfile(installer, {
    ...body,
    epaCertification: "EPA-SELF-789",
  });
  assert.equal(
    (await installerProfiles(installer)).installers[0].epaCertification,
    "EPA-SELF-789",
  );
});
test("lead renovation print preserves all answers and uses safe reorder-style print margins", async () => {
  const { leadRenovationPrintHtml } = await vite.ssrLoadModule(
    "/lib/print-lead-renovation.ts",
  );
  const html = leadRenovationPrintHtml({
    customerId: "123",
    customerName: "Customer <Test>",
    address: "12 Main",
    city: "Tampa",
    state: "FL",
    zip: "33610",
    renovatorName: "Lead",
    renovatorId: "C843",
    epaCertification: "EPA-789",
    answers: Array(13).fill(true),
    signature: "Lead Installer",
    signedAt: "2026-10-09T16:00:00Z",
  });
  assert.ok(html.includes("Customer &lt;Test&gt;"));
  assert.ok(html.includes("EPA-789"));
  assert.ok(html.includes("Lead Installer"));
  assert.ok(html.includes("10-09-2026"));
  assert.ok(html.includes("size:letter portrait;margin:0"));
  assert.ok(html.includes("padding:.55in .62in!important"));
  assert.equal((html.match(/class="choices"/g) || []).length, 13);
  assert.ok(!html.includes("overflow:hidden"));
  assert.ok(!html.includes("height:11in"));
});

test("new lead forms require a drawn PNG signature", async () => {
  const { leadSchema } = await vite.ssrLoadModule("/lib/lead-renovation.ts");
  assert.equal(
    leadSchema.safeParse({
      answers: Array(13).fill(true),
      signature: "Typed Only",
      confirmed: true,
    }).success,
    false,
  );
});

test("legacy JSON-string and fragment-array installer profiles repair and feed lead certificate", async () => {
  const { installerProfiles, saveInstallerProfile } = await vite.ssrLoadModule(
    "/lib/installer-directory.ts",
  );
  const { readProfileDetails } = await vite.ssrLoadModule(
    "/lib/account-profile.ts",
  );
  const original = {
    contractorNumber: "C843",
    leadInstallerName: "Lead Tester",
    savedDrawnSignature: "data:image/png;base64,aGVsbG8=",
  };
  for (const stored of [
    JSON.stringify({ ...original, epaCertification: "EPA-OLD" }),
    [JSON.stringify(original), { epaCertification: "EPA-OLD" }],
  ]) {
    await pg.query(
      "UPDATE production.members SET profile_details=$1::jsonb WHERE id=$2",
      [JSON.stringify(stored), installer.id],
    );
    const p = (await installerProfiles(admin)).installers.find(
      (i) => i.id === installer.id,
    );
    assert.equal(p.epaCertification, "EPA-OLD");
    await saveInstallerProfile(admin, {
      id: p.id,
      name: p.name,
      phone: p.phone,
      leadInstallerName: p.leadInstallerName,
      address: p.address,
      contactEmail: p.contactEmail,
      emergencyContact: p.emergencyContact,
      emergencyPhone: p.emergencyPhone,
      contractorNumber: p.contractorNumber,
      epaCertification: "EPA-VERIFIED",
    });
    const storedRow = (
      await pg.query(
        "SELECT profile_details,jsonb_typeof(profile_details) AS kind FROM production.members WHERE id=$1",
        [installer.id],
      )
    ).rows[0];
    assert.equal(storedRow.kind, "object");
    assert.equal(storedRow.profile_details.epaCertification, "EPA-VERIFIED");
    assert.equal(
      storedRow.profile_details.savedDrawnSignature,
      original.savedDrawnSignature,
    );
    assert.equal(
      (await operationsData(installer)).leadProfile.epaCertification,
      "EPA-VERIFIED",
    );
  }
  await act(pa, "create", {
    number: "EPA-CERT-TRANSFER",
    customer: "EPA Customer",
    address: "1 Test St",
    amount: 0,
    assignedInstallerId: installer.id,
    leadRenovationJob: true,
  });
  await act(installer, "leadRenovation", {
    answers: Array(13).fill(true),
    signature: "Lead Tester",
    signatureDataUrl: original.savedDrawnSignature,
    confirmed: true,
    saveSignature: true,
  });
  assert.equal(j.operations.leadRenovation.epaCertification, "EPA-VERIFIED");
  assert.equal(
    (await installerProfiles(installer)).installers[0].epaCertification,
    "EPA-VERIFIED",
  );
});

test("GQ surveys accept older customer IDs and link when the job is added later", async () => {
  const value = {
    externalId: "HISTORICAL-GQ-NEW",
    customerId: "OLD-CUSTOMER-913",
    installerId: installer.id,
    completedOn: today,
    ratings: [5, 4, 5, 4],
  };
  const count = (await operationsData(admin)).jobs.length;
  await operation(fs, { action: "survey", data: value });
  const d = await operationsData(admin),
    survey = d.surveys.find((s) => s.external_id === value.externalId);
  assert.ok(survey);
  assert.equal(d.jobs.length, count);
  const { surveyDetails } = await vite.ssrLoadModule("/lib/survey-details.ts");
  assert.equal(surveyDetails(survey, d.jobs).job, null);
  await assert.rejects(
    () => operation(fs, { action: "survey", data: value }),
    /already been recorded/,
  );
  await assert.rejects(
    () =>
      operation(installer, {
        action: "survey",
        data: { ...value, externalId: "NO-INSTALLER-ENTRY" },
      }),
    /supervisor or administrator/,
  );
  await act(pa, "create", {
    number: value.customerId,
    customer: "Older customer",
    address: "1 Historical Way",
    amount: 0,
  });
  const after = await operationsData(admin);
  assert.equal(surveyDetails(survey, after.jobs).job.id, j.id);
});

test("removed dropdown choices stay out of saved catalogs and job-derived lists", async () => {
  const removedCities = [
    "/pollo beach",
    "BEVERLY HI",
    "chevallutz",
    "CLEARWATE",
    "PALM HARB",
    "ST PETE BEA",
    "RUSKIN",
    "ST PETE",
    "TEMPLE TER",
  ];
  for (const [i, name] of removedCities.entries())
    await pg.query(
      "INSERT INTO production.operations_config(id,payload,updated_by,updated) VALUES($1,$2,$3,$4)",
      [
        "city:cleanup-test-" + i,
        JSON.stringify({ name }),
        admin.id,
        new Date().toISOString(),
      ],
    );
  for (const [i, name] of [
    "12345",
    "Christian Rossi (inactive",
    "Christian Rossi (inactive)",
    "Spenser Smith",
  ].entries())
    await pg.query(
      "INSERT INTO production.operations_config(id,payload,updated_by,updated) VALUES($1,$2,$3,$4)",
      [
        "sales-rep:cleanup-test-" + i,
        JSON.stringify({ name }),
        admin.id,
        new Date().toISOString(),
      ],
    );
  await act(pa, "create", {
    number: "DROPDOWN-CLEANUP",
    customer: "Retain historical data",
    address: "1 Main",
    city: "rUsKiN",
    salesRep: "12345",
    amount: 0,
  });
  let d = await operationsData(admin);
  assert.ok(
    removedCities.every(
      (c) => !d.cities.some((v) => v.toLowerCase() === c.toLowerCase()),
    ),
  );
  assert.ok(
    !d.salesReps.some(
      (r) =>
        /^\d+$/.test(r.name) ||
        r.name.toLowerCase().startsWith("christian rossi (inactive") ||
        r.name.toLowerCase() === "spenser smith",
    ),
  );
  assert.equal(j.city, "rUsKiN");
  assert.equal(j.salesRep, "12345");
  await act(pa, "create", {
    number: "DROPDOWN-VALID",
    customer: "Valid choices",
    address: "1 Main",
    city: "Apollo Beach",
    salesRep: "Christian Rossi",
    amount: 0,
  });
  d = await operationsData(admin);
  assert.ok(d.cities.includes("Apollo Beach"));
  assert.ok(d.salesReps.some((r) => r.name === "Christian Rossi"));
});

test("customer dropdown cleans older server lists directly and deduplicates case", async () => {
  const { cityDropdownChoices } = await vite.ssrLoadModule(
    "/lib/dropdown-cleanup.ts",
  );
  assert.deepEqual(
    cityDropdownChoices([
      " RUSKIN ",
      "st   pete",
      "/pollo beach",
      "BEVERLY HI",
      "chevallutz",
      "CLEARWATE",
      "PALM HARB",
      "ST PETE BEA",
      "TEMPLE TER",
      "Apollo Beach",
      "apollo beach",
      "Clearwater",
      "Palm Harbor",
    ]),
    ["Apollo Beach", "Clearwater", "Palm Harbor"],
  );
});

test("certificate variants print safely and generate downloadable PDFs", async () => {
  const { certificateInputSchema } = await vite.ssrLoadModule(
    "/lib/job-certificate.ts",
  );
  const { jobCertificatePrintHtml } = await vite.ssrLoadModule(
    "/lib/print-job-certificate.ts",
  );
  const { jobCertificatePdf } = await vite.ssrLoadModule(
    "/lib/job-certificate-pdf.ts",
  );
  const paid = certificateInputSchema.parse({
    ...certificate("Complete"),
    paymentAmount: 100,
    paymentMethod: "Paid In Full",
  });
  assert.equal(paid.paymentMethod, "Paid In Full");
  assert.throws(() =>
    certificateInputSchema.parse({
      ...certificate("Service"),
      paymentAmount: 1,
      paymentMethod: "Check",
    }),
  );
  const service = {
    ...certificate("Service"),
    id: crypto.randomUUID(),
    customerId: "SVC-100",
    customerName: "Service Customer",
    address: "1 Main Street",
    city: "Tampa",
    state: "FL",
    zip: "33601",
    installerName: "Installer",
    contractorId: "C100",
    currentBalance: null,
    remainingBalance: null,
    signedAt: new Date().toISOString(),
  };
  const html = jobCertificatePrintHtml(service);
  assert.match(html, /Service Completion Certificate/i);
  assert.doesNotMatch(
    html,
    /PAYMENT ACKNOWLEDGMENT|Waiver and Release of Lien/,
  );
  assert.match(html, /@page\{size:letter portrait/);
  const pdf = await jobCertificatePdf(service);
  assert.equal(Buffer.from(pdf).subarray(0, 4).toString(), "%PDF");
  const { PDFDocument } = await import("pdf-lib");
  assert.equal((await PDFDocument.load(pdf)).getPageCount(), 1);
  const completedPdf = await jobCertificatePdf({...service, ...certificate("Complete"), type:"Complete", contractAmount:10000});
  assert.equal((await PDFDocument.load(completedPdf)).getPageCount(), 1);
  const completionHtml = jobCertificatePrintHtml({
    ...service,
    ...certificate("Complete"),
    type: "Complete",
    contractAmount: 100,
    currentBalance: 100,
    remainingBalance: 0,
    paymentAmount: 100,
    paymentMethod: "Paid In Full",
  });
  assert.match(completionHtml, /Waiver and Release of Lien/);
  assert.match(
    completionHtml,
    /hereby waives and releases its lien and right to claim a lien for labor, services, or materials furnished to/,
  );
});

test("customer files collect current and historical digital documents without duplicates", async () => {
  const { certificatesForJob, uploadedDocumentsForJob } =
    await vite.ssrLoadModule("/lib/digital-documents.ts");
  const current = {
    id: "certificate-current",
    type: "Complete",
    signedAt: "2026-10-13T12:00:00Z",
  };
  const previous = {
    id: "certificate-previous",
    type: "Incomplete",
    signedAt: "2026-10-01T12:00:00Z",
  };
  const job = {
    operations: {
      report: { certificate: current },
      previousReports: [
        { certificate: previous },
        { certificate: current },
        { status: "Complete" },
      ],
    },
    attachments: [
      { key: "one", name: "permit.pdf", kind: "photos" },
      { key: "two", name: "front.jpg", kind: "front" },
      { key: "three", name: "worksheet.DOCX", kind: "photos" },
    ],
  };
  assert.deepEqual(
    certificatesForJob(job).map((v) => v.id),
    ["certificate-current", "certificate-previous"],
  );
  assert.deepEqual(
    uploadedDocumentsForJob(job).map((v) => v.key),
    ["one", "three"],
  );
});

test("certificate delivery reaches Resend with its PDF and records acceptance", async () => {
  const {env} = await vite.ssrLoadModule('/lib/server-env.ts');
  const {deliverOperationEmail} = await vite.ssrLoadModule('/lib/operations-store.ts');
  const row=(await pg.query("SELECT id FROM production.operations_email WHERE body LIKE '%job-certificate%' LIMIT 1")).rows[0];
  assert.ok(row);
  const originalFetch=globalThis.fetch;
  env.RESEND_API_KEY='test-key'; env.ACCOUNT_EMAIL_FROM='test@example.com';
  let called=false;
  globalThis.fetch=async (url,options)=>{
    assert.equal(url,'https://api.resend.com/emails');
    const payload=JSON.parse(options.body);
    assert.ok(payload.html); assert.match(payload.attachments[0].filename,/\.pdf$/);
    assert.equal(Buffer.from(payload.attachments[0].content,'base64').subarray(0,4).toString(),'%PDF');
    called=true;return new Response(JSON.stringify({id:'test-email'}),{status:200});
  };
  try {await deliverOperationEmail(row.id);assert.equal(called,true);assert.equal((await pg.query('SELECT status FROM production.operations_email WHERE id=$1',[row.id])).rows[0].status,'accepted');}
  finally {globalThis.fetch=originalFetch;delete env.RESEND_API_KEY;delete env.ACCOUNT_EMAIL_FROM;}
});


test("email failures identify missing configuration and provider rejection", async () => {
 const {env}=await vite.ssrLoadModule('/lib/server-env.ts');
 const {deliverOperationEmail}=await vite.ssrLoadModule('/lib/operations-store.ts');
 const id=crypto.randomUUID();
 await pg.query("INSERT INTO production.operations_email(id,recipient,subject,body,status,created,updated) VALUES($1,'customer@example.com','Test','Test','pending','now','now')",[id]);
 assert.match(await deliverOperationEmail(id),/RESEND_API_KEY.*ACCOUNT_EMAIL_FROM/);
 const original=globalThis.fetch;
 env.RESEND_API_KEY='test';env.ACCOUNT_EMAIL_FROM='Window World <office@example.com>';
 globalThis.fetch=async (_url,options)=>{assert.equal(JSON.parse(options.body).from,'Window World <office@example.com>');return new Response(JSON.stringify({message:'Sender domain is not verified'}),{status:403});};
 try {assert.match(await deliverOperationEmail(id),/HTTP 403.*Sender domain is not verified/);}
 finally {globalThis.fetch=original;delete env.RESEND_API_KEY;delete env.ACCOUNT_EMAIL_FROM;}
});

 test("sales result emails include branded customer details and contractor number",async()=>{const {salesResultEmail}=await vite.ssrLoadModule('/lib/sales-result-email.ts');const email=salesResultEmail({customer:'Jane & John',number:'123456',address:'123 Main St',city:'Tampa',state:'FL',zip:'33601',phone:'813-555-0100'},{contractorId:'C123',installerName:'Test Crew',type:'Complete'},'https://productiondesk.app');assert.match(email.subject,/Jane & John/);assert.match(email.html,/Jane &amp; John/);assert.match(email.html,/123 Main St, Tampa, FL, 33601/);assert.match(email.html,/813-555-0100/);assert.match(email.html,/Completion Results submitted by installer C123. Pending management review/);assert.match(email.html,/https:\/\/productiondesk.app\/window-world-tampa-bay.jpeg/);});

test("removed cities stay removed with punctuation and unusual whitespace",async()=>{const {cityDropdownChoices}=await vite.ssrLoadModule('/lib/dropdown-cleanup.ts');assert.deepEqual(cityDropdownChoices(['RUSKIN','Ruskin.',' ST. PETE ','PALM HARB,','BEVERLY\u00a0HI','Tampa','TAMPA','Palm Harbor']),['Palm Harbor','Tampa']);});

test("city cleanup formats Brooksville and Riverview and excludes removed aliases", async()=>{const {cityDropdownChoices}=await vite.ssrLoadModule('/lib/dropdown-cleanup.ts');assert.deepEqual(cityDropdownChoices(['/pollo beach','ST PETE','BROOKSVILLE','RIVERVIEW','riverview']),['Brooksville','Riverview']);});

test('FS contact attempts preserve saved numbers, staff outcomes, and permissions', async()=>{
 await act(admin,'create',{number:'CONTACT-TEST',customer:'Contact Test',address:'1 Test St',amount:0,phone:'813-555-0100',phone2:'727-555-0101'});
 const id=crypto.randomUUID();
 await assert.rejects(()=>act(installer,'contactStart',{id,method:'Call',phoneField:'phone'}),/staff|assigned/i);
 await act(fs,'contactStart',{id,method:'Call',phoneField:'phone2'});
 assert.equal(j.operations.contacts[0].number,'727-555-0101');
 assert.equal(j.operations.contacts[0].byId,fs.id);
 assert.match(j.history[0].text,/initiated.*Outcome not yet confirmed/);
 await assert.rejects(()=>act(admin,'contactOutcome',{id,outcome:'Spoke with customer',note:''}),/Only the person/);
 await act(fs,'contactOutcome',{id,outcome:'Left voicemail',note:'Requested installation confirmation'});
 assert.equal(j.operations.contacts[0].outcome,'Left voicemail');
 assert.match(j.history[0].text,/Requested installation confirmation/);
 await assert.rejects(()=>act(fs,'contactOutcome',{id,outcome:'No answer',note:''}),/already been saved/);
 const textId=crypto.randomUUID();
 await act(fs,'contactStart',{id:textId,method:'Text',phoneField:'phone'});
 await act(fs,'contactOutcome',{id:textId,outcome:'Text sent',note:''});
 assert.equal(j.operations.contacts[0].outcome,'Text sent');
});

test('schedule resets require office role and reason and preserve job status and aging',async()=>{
 const {resetJobSchedule}=await vite.ssrLoadModule('/lib/schedule-reset.ts');
 for(const role of ['admin','supervisor','production_assistant']){
  const job={stage:'Incomplete',received:'2026-09-01',incompleteSince:'2026-09-10',install:'2026-10-20',installEnd:'2026-10-21',installerId:'crew',operations:{pendingSchedule:{date:'2026-10-20'},services:[{id:'service',date:'2026-10-25'}]}};
  assert.throws(()=>resetJobSchedule(job,'installation',' ',{role,id:'1',name:'Tester'},'now'),/reason/);
  const result=resetJobSchedule(job,'installation','Customer unavailable',{role,id:'1',name:'Tester'},'now');
  assert.equal(job.install,'');assert.equal(job.installEnd,'');assert.equal(job.stage,'Incomplete');assert.equal(job.received,'2026-09-01');assert.equal(job.incompleteSince,'2026-09-10');assert.equal(job.operations.pendingSchedule,null);assert.equal(job.operations.services.length,1);assert.equal(result.removed.installerId,'crew');
  resetJobSchedule(job,'service','Customer request',{role,id:'1',name:'Tester'},'now');assert.equal(job.operations.services.length,0);assert.equal(job.operations.scheduleResets.length,2);
 }
 assert.throws(()=>resetJobSchedule({},'installation','Reason',{role:'installer',id:'2',name:'Crew'},'now'),/access required/);
});

test('emailed certificates are private, single-use, save PDFs and do not change balances or status',async()=>{
 const {inviteCertificate,publicCertificate,signCertificate,linkKey,assertUsable}=await vite.ssrLoadModule('/lib/certificate-links.ts');
 const {certificatesForJob}=await vite.ssrLoadModule('/lib/digital-documents.ts');
 await act(admin,'create',{number:'REMOTE-SIGN',customer:'Remote Customer',address:'1 Main St',amount:100,paymentMethod:'ACH'});
 const jobId=j.id,stage=j.stage;
 await assert.rejects(()=>inviteCertificate(installer,{jobId,type:'Complete',email:'remote@example.com',installerSignatureDataUrl:signature},'https://example.com'),/access required/);
 await inviteCertificate(fs,{jobId,type:'Incomplete',email:'remote@example.com',completedWindows:'Windows 1, 2',installerSignatureDataUrl:signature},'https://example.com');
 const mail=(await pg.query("SELECT body FROM production.operations_email WHERE recipient='remote@example.com' ORDER BY created DESC LIMIT 1")).rows[0];
 const token=mail.body.match(/certificate\/([a-f0-9]{64})/)[1];
 const beforePayment=(await pg.query('SELECT payload FROM production.jobs WHERE id=$1',[jobId])).rows[0];
 const currentJob=JSON.parse(beforePayment.payload);
 currentJob.amount=80;
 await pg.query('UPDATE production.jobs SET payload=$2 WHERE id=$1',[jobId,JSON.stringify(currentJob)]);
 const publicData=await publicCertificate(token);
 assert.equal(publicData.paymentMethod,'ACH');
 await assert.rejects(()=>signCertificate(token,{...certificate('Incomplete'),paymentAmount:20,originalPaymentMethod:'Finance',paymentMethod:'Check'}),/payment method on the job has changed/);
 await assert.rejects(()=>signCertificate(token,{...certificate('Incomplete'),paymentAmount:20,originalPaymentMethod:'ACH',paymentMethod:'Paid In Full'}),/valid payment method/);
 await assert.rejects(()=>signCertificate(token,{...certificate('Incomplete'),paymentAmount:20,originalPaymentMethod:'ACH',paymentMethod:'Credit Card'}),/last four/i);
 assert.equal(publicData.amount,80);assert.equal(publicData.type,'Incomplete');assert.equal(publicData.completedWindows,'Windows 1, 2');
 assert.equal(publicData.installerSignatureDataUrl,undefined);assert.equal(publicData.operations,undefined);
 const stored=(await pg.query('SELECT id,payload FROM production.operations_config WHERE id=$1',[linkKey(token)])).rows[0];
 assert.ok(!stored.id.includes(token));assert.ok(!JSON.stringify(stored.payload).includes(token));
 await assert.rejects(()=>publicCertificate('a'.repeat(64)),/invalid/);
 assert.throws(()=>assertUsable({expiresAt:'2000-01-01'}),/expired/);
 await assert.rejects(()=>signCertificate(token,{...certificate('Complete'),paymentAmount:81,originalPaymentMethod:publicData.paymentMethod,paymentMethod:'Check'}),/balance/);
 await signCertificate(token,{...certificate('Complete'),homeownerName:'Remote Customer',type:'Complete',customerEmail:'attacker@example.com',completedWindows:'changed',paymentAmount:20,originalPaymentMethod:publicData.paymentMethod,paymentMethod:'Check',paymentReference:'12345'});
 const raw=(await pg.query('SELECT payload FROM production.jobs WHERE id=$1',[jobId])).rows[0].payload;
 const saved=typeof raw==='string'?JSON.parse(raw):raw;
 assert.equal(saved.stage,stage);assert.equal(saved.amount,80);
 const record=certificatesForJob(saved)[0];
 assert.equal(saved.paymentMethod,'ACH');
 assert.equal(record.paymentMethod,'Check');
 assert.equal(record.type,'Incomplete');assert.equal(record.completedWindows,'Windows 1, 2');assert.equal(record.customerEmail,'remote@example.com');assert.equal(record.paymentReference,'12345');assert.equal(record.installerName,fs.name);
 const signedMail=(await pg.query("SELECT body FROM production.operations_email WHERE recipient='remote@example.com' AND body LIKE '%job-certificate%'")).rows[0];
 const pkg=JSON.parse(signedMail.body);assert.equal(Buffer.from(pkg.pdfBase64,'base64').subarray(0,4).toString(),'%PDF');
 await assert.rejects(()=>publicCertificate(token),/already been signed/);
 await assert.rejects(()=>signCertificate(token,certificate('Incomplete')),/already been signed/);
});

test('approved results can be cleared without losing certificate or other pending requests',async()=>{
 const row=(await pg.query("SELECT id,payload FROM production.jobs WHERE payload::text LIKE '%REMOTE-SIGN%'")).rows[0];
 const job=typeof row.payload==='string'?JSON.parse(row.payload):row.payload;
 job.operations.report={approved:true,pending:false,certificate:{id:'keep-me'}};
 job.operations.requests=[{id:'pending',status:'Pending'}];
 await pg.query('UPDATE production.jobs SET payload=$1 WHERE id=$2',[JSON.stringify(job),row.id]);
 const live=(await operationsData(admin)).jobs.find(v=>v.id===row.id);
 await assert.rejects(()=>operation(installer,{action:'dismissApproval',jobId:row.id,version:live.version,data:{}}),/access|required|assigned/i);
 await operation(fs,{action:'dismissApproval',jobId:row.id,version:live.version,data:{}});
 const saved=(await operationsData(admin)).jobs.find(v=>v.id===row.id);
 assert.equal(saved.operations.report.approvalDismissed,true);assert.equal(saved.operations.report.certificate.id,'keep-me');assert.equal(saved.operations.requests[0].status,'Pending');
});

test('pipeline excludes completed service collection and UTI jobs across imported aliases',async()=>{
 const {isPipelineJob}=await vite.ssrLoadModule('/lib/production-pipeline.ts');
 for(const stage of ['Closed','COMP','SVC','SERV','Service','COLL','Collections','UTI','Unable To Install'])assert.equal(isPipelineJob({stage}),false,stage);
 for(const stage of ['Ordered','Received','Production','InProgress','Incomplete'])assert.equal(isPipelineJob({stage}),true,stage);
 assert.equal(isPipelineJob({stage:'Production',status:'COLL'}),false);
 assert.equal(isPipelineJob({stage:'Closed',paymentMethod:'PO'}),false);
 assert.equal(isPipelineJob({stage:'Received',paymentMethod:'PO'}),true);
});

test('own routing previews preserve assignments, require all stops and apply atomically with stale checks',async()=>{
 const {saveWarehouse,previewRoute,applyRoute,routingSettings,verifyRouteAddresses,correctRouteAddress}=await vite.ssrLoadModule('/lib/routing/store.ts');
 const {addressKey}=await vite.ssrLoadModule('/lib/routing/address.ts');
 const {installAppointments}=await vite.ssrLoadModule('/lib/install-calendar.ts');
 const wh={name:'Test warehouse',address:'100 Test St',latitude:27.9,longitude:-82.4,start:'07:00',end:'17:00',loadingMinutes:30,travelFactor:1.2,returnToWarehouse:false};
 await assert.rejects(()=>saveWarehouse(pa,wh),/Administrator/);
 const warehouse=await saveWarehouse(admin,wh),day='2030-04-15',ids=[];
 for(let i=0;i<2;i++){
  await act(admin,'create',{number:'ROUTE-'+i,customer:'Route Customer '+i,address:(i+1)+' Main St',city:'Tampa',state:'FL',zip:'33601',amount:0});
  const raw=(await pg.query('SELECT payload FROM production.jobs WHERE id=$1',[j.id])).rows[0].payload;
  const job=typeof raw==='string'?JSON.parse(raw):raw;
  Object.assign(job,{install:day,installEnd:day,installPeriod:'AM',stopNumber:i+1,installerId:installer.id,stage:'Production'});
  await pg.query('UPDATE production.jobs SET payload=$1 WHERE id=$2',[JSON.stringify(job),j.id]);ids.push(j.id);
 }
 const entries=await Promise.all(ids.map(async id=>{const raw=(await pg.query('SELECT payload FROM production.jobs WHERE id=$1',[id])).rows[0].payload;const job=typeof raw==='string'?JSON.parse(raw):raw;return {id:id+':installation',serviceMinutes:60,location:{latitude:27.95,longitude:-82.46,addressKey:addressKey(job)}}}));
 const values={warehouseId:warehouse.id,crewId:installer.id,day,stops:entries},oldFetch=globalThis.fetch,oldUrl=process.env.OSRM_BASE_URL,oldPhoton=process.env.PHOTON_BASE_URL;
 process.env.PHOTON_BASE_URL='https://address.example.test';
 process.env.OSRM_BASE_URL='https://routing.example.test';
 globalThis.fetch=async(url)=>{if(url.includes('/api/?')){const q=new URL(url).searchParams.get('q');return Response.json({features:[{geometry:{coordinates:[-82.46,27.95]},properties:{countrycode:'us',housenumber:q.split(' ')[0],street:q.includes('Test')?'Test St':'Main St',city:'Tampa',state:'Florida',postcode:'33601'}}]})}return Response.json({code:'Ok',durations:[[0,1800,300],[300,0,300],[300,300,0]],routes:[{geometry:{type:'LineString',coordinates:[[-82.4,27.9],[-82.46,27.95]]}}]})};
 try{
  await assert.rejects(()=>routingSettings(installer),/permission/);
  await assert.rejects(()=>previewRoute(pa,{...values,stops:[entries[0]]}),/all scheduled stops/);
  await assert.rejects(()=>previewRoute(pa,{...values,stops:entries.map(s=>({...s,location:{...s.location,addressKey:'wrong'}}))}),/Confirm the map/);
  await assert.rejects(()=>verifyRouteAddresses(installer,{crewId:installer.id,day}),/permission/);
  const verified=await verifyRouteAddresses(pa,{crewId:installer.id,day});assert.ok(verified.stops.every(s=>s.status==='verified'));
  await assert.rejects(()=>correctRouteAddress(pa,{jobId:ids[0],expectedKey:'stale',address:'1 Main St',city:'Tampa',state:'FL',zip:'33601'}),/address changed/);
  const corrected=await correctRouteAddress(pa,{jobId:ids[0],expectedKey:entries[0].location.addressKey,address:'10 Main St',city:'Tampa',state:'fl',zip:'33601'});assert.equal(corrected.state,'FL');
  const correctedRaw=(await pg.query('SELECT payload FROM production.jobs WHERE id=$1',[ids[0]])).rows[0].payload;const correctedJob=typeof correctedRaw==='string'?JSON.parse(correctedRaw):correctedRaw;assert.equal(correctedJob.address,'10 Main St');assert.equal(correctedJob.stage,'Production');assert.equal(correctedJob.installerId,installer.id);assert.match(correctedJob.history[0].text,/route optimizer/);
  entries[0].location.addressKey=addressKey(correctedJob);
  const plan=await previewRoute(pa,{...values,stops:entries.map(({location,...s})=>s)});assert.ok(plan.result.optimized);assert.equal(plan.result.optimized.visits.length,2);assert.equal(plan.geometry.type,'MultiLineString');assert.ok(plan.stops.every(s=>s.location.addressKey));
  await assert.rejects(()=>applyRoute(fs,plan.id),/your own/);
  await applyRoute(pa,plan.id);
  for(const id of ids){const raw=(await pg.query('SELECT payload FROM production.jobs WHERE id=$1',[id])).rows[0].payload;const job=typeof raw==='string'?JSON.parse(raw):raw;assert.equal(job.install,day);assert.equal(job.installerId,installer.id);assert.equal(job.stage,'Production');assert.equal(job.amount,0);assert.equal(job.installPeriod,'AM');assert.ok(installAppointments(job,[day])[0].routeEta>=450);assert.match(job.history[0].text,/Optimized route/)}
  await assert.rejects(()=>applyRoute(pa,plan.id),/already applied/);
  const stale=await previewRoute(pa,values);await pg.query('UPDATE production.jobs SET version=version+1 WHERE id=$1',[ids[0]]);await assert.rejects(()=>applyRoute(pa,stale.id),/changed after preview/);
  const changedWarehouse=await previewRoute(pa,values);await saveWarehouse(admin,{...warehouse,loadingMinutes:45});await assert.rejects(()=>applyRoute(pa,changedWarehouse.id),/Warehouse settings changed/);
  await saveWarehouse(admin,{...warehouse,start:'13:00'});
  const afternoon=await previewRoute(pa,values);assert.equal(afternoon.result.optimized,null);
  await saveWarehouse(admin,warehouse);
  const offKey='day-off:'+installer.id+':'+day;await pg.query('INSERT INTO production.operations_config(id,payload,updated_by,updated) VALUES($1,$2,$3,$4)',[offKey,JSON.stringify({installerId:installer.id,date:day}),admin.id,'now']);
  await assert.rejects(()=>previewRoute(pa,values),/not working/);await pg.query('DELETE FROM production.operations_config WHERE id=$1',[offKey]);
 }finally{globalThis.fetch=oldFetch;if(oldUrl===undefined)delete process.env.OSRM_BASE_URL;else process.env.OSRM_BASE_URL=oldUrl;if(oldPhoton===undefined)delete process.env.PHOTON_BASE_URL;else process.env.PHOTON_BASE_URL=oldPhoton}
});

test('address edits invalidate saved routing coordinates while unrelated edits preserve them',async()=>{
 const {addressKey}=await vite.ssrLoadModule('/lib/routing/address.ts');
 const job={address:'10 Test St',city:'Tampa',state:'FL',zip:'33601'};
 await act(admin,'create',{number:'ROUTE-PIN',customer:'Pinned Customer',...job,amount:0,routingLocation:{latitude:27.95,longitude:-82.46,addressKey:addressKey(job)}});
 assert.ok(j.routingLocation);await act(admin,'edit',{notes:'Updated notes'});assert.ok(j.routingLocation);
 await act(admin,'edit',{address:'20 Test St'});assert.equal(j.routingLocation,null);
});

test('only Admin deletes GQ surveys with stale protection and a retained audit',async()=>{
 const id=crypto.randomUUID(),ratings=[5,4,3,null];
 await pg.query('INSERT INTO production.operations_surveys(id,external_id,customer_id,installer_id,completed_on,ratings,entered_by,created) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[id,'DELETE-'+id,'OLD-CUSTOMER',installer.id,today,JSON.stringify(ratings),admin.id,new Date().toISOString()]);
 const data={id,expectedDate:today,expectedRatings:ratings};
 for(const member of [pa,fs,installer])await assert.rejects(()=>operation(member,{action:'deleteSurvey',data}),/Administrator/);
 await assert.rejects(()=>operation(admin,{action:'deleteSurvey',data:{...data,expectedRatings:[1,1,1,1]}}),/changed/);
 await operation(admin,{action:'deleteSurvey',data});
 assert.equal((await pg.query('SELECT id FROM production.operations_surveys WHERE id=$1',[id])).rows.length,0);
 const audit=(await pg.query('SELECT action FROM production.account_audit WHERE action LIKE $1',['%GQ survey deleted%'])).rows.find(r=>String(r.action).includes(id));assert.ok(audit);
});
test('reviewed reorder approvals can be cleared without deleting forms or changing the job stage',async()=>{
 await act(admin,'create',{number:'CLEAR-REORDER',customer:'Clear approval',address:'123 Main St',city:'Tampa',state:'FL',zip:'33601',amount:0});
 await act(fs,'reorderRequest',{command:'submit',reason:'Replace screen',acknowledged:true,items:[{type:'Screen Frame',window:'1',quantity:1,serial:'ABC',photos:[]}]});
 const reorder=j.operations.reorders[0],stage=j.stage;
 await assert.rejects(()=>act(pa,'reorderRequest',{command:'clearApproval',id:reorder.id}),/Only assigned|review required/);
 await act(fs,'reorderRequest',{command:'clearApproval',id:reorder.id});
 assert.equal(j.operations.reorders.length,1);assert.equal(j.operations.reorders[0].approvalDismissed,true);assert.equal(j.operations.reorders[0].status,'Approved');assert.equal(j.stage,stage);
});

test('FS and Admin may schedule unassigned and assign crews later',async()=>{
 for(const member of [fs,admin]){
  await act(admin,'create',{number:'UNASSIGNED-'+member.role,customer:'Unassigned crew test',address:'123 Main',amount:0,noPermitRequired:true});
  await act(member,'schedule',{date:'2031-04-07',period:'AM',installerId:'',stop:1});
  assert.equal(j.installerId,'');assert.equal(j.crew,'Unassigned');assert.equal(j.install,'2031-04-07');
  await act(member,'edit',{assignedInstallerId:installer.id});assert.equal(j.installerId,installer.id);assert.equal(j.install,'2031-04-07');
 }
});
test('Admin can clear RCVD date and return to ORD without removing materials or schedule',async()=>{
 await act(admin,'create',{number:'CLEAR-RECEIVED',customer:'Receipt correction',address:'123 Main',amount:50,noPermitRequired:true});
 await act(pa,'receive',{received:today,materials:[{materialType:'Window',brand:'CWS',bay:'A1'}]});
 await act(admin,'schedule',{date:'2031-04-07',period:'AM',installerId:'',stop:1});
 for(const member of [fs,pa,installer])await assert.rejects(()=>act(member,'clearReceived',{}),/Administrator|not assigned/);
 await act(admin,'clearReceived',{reason:'Receipt entered on wrong account'});
 assert.equal(j.stage,'Ordered');assert.equal(j.received,'');assert.equal(j.install,'2031-04-07');assert.equal(j.materials[0].bay,'A1');assert.match(j.history[0].text,/returned job to ORD/);
 await assert.rejects(()=>act(admin,'clearReceived',{}),/Only an RCVD/);
 await act(admin,'receive',{received:today,materials:[{materialType:'Window',brand:'CWS',bay:'A1'}]});assert.equal(j.stage,'Received');assert.equal(j.received,today);
});


test('GQ rejects a second reference for the same customer and presents one current score',async()=>{
 const cid='98261021',value={externalId:'DEDUP-FIRST',customerId:cid,installerId:installer.id,completedOn:today,ratings:[5,4,5,4]};
 await operation(fs,{action:'survey',data:value});
 await assert.rejects(()=>operation(fs,{action:'survey',data:{...value,externalId:'DEDUP-SECOND'}}),/already been recorded/);
 const id=crypto.randomUUID();
 await pg.query('INSERT INTO production.operations_surveys(id,external_id,customer_id,installer_id,completed_on,ratings,entered_by,created) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[id,'LEGACY-DUP',cid,installer.id,today,JSON.stringify([4,4,4,4]),admin.id,'2099-01-01T00:00:00Z']);
 for(const actor of [admin,fs,installer]){const rows=(await operationsData(actor)).surveys.filter(s=>s.customer_id===cid);assert.equal(rows.length,1);assert.equal(rows[0].id,id);}
});

test('GQ report import skips a customer already entered manually with another reference',async()=>{
 const {importGuild}=await vite.ssrLoadModule('/lib/report-import-store.ts');
 const row={code:'C999',name:'Imported Crew',supervisor:fs.name,customerId:'98261021',completedOn:today,ratings:[3,3,3,3]};
 const result=await importGuild(admin,{rows:[row]});assert.equal(result.inserted,0);assert.equal(result.skipped,1);
 await assert.rejects(()=>importGuild(admin,{rows:[{...row,ratings:[0,0,0,0]}]}),/already has a different quality score/);
});

test('labor requests protect contract rates, require FS approval and freeze one batch per visit',async()=>{
 await pg.exec("DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF; IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF; END $$;");
 const {laborAction}=await vite.ssrLoadModule('/lib/labor-store.ts');
 const {batchAction,batchData}=await vite.ssrLoadModule('/lib/completion-batches.ts');
 const {certificateSnapshot,certificateInputSchema}=await vite.ssrLoadModule('/lib/job-certificate.ts');
 assert.equal(certificateInputSchema.safeParse({...certificate('Complete'),answers:Array(7).fill(null)}).success,false);
 const id=crypto.randomUUID(),at=new Date().toISOString(),job={id,leadRenovationJob:true,number:'LABOR-TEST',customer:'Labor Test',address:'1 Test Street',installerId:installer.id,amount:0,operations:{},history:[]};
 const cert=certificateSnapshot(job,installer,certificate('Complete'),{},at);job.operations.report={approved:true,status:'Complete',certificate:cert,installed:today};
 await pg.query('INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)',[id,JSON.stringify(job),at]);
 const source='jobs/'+id+'/labor/test';await pg.query("INSERT INTO production.attachment_uploads(key,staging_key,job_id,kind,member_id,name,expires,status) VALUES($1,$1,$2,'labor',$3,'Labor.pdf',0,'ready')",[source,id,pa.id]);
 const current=async()=>{const r=(await pg.query('SELECT payload,version FROM production.jobs WHERE id=$1',[id])).rows[0];return {...JSON.parse(r.payload),version:r.version};};
 const lines=[{description:'Installation - Standard',contract:3,rate:86,actual:null,reason:'',extra:false}];
 await assert.rejects(()=>laborAction(installer,{action:'import',jobId:id,version:1,lines,sourceKey:source,customerId:job.number,confirmed:true}),/Office access/);
 await laborAction(pa,{action:'import',jobId:id,version:1,lines,sourceKey:source,customerId:job.number,confirmed:true});
 let saved=await current(),sheet=saved.operations.laborSheets[0];const filled=sheet.lines.map(l=>({...l,rate:l.rate??0,actual:l.description==='Installation - Standard'?2:0,reason:l.description==='Installation - Standard'?'One window requires reorder':''})),approved=filled.map(l=>l.actual);
 await assert.rejects(()=>laborAction(installer,{action:'submit',jobId:id,version:saved.version,sheetId:sheet.id,lines:filled.map(l=>l.description==='Installation - Standard'?{...l,rate:100}:l),signature,confirmed:true}),/cannot be changed/);
 await laborAction(installer,{action:'submit',jobId:id,version:saved.version,sheetId:sheet.id,lines:filled,signature,confirmed:true});
 saved=await current();await assert.rejects(()=>laborAction(pa,{action:'review',jobId:id,version:saved.version,sheetId:sheet.id,approve:true,truckInspected:false,approvedUnits:approved,note:''}),/FS\/Admin/);
 await pg.query('UPDATE production.members SET profile_details=$1::jsonb WHERE id=$2',[JSON.stringify({savedDrawnSignature:signature}),fs.id]);
 await assert.rejects(()=>laborAction(fs,{action:'review',jobId:id,version:saved.version,sheetId:sheet.id,approve:true,truckInspected:false,approvedUnits:approved,note:''}),/Lead Renovation/);
 saved.operations.leadRenovation={answers:Array(13).fill(true),signatureDataUrl:signature,renovatorName:'Test Installer',renovatorId:'C123',epaCertification:'EPA-TEST',signedAt:at};
 await pg.query('UPDATE production.jobs SET payload=$1 WHERE id=$2',[JSON.stringify(saved),id]);
 await laborAction(fs,{action:'review',jobId:id,version:saved.version,sheetId:sheet.id,approve:true,truckInspected:false,approvedUnits:approved,note:'Verified work',chargeback:10,chargebackReason:'Test adjustment'});
 saved=await current();assert.equal(saved.operations.laborSheets[0].approvedTotal,172);
 await assert.rejects(()=>batchAction(installer,{items:[{jobId:id,laborId:sheet.id}]}),/Office access/);
 saved=await current();saved.operations.report={approved:false,status:'Incomplete',certificate:{id:'new-visit'}};await pg.query('UPDATE production.jobs SET payload=$1 WHERE id=$2',[JSON.stringify(saved),id]);
 const listed=await batchData(pa);assert.ok(listed.jobs.some(row=>row.laborId===sheet.id&&!row.batched));
 const b=await batchAction(pa,{items:[{jobId:id,laborId:sheet.id}]});const download=await batchData(pa,b.id);assert.ok(download.pdf_base64.startsWith('JVBER'));assert.match(download.filename,/^Completion-Desk-Batch-\d{2}-\d{2}-\d{4}-\d{4}\.pdf$/);assert.ok((await batchData(pa,b.id,true)).pdf_base64.startsWith('JVBER'));assert.equal((await batchData(pa,b.id)).pdf_base64,download.pdf_base64);
 await assert.rejects(()=>batchAction(pa,{items:[{jobId:id,laborId:sheet.id}]}),/already in a batch/);
 await batchAction(pa,{action:'sent',id:b.id});await assert.rejects(()=>batchAction(pa,{action:'sent',id:b.id}),/already marked sent/);
 const after=await batchData(pa,b.id);assert.equal(after.pdf_base64,download.pdf_base64);
 const {writeFileSync}=await import('node:fs');writeFileSync('/tmp/completion-batch-test.pdf',Buffer.from(download.pdf_base64,'base64'));
});

test('labor PDF text extraction finds customer and contracted quantities without treating rates as units',async()=>{
 const {parseLaborText,laborTotal,laborVisitType,laborCustomerId}=await vite.ssrLoadModule('/lib/labor.ts');
 assert.equal(laborVisitType({stage:'Closed',operations:{report:{certificate:{type:'Service'}}}}),'Service');assert.equal(laborVisitType({stage:'Closed',incompleteSince:today}),'Completion');
 const p=parseLaborText('Customer: Test ID#: 684452 Crew: C824\nInstallation - Standard 17 x 86 1462\nInstall Custom Int/Ext Trim x 15\nTrip Charge 1 x 20 20');
 assert.equal(laborCustomerId('073-684452'),'684452');assert.equal(laborCustomerId('684452'),'684452');assert.equal(laborCustomerId('bad684452'),'');assert.equal(parseLaborText('CID#: 684452').customerId,'684452');assert.equal(parseLaborText('Customer ID: 073-684452').customerId,'073-684452');assert.equal(p.customerId,'684452');assert.equal(p.lines[0].contract,17);assert.equal(p.lines[0].rate,86);assert.equal(p.lines[1].contract,0);assert.equal(laborTotal(p.lines.map(l=>({...l,actual:l.contract}))),1482);
});

test('assigned installers create blank service labor, save partial drafts and submit for FS approval',async()=>{
 const {laborAction}=await vite.ssrLoadModule('/lib/labor-store.ts'),{batchAction,batchData}=await vite.ssrLoadModule('/lib/completion-batches.ts'),{certificateSnapshot}=await vite.ssrLoadModule('/lib/job-certificate.ts');
 const id=crypto.randomUUID(),at=new Date().toISOString(),job={id,number:'SERVICE-LABOR',customer:'Service labor customer',address:'2 Test Street',stage:'SVC',installerId:installer.id,amount:0,operations:{},history:[]};
 job.operations.report={approved:true,status:'Complete',installed:today,certificate:certificateSnapshot(job,installer,certificate('Service'),{},at)};
 await pg.query('INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)',[id,JSON.stringify(job),at]);
 const current=async()=>{const r=(await pg.query('SELECT payload,version FROM production.jobs WHERE id=$1',[id])).rows[0];return {...JSON.parse(r.payload),version:r.version};};
 await assert.rejects(()=>laborAction({...installer,id:crypto.randomUUID()},{action:'start',jobId:id,version:1,visitType:'Service'}),/Job access/);
 const opened=await laborAction(installer,{action:'start',jobId:id,version:1,visitType:'Service'});assert.equal(opened.version,2);assert.ok(opened.sheetId);
 const installerView=(await operationsData(installer)).jobs.find(j=>j.id===id);assert.equal(installerView.operations.laborSheets[0].id,opened.sheetId);
 let saved=await current(),sheet=saved.operations.laborSheets[0];assert.equal(sheet.source,'manual');assert.equal(sheet.visitType,'Service');assert.deepEqual(sheet.lines,[]);
 await assert.rejects(()=>laborAction(installer,{action:'start',jobId:id,version:saved.version,visitType:'Service'}),/already open/);
 const line={description:'Replace lock',contract:0,actual:null,rate:null,reason:'',extra:false};
 await laborAction(installer,{action:'draft',jobId:id,version:saved.version,sheetId:sheet.id,lines:[line]});
 saved=await current();assert.equal(saved.operations.laborSheets[0].lines[0].rate,null);assert.equal(saved.operations.laborSheets[0].status,'Draft');
 await assert.rejects(()=>laborAction(installer,{action:'submit',jobId:id,version:saved.version,sheetId:sheet.id,lines:[line],signature,confirmed:true}));
 await laborAction(installer,{action:'submit',jobId:id,version:saved.version,sheetId:sheet.id,lines:[{...line,actual:2,rate:50}],signature,confirmed:true});
 saved=await current();assert.equal(saved.operations.laborSheets[0].requestedTotal,100);
 await assert.rejects(()=>laborAction(pa,{action:'review',jobId:id,version:saved.version,sheetId:sheet.id,approve:true,truckInspected:false,approvedUnits:[2],note:''}),/FS\/Admin/);
 await pg.query('UPDATE production.members SET profile_details=$1::jsonb WHERE id=$2',[JSON.stringify({savedDrawnSignature:signature}),fs.id]);
 await laborAction(fs,{action:'review',jobId:id,version:saved.version,sheetId:sheet.id,approve:true,truckInspected:false,approvedUnits:[2],note:''});
 saved=await current();assert.equal(saved.operations.laborSheets[0].approvedTotal,100);assert.equal(saved.operations.laborSheets[0].approvedLines[0].extra,false);
 const approvedSheet=saved.operations.laborSheets[0];
 assert.equal(approvedSheet.approvedLines[0].contract,2);
 assert.equal(approvedSheet.approvedLines[0].actual,2);
 assert.equal(approvedSheet.lines[0].contract,0);
 const packets=await batchData(pa);const entry=packets.jobs.find(r=>r.laborId===sheet.id);assert.equal(entry.status,'Service');assert.deepEqual(entry.missing,[]);
 const batch=await batchAction(pa,{items:[{jobId:id,laborId:sheet.id}]});assert.ok((await batchData(pa,batch.id)).pdf_base64.startsWith('JVBER'));
});

test('uploaded labor originals appear in documents once per file key',async()=>{const {uploadedDocumentsForJob}=await vite.ssrLoadModule('/lib/digital-documents.ts');const j={attachments:[{key:'old',name:'Original.pdf'}],operations:{laborSheets:[{sourceKey:'old'},{sourceKey:'legacy'}]}};assert.deepEqual(uploadedDocumentsForJob(j).map(a=>a.key),['old','legacy']);});

test('LS-2500 reproduces the supplied 27 labor rows and rates without copying sample quantities',async()=>{
 const {blankLaborTemplate,templateDetailsValid}=await vite.ssrLoadModule('/lib/labor-template.ts');
 const rows=blankLaborTemplate();assert.equal(rows.length,27);assert.deepEqual(rows.map(l=>l.rate),[20,20,40,86,25,15,5,27,150,5,3,35,25,115,400,150,50,15,25,20,285,485,75,8,180,null,null]);assert.ok(rows.every(l=>l.contract===0&&l.actual===0));
 const counts={0:4,1:16,2:4,3:17,4:17,6:9,12:16,19:17,26:1};assert.equal(rows.reduce((sum,l,i)=>sum+(counts[i]||0)*(l.rate||0),0),3232);assert.equal(templateDetailsValid(rows),true);rows[3].rate=1;assert.equal(templateDetailsValid(rows),false);
});
test('printed labor template drafts preserve fields, protect rates and submit exact totals',async()=>{
 const {laborAction}=await vite.ssrLoadModule('/lib/labor-store.ts');const id=crypto.randomUUID(),at=new Date().toISOString(),job={id,number:'123450',customer:'Template Test',installerId:installer.id,amount:0,operations:{},history:[]};await pg.query('INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)',[id,JSON.stringify(job),at]);
 const opened=await laborAction(installer,{action:'start',jobId:id,version:1,visitType:'Installation',template:true});
 const current=async()=>{const r=(await pg.query('SELECT payload,version FROM production.jobs WHERE id=$1',[id])).rows[0];return {...JSON.parse(r.payload),version:r.version}};
 let saved=await current(),sheet=saved.operations.laborSheets[0];assert.equal(sheet.templateVersion,'LS-2500');assert.equal(sheet.lines.length,27);
 const changed=structuredClone(sheet.lines);changed[0].rate=1;await assert.rejects(()=>laborAction(installer,{action:'draft',jobId:id,version:saved.version,sheetId:opened.sheetId,lines:changed}),/printed labor/);
 const fields={stop:'2',stopOf:'3',differences:'No contract baseline',miscLabor:'Extra trim',truck:[],answer0:'Yes',answer1:'No',answer2:'Yes',checklistExplanation:'Accounting to collect'};
 await laborAction(installer,{action:'draft',jobId:id,version:saved.version,sheetId:opened.sheetId,lines:sheet.lines,formFields:fields});saved=await current();assert.deepEqual(saved.operations.laborSheets[0].formFields,fields);
 const lines=sheet.lines.map((l,i)=>({...l,actual:i===3?2:0,rate:l.rate??0}));await laborAction(installer,{action:'submit',jobId:id,version:saved.version,sheetId:opened.sheetId,lines,formFields:fields,signature,confirmed:true});saved=await current();assert.equal(saved.operations.laborSheets[0].requestedTotal,172);assert.equal(saved.operations.laborSheets[0].formFields.stop,'2');
});

test('LS-2500 print stays on one letter page even with long notes',async()=>{const {laborFormPdf}=await vite.ssrLoadModule('/lib/labor-form-pdf.ts'),{blankLaborTemplate}=await vite.ssrLoadModule('/lib/labor-template.ts'),{PDFDocument}=await import('pdf-lib');const lines=blankLaborTemplate().map(l=>({...l,actual:0,rate:l.rate??0})),job={number:'684452',customer:'Test customer'},sheet={lines,approvedLines:lines,approvedTotal:0,requestedTotal:0,formFields:{}};const normal=await PDFDocument.load(await laborFormPdf(job,sheet));assert.equal(normal.getPageCount(),1);assert.deepEqual(normal.getPage(0).getSize(),{width:612,height:792});const long=await PDFDocument.load(await laborFormPdf(job,{...sheet,formFields:{miscLabor:'Detailed work note '.repeat(300)}}));assert.equal(long.getPageCount(),1);});

test('automatic labor uploads match CID, prefill blank drafts, deduplicate and preserve installer work',async()=>{
 const {laborAction}=await vite.ssrLoadModule('/lib/labor-store.ts'),{blankLaborTemplate}=await vite.ssrLoadModule('/lib/labor-template.ts');
 const id=crypto.randomUUID(),at=new Date().toISOString(),job={id,number:'785431',customer:'Automatic Labor',installerId:installer.id,amount:0,operations:{},history:[]};await pg.query('INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)',[id,JSON.stringify(job),at]);
 const current=async()=>{const r=(await pg.query('SELECT payload,version FROM production.jobs WHERE id=$1',[id])).rows[0];return {...JSON.parse(r.payload),version:r.version}};
 await laborAction(installer,{action:'start',jobId:id,version:1,visitType:'Installation',template:true});
 const source='jobs/'+id+'/labor/autotest';await pg.query("INSERT INTO production.attachment_uploads(key,staging_key,job_id,kind,member_id,name,expires,status) VALUES($1,$1,$2,'labor',$3,'Labor.pdf',0,'ready')",[source,id,pa.id]);
 let saved=await current();const lines=blankLaborTemplate().map((l,i)=>({...l,contract:i===3?4:0,rate:l.rate??0})),input={action:'import',automatic:true,jobId:id,customerId:'073-785431',sourceKey:source,lines};
 await assert.rejects(()=>laborAction(pa,{...input,customerId:'785432',version:saved.version}),/Customer ID/);
 const imported=await laborAction(pa,{...input,version:saved.version});assert.equal(imported.importStatus,'Draft');saved=await current();let sheet=saved.operations.laborSheets.find(s=>s.status==='Draft');assert.equal(sheet.lines[3].actual,4);assert.equal(saved.operations.laborSheets[0].status,'Replaced');
 const duplicate=await laborAction(pa,{...input,version:saved.version});assert.equal(duplicate.duplicate,true);assert.equal((await current()).version,saved.version);
 const edit=structuredClone(sheet.lines);edit[3].actual=2;edit[3].reason='Only part of installation completed';await laborAction(installer,{action:'draft',jobId:id,version:saved.version,sheetId:sheet.id,lines:edit});saved=await current();
 const changed=structuredClone(lines);changed[3].contract=5;const later=await laborAction(pa,{...input,lines:changed,version:saved.version});assert.equal(later.importStatus,'Imported');saved=await current();assert.equal(saved.operations.laborSheets.find(s=>s.id===sheet.id).lines[3].actual,2);assert.equal(saved.operations.laborSheets.find(s=>s.status==='Imported').lines[3].contract,5);
 const otherId=crypto.randomUUID();await pg.query('INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)',[otherId,JSON.stringify({...job,id:otherId}),at]);await assert.rejects(()=>laborAction(pa,{...input,version:saved.version}),/more than one account/);
});
test('labor CID extraction reads header values separated by line breaks',async()=>{const {parseLaborText}=await vite.ssrLoadModule('/lib/labor.ts');assert.equal(parseLaborText('Customer: Example ID#: Crew:\n\n684452 C824 Wild South').customerId,'684452');const {laborImportDisposition}=await vite.ssrLoadModule('/lib/labor-import.ts');assert.equal(laborImportDisposition({status:'Submitted',lines:[]}), 'Imported');assert.equal(laborImportDisposition({status:'Draft',source:'manual',lines:[],formFields:{answer0:'Yes'}}),'Imported');});

test('labor PDF text joins glyphs into a readable CID while keeping table columns separate',async()=>{const {joinPdfTextItems}=await vite.ssrLoadModule('/lib/pdf-text-lines.ts');const glyphs=[...'684452'].map((text,i)=>({text,x:100+i*6,width:6,height:10}));assert.equal(joinPdfTextItems([{text:'ID#:',x:60,width:24,height:10},...glyphs]),'ID#: 684452');assert.equal(joinPdfTextItems([{text:'Installation - Standard',x:10,width:100,height:10},{text:'17',x:150,width:12,height:10},{text:'x',x:200,width:6,height:10},{text:'86',x:230,width:12,height:10}]),'Installation - Standard 17 x 86');});

test('labor approval restricts truck inspection and freezes status payment initials and employee number',async()=>{
 const {laborAction}=await vite.ssrLoadModule('/lib/labor-store.ts');
 const id=crypto.randomUUID(),at=new Date().toISOString(),job={id,number:'845177',customer:'Approval Summary',stage:'Closed',paymentMethod:'FNC',installerId:installer.id,amount:0,operations:{report:{approved:true,status:'Complete',certificate:{id:crypto.randomUUID(),type:'Complete',paymentMethod:'Finance',paymentAmount:1200,remainingBalance:0}}},history:[]};await pg.query('INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)',[id,JSON.stringify(job),at]);
 const original=(await pg.query('SELECT profile_details FROM production.members WHERE id=$1',[fs.id])).rows[0].profile_details;await pg.query('UPDATE production.members SET profile_details=$1 WHERE id=$2',[JSON.stringify({savedDrawnSignature:signature,employeeNumber:'1728'}),fs.id]);
 const current=async()=>{const r=(await pg.query('SELECT payload,version FROM production.jobs WHERE id=$1',[id])).rows[0];return {...JSON.parse(r.payload),version:r.version}};
 try{const opened=await laborAction(installer,{action:'start',jobId:id,version:1,visitType:'Installation'});let saved=await current();const line={description:'Install',contract:0,rate:86,actual:1,reason:'',extra:false};
 await laborAction(installer,{action:'draft',jobId:id,version:saved.version,sheetId:opened.sheetId,lines:[line],formFields:{truck:['Vacuum'],truckInitials:'FS',truckEmployeeNumber:'1728'}});saved=await current();assert.equal(saved.operations.laborSheets[0].formFields.truckEmployeeNumber,'1728');assert.deepEqual(saved.operations.laborSheets[0].formFields.truck,['Vacuum']);
 await laborAction(installer,{action:'submit',jobId:id,version:saved.version,sheetId:opened.sheetId,lines:[line],signature,confirmed:true,formFields:{}});saved=await current();await assert.rejects(()=>laborAction(fs,{action:'review',jobId:id,version:saved.version,sheetId:opened.sheetId,approve:true,approvedUnits:[1],note:''}),/Answer Yes or No/);await laborAction(fs,{action:'review',jobId:id,version:saved.version,sheetId:opened.sheetId,approve:true,truckInspected:false,approvedUnits:[1],note:'',truck:['Vacuum','Parts'],receivedBy:fs.name});saved=await current();const sheet=saved.operations.laborSheets[0];assert.deepEqual(sheet.formFields.truck,['Vacuum','Parts']);assert.equal(sheet.truckInspected,false);assert.equal(sheet.approvalSummary.label,'COMP PIF via FNC');assert.equal(sheet.approvalSummary.paymentAmount,1200);assert.equal(sheet.approverEmployeeNumber,'1728');assert.ok(sheet.approverInitials);assert.equal(sheet.packetJob.paymentMethod,'FNC');
 }finally{await pg.query('UPDATE production.members SET profile_details=$1 WHERE id=$2',[typeof original==='string'?original:JSON.stringify(original),fs.id]);}
});
test('inline labor revision and approval preserve the installer submission',async()=>{
 const {laborAction}=await vite.ssrLoadModule('/lib/labor-store.ts');
 const id=crypto.randomUUID(),at=new Date().toISOString(),job={id,number:'845178',customer:'Approval Summary',stage:'Closed',paymentMethod:'FNC',installerId:installer.id,amount:0,operations:{report:{approved:true,status:'Complete',certificate:{id:crypto.randomUUID(),type:'Complete',paymentMethod:'Finance',paymentAmount:1200,remainingBalance:0}}},history:[]};await pg.query('INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)',[id,JSON.stringify(job),at]);
 const original=(await pg.query('SELECT profile_details FROM production.members WHERE id=$1',[fs.id])).rows[0].profile_details;await pg.query('UPDATE production.members SET profile_details=$1 WHERE id=$2',[JSON.stringify({savedDrawnSignature:signature,employeeNumber:'1728'}),fs.id]);
 const current=async()=>{const r=(await pg.query('SELECT payload,version FROM production.jobs WHERE id=$1',[id])).rows[0];return {...JSON.parse(r.payload),version:r.version}};
 try{const opened=await laborAction(installer,{action:'start',jobId:id,version:1,visitType:'Installation'});let saved=await current();const line={description:'Install',contract:0,rate:86,actual:1,reason:'',extra:false};
 await laborAction(installer,{action:'draft',jobId:id,version:saved.version,sheetId:opened.sheetId,lines:[line],formFields:{truck:['Vacuum'],truckInitials:'FS',truckEmployeeNumber:'1728'}});saved=await current();assert.equal(saved.operations.laborSheets[0].formFields.truckEmployeeNumber,'1728');assert.deepEqual(saved.operations.laborSheets[0].formFields.truck,['Vacuum']);
 await laborAction(installer,{action:'submit',jobId:id,version:saved.version,sheetId:opened.sheetId,lines:[line],signature,confirmed:true,formFields:{}});saved=await current();await assert.rejects(()=>laborAction(fs,{action:'review',jobId:id,version:saved.version,sheetId:opened.sheetId,approve:true,approvedUnits:[1],note:''}),/Answer Yes or No/);await laborAction(fs,{action:'review',jobId:id,version:saved.version,sheetId:opened.sheetId,approve:true,truckInspected:false,editedLines:[{...line,actual:2,rate:90}],approvedUnits:[2],note:'',truck:['Vacuum','Parts'],receivedBy:fs.name});saved=await current();const sheet=saved.operations.laborSheets[0];assert.equal(sheet.approvedTotal,180);assert.equal(sheet.revisions[0].sheet.lines[0].actual,1);assert.equal(sheet.revisions[0].sheet.installerSignature,signature);assert.deepEqual(sheet.formFields.truck,['Vacuum','Parts']);assert.equal(sheet.truckInspected,false);assert.equal(sheet.approvalSummary.label,'COMP PIF via FNC');assert.equal(sheet.approvalSummary.paymentAmount,1200);assert.equal(sheet.approverEmployeeNumber,'1728');assert.ok(sheet.approverInitials);assert.equal(sheet.packetJob.paymentMethod,'FNC');
 }finally{await pg.query('UPDATE production.members SET profile_details=$1 WHERE id=$2',[typeof original==='string'?original:JSON.stringify(original),fs.id]);}
});
test('employee profiles accept a saved drawn signature and employee number',async()=>{const {profileDetails}=await vite.ssrLoadModule('/lib/account-profile.ts');const details=profileDetails.parse({savedDrawnSignature:signature,employeeNumber:'1728'});assert.equal(details.savedDrawnSignature,signature);assert.equal(details.employeeNumber,'1728');});

test('lead batch PDF retains form tables sections and signature in one letter page',async()=>{const {leadRenovationPdf}=await vite.ssrLoadModule('/lib/lead-renovation-pdf.ts'),{PDFDocument}=await import('pdf-lib');const record={customerId:'684452',customerName:'Pickens, Matt & Garcia, Kristin',address:'11124 Corlett Road',city:'Riverview',state:'FL',zip:'33578',renovatorName:'Test Installer',renovatorId:'C824',epaCertification:'EPA-12345',answers:Array(13).fill(true),signatureDataUrl:signature,signedAt:'2026-10-21T16:00:00.000Z'};const pdf=await PDFDocument.load(await leadRenovationPdf(record));assert.equal(pdf.getPageCount(),1);assert.deepEqual(pdf.getPage(0).getSize(),{width:612,height:792});});
test('completion batch filenames use the saved New York date instead of a UUID',async()=>{const {completionBatchFilename}=await vite.ssrLoadModule('/lib/completion-batch-name.ts');assert.equal(completionBatchFilename('2026-10-21T16:18:44Z'),'Completion-Desk-Batch-10-21-2026-1218.pdf');assert.equal(completionBatchFilename('2026-10-21T02:05:00Z'),'Completion-Desk-Batch-10-20-2026-2205.pdf');});

test('combined labor PDFs isolate each customer page and its values before attachment',async()=>{
 const {splitLaborPdf}=await vite.ssrLoadModule('/lib/labor-pdf-pages.ts'),{parseLaborText}=await vite.ssrLoadModule('/lib/labor.ts'),{PDFDocument}=await import('pdf-lib'),pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
 const source=await PDFDocument.create();
 for(const [cid,qty] of [['684452',2],['785431',7],['',1]]){const p=source.addPage([612,792]);p.drawText(cid?'Customer ID: '+cid:'Customer ID unavailable',{x:260,y:730,size:10});p.drawText('Installation '+qty+' x 86',{x:30,y:600,size:10});}
 const pages=await splitLaborPdf(await source.save());assert.equal(pages.length,3);
 const parsed=[];
 for(const bytes of pages){assert.equal((await PDFDocument.load(bytes)).getPageCount(),1);const doc=await pdfjs.getDocument({data:new Uint8Array(bytes),isEvalSupported:false}).promise;try{const content=await (await doc.getPage(1)).getTextContent();parsed.push(parseLaborText(content.items.filter(i=>'str' in i).map(i=>i.str).join('\n')));}finally{await doc.destroy();}}
 assert.deepEqual(parsed.map(p=>p.customerId),['684452','785431','']);assert.deepEqual(parsed.map(p=>p.lines[0].contract),[2,7,1]);assert.ok(parsed.every(p=>p.lines.length===1));
});

test('labor quantities allow up to two decimal places and travel pay starts blank and remains editable',async()=>{const {laborLine}=await vite.ssrLoadModule('/lib/labor.ts'),{blankLaborTemplate,templateDetailsValid}=await vite.ssrLoadModule('/lib/labor-template.ts');const line={description:'Install',contract:1,rate:86,actual:1};assert.equal(laborLine.safeParse(line).success,true);assert.equal(laborLine.safeParse({...line,contract:1.5}).success,true);assert.equal(laborLine.safeParse({...line,actual:1.25}).success,true);assert.equal(laborLine.safeParse({...line,actual:1.255}).success,false);const rows=blankLaborTemplate(),trip=rows.find(l=>l.description==='Trip Charge');assert.equal(trip.rate,null);trip.rate=75;assert.equal(templateDetailsValid(rows),true);});

test('boxed labor header reads CID beside borders and OCR-spaced digits without using phone or crew IDs',async()=>{const {laborHeaderCid}=await vite.ssrLoadModule('/lib/labor-cid.ts'),{parseLaborText}=await vite.ssrLoadModule('/lib/labor.ts');assert.equal(laborHeaderCid('ID#: | 674303 | Crew: C785'),'674303');assert.equal(laborHeaderCid('1D: [6 7 4 3 0 3]'),'674303');assert.equal(laborHeaderCid('674303',true),'674303');assert.equal(laborHeaderCid('674303 684452',true),'');assert.equal(laborHeaderCid('Phone: 813-454-4528 Crew C785'),'');assert.equal(parseLaborText('Customer ID: 674303\nInstallation - Standard 12 x 86').customerId,'674303');});

test('scanned labor table tolerates printed cell borders around quantities and pay',async()=>{const {parseLaborText}=await vite.ssrLoadModule('/lib/labor.ts');const parsed=parseLaborText('Customer ID: 674303\nInstall 3-Lite Slider Add| 1 | |x| 40| | 40\nRecess Opening (Re-Buck)|__ 12 | |x| 25 | 300');assert.equal(parsed.lines.length,2);assert.deepEqual(parsed.lines.map(l=>[l.contract,l.rate]),[[1,40],[12,25]]);});
test('labor scan cleanup removes long rules while retaining short digit strokes',async()=>{const {clearLaborRules}=await vite.ssrLoadModule('/lib/labor-scan-image.ts');const w=100,h=100,d=new Uint8ClampedArray(w*h*4).fill(255);const black=(x,y)=>{d[(y*w+x)*4]=0;d[(y*w+x)*4+1]=0;d[(y*w+x)*4+2]=0;};for(let x=0;x<w;x++)black(x,20);for(let y=0;y<h;y++)black(10,y);for(let x=40;x<45;x++)black(x,40);clearLaborRules(d,w,h);assert.equal(d[(20*w+50)*4],255);assert.equal(d[(50*w+10)*4],255);assert.equal(d[(40*w+42)*4],0);});

test('only FS/Admin can correct uploaded labor and approved changes require renewed review',async()=>{
 const {laborAction}=await vite.ssrLoadModule('/lib/labor-store.ts');const id=crypto.randomUUID(),at=new Date().toISOString(),sheetId=crypto.randomUUID(),lines=[{description:'Install',contract:2,rate:86,actual:2,reason:'',extra:false}],job={id,number:'867542',customer:'Edit labor test',installerId:installer.id,operations:{laborSheets:[{id:sheetId,status:'Approved',source:'upload',visitType:'Installation',lines,approvedLines:lines,approvedTotal:172,approvedAt:at,approvedBy:fs.name,reportKey:'old',installerSignature:signature}]},history:[]};await pg.query('INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)',[id,JSON.stringify(job),at]);const input={action:'edit',jobId:id,version:1,sheetId,lines:[{...lines[0],contract:3,actual:3,rate:90}]};for(const actor of [installer,pa])await assert.rejects(()=>laborAction(actor,input),/FS\/Admin/);await laborAction(fs,input);let row=(await pg.query('SELECT payload,version FROM production.jobs WHERE id=$1',[id])).rows[0],saved=JSON.parse(row.payload),sheet=saved.operations.laborSheets[0];assert.equal(sheet.status,'Submitted');assert.equal(sheet.requestedTotal,270);assert.equal(sheet.approvedTotal,undefined);assert.equal(sheet.installerSignature,signature);assert.equal(sheet.revisions[0].sheet.approvedTotal,172);await assert.rejects(()=>laborAction(admin,{...input,version:row.version,lines:[{...lines[0],actual:1.255}]}));await laborAction(admin,{...input,version:row.version,lines:[{...lines[0],actual:1.25,rate:100}]});row=(await pg.query('SELECT payload FROM production.jobs WHERE id=$1',[id])).rows[0];assert.equal(JSON.parse(row.payload).operations.laborSheets[0].requestedTotal,125);
});

test('every open labor sheet uses all 27 standard items and scanned rows fill by description',async()=>{const {completeLaborRows,standardLaborSheet}=await vite.ssrLoadModule('/lib/labor-standard.ts'),{laborTemplateRows}=await vite.ssrLoadModule('/lib/labor-template.ts');const partial=[{description:'RemoveSteelWindow',contract:2,rate:20,actual:2},{description:'Instalation-Standard',contract:12,rate:8,actual:12},{description:'Structural Mullion for Multi-Unit I',contract:1,rate:13,actual:1},{description:'TripCharge]',contract:1,rate:30,actual:1}];const sheet=standardLaborSheet({source:'upload',status:'Draft',lines:partial});assert.equal(sheet.lines.length,27);assert.deepEqual(sheet.lines.map(l=>l.description),laborTemplateRows.map(r=>r[0]));assert.equal(sheet.lines[3].contract,12);assert.equal(sheet.lines[3].rate,86);assert.equal(sheet.lines[11].rate,35);assert.equal(sheet.lines[26].rate,30);assert.equal(sheet.lines[2].actual,0);assert.equal(sheet.lines[2].scanMissing,true);assert.equal(completeLaborRows([]).length,27);assert.equal(standardLaborSheet({source:'manual',status:'Draft',lines:[]}).lines.length,27);assert.deepEqual(standardLaborSheet(sheet),sheet);const custom=completeLaborRows([{description:'Custom authorized labor',contract:1,rate:50,actual:1}]);assert.equal(custom.length,28);assert.equal(custom[27].description,'Custom authorized labor');});

test('standard labor sheets preserve manual corrections and ambiguous scan items',async()=>{const {completeLaborRows,standardLaborSheet}=await vite.ssrLoadModule('/lib/labor-standard.ts');const s=standardLaborSheet({source:'upload',status:'Draft',revisions:[{}],lines:[{description:'Installation - Standard',contract:2,actual:2,rate:100}]});assert.equal(s.lines[3].rate,100);const rows=completeLaborRows([{description:'SPD panel',contract:1,rate:20,actual:1}],true);assert.equal(rows.length,28);assert.equal(rows[27].description,'SPD panel');});

test('pocket door OCR artifact fills its standard row and never adds an extra zero row',async()=>{const {completeLaborRows,standardLaborSheet}=await vite.ssrLoadModule('/lib/labor-standard.ts'),{blankLaborTemplate}=await vite.ssrLoadModule('/lib/labor-template.ts');const artifact={description:'nslPocketDoor',contract:0,actual:0,rate:400};const existing=standardLaborSheet({source:'upload',status:'Draft',standardLayout:true,lines:[...blankLaborTemplate(),artifact]});assert.equal(existing.lines.length,27);assert.equal(existing.lines[14].description,'Install Pocket Door');assert.equal(existing.lines.some(l=>l.description==='nslPocketDoor'),false);assert.equal(completeLaborRows([{...artifact,contract:2,actual:2}],true)[14].actual,2);const duplicated=completeLaborRows([{description:'Install Pocket Door',contract:1,actual:1,rate:400},artifact]);assert.equal(duplicated.length,27);assert.equal(duplicated[14].actual,1);assert.equal(completeLaborRows([{description:'Custom authorized labor',contract:1,actual:1,rate:100}]).length,28);});

test('actual labor units default to zero while uploaded and entered quantities remain intact',async()=>{const {completeLaborRows}=await vite.ssrLoadModule('/lib/labor-standard.ts'),{blankLaborTemplate}=await vite.ssrLoadModule('/lib/labor-template.ts');assert.ok(blankLaborTemplate().every(l=>l.actual===0));const rows=completeLaborRows([{description:'Installation - Standard',contract:12,actual:12,rate:86},{description:'Trip Charge',contract:1,actual:0,rate:30}],true);assert.equal(rows[3].actual,12);assert.equal(rows[26].actual,0);assert.equal(rows[0].actual,0);assert.equal(rows[25].rate,null);});

test('labor approval prerequisite distinguishes pending and missing certificates from approved results',async()=>{const {laborCertificateReady}=await vite.ssrLoadModule('/lib/labor.ts');assert.equal(laborCertificateReady({}),false);assert.equal(laborCertificateReady({operations:{report:{pending:true,certificate:{id:'pending'}}}}),false);assert.equal(laborCertificateReady({operations:{report:{approved:true,submittedAt:'legacy'}}}),false);for(const type of ['Complete','Incomplete','Service'])assert.equal(laborCertificateReady({operations:{report:{approved:true,certificate:{id:type,type}}}}),true);});

test('approved labor leaves accounting audit fields blank and retains supervisor approval',async()=>{
 const {laborFormPdf}=await vite.ssrLoadModule('/lib/labor-form-pdf.ts'),{blankLaborTemplate}=await vite.ssrLoadModule('/lib/labor-template.ts'),pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
 const lines=blankLaborTemplate(),data=await laborFormPdf({customer:'Audit Test',number:'100001'},{lines,approvedTotal:285,approvedBy:'Cory Russell',approverInitials:'CR',approverEmployeeNumber:'1605',formFields:{}});
 const doc=await pdfjs.getDocument({data:new Uint8Array(data),isEvalSupported:false}).promise;
 try{assert.equal(doc.numPages,1);const text=(await (await doc.getPage(1)).getTextContent()).items.map(i=>i.str||'').join(' ');const audit=text.slice(text.indexOf('Office Use Only'),text.indexOf('TOTAL PAY'));assert.match(audit,/Audited Pay: \$_+/);assert.match(audit,/Auth. By: _+/);assert.doesNotMatch(audit,/285|Cory/);assert.match(text,/CR/);assert.match(text,/1605/);assert.match(text,/\$285\b/);assert.doesNotMatch(text,/285\.00/);}finally{await doc.destroy();}
});
test('labor PDF includes the lead renovation checkbox only for required jobs',async()=>{const {laborFormPdf}=await vite.ssrLoadModule('/lib/labor-form-pdf.ts'),{blankLaborTemplate}=await vite.ssrLoadModule('/lib/labor-template.ts'),pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');const lines=blankLaborTemplate(),sheet={lines,approvedLines:lines,approvedTotal:0,formFields:{}};for(const required of [false,true]){const data=await laborFormPdf({customer:'Lead requirement test',number:'100001',leadRenovationJob:required},sheet),doc=await pdfjs.getDocument({data:new Uint8Array(data),isEvalSupported:false}).promise;try{assert.equal(doc.numPages,1);const text=(await (await doc.getPage(1)).getTextContent()).items.map(i=>i.str||'').join(' ');assert.equal(text.includes('Lead Renovation form'),required);}finally{await doc.destroy();}}});

test('labor payment summary carries check number only for check payments',async()=>{const {laborPaymentSummary}=await vite.ssrLoadModule('/lib/labor-approval.ts');assert.equal(laborPaymentSummary({operations:{report:{certificate:{paymentMethod:'Check',paymentReference:'001234'}}}}).checkNumber,'001234');assert.equal(laborPaymentSummary({operations:{report:{certificate:{paymentMethod:'Finance',paymentReference:'001234'}}}}).checkNumber,'');});

test('service division scopes schedules, saves sign-offs, publishes results and handles returns',async()=>{
 const {serviceData,serviceAction}=await vite.ssrLoadModule('/lib/service-store.ts');
 const tech={id:crypto.randomUUID(),name:'Service Tech',role:'service_tech',active:1},other={id:crypto.randomUUID(),name:'Other Tech',role:'service_tech',active:1},manager={id:crypto.randomUUID(),name:'Service Manager',role:'service_manager',active:1};
 const params=new URLSearchParams({from:today,to:today});
 await serviceData(admin,params);
 for(const member of [tech,other,manager])await pg.query('INSERT INTO production.members(id,email,name,role,active,profile_details) VALUES($1,$2,$3,$4,1,$5)',[member.id,member.id+'@example.com',member.name,member.role,JSON.stringify({savedDrawnSignature:signature})]);
 const jobId=crypto.randomUUID(),at=new Date().toISOString(),job={id:jobId,number:'SERVICE-TEST',customer:'Service Customer',address:'1 Main',city:'Tampa',state:'FL',zip:'33601',email:'customer@example.com',amount:0,stage:'Closed',installerId:installer.id,history:[],operations:{}};
 await pg.query('INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)',[jobId,JSON.stringify(job),at]);
 const schedule={jobId,techId:tech.id,date:today,period:'AM',stopNumber:1,instructions:'Replace hardware'};
 await assert.rejects(()=>serviceAction(tech,{action:'schedule',data:schedule}),/scheduling permission/);
 const created=await serviceAction(manager,{action:'schedule',data:schedule});
 assert.equal((await serviceData(tech,params)).visits.length,1);assert.equal((await serviceData(other,params)).visits.length,0);
 await assert.rejects(()=>serviceAction(other,{action:'draft',visitId:created.id,version:1,data:{outcome:'Complete',notes:'Fixed'}}),/not assigned/);
 const key='jobs/'+jobId+'/photos/'+crypto.randomUUID(),attachment={key,name:'service.jpg',kind:'photos'};
 await pg.query("INSERT INTO production.attachment_uploads(key,staging_key,job_id,kind,member_id,name,expires,status,sha256) VALUES($1,$1,$2,'photos',$3,'service.jpg',0,'ready',$1)",[key,jobId,tech.id]);
 const signoff={...certificate('Service'),paymentAmount:0,paymentMethod:''};
 const values={outcome:'Complete',notes:'Hardware replaced and tested',attachments:[attachment],certificate:signoff};
 const saved=await serviceAction(tech,{action:'draft',visitId:created.id,version:1,data:values});
 const restored=(await serviceData(tech,params)).visits[0];assert.equal(restored.draft.certificate.customerSignatureDataUrl,signature);
 await assert.rejects(()=>serviceAction(tech,{action:'result',visitId:created.id,version:1,data:values}),/changed/);
 await assert.rejects(()=>serviceAction(tech,{action:'result',visitId:created.id,version:saved.version,data:{...values,attachments:[]}}),/at least one/);
 const finished=await serviceAction(tech,{action:'result',visitId:created.id,version:saved.version,data:values});
 assert.ok(finished.emailId);const view=(await serviceData(manager,params)).visits[0];assert.equal(view.status,'Complete');assert.equal(view.result.certificate.remainingBalance,0);assert.equal(view.result.certificate.installerId,tech.id);
 await assert.rejects(()=>serviceAction(tech,{action:'result',visitId:created.id,version:finished.version,data:values}),/already has a result/);
 const stored=JSON.parse((await pg.query('SELECT payload FROM production.jobs WHERE id=$1',[jobId])).rows[0].payload);assert.equal(stored.stage,'Closed');assert.equal(stored.amount,0);assert.equal(stored.operations.serviceVisitResults[0].visitId,created.id);assert.equal(stored.attachments[0].key,key);
 assert.ok((await serviceData(manager,params)).alerts.some(a=>a.message.startsWith('Service Complete')));
 for(const outcome of ['Customer Reset','Service Reset']){
  const appointment=await serviceAction(fs,{action:'schedule',data:schedule});
  await assert.rejects(()=>serviceAction(tech,{action:'result',visitId:appointment.id,version:1,data:{outcome,notes:''}}),/reason/);
  await serviceAction(tech,{action:'result',visitId:appointment.id,version:1,data:{outcome,notes:'',reason:'Customer requested a new day'}});
  const followup=await serviceAction(manager,{action:'schedule',data:{...schedule,sourceId:appointment.id}});
  assert.ok(followup.id);
  await assert.rejects(()=>serviceAction(manager,{action:'schedule',data:{...schedule,sourceId:appointment.id}}),/already has a return/);
 }
 const incomplete=await serviceAction(admin,{action:'schedule',data:schedule});
 await assert.rejects(()=>serviceAction(tech,{action:'result',visitId:incomplete.id,version:1,data:{...values,outcome:'Incomplete',reason:''}}),/reason/);
 await serviceAction(tech,{action:'result',visitId:incomplete.id,version:1,data:{...values,outcome:'Incomplete',reason:'Need replacement part',certificate:null}});
 const results=(await serviceData(manager,params)).visits;assert.ok(results.some(v=>v.status==='Incomplete'));
 const unpaidId=crypto.randomUUID();await pg.query('INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)',[unpaidId,JSON.stringify({...job,id:unpaidId,amount:50}),at]);
 await assert.rejects(()=>serviceAction(manager,{action:'schedule',data:{...schedule,jobId:unpaidId}}),/paid-in-full/);

 const {actor,jobFor}=await vite.ssrLoadModule('/lib/access.ts');
 const {randomToken,digest,sessionCookie}=await vite.ssrLoadModule('/lib/auth-session.ts');
 const token=randomToken(),hash=await digest(token);
 await pg.query("INSERT INTO production.credentials(member_id,password_hash,must_change,generation) VALUES($1,'test-hash',0,1)",[tech.id]);
 await pg.query("INSERT INTO production.sessions(token_hash,member_id,generation,restricted,expires) VALUES($1,$2,1,0,$3)",[hash,tech.id,Date.now()+3600000]);
 const request=path=>new Request('https://example.com'+path,{headers:{cookie:sessionCookie(token,3600)}});
 assert.equal((await actor(request('/api/service'))).role,'service_tech');
 await assert.rejects(()=>actor(request('/api/operations')),/Service Desk/);
 const location=await vite.ssrLoadModule('/lib/location-store.ts');
 await location.savePosition({id:tech.id,token_hash:hash},{latitude:27.9,longitude:-82.4,accuracy:10,observedAt:Date.now()});
 assert.equal((await location.locationIdentity(request('/api/location'))).id,tech.id);
 const scheduled=(await serviceData(tech,params)).visits.find(v=>v.status==='Scheduled');
 const share=await location.createShare(tech,jobId,15,scheduled.id);
 assert.equal((await location.publicLocation(share.token)).name,tech.name);
 assert.ok((await location.mapLocations(manager)).some(p=>p.id===tech.id));
 await assert.rejects(()=>location.createShare(other,jobId,15,scheduled.id),/not assigned/);
 await location.revokeShare(tech,jobId,scheduled.id);
 await assert.rejects(()=>location.publicLocation(share.token),/ended|expired|unavailable/);
 assert.equal((await jobFor(tech,jobId)).id,jobId);await assert.rejects(()=>jobFor(other,jobId),/not assigned/);
});

test('document customer names use last-first without changing stored or organization names',async()=>{
 const {customerDisplayName}=await vite.ssrLoadModule('/lib/customer-display-name.ts');
 assert.equal(customerDisplayName('Kim & Ryan Nolan'),'Nolan, Kim & Ryan');
 assert.equal(customerDisplayName('Nolan, Kim & Ryan'),'Nolan, Kim & Ryan');
 assert.equal(customerDisplayName('John de la Cruz','John','de la Cruz'),'de la Cruz, John');
 assert.equal(customerDisplayName('John Smith Jr.'),'Smith Jr., John');
 assert.equal(customerDisplayName('Freedom Square'),'Freedom Square');
 assert.equal(customerDisplayName('Acme LLC'),'Acme LLC');
 assert.equal(customerDisplayName('Sullivan'),'Sullivan');
 const {certificateSnapshot}=await vite.ssrLoadModule('/lib/job-certificate.ts');
 const record=certificateSnapshot({customer:'John de la Cruz',firstName:'John',lastName:'de la Cruz',number:'123456',amount:0},installer,certificate('Complete'),{},new Date().toISOString());
 assert.equal(record.customerName,'John de la Cruz');
 assert.equal(customerDisplayName(record.customerName,record.customerFirstName,record.customerLastName),'de la Cruz, John');
});

test('certificate header pairs customer and date, email and installer, ID and contractor ID',async()=>{
 const {jobCertificatePrintHtml}=await vite.ssrLoadModule('/lib/print-job-certificate.ts');
 const html=jobCertificatePrintHtml({...certificate('Complete'),id:'header-qa',customerName:'John Smith',customerId:'123456',installerName:'Test Crew',contractorId:'C123',signedAt:'2026-10-26T16:00:00Z'});
 const header=html.slice(html.indexOf('<div class="top">'),html.indexOf('<table class="questions">'));
 const labels=['Customer:</b>','Date:</b>','Email:</b>','Installer:</b>','Customer ID:</b>','Contractor ID:</b>'];
 for(let i=1;i<labels.length;i++)assert.ok(header.indexOf(labels[i])>header.indexOf(labels[i-1]));
});

test('backordered INC certificates stay ORD, skip reorders and require full receipt confirmation',async()=>{
 async function fixture(){
  const id=crypto.randomUUID(),at=new Date().toISOString(),job={id,number:'BO-'+id.slice(0,8),customer:'Backorder Test',address:'1 Main',noPermitRequired:true,stage:'Production',received:today,amount:0,product:'Windows',installerId:installer.id,supervisorId:fs.id,history:[],operations:{}};
  await pg.query('INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)',[id,JSON.stringify(job),at]);
  const attachments=['front','rear','left','right','issue'].map(kind=>({key:'jobs/'+id+'/'+kind+'/'+crypto.randomUUID(),kind,name:kind+'.jpg'}));
  for(const a of attachments)await pg.query("INSERT INTO production.attachment_uploads(key,staging_key,job_id,kind,member_id,name,expires,status,sha256) VALUES($1,$1,$2,$3,$4,$5,0,'ready',$1)",[a.key,id,a.kind,installer.id,a.name]);
  const current=async()=>{const row=(await pg.query('SELECT payload,version FROM production.jobs WHERE id=$1',[id])).rows[0];return {...JSON.parse(row.payload),version:row.version}};
  const result={measurementSurvey:{stars:4},id:crypto.randomUUID(),status:'Incomplete',reason:'One product is backordered',notes:'Installed available products',installed:today,attachments,certificate:certificate('Incomplete'),backordered:true};
  return {id,current,result};
 }
 const f=await fixture();
 await saveReportDraft(installer,{jobId:f.id,data:f.result});
 assert.equal((await f.current()).operations.reportDraft.backordered,true);
 await operation(installer,{action:'report',jobId:f.id,version:1,data:f.result});
 let saved=await f.current();assert.equal(saved.stage,'Ordered');assert.equal(saved.received,'');assert.equal(saved.backordered,true);assert.equal(saved.operations.report.backordered,true);
 await operation(fs,{action:'reviewReport',jobId:f.id,version:saved.version,data:{approve:true}});
 saved=await f.current();assert.equal(saved.stage,'Ordered');assert.equal(saved.operations.report.approved,true);assert.equal(saved.reorder,undefined);
 const receipt={received:today,materials:[{materialType:'Window',brand:'Simonton',bay:'A1'}]};
 await assert.rejects(()=>operation(pa,{action:'receive',jobId:f.id,version:saved.version,data:receipt}),/all backordered products/);
 await operation(pa,{action:'receive',jobId:f.id,version:saved.version,data:{...receipt,allProductsReceived:true}});
 saved=await f.current();assert.equal(saved.stage,'Received');assert.equal(saved.backordered,false);assert.equal(saved.received,today);
 await operation(pa,{action:'schedule',jobId:f.id,version:saved.version,data:{date:today,period:'AM',installerId:installer.id,stop:1}});
 saved=await f.current();
 const approvedCertificate=saved.operations.report.certificate;
 await operation(fs,{action:'status',jobId:f.id,version:saved.version,data:{target:'Production'}});
 saved=await f.current();assert.equal(saved.stage,'Production');assert.equal(saved.operations.report,null);
 const {certificatesForJob}=await vite.ssrLoadModule('/lib/digital-documents.ts');
 assert.deepEqual(certificatesForJob(saved),[approvedCertificate]);
 assert.equal(saved.operations.previousReports[0].approved,true);
 // Simulate the former PROD transition that cleared the report without an archive.
 delete saved.operations.previousReports;
 await pg.query('UPDATE production.jobs SET payload=$2 WHERE id=$1',[f.id,JSON.stringify(saved)]);
 const originalDb=globalThis.__liveDb;
 const driver=wrap(pg);
 let failLookup=false;
 globalThis.__liveDb=createDatabase({...driver,query(sql,args){
  if(sql.includes('json_to_recordset')){
   if(failLookup)throw Object.assign(Error('Simulated recovery query failure'),{code:'TEST'});
   // postgres.js JSON-encodes parameters inferred as JSON, including strings.
   if(sql.includes('json_to_recordset($1::json)'))args=[JSON.stringify(args[0])];
  }
  return driver.query(sql,args);
 }});
 try {
  const recovered=(await operationsData(fs)).jobs.find(job=>job.id===f.id);
  assert.deepEqual(certificatesForJob(recovered),[approvedCertificate]);
  assert.equal(recovered.stage,'Production');
  failLookup=true;
  assert.equal((await operationsData(fs)).jobs.find(job=>job.id===f.id).stage,'Production');
 } finally {
  globalThis.__liveDb=originalDb;
 }
 const early=await fixture();await operation(installer,{action:'report',jobId:early.id,version:1,data:early.result});let e=await early.current();
 await operation(pa,{action:'receive',jobId:early.id,version:e.version,data:{...receipt,allProductsReceived:true}});e=await early.current();
 await operation(fs,{action:'reviewReport',jobId:early.id,version:e.version,data:{approve:true}});assert.equal((await early.current()).stage,'Received');
 const regular=await fixture();await operation(installer,{action:'report',jobId:regular.id,version:1,data:{...regular.result,backordered:false}});const r=await regular.current();
 await assert.rejects(()=>operation(fs,{action:'reviewReport',jobId:regular.id,version:r.version,data:{approve:true}}),/reorder information/);
 await operation(fs,{action:'reviewReport',jobId:regular.id,version:r.version,data:{approve:true,noReorderRequired:true}});
 const withoutReorder=await regular.current();
 assert.equal(withoutReorder.stage,'Incomplete');
 assert.equal(withoutReorder.reorderDate,undefined);
 assert.equal(withoutReorder.incompleteSince,today);
 const invalid=await fixture();await assert.rejects(()=>operation(installer,{action:'report',jobId:invalid.id,version:1,data:{...invalid.result,status:'Complete',certificate:certificate('Complete')}}),/only to incomplete/);
});

test('submitted labor payment uses approved units without subtracting chargebacks',async()=>{
 const React=await import('react'),{renderToStaticMarkup}=await import('react-dom/server');
 const previous=globalThis.React;globalThis.React=React;
 try{
  const {LaborSheetForm}=await vite.ssrLoadModule('/components/labor-sheet-form.tsx');
  const lines=[{description:'Installation - Standard',contract:4,actual:4,rate:86}],props={job:{customer:'Test Customer',number:'123456'},sheet:{status:'Submitted',source:'manual',lines,requestedTotal:344},lines,onLines:()=>{},fields:{},onFields:()=>{},submitted:true,review:true,setUnits:()=>{},signoff:null};
  for(const [units,chargeback,total] of [[[4],0,'344'],[[2],0,'172'],[[2],20,'172'],[[2.25],20,'193.5'],[[0],0,'0']]){
   const html=renderToStaticMarkup(React.createElement(LaborSheetForm,{...props,units,chargeback}));
   assert.ok(html.includes('Amount to Pay: $'+total),html);
   assert.ok(html.includes('<output>$'+(units[0]*86)+'</output>'),html);
  }
 }finally{globalThis.React=previous;}
});

test('approved labor saves FS checkboxes and identifiers and prints approved quantities without zero clutter',async()=>{
 const {laborAction}=await vite.ssrLoadModule('/lib/labor-store.ts'),{laborFormPdf}=await vite.ssrLoadModule('/lib/labor-form-pdf.ts'),pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
 const id=crypto.randomUUID(),sheetId=crypto.randomUUID(),at=new Date().toISOString();
 const lines=[{description:'Installation - Standard',contract:4,actual:4,rate:86,reason:'',extra:false},{description:'Trip Charge',contract:0,actual:0,rate:30,reason:'',extra:false}];
 const job={id,number:'REVIEW-'+id.slice(0,6),customer:'Review Fields',installerId:installer.id,supervisorId:fs.id,amount:0,stage:'Closed',history:[],operations:{report:{status:'Complete',approved:true,submittedAt:at,certificate:{id:crypto.randomUUID(),type:'Complete',paymentAmount:0,paymentMethod:'Finance'}},laborSheets:[{id:sheetId,status:'Submitted',source:'manual',lines,originalLines:lines,installerSignature:signature,submittedAt:at,formFields:{answer0:'Yes',truck:['Vacuum'],truckInitials:'OLD'}}]}};
 await pg.query('INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)',[id,JSON.stringify(job),at]);
 const old=(await pg.query('SELECT profile_details FROM production.members WHERE id=$1',[fs.id])).rows[0].profile_details;
 await pg.query('UPDATE production.members SET profile_details=$1 WHERE id=$2',[JSON.stringify({savedDrawnSignature:signature,employeeNumber:'1728'}),fs.id]);
 try{
  const review={action:'review',jobId:id,version:1,sheetId,approve:true,truckInspected:true,approvedUnits:[2,0],note:'Approved work performed',chargeback:20,chargebackReason:'Correction',formFields:{truck:['Vacuum','Parts'],truckInitials:'CR',truckEmployeeNumber:'1728',receivedBy:fs.name,authorization:'other',chargebackTo:['Factory']}};
  await assert.rejects(()=>laborAction(fs,review),/ACCRF completion/);
  await assert.rejects(()=>laborAction(fs,{...review,chargeback:0,chargebackReason:'',chargebackTo:['Warranty']}),/explanation/);
  await assert.rejects(()=>laborAction(fs,{...review,chargebackTo:['Sales Rep']}),/sales rep to charge/);
  await assert.rejects(()=>laborAction(fs,{...review,chargebackTo:['Contractor']}),/contractor to charge/);
  await laborAction(fs,{...review,chargebackTo:['Sales Rep','Contractor','Factory','Warranty'],chargebackSalesRep:'Test Rep',chargebackContractor:'Crew C824',chargebackAccrfCompleted:false});
  const saved=JSON.parse((await pg.query('SELECT payload FROM production.jobs WHERE id=$1',[id])).rows[0].payload).operations.laborSheets[0];
  assert.equal(saved.approvedTotal,172);assert.equal(saved.chargeback,20);assert.equal(saved.authorization,'other');assert.deepEqual(saved.chargebackTo,['Sales Rep','Contractor','Factory','Warranty']); assert.deepEqual(saved.chargebackDetails,{salesRep:'Test Rep',contractor:'Crew C824',accrfCompleted:false});
  assert.equal(saved.formFields.answer0,'Yes');assert.equal(saved.formFields.truckInitials,'CR');assert.deepEqual(saved.formFields.truck,['Vacuum','Parts']);assert.equal(saved.formFields.truckEmployeeNumber,'1728');
  const data=await laborFormPdf(saved.packetJob,{...saved,approvedTotal:152}),doc=await pdfjs.getDocument({data:new Uint8Array(data),isEvalSupported:false}).promise;
  try{assert.equal(doc.numPages,2); const accounting=(await (await doc.getPage(2)).getTextContent()).items.map(i=>i.str).join(" "); assert.match(accounting,/Test Rep/); assert.match(accounting,/Crew C824/); assert.match(accounting,/ACCRF completed: No/);const items=(await (await doc.getPage(1)).getTextContent()).items.filter(i=>i.str);
   const actual=items.filter(i=>i.transform[4]>=252&&i.transform[4]<288&&i.transform[5]<616&&i.transform[5]>580).map(i=>i.str).filter(s=>s.trim());
   assert.deepEqual(actual,['2']);const text=items.map(i=>i.str).join(' ');assert.match(text,/\$172\b/);assert.match(text,/Amount: \$20\b/);assert.doesNotMatch(text,/\$152\b/);assert.match(text,/CR/);assert.match(text,/1728/);
  }finally{await doc.destroy();}
 }finally{await pg.query('UPDATE production.members SET profile_details=$1 WHERE id=$2',[old,fs.id]);}
});

test('both certificate PDF headers use the requested left and right rows and stay one page',async()=>{
 const {jobCertificatePdf}=await vite.ssrLoadModule('/lib/job-certificate-pdf.ts'),{jobCertificatePrintHtml}=await vite.ssrLoadModule('/lib/print-job-certificate.ts'),pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
 const {incompletePaymentTerms,incompleteInstallationApology,certificateEmailHtml}=await vite.ssrLoadModule('/lib/job-certificate.ts');
 for(const type of ['Complete','Incomplete']){
  const c={...certificate(type),id:'header-qa',customerName:'John Smith',customerId:'123456',customerEmail:'customer@example.com',installerName:'Test Crew',contractorId:'C123',signedAt:'2026-10-26T16:00:00Z'};
  const html=jobCertificatePrintHtml(c),header=html.slice(html.indexOf('<div class="top">'),html.indexOf('<table class="questions">'));
  assert.equal(html.includes(incompletePaymentTerms),type==='Incomplete');
  for(const output of [html,certificateEmailHtml(c)])assert.equal(output.replace(/&#39;/g,"'").includes(incompleteInstallationApology),type==='Incomplete');
  assert.equal(certificateEmailHtml(c).includes(incompletePaymentTerms),type==='Incomplete');
  const labels=['Customer:</b>','Date:</b>','Email:</b>','Installer:</b>','Customer ID:</b>','Contractor ID:</b>'];for(let i=1;i<labels.length;i++)assert.ok(header.indexOf(labels[i])>header.indexOf(labels[i-1]));
  const doc=await pdfjs.getDocument({data:new Uint8Array(await jobCertificatePdf(c)),isEvalSupported:false}).promise;
  try{assert.equal(doc.numPages,1);const items=(await (await doc.getPage(1)).getTextContent()).items.filter(i=>i.str);
   assert.equal(items.map(item=>item.str).join(' ').replace(/\s+/g,' ').includes(incompletePaymentTerms),type==='Incomplete');
   assert.equal(items.map(item=>item.str).join(' ').includes(incompleteInstallationApology),type==='Incomplete');
   const row=label=>items.find(i=>i.str.startsWith(label));for(const [left,right] of [['Customer:','Date:'],['Email:','Installer:'],['Customer ID #:','Contractor ID #:']]){assert.ok(row(left).transform[4]<row(right).transform[4]);assert.ok(Math.abs(row(left).transform[5]-row(right).transform[5])<1);}
   const {mkdirSync,writeFileSync}=await import('node:fs');mkdirSync('/tmp/certificate-position-qa',{recursive:true});writeFileSync('/tmp/certificate-position-qa/'+type+'.pdf',await jobCertificatePdf(c));
  }finally{await doc.destroy();}
 }
});

test('bonus month closing follows the final Tuesday at 11:59pm Eastern across DST',async()=>{
 const {bonusClosingDay}=await vite.ssrLoadModule('/lib/bonus-closing.ts');
 for(const [instant,day] of [
  ['2026-10-28T03:59:00Z','2026-10-27'],['2026-10-28T04:05:00Z','2026-10-27'],
  ['2026-11-25T04:59:00Z','2026-11-24'],['2026-11-25T05:20:00Z','2026-11-24'],
  ['2026-10-28T03:58:00Z',null],['2026-10-28T04:59:00Z',null],
  ['2026-11-25T03:59:00Z',null],['2026-11-01T03:59:00Z',null],['2026-10-29T03:59:00Z',null]
 ])assert.equal(bonusClosingDay(new Date(instant)),day,instant);
 const {saveMonthEndBonusSnapshot}=await vite.ssrLoadModule('/lib/operations-store.ts');
 const saved=await saveMonthEndBonusSnapshot(new Date('2026-10-28T03:59:00Z'));
 assert.equal(saved.saved,true);assert.equal(saved.period,'2026-10-27');
 const before=(await pg.query("SELECT payload FROM production.bonus_snapshots WHERE period_end='2026-10-27'")).rows[0].payload;
 assert.equal(before.asOf,'2026-10-27');assert.equal(before.metrics.period.end,'2026-10-27');assert.equal(before.period.start,'2026-09-30');
 assert.equal((await saveMonthEndBonusSnapshot(new Date('2026-10-28T04:15:00Z'))).saved,false);
 assert.deepEqual((await pg.query("SELECT payload FROM production.bonus_snapshots WHERE period_end='2026-10-27'")).rows[0].payload,before);
});

test('completion packet includes late lead paperwork without replacing approved visit history',async()=>{
 const {completionPacketJob,completionPacketMissing}=await vite.ssrLoadModule('/lib/completion-batch-packet.ts');
 const report={approved:true,certificate:{id:'approved-visit'}},lead={signatureDataUrl:signature,signedAt:'2026-10-28T12:00:00Z'};
 const packet={leadRenovationJob:false,operations:{report}},live={leadRenovationJob:true,operations:{report:{certificate:{id:'newer-visit'}},leadRenovation:lead}};
 const resolved=completionPacketJob(live,{packetJob:packet});
 assert.equal(resolved.operations.report,report);assert.equal(resolved.operations.leadRenovation,lead);assert.equal(resolved.leadRenovationJob,true);assert.deepEqual(completionPacketMissing(resolved),[]);
 const missing=completionPacketJob({...live,operations:{}},{packetJob:packet});assert.deepEqual(completionPacketMissing(missing),['Lead Renovation sheet']);
 const historicalLead={...lead,signedAt:'2026-10-27T12:00:00Z'};
 assert.equal(completionPacketJob(live,{packetJob:{...packet,operations:{report,leadRenovation:historicalLead}}}).operations.leadRenovation,historicalLead);
});

test('completion batches attach lead forms added after approval and omit batch codes and page numbers',async()=>{
 const {batchAction,batchData}=await vite.ssrLoadModule('/lib/completion-batches.ts'),{blankLaborTemplate}=await vite.ssrLoadModule('/lib/labor-template.ts'),{certificateSnapshot}=await vite.ssrLoadModule('/lib/job-certificate.ts'),{PDFDocument}=await import('pdf-lib'),pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
 const id=crypto.randomUUID(),sheetId=crypto.randomUUID(),at=new Date().toISOString();
 const job={id,number:'LEAD-BATCH-TEST',customer:'Lead Batch Customer',address:'1 Main Street',city:'Tampa',state:'FL',zip:'33601',amount:0,installerId:installer.id,stage:'Closed',history:[],operations:{}};
 job.operations.report={approved:true,status:'Complete',installed:today,certificate:certificateSnapshot(job,installer,certificate('Complete'),{},at)};
 const packetJob=structuredClone(job),lead={customerId:job.number,customerName:job.customer,address:job.address,city:job.city,state:'FL',zip:job.zip,renovatorName:installer.name,renovatorId:'C123',epaCertification:'EPA123',answers:Array(13).fill(true),signatureDataUrl:signature,signedAt:at};
 job.leadRenovationJob=true;job.operations.leadRenovation=lead;job.operations.laborSheets=[{id:sheetId,status:'Approved',lines:blankLaborTemplate(),approvedTotal:0,approvedAt:at,packetJob}];
 await pg.query('INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)',[id,JSON.stringify(job),at]);
 assert.deepEqual((await batchData(pa)).jobs.find(j=>j.laborId===sheetId).missing,[]);
 const batch=await batchAction(pa,{items:[{jobId:id,laborId:sheetId}]}),result=await batchData(pa,batch.id),bytes=Buffer.from(result.pdf_base64,'base64');
 assert.equal((await PDFDocument.load(bytes)).getPageCount(),4);
 const doc=await pdfjs.getDocument({data:new Uint8Array(bytes),isEvalSupported:false}).promise;
 try{
  const cover=(await (await doc.getPage(1)).getTextContent()).items.map(i=>i.str||'').join(' ');
  assert.doesNotMatch(cover,new RegExp(batch.id));assert.doesNotMatch(cover,/Pages \d|Index \d/);
  const last=(await (await doc.getPage(4)).getTextContent()).items.map(i=>i.str||'').join(' ');assert.match(last,/Lead Renovation Procedures Record/);assert.match(last,/EPA123/);
  for(let page=1;page<=doc.numPages;page++){const items=(await (await doc.getPage(page)).getTextContent()).items.filter(i=>i.str?.trim()&&i.transform[4]>=530&&i.transform[5]<=25);assert.deepEqual(items,[]);}
 }finally{await doc.destroy();}
 const current=await batchData(pa,batch.id,true);assert.equal((await PDFDocument.load(Buffer.from(current.pdf_base64,'base64'))).getPageCount(),4);
 const {writeFileSync}=await import('node:fs');writeFileSync('C:/tmp/lead-batch-layout-qa.pdf',bytes);
});

test('bonus closing endpoint requires its configured cron secret',async()=>{
 const {GET}=await vite.ssrLoadModule('/app/api/operations/bonus-snapshot/route.ts'),before=process.env.CRON_SECRET;
 try{delete process.env.CRON_SECRET;assert.equal((await GET(new Request('https://example.com/api/operations/bonus-snapshot'))).status,503);
 process.env.CRON_SECRET='local-test-only-secret';assert.equal((await GET(new Request('https://example.com/api/operations/bonus-snapshot'))).status,401);
 assert.equal((await GET(new Request('https://example.com/api/operations/bonus-snapshot',{headers:{authorization:'Bearer incorrect'}}))).status,401);
 }finally{if(before===undefined)delete process.env.CRON_SECRET;else process.env.CRON_SECRET=before;}
});

test('FS/Admin can add a late lead sheet for an installer without using or replacing their signature',async()=>{
 const id=crypto.randomUUID(),at=new Date().toISOString(),job={id,number:'LATE-LEAD-TEST',customer:'Late Lead Customer',address:'12 Main St',city:'Tampa',state:'FL',zip:'33610',installerId:installer.id,amount:0,stage:'Closed',history:[],operations:{}};
 await pg.query('INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)',[id,JSON.stringify(job),at]);
 const old=(await pg.query('SELECT profile_details FROM production.members WHERE id=$1',[installer.id])).rows[0].profile_details;
 const staffOld=(await pg.query('SELECT profile_details FROM production.members WHERE id=$1',[fs.id])).rows[0].profile_details;
 await pg.query('UPDATE production.members SET profile_details=$1 WHERE id=$2',[JSON.stringify({epaCertification:'EPA-INSTALLER-123',contractorNumber:'C123',leadInstallerName:'Lead Installer',savedDrawnSignature:signature}),installer.id]);
 const current=async()=>{const r=(await pg.query('SELECT payload,version FROM production.jobs WHERE id=$1',[id])).rows[0];return {...JSON.parse(r.payload),version:r.version};};
 const values={answers:Array(13).fill(true),signature:'Wrong client label',signatureDataUrl:signature,confirmed:true,saveSignature:true,installerId:installer.id};
 try{
  for(const member of [pa,installer])await assert.rejects(()=>operation(member,{action:'leadRenovation',jobId:id,version:1,data:values}),/FS\/Admin|not marked/);
  await operation(fs,{action:'leadRenovation',jobId:id,version:1,data:values});
  let saved=await current(),lead=saved.operations.leadRenovation;
  assert.equal(saved.leadRenovationJob,true);assert.equal(lead.renovatorName,'Lead Installer');assert.equal(lead.renovatorId,'C123');assert.equal(lead.epaCertification,'EPA-INSTALLER-123');assert.equal(lead.installerId,installer.id);assert.equal(lead.signedBy,fs.id);assert.equal(lead.signedByStaff,true);assert.equal(lead.signature,fs.name);assert.equal(lead.signedByName,fs.name);
  assert.match(saved.history[0].text,/completed for Lead Installer/);
  const p=(await pg.query('SELECT profile_details FROM production.members WHERE id=$1',[installer.id])).rows[0].profile_details;assert.equal(p.savedDrawnSignature,signature);assert.equal(p.savedSignature,undefined);
  const staff=(await pg.query('SELECT profile_details FROM production.members WHERE id=$1',[fs.id])).rows[0].profile_details;assert.equal(staff.savedSignature,fs.name);
  const view=await operationsData(fs),shown=view.leadInstallers.find(i=>i.id===installer.id);assert.equal(shown.epaCertification,'EPA-INSTALLER-123');assert.equal(shown.savedDrawnSignature,undefined);assert.deepEqual((await operationsData(pa)).leadInstallers,[]);
  await operation(admin,{action:'leadRenovation',jobId:id,version:saved.version,data:{...values,saveSignature:false,epaCertification:'EPA-CORRECTED'}});
  saved=await current();assert.equal(saved.operations.leadRenovationHistory[0].signedBy,fs.id);assert.equal(saved.operations.leadRenovation.signedBy,admin.id);assert.equal(saved.operations.leadRenovation.epaCertification,'EPA-CORRECTED');
  const {leadRenovationPdf}=await vite.ssrLoadModule('/lib/lead-renovation-pdf.ts'),{leadRenovationPrintHtml}=await vite.ssrLoadModule('/lib/print-lead-renovation.ts'),{PDFDocument}=await import('pdf-lib'),pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const bytes=await leadRenovationPdf(saved.operations.leadRenovation);assert.equal((await PDFDocument.load(bytes)).getPageCount(),1);
  const doc=await pdfjs.getDocument({data:new Uint8Array(bytes),isEvalSupported:false}).promise;try{const text=(await (await doc.getPage(1)).getTextContent()).items.map(i=>i.str||'').join(' ');assert.match(text,/FS\/Admin electronic signature/);assert.match(text,/Lead Installer/);assert.match(text,/EPA-CORRECTED/);assert.ok(text.includes(admin.name));}finally{await doc.destroy();}
  const html=leadRenovationPrintHtml(saved.operations.leadRenovation);assert.match(html,/FS\/Admin electronic signature/);assert.ok(html.includes(admin.name));
  const {writeFileSync}=await import('node:fs');writeFileSync('C:/tmp/staff-lead-qa.pdf',bytes);
 }finally{await pg.query('UPDATE production.members SET profile_details=$1 WHERE id=$2',[old,installer.id]);await pg.query('UPDATE production.members SET profile_details=$1 WHERE id=$2',[staffOld,fs.id]);}
});

test('lead form can be opened by FS on an unmarked account and uses their signature',async()=>{
 const React=await import('react'),{renderToStaticMarkup}=await import('react-dom/server'),before=globalThis.React;globalThis.React=React;
 try{const {LeadRenovation}=await vite.ssrLoadModule('/components/lead-renovation.tsx');const html=renderToStaticMarkup(React.createElement(LeadRenovation,{j:{customer:'Test',number:'1',installerId:installer.id},me:fs,profile:{savedDrawnSignature:signature},installers:[{id:installer.id,name:'Test Crew',active:1,renovatorId:'C123',epaCertification:'EPA123'}],save:async()=>{}}));assert.match(html,/Save Lead Sheet/);assert.match(html,/EPA123/);assert.match(html,/Installer \/ renovator/);assert.match(html,/FS\/Admin signing this record/);assert.match(html,/Add \/ Complete/);}finally{globalThis.React=before;}
});

test('marble sills split at 73 inches and preserve total length and quantities',async()=>{
 const {sillPieceLengths,splitMarbleSills,formatSillInches}=await vite.ssrLoadModule('/lib/marble-sill.ts');
 for(const [length,expected] of [[72,[72]],[73,[73]],[73.0625,[36.53125,36.53125]],[80,[40,40]],[146,[73,73]],[147,[49,49,49]]])assert.deepEqual(sillPieceLengths(length),expected);
 for(const length of [73.03125,100,146.03125,200,300,3650]){const pieces=sillPieceLengths(length);assert.ok(pieces.every(n=>n>0&&n<=73));assert.equal(pieces.reduce((a,b)=>a+b,0),length);}
 const items=splitMarbleSills([{type:'Marble Sill',sillLength:80,sillDepth:6.5,quantity:2,window:'Kitchen',photos:[]}]);assert.equal(items.length,2);assert.equal(items.reduce((a,b)=>a+b.quantity,0),4);assert.ok(items.every(i=>i.sillDepth===6.5&&i.sillLength===40&&i.sillOriginalLength===80));assert.deepEqual(items.map(i=>i.sillSplitPart),[1,2]);assert.deepEqual(splitMarbleSills(items),items);
 assert.equal(formatSillInches(36.53125),'36 17/32');assert.equal(formatSillInches(6.5),'6 1/2');
 const {reorderSubmission}=await vite.ssrLoadModule('/lib/reorder-requests.ts');
 const base={reason:'Broken sill',acknowledged:true,items:[{type:'Marble Sill',window:'Kitchen',quantity:1,sillLength:80,sillDepth:6,photos:[]}]};
 assert.equal(reorderSubmission.safeParse(base).success,true);
 for(const changes of [{sillDepth:undefined},{sillLength:0},{sillLength:73.1},{sillLength:Infinity}])assert.equal(reorderSubmission.safeParse({...base,items:[{...base.items[0],...changes}]}).success,false);
});

test('marble sill submission requires installer photos, stores split pieces and prints length and depth',async()=>{
 const id=crypto.randomUUID(),at=new Date().toISOString(),job={id,number:'MARBLE-TEST',customer:'Marble Customer',address:'1 Main',amount:0,stage:'Production',installerId:installer.id,supervisorId:fs.id,history:[],operations:{}};
 await pg.query('INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)',[id,JSON.stringify(job),at]);
 const base={command:'submit',reason:'Installer broke the marble sill',remaining:'Replace sill',acknowledged:true,items:[{type:'Marble Sill',window:'Kitchen',quantity:1,sillLength:80,sillDepth:6.5,photos:[]}]};
 await assert.rejects(()=>operation(installer,{action:'reorderRequest',jobId:id,version:1,data:base}),/at least one photo/);
 const key='jobs/'+id+'/issue/'+crypto.randomUUID();await pg.query("INSERT INTO production.attachment_uploads(key,staging_key,job_id,kind,member_id,name,expires,status,sha256) VALUES($1,$1,$2,'issue',$3,'sill.jpg',0,'ready',$1)",[key,id,installer.id]);
 await operation(installer,{action:'reorderRequest',jobId:id,version:1,data:{...base,items:[{...base.items[0],photos:[{key,name:'sill.jpg',kind:'issue'}]}]}});
 let row=(await pg.query('SELECT payload,version FROM production.jobs WHERE id=$1',[id])).rows[0],saved=JSON.parse(row.payload),r=saved.operations.reorders[0];assert.equal(r.items.length,2);assert.ok(r.items.every(i=>i.sillLength===40&&i.sillDepth===6.5));assert.equal(r.status,'Submitted');
 await operation(fs,{action:'reorderRequest',jobId:id,version:row.version,data:{command:'review',id:r.id,decision:'Approved',chargebacks:['Installer'],chargebackNote:'Broken during install',comment:'',reviewAcknowledged:true}});
 row=(await pg.query('SELECT payload FROM production.jobs WHERE id=$1',[id])).rows[0];saved=JSON.parse(row.payload);r=saved.operations.reorders[0];assert.equal(r.status,'Approved');assert.equal(saved.stage,'Incomplete');
 const {reorderPrintHtml}=await vite.ssrLoadModule('/lib/print-reorder.ts'),html=reorderPrintHtml(saved,r);
 assert.match(html,/Marble Sill/);assert.match(html,/Length: 40 inches/);assert.match(html,/Depth: 6 1\/2 inches/);assert.match(html,/Piece 1 of 2/);assert.match(html,/Piece 2 of 2/);
 const {writeFileSync}=await import('node:fs');writeFileSync('C:/tmp/marble-sill-reorder-qa.html',html);
});

test('FS can submit marble sills without photos and unselected dimension fields do not block other parts',async()=>{
 const {reorderSubmission}=await vite.ssrLoadModule('/lib/reorder-requests.ts');
 assert.equal(reorderSubmission.safeParse({reason:'Replacement',acknowledged:true,items:[{type:'Other Part',window:'Kitchen',quantity:1,sillLength:null,sillDepth:null,photos:[]}]}).success,true);
 const id=crypto.randomUUID(),at=new Date().toISOString(),job={id,number:'MARBLE-FS',customer:'Staff Sill',address:'1 Main',amount:0,stage:'Production',installerId:installer.id,history:[],operations:{}};
 await pg.query('INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)',[id,JSON.stringify(job),at]);
 await operation(fs,{action:'reorderRequest',jobId:id,version:1,data:{command:'submit',reason:'Very long sill',acknowledged:true,items:[{type:'Marble Sill',window:'Living room',quantity:1,sillLength:200,sillDepth:6,photos:[]}],chargebacks:['Installer'],chargebackNote:'Broken sill'}});
 const saved=JSON.parse((await pg.query('SELECT payload FROM production.jobs WHERE id=$1',[id])).rows[0].payload),r=saved.operations.reorders[0];assert.equal(r.status,'Approved');assert.equal(r.items.length,3);assert.ok(r.items.every(i=>i.sillLength<=73));assert.equal(r.items.reduce((n,i)=>n+i.sillLength,0),200);
});

test('job opening defers uploaded labor editors and keeps the standalone labor sheet usable',async()=>{
 const React=await import('react'),{renderToStaticMarkup}=await import('react-dom/server'),prior=globalThis.React;globalThis.React=React;
 try{
  const {LaborSheet}=await vite.ssrLoadModule('/components/labor-paperwork.tsx'),{blankLaborTemplate}=await vite.ssrLoadModule('/lib/labor-template.ts');
  const sheets=Array.from({length:20},(_,i)=>({id:'sheet-'+i,status:i?'Approved':'Draft',source:'upload',standardLayout:true,visitType:'Installation',lines:blankLaborTemplate().map(l=>({...l,contract:2,actual:2,rate:l.rate??0})),approvedTotal:i?172:undefined,sourceKey:'jobs/test/labor/'+i+'.pdf'}));
  const j={id:'test',customer:'Uploaded Labor',number:'123456',amount:0,version:1,operations:{laborSheets:sheets}},props={j,me:{role:'admin'},profile:{},reload:async()=>{}},before=JSON.stringify(j);
  const closed=renderToStaticMarkup(React.createElement(LaborSheet,props));
  assert.match(closed,/Installer labor &amp; payment approval/);assert.doesNotMatch(closed,/class="labor-paper"/);assert.doesNotMatch(closed,/Actual units/);assert.ok(closed.length<3000);
  const standalone=renderToStaticMarkup(React.createElement(LaborSheet,{...props,standalone:true}));
  assert.equal((standalone.match(/class="labor-paper"/g)||[]).length,1);assert.match(standalone,/Actual units Installation - Standard/);assert.match(standalone,/Approved Labor Sheets/);assert.equal(JSON.stringify(j),before);
 }finally{globalThis.React=prior;}
});


test('uploaded labor with blank pay rates opens alongside an existing installer draft',async()=>{
 const React=await import('react'),{renderToStaticMarkup}=await import('react-dom/server'),prior=globalThis.React;globalThis.React=React;
 try{
  const {LaborSheet}=await vite.ssrLoadModule('/components/labor-paperwork.tsx'),{blankLaborTemplate}=await vite.ssrLoadModule('/lib/labor-template.ts');
  const lines=blankLaborTemplate().map(l=>({...l,contract:l.description==='Installation - Standard'?2:0,actual:0}));
  const uploaded={id:'scan',status:'Imported',source:'upload',standardLayout:true,visitType:'Installation',sourceKey:'jobs/test/labor/scan.pdf',lines};
  const j={id:'test',number:'123456',customer:'Scanned Labor',version:1,amount:0,operations:{laborSheets:[{id:'draft',status:'Draft',source:'manual',templateVersion:'LS-2500',lines:blankLaborTemplate()},uploaded]}};
  const before=JSON.stringify(j),props={j,me:{role:'admin'},profile:{},reload:async()=>{}};
  const html=renderToStaticMarkup(React.createElement(LaborSheet,{...props,standalone:true}));
  assert.match(html,/Uploaded contract labor/);assert.match(html,/\$172\b/);assert.match(html,/Open original labor PDF/);assert.match(html,/Miscellaneous Labor/);assert.match(html,/Trip Charge/);assert.doesNotMatch(html,/NaN|undefined|null/);
  const closed=renderToStaticMarkup(React.createElement(LaborSheet,props));assert.match(closed,/Installer labor/);assert.equal(JSON.stringify(j),before);
  assert.equal(uploaded.lines[25].rate,null);assert.equal(uploaded.lines[26].rate,null);
 }finally{globalThis.React=prior;}
});


test('batch cover groups COMP before INC, keeps packet order, and places payment before final status column',async()=>{
 const {completionBatchPdf}=await vite.ssrLoadModule('/lib/completion-batch-pdf.ts'),{certificateSnapshot}=await vite.ssrLoadModule('/lib/job-certificate.ts'),pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
 const make=(number,type,paymentMethod)=>{const job={id:number,number,customer:'Batch '+number,address:'1 Main Street',city:'Tampa',state:'FL',zip:'33601',amount:0,operations:{}};job.operations.report={approved:true,status:type,certificate:certificateSnapshot(job,installer,{...certificate(type),paymentMethod,cardOnFile:paymentMethod==='Credit Card'},{},'2026-10-29T12:00:00Z')};return {job,labor:{omitLabor:true}};};
 const items=[make('100001','Incomplete','Check'),make('100002','Complete','Credit Card'),make('100003','Complete','')];
 const bytes=await completionBatchPdf('private-batch-id',items,'2026-10-29T12:00:00Z'),doc=await pdfjs.getDocument({data:new Uint8Array(bytes),isEvalSupported:false}).promise;
 try{const cover=(await (await doc.getPage(1)).getTextContent()).items.filter(i=>i.str?.trim()),text=cover.map(i=>i.str).join(' ');assert.ok(text.indexOf('100002')<text.indexOf('100003'));assert.ok(text.indexOf('100003')<text.indexOf('100001'));assert.match(text,/Credit Card/);assert.match(text,/Check/);assert.match(text,/None recorded/);
 const header=label=>cover.find(i=>i.str===label);assert.ok(header('Payment method').transform[4]<header('Status').transform[4]);const statuses=cover.filter(i=>['COMP','INC'].includes(i.str));assert.deepEqual(statuses.map(i=>i.str),['COMP','COMP','INC']);assert.ok(statuses.every(i=>i.transform[4]===header('Status').transform[4]));
 for(const [page,cid] of [[2,'100002'],[3,'100003'],[4,'100001']]){const text=(await (await doc.getPage(page)).getTextContent()).items.map(i=>i.str||'').join(' ');assert.match(text,new RegExp(cid));}
 const {writeFileSync,mkdirSync}=await import('node:fs');mkdirSync('/tmp/production-desk-pdf-qa',{recursive:true});writeFileSync('/tmp/production-desk-pdf-qa/batch-columns.pdf',bytes);
 }finally{await doc.destroy();}assert.equal(items[0].job.number,'100001');
});

test('clearing approved labor retains signed paperwork, batch eligibility, and pending requests',async()=>{
 const {laborAction}=await vite.ssrLoadModule('/lib/labor-store.ts'),{approvedLaborToClear}=await vite.ssrLoadModule('/lib/approval-paperwork.ts'),{batchData}=await vite.ssrLoadModule('/lib/completion-batches.ts');
 const id=crypto.randomUUID(),sheetId=crypto.randomUUID(),pendingId=crypto.randomUUID(),report={approved:true,status:'Complete',certificate:{id:'clear-cert'}},lead={signatureDataUrl:signature},packetJob={id,number:'CLEAR-TEST',customer:'Clear test',operations:{report,leadRenovation:lead}};
 const approved={id:sheetId,status:'Approved',reportKey:'clear-cert',approvedTotal:42,approvedLines:[{description:'Work',actual:1,rate:42}],installerSignature:signature,reviewerSignature:signature,approvedAt:new Date().toISOString(),packetJob};
 const job={id,number:'CLEAR-TEST',customer:'Clear test',installerId:installer.id,operations:{report,laborSheets:[approved,{id:pendingId,status:'Submitted',lines:[]}],requests:[{id:'pending',status:'Pending'}]},history:[]};
 await pg.query('INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)',[id,JSON.stringify(job),new Date().toISOString()]);
 const current=async()=>{const row=(await pg.query('SELECT payload,version FROM production.jobs WHERE id=$1',[id])).rows[0];return {...JSON.parse(row.payload),version:row.version};};
 const input={action:'dismiss',jobId:id,version:1,sheetId};
 await assert.rejects(()=>laborAction(installer,input),/FS\/Admin/);await assert.rejects(()=>laborAction(pa,input),/FS\/Admin/);await assert.rejects(()=>laborAction(fs,{...input,sheetId:pendingId}),/Approve the labor/);
 await laborAction(fs,input);let saved=await current();assert.equal(saved.version,2);assert.deepEqual(approvedLaborToClear(saved),[]);const retained=saved.operations.laborSheets[0];assert.equal(retained.status,'Approved');assert.equal(retained.approvedTotal,42);assert.deepEqual(retained.packetJob,packetJob);assert.equal(retained.installerSignature,signature);assert.equal(retained.reviewerSignature,signature);assert.equal(saved.operations.laborSheets[1].status,'Submitted');assert.equal(saved.operations.requests[0].status,'Pending');assert.ok((await batchData(pa)).jobs.some(j=>j.laborId===sheetId));
 await assert.rejects(()=>laborAction(fs,input),/Refresh/);
 // Clearing the result also clears its corresponding labor, without clearing a different visit.
 saved.operations.laborSheets[0].approvalDismissed=false;saved.operations.laborSheets.push({...approved,id:crypto.randomUUID(),reportKey:'older-cert'});await pg.query('UPDATE production.jobs SET payload=$1 WHERE id=$2',[JSON.stringify(saved),id]);
 await operation(fs,{action:'dismissApproval',jobId:id,version:saved.version,data:{}});saved=await current();assert.equal(saved.operations.report.approvalDismissed,true);assert.equal(saved.operations.laborSheets[0].approvalDismissed,true);assert.equal(saved.operations.laborSheets[2].approvalDismissed,undefined);assert.equal(approvedLaborToClear(saved).length,1);
});

test('approval print shortcuts use the matching labor visit and show lead only when signed',async()=>{
 const React=await import('react'),{renderToStaticMarkup}=await import('react-dom/server');globalThis.React=React;
 try{const {ApprovalPrintButtons}=await vite.ssrLoadModule('/components/approval-print-buttons.tsx');const report={certificate:{id:'new-cert'}},sheet={id:'right-sheet',status:'Approved',reportKey:'new-cert',packetJob:{operations:{leadRenovation:{signatureDataUrl:signature}}}},j={id:'print-job',operations:{report,laborSheets:[sheet,{id:'wrong-sheet',status:'Approved',reportKey:'old-cert'}]}};
 const html=renderToStaticMarkup(React.createElement(ApprovalPrintButtons,{j,report,onError:()=>{}}));assert.match(html,/Print Labor Sheet/);assert.match(html,/sheetId=right-sheet/);assert.doesNotMatch(html,/wrong-sheet|Print Lead Sheet/);
 const withLead=renderToStaticMarkup(React.createElement(ApprovalPrintButtons,{j,report,sheet,onError:()=>{}}));assert.match(withLead,/Print Lead Sheet/);assert.match(withLead,/sheetId=right-sheet/);
 }finally{delete globalThis.React;}
});

test('certificate emails confirm accepted sends once and notify staff with signed PDFs even if customer copy fails',async()=>{
 const {inviteCertificate,signCertificate}=await vite.ssrLoadModule('/lib/certificate-links.ts'),{deliverOperationEmail}=await vite.ssrLoadModule('/lib/operations-store.ts'),{env}=await vite.ssrLoadModule('/lib/server-env.ts');
 const id=crypto.randomUUID(),at=new Date().toISOString(),customer='certificate-notice-customer@example.com',job={id,number:'CERT-NOTICE',customer:'Notification Test',address:'1 Test Street',amount:100,stage:'Production',supervisorId:fs.id,installerId:installer.id,operations:{},history:[]};
 await pg.query('INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)',[id,JSON.stringify(job),at]);
 const staff=(await pg.query('SELECT email FROM production.members WHERE id IN ($1,$2)',[admin.id,fs.id])).rows.map(r=>r.email),originalFetch=globalThis.fetch,oldKey=env.RESEND_API_KEY,oldFrom=env.ACCOUNT_EMAIL_FROM,calls=[];let failInvite=true,failCopy=true;
 const history=async()=>JSON.parse((await pg.query('SELECT payload FROM production.jobs WHERE id=$1',[id])).rows[0].payload).history;
 env.RESEND_API_KEY='fake-test-key';env.ACCOUNT_EMAIL_FROM='test@example.com';globalThis.fetch=async(url,options)=>{assert.equal(url,'https://api.resend.com/emails');const body=JSON.parse(options.body);calls.push(body);if((failInvite&&body.to[0]===customer)||(failCopy&&body.to[0]===customer&&body.subject.endsWith('Signed certificate')))return Response.json({message:'Test rejection'},{status:503});return Response.json({id:crypto.randomUUID()});};
 try{
 const result=await inviteCertificate(admin,{jobId:id,type:'Complete',email:customer,installerSignatureDataUrl:signature},'https://example.com');assert.equal(result.ok,false);assert.equal(calls.length,1);assert.deepEqual(await history(),[]);
 const invite=(await pg.query('SELECT * FROM production.operations_email WHERE recipient=$1',[customer])).rows[0],token=invite.body.match(/certificate\/([a-f0-9]{64})/)[1];
 assert.equal((await pg.query("SELECT id FROM production.operations_email WHERE id LIKE $1",['certificate-notice:'+invite.id+':%'])).rows.length,0);
 failInvite=false;assert.equal(await deliverOperationEmail(invite.id),'accepted');const notices=calls.filter(c=>c.subject.endsWith('Certificate signing request sent'));assert.deepEqual(notices.map(c=>c.to[0]).sort(),staff.sort());assert.ok(notices.every(c=>!c.html.includes(token)&&!c.attachments));assert.ok(calls.find(c=>c.to[0]===customer).html.includes(token));
 const before=calls.length;await deliverOperationEmail(invite.id);assert.equal(calls.length,before);
 assert.deepEqual((await history()).map(event=>event.text),['Completion certificate signing link emailed to '+customer]);
 const signed=await signCertificate(token,{...certificate('Complete'),homeownerName:'Notification Test'});assert.equal(signed.ok,true);assert.match(signed.emailStatus,/Failed/);
 const signedNotices=calls.filter(c=>c.subject.endsWith('Customer signed certificate'));assert.deepEqual(signedNotices.map(c=>c.to[0]).sort(),staff);for(const notice of signedNotices){assert.equal(notice.attachments.length,1);assert.equal(Buffer.from(notice.attachments[0].content,'base64').subarray(0,4).toString(),'%PDF');assert.match(notice.html,/Management review is still pending/);assert.doesNotMatch(notice.html,new RegExp(token));}
 assert.ok(!(await history()).some(event=>event.text.startsWith('Signed completion certificate emailed')));
 const copy=(await pg.query("SELECT id FROM production.operations_email WHERE recipient=$1 AND subject LIKE '%Signed certificate'",[customer])).rows[0];
 failCopy=false;assert.equal(await deliverOperationEmail(copy.id),'accepted');
 assert.equal((await history()).filter(event=>event.text==='Signed completion certificate emailed to '+customer).length,1);
 const sent=calls.length;await assert.rejects(()=>signCertificate(token,certificate('Complete')),/already been signed/);assert.equal(calls.length,sent);
 const saved=JSON.parse((await pg.query('SELECT payload FROM production.jobs WHERE id=$1',[id])).rows[0].payload);assert.equal(saved.stage,'Production');assert.equal(saved.amount,100);assert.equal(saved.operations.remoteCertificates.length,1);
 }finally{globalThis.fetch=originalFetch;if(oldKey===undefined)delete env.RESEND_API_KEY;else env.RESEND_API_KEY=oldKey;if(oldFrom===undefined)delete env.ACCOUNT_EMAIL_FROM;else env.ACCOUNT_EMAIL_FROM=oldFrom;}
});

test('certificate notifications resolve active FS/Admin roles, deduplicate addresses and exclude unrelated staff',async()=>{
 const {certificateStaffRecipients}=await vite.ssrLoadModule('/lib/certificate-notifications.ts'),{database}=await vite.ssrLoadModule('/db/raw.ts'),a=crypto.randomUUID(),b=crypto.randomUUID();
 await pg.query("INSERT INTO production.members(id,name,email,role,active) VALUES($1,'Notice supervisor','same-notice@example.com','supervisor',1),($2,'Notice admin','SAME-NOTICE@example.com','admin',1)",[a,b]);
 assert.equal((await certificateStaffRecipients(database(),a,b)).length,1);await pg.query('UPDATE production.members SET active=0 WHERE id=$1',[a]);const recipients=await certificateStaffRecipients(database(),a,b);assert.deepEqual(recipients.map(r=>r.id),[b]);assert.equal((await certificateStaffRecipients(database(),installer.id,b))[0].id,b);
});

test('bulk clearing reviewed items across jobs preserves records and rolls back on stale or pending selections', async () => {
  const report = {approved:true, certificate:{id:'bulk-cert'}};
  const laborId = crypto.randomUUID(), reorderId = crypto.randomUUID();
  const pendingId = crypto.randomUUID();
  const [first, second] = [crypto.randomUUID(), crypto.randomUUID()].sort();
  for (const [id, operations] of [
    [first, {report, laborSheets:[{id:laborId,status:'Approved',reportKey:'bulk-cert',approvedTotal:82},{id:pendingId,status:'Submitted'}]}],
    [second, {reorders:[{id:reorderId,status:'Approved',reason:'Replacement sash'},{id:pendingId,status:'Submitted'}]}],
  ]) {
    await pg.query('INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)', [id, JSON.stringify({id,operations,history:[]}), new Date().toISOString()]);
  }
  const current = async id => {
    const row = (await pg.query('SELECT payload,version FROM production.jobs WHERE id=$1',[id])).rows[0];
    return {...JSON.parse(row.payload),version:row.version};
  };
  const selected = [
    {jobId:first,version:1,kind:'report'},
    {jobId:first,version:1,kind:'labor',recordId:laborId},
    {jobId:second,version:1,kind:'reorder',recordId:reorderId},
  ];
  const clear = (member, items) => operation(member,{action:'bulkClearApprovals',data:{selected:items}});
  await assert.rejects(()=>clear(pa,selected),/Supervisor or administrator/);
  await assert.rejects(()=>clear(fs,[...selected.slice(0,2),{...selected[2],version:2}]),/changed/);
  await assert.rejects(()=>clear(fs,[...selected.slice(0,2),{...selected[2],recordId:pendingId}]),/Review the reorder/);
  assert.equal((await current(first)).operations.report.approvalDismissed,undefined);
  await clear(fs,selected);
  const a = await current(first), b = await current(second);
  assert.equal(a.version,2);
  assert.equal(b.version,2);
  assert.equal(a.operations.report.approvalDismissed,true);
  assert.deepEqual(a.operations.report.certificate,report.certificate);
  assert.equal(a.operations.laborSheets[0].approvalDismissed,true);
  assert.equal(a.operations.laborSheets[0].approvedTotal,82);
  assert.equal(a.operations.laborSheets[1].approvalDismissed,undefined);
  assert.equal(b.operations.reorders[0].approvalDismissed,true);
  assert.equal(b.operations.reorders[0].status,'Approved');
  assert.equal(b.operations.reorders[1].approvalDismissed,undefined);
});

test('FS can approve, batch, and clear labor without recording a customer certificate', async () => {
  const {laborAction}=await vite.ssrLoadModule('/lib/labor-store.ts');
  const {batchAction,batchData}=await vite.ssrLoadModule('/lib/completion-batches.ts');
  const {PDFDocument}=await import('pdf-lib');
  const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const id=crypto.randomUUID(), sheetId=crypto.randomUUID(), at=new Date().toISOString();
  const job={id,number:'LABOR-ONLY',customer:'Labor Only Test',stage:'Production',amount:125,installerId:installer.id,leadRenovationJob:true,history:[],operations:{laborSheets:[{
    id:sheetId,status:'Submitted',visitType:'Installation',submittedAt:at,installerSignature:signature,
    lines:[{description:'Installation',contract:2,actual:2,rate:10}],
  }]}};
  await pg.query('INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)',[id,JSON.stringify(job),at]);
  const request={action:'review',jobId:id,sheetId,version:1,approve:true,approvedUnits:[2],truckInspected:false,note:'Customer unavailable'};
  await assert.rejects(()=>laborAction(fs,request),/Approve without certificate/);
  const exception={...request,approveWithoutCertificate:true};
  await assert.rejects(()=>laborAction(installer,exception),/FS\/Admin/);
  await assert.rejects(()=>laborAction(fs,{...exception,truckInspected:undefined}),/inspect/);
  await assert.rejects(()=>laborAction(fs,exception),/Lead Renovation/);
  job.leadRenovationJob=false;
  await pg.query('UPDATE production.jobs SET payload=$1 WHERE id=$2',[JSON.stringify(job),id]);
  await pg.query('UPDATE production.members SET profile_details=$1::jsonb WHERE id=$2',[JSON.stringify({savedDrawnSignature:signature}),fs.id]);
  const current=async()=>{const row=(await pg.query('SELECT payload,version FROM production.jobs WHERE id=$1',[id])).rows[0];return {...JSON.parse(row.payload),version:row.version};};
  await laborAction(fs,exception);
  let saved=await current(), sheet=saved.operations.laborSheets[0];
  assert.equal(sheet.approvedWithoutCertificate,true);
  assert.equal(sheet.approvedTotal,20);
  assert.equal(sheet.reviewerSignature,signature);
  assert.equal(sheet.packetJob.operations.report,null);
  assert.equal(saved.operations.report,undefined);
  assert.equal(saved.stage,'Production');
  assert.equal(saved.amount,125);
  const entry=(await batchData(pa)).jobs.find(item=>item.laborId===sheetId);
  assert.equal(entry.status,'Labor only');assert.deepEqual(entry.missing,[]);
  const batch=await batchAction(pa,{items:[{jobId:id,laborId:sheetId}]});
  const bytes=Buffer.from((await batchData(pa,batch.id,true)).pdf_base64,'base64');
  assert.equal((await PDFDocument.load(bytes)).getPageCount(),2);
  const pdf=await pdfjs.getDocument({data:new Uint8Array(bytes),isEvalSupported:false}).promise;
  try {
    const cover=(await (await pdf.getPage(1)).getTextContent()).items.map(i=>i.str||'').join(' ');
    const labor=(await (await pdf.getPage(2)).getTextContent()).items.map(i=>i.str||'').join(' ');
    assert.match(cover,/Labor only/);
    assert.match(labor,/Labor approved without certificate/);
  } finally {await pdf.destroy();}
  await operation(fs,{action:'bulkClearApprovals',data:{selected:[{jobId:id,version:saved.version,kind:'labor',recordId:sheetId}]}});
  saved=await current();sheet=saved.operations.laborSheets[0];
  assert.equal(sheet.approvalDismissed,true);
  assert.equal(sheet.status,'Approved');
  assert.equal(sheet.approvedWithoutCertificate,true);
  assert.equal((await batchData(pa)).jobs.find(item=>item.laborId===sheetId).batched,true);
  // A separate visit must not use a certificate that already has approved labor.
  const followupId=crypto.randomUUID();
  saved.operations.report={approved:true,status:'Incomplete',certificate:{id:'prior-visit'}};
  saved.operations.laborSheets.push(
    {id:crypto.randomUUID(),status:'Approved',reportKey:'prior-visit',approvedAt:at},
    {...job.operations.laborSheets[0],id:followupId,visitType:'Completion'},
  );
  await pg.query('UPDATE production.jobs SET payload=$1 WHERE id=$2',[JSON.stringify(saved),id]);
  const followup={...request,sheetId:followupId,version:saved.version};
  await assert.rejects(()=>laborAction(fs,followup),/Labor is already approved/);
  await laborAction(fs,{...followup,approveWithoutCertificate:true});
  const reviewed=await current(), followupSheet=reviewed.operations.laborSheets.find(s=>s.id===followupId);
  assert.equal(followupSheet.approvedWithoutCertificate,true);
  assert.notEqual(followupSheet.reportKey,'prior-visit');
  assert.equal(reviewed.operations.report.certificate.id,'prior-visit');

});

test('installer check payments require a verified job photo and keep it out of certificate emails', async () => {
  const {fileType}=await vite.ssrLoadModule('/lib/upload-validation.ts');
  const {uploadedDocumentsForJob}=await vite.ssrLoadModule('/lib/digital-documents.ts');
  const id=crypto.randomUUID(), at=new Date().toISOString();
  const job={id,number:'CHECK-PHOTO',customer:'Check Photo Test',stage:'Production',amount:100,paymentMethod:'ACH',
    installerId:installer.id,supervisorId:fs.id,history:[],operations:{}};
  await pg.query('INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)',[id,JSON.stringify(job),at]);
  const attachments=['front','rear','left','right'].map(kind=>({kind,key:`jobs/${id}/${kind}/${crypto.randomUUID()}`,name:`${kind}.jpg`}));
  const check={kind:'check',key:`jobs/${id}/check/${crypto.randomUUID()}`,name:'payment.jpg'};
  for(const photo of [...attachments,check])await pg.query(
    "INSERT INTO production.attachment_uploads(key,staging_key,job_id,kind,member_id,name,expires,status,sha256,content_type) VALUES($1,$1,$2,$3,$4,$5,0,'ready',$1,$6)",
    [photo.key,id,photo.kind,installer.id,photo.name,photo.kind==='check'?'application/pdf':'image/jpeg'],
  );
  const report={id:crypto.randomUUID(),status:'Complete',reason:'',notes:'',installed:today,attachments,
    measurementSurvey:{stars:5},certificate:{...certificate('Complete'),paymentMethod:'Check',paymentAmount:100,paymentReference:'001234'}};
  const submit=data=>operation(installer,{action:'report',jobId:id,version:1,data});
  assert.equal(fileType(Buffer.from('%PDF-test'),'check'),null);
  await assert.rejects(()=>submit({...report,certificate:{...report.certificate,paymentMethod:"Paid In Full",paymentReference:""}}),/valid payment method/);
  await assert.rejects(()=>submit(report),/Upload a photo of the check/);
  const withPhoto={...report,attachments:[...attachments,check]};
  await assert.rejects(()=>submit(withPhoto),/Upload the check as a photo/);
  await pg.query("UPDATE production.attachment_uploads SET content_type='image/jpeg',member_id=$2 WHERE key=$1",[check.key,fs.id]);
  await assert.rejects(()=>submit(withPhoto),/uploaded attachment is missing/);
  await pg.query('UPDATE production.attachment_uploads SET member_id=$2 WHERE key=$1',[check.key,installer.id]);
  await saveReportDraft(installer,{jobId:id,data:withPhoto});
  await submit(withPhoto);
  const saved=JSON.parse((await pg.query('SELECT payload FROM production.jobs WHERE id=$1',[id])).rows[0].payload);
  assert.equal(saved.operations.report.pending,true);
  assert.equal(saved.paymentMethod,"ACH");
  assert.equal(saved.operations.report.certificate.paymentMethod,"Check");
  assert.ok(uploadedDocumentsForJob(saved).some(photo=>photo.key===check.key));
  const mail=(await pg.query('SELECT body FROM production.operations_email WHERE id=$1',[saved.operations.report.certificateEmailId])).rows[0];
  assert.equal(JSON.parse(mail.body).certificate.paymentReference,'001234');
  assert.ok(!mail.body.includes(check.key));
});

test('existing accounts link by exact Customer ID and share permit updates across the linked group', async () => {
  const id = crypto.randomUUID().slice(0, 8);
  const numbers = [`PERMIT-${id}-A`, `PERMIT-${id}-B`, `PERMIT-${id}-C`];
  for (let i=0; i<numbers.length; i++) {
    await operation(pa,{action:'create',data:{number:numbers[i],customer:'Linked Permit Test',address:'10 Test Ave',amount:100+i,inspectionComplete:i===0}});
  }
  const account = async (i) => {
    const row=(await pg.query("SELECT payload,version FROM production.jobs WHERE payload::jsonb->>'number'=$1",[numbers[i]])).rows[0];
    return {...JSON.parse(row.payload),version:row.version};
  };
  const edit = async (i,action,data) => {
    const job=await account(i);
    return operation(pa,{action,jobId:job.id,version:job.version,data});
  };
  const permit={received:true,number:'Permit-001',buildingDepartment:'Tampa',buildingDepartmentPhone:'813-555-0100',expiration:'2027-01-15',privateProvider:true,customerSuppliedPermit:true};
  await edit(0,'permit',{...permit,inspectionComplete:true});
  await assert.rejects(()=>edit(1,'linkAccount',{targetCustomerId:numbers[0].slice(0,-1)}),/Customer ID not found/);
  await assert.rejects(()=>edit(1,'linkAccount',{targetCustomerId:numbers[1]}),/different account/);
  await edit(1,'linkAccount',{targetCustomerId:` ${numbers[0]} `});
  await edit(1,'linkAccount',{targetCustomerId:numbers[2]});
  const [a,b,c]=await Promise.all([account(0),account(1),account(2)]);
  assert.deepEqual(new Set(b.linkedAccountIds),new Set([a.id,c.id]));
  assert.deepEqual(a.linkedAccountIds,[b.id]);
  assert.deepEqual(c.linkedAccountIds,[b.id]);
  for(const job of [b,c]) {
    assert.equal(job.permitNumber,permit.number);
    assert.equal(job.permitExpiration,permit.expiration);
    assert.equal(job.buildingDepartmentPhone,permit.buildingDepartmentPhone);
    assert.equal(job.customerSuppliedPermit,true);
    assert.equal(job.inspectionComplete,false);
  }
  assert.equal(b.amount,101);
  assert.equal(c.amount,102);
  await edit(2,'permit',{...permit,number:'Permit-002',expiration:'2027-03-15'});
  assert.equal((await account(0)).permitNumber,'Permit-002');
  assert.equal((await account(0)).inspectionComplete,true);
  assert.equal((await account(1)).permitExpiration,'2027-03-15');
  await edit(2,'unlinkAccount',{targetId:b.id});
  await edit(0,'permit',{received:false,noPermitRequired:true,number:'',inspectionComplete:true});
  assert.equal((await account(1)).noPermitRequired,true);
  assert.equal((await account(1)).permitNumber,'');
  assert.equal((await account(2)).permitNumber,'Permit-002');
});

test('PA can record the first materials receipt on an already scheduled production job', async () => {
  const id = crypto.randomUUID(), at = new Date().toISOString();
  const job = { id, number: 'FIRST-RCVD', customer: 'Receipt test', stage: 'Production', product: 'Windows', received: '', operations: {}, history: [] };
  await pg.query('INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)', [id, JSON.stringify(job), at]);
  const data = { received: today, materials: [{ materialType: 'Window', brand: 'Wincore', bay: 'B29' }], reference: '' };
  await operation(pa, { action: 'receive', jobId: id, version: 1, data });
  const { payload, version } = (await pg.query('SELECT payload,version FROM production.jobs WHERE id=$1', [id])).rows[0];
  const saved = JSON.parse(payload);
  assert.equal(saved.stage, 'Production');
  assert.equal(saved.received, today);
  assert.equal(saved.bay, 'B29');
  await assert.rejects(
    () => operation(pa, { action: 'receive', jobId: id, version, data: { ...data, received: addDays(today, -1) } }),
    /source or reason/,
  );
});

test('reorder photos flatten transparency to white for printing', async () => {
  const { default: sharp } = await import('sharp');
  const { reorderPhotoJpeg } = await vite.ssrLoadModule('/lib/reorder-photo.ts');
  const source = await sharp({
    create: { width: 32, height: 24, channels: 4, background: '#00000000' },
  }).png().toBuffer();
  const jpeg = sharp(await reorderPhotoJpeg(source));
  const { format, width, height } = await jpeg.metadata();
  assert.deepEqual({ format, width, height }, { format: 'jpeg', width: 32, height: 24 });
  const pixels = await jpeg.raw().toBuffer();
  assert.ok(pixels.every(value => value === 255));
});

test('additional installation dates keep the original and can be rescheduled independently', async () => {
  await act(pa, "create", {number:"EXTRA-DATE",customer:"Schedule test",address:"1 Main",amount:0,noPermitRequired:true});
  const first=addDays(today,1), second=addDays(today,3), replacement=addDays(today,5);
  const details={period:"AM",installerId:installer.id,stop:1};
  await act(pa,"schedule",{...details,date:first});
  await act(pa,"schedule",{...details,date:second,dateAction:"add"});
  const {installAppointments}=await vite.ssrLoadModule("/lib/install-calendar.ts");
  assert.deepEqual(installAppointments(j,[first,second]).map(visit=>visit.date),[first,second]);
  await act(pa,"schedule",{...details,date:replacement,dateAction:"replace",replaceDate:second});
  assert.deepEqual(installAppointments(j,[first,second,replacement]).map(visit=>visit.date),[first,replacement]);
});

test('scheduled RCVD installation starts once at noon Eastern', async () => {
  const {startScheduledProduction}=await vite.ssrLoadModule('/lib/operations-store.ts');
  const id=crypto.randomUUID(), install='2027-11-17';
  const payload={id,stage:'Received',install,installerId:installer.id,operations:{report:{approved:true,id:'prior'}},history:[]};
  await pg.query('INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)',[id,JSON.stringify(payload),install]);
  assert.equal((await startScheduledProduction(new Date(install+'T16:59:00Z'))).started,0);
  assert.equal((await startScheduledProduction(new Date(install+'T17:00:00Z'))).started,1);
  assert.equal((await startScheduledProduction(new Date(install+'T17:05:00Z'))).started,0);
  const job=JSON.parse((await pg.query('SELECT payload FROM production.jobs WHERE id=$1',[id])).rows[0].payload);
  assert.equal(job.stage,'Production');
  assert.equal(job.installed,install);
  assert.equal(job.operations.previousReports[0].id,'prior');
  await pg.query('DELETE FROM production.jobs WHERE id=$1',[id]);
});

test('editing a service appointment changes its crew and date without replacing another visit', async()=>{
 const id=crypto.randomUUID(),visitId=crypto.randomUUID(),date=addDays(today,1),newDate=addDays(today,3);
 const payload={id,number:'EDIT-SERVICE',customer:'Appointment test',stage:'SVC',history:[],operations:{services:[
  {id:visitId,date,period:'AM',installerId:installer.id,crew:installer.name,details:'Original instructions'},
  {id:'keep',date:addDays(today,7),period:'AM',installerId:installer.id},
 ]}};
 await pg.query('INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)',[id,JSON.stringify(payload),today]);
 await operation(pa,{action:'editServiceSchedule',jobId:id,version:1,data:{id:visitId,date:newDate,period:'PM',installerId:installer.id,instructions:'Updated work'}});
 const job=JSON.parse((await pg.query('SELECT payload FROM production.jobs WHERE id=$1',[id])).rows[0].payload);
 assert.equal(job.operations.services.length,2);
 assert.equal(job.operations.services[0].date,newDate);
 assert.equal(job.operations.services[0].details,'Updated work');
 assert.equal(job.operations.services[1].id,'keep');
 assert.equal(job.stage,'SVC');
});

test('inline instructions update only the selected job or service visit', async()=>{
 const id=crypto.randomUUID(),date=addDays(today,1);
 const payload={id,number:'INLINE-INSTRUCTIONS',customer:'Instructions test',stage:'SVC',install:date,instructions:'Job notes',history:[],operations:{
  services:[{id:'first',date,details:'First visit'},{id:'second',date,details:'Second visit'}],
  requests:[{id:'first',details:'First visit'}],
 }};
 await pg.query('INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)',[id,JSON.stringify(payload),today]);
 const edit=(member,version,data)=>operation(member,{action:'editScheduleInstructions',jobId:id,version,data});
 try {
  await assert.rejects(()=>edit(installer,1,{instructions:'Not allowed'}), /permission|assigned/i);
  await edit(pa,1,{serviceId:'first',instructions:'Revised visit'});
  await edit(pa,2,{instructions:'Revised job'});
  const job=JSON.parse((await pg.query('SELECT payload FROM production.jobs WHERE id=$1',[id])).rows[0].payload);
  assert.equal(job.instructions,'Revised job');
  assert.equal(job.install,date);
  assert.deepEqual(job.operations.services.map(({date,details})=>[date,details]),[[date,'Revised visit'],[date,'Second visit']]);
  assert.equal(job.operations.requests[0].details,'Revised visit');
 } finally {
  await pg.query('DELETE FROM production.jobs WHERE id=$1',[id]);
 }
});

test('batching includes a selected job without labor or a certificate and retains its PDF',async()=>{
 const {batchData,batchAction}=await vite.ssrLoadModule('/lib/completion-batches.ts');
 const id=crypto.randomUUID(),at=new Date().toISOString();
 await pg.query('INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)',[id,JSON.stringify({id,number:'PARTIAL-BATCH',customer:'Partial paperwork',stage:'Incomplete',operations:{},history:[]}),at]);
 const list=await batchData(pa);
 assert.ok(list.jobs.find(job=>job.jobId===id));
 const batch=await batchAction(pa,{action:'create',items:[{jobId:id,laborId:'',allowMissingPaperwork:true}]});
 assert.ok((await batchData(pa,batch.id)).pdf_base64);
 assert.ok((await batchData(pa,batch.id,true)).pdf_base64);
 assert.ok((await batchData(pa)).jobs.some(job=>job.jobId===id&&job.batched));
});

test('clearing batching hides selected paperwork but a new appointment appears',async()=>{
 const {batchData,batchAction}=await vite.ssrLoadModule('/lib/completion-batches.ts');
 const id=crypto.randomUUID(),job={id,number:'CLEAR-BATCH',customer:'Clear test',stage:'Incomplete',install:today,operations:{},history:[]};
 await pg.query('INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)',[id,JSON.stringify(job),today]);
 const entry=(await batchData(pa)).jobs.find(entry=>entry.jobId===id);
 await batchAction(pa,{action:'clear',items:[{jobId:id,clearKey:entry.clearKey}]});
 assert.ok(!(await batchData(pa)).jobs.some(entry=>entry.jobId===id));
 const saved=JSON.parse((await pg.query('SELECT payload FROM production.jobs WHERE id=$1',[id])).rows[0].payload);
 assert.match(saved.history[0].text,/Cleared from completion batching/);
 saved.install=addDays(today,2);
 await pg.query('UPDATE production.jobs SET payload=$2 WHERE id=$1',[id,JSON.stringify(saved)]);
 assert.ok((await batchData(pa)).jobs.some(entry=>entry.jobId===id));
});


test('INC batches include approved live reorders after frozen certificate paperwork only for that job',async()=>{
 const {completionPacketJob}=await vite.ssrLoadModule('/lib/completion-batch-packet.ts');
 const {completionBatchPdf}=await vite.ssrLoadModule('/lib/completion-batch-pdf.ts');
 const {certificateSnapshot}=await vite.ssrLoadModule('/lib/job-certificate.ts');
 const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
 const make=(number,type)=>{const job={id:number,number,customer:'Batch '+number,address:'1 Main Street',amount:0,operations:{}};job.operations.report={approved:true,status:type,certificate:certificateSnapshot(job,installer,certificate(type),{},'2026-11-20T12:00:00Z')};return job;};
 const frozen=make('INC-REORDER','Incomplete'),live={...frozen,operations:{...frozen.operations,reorders:[
  {id:'approved-one',status:'Approved',reason:'Approved broken frame',items:[{type:'Frame',window:'Kitchen',quantity:2,serial:'SERIAL-123',photos:[]}]},
  {id:'declined-one',status:'Declined',reason:'Declined reorder excluded',items:[]},
  {id:'pending-one',status:'Submitted',reason:'Pending reorder excluded',items:[]}
 ]}};
 const before=JSON.stringify(frozen),packet=completionPacketJob(live,{packetJob:frozen});
 assert.equal(packet.operations.report,frozen.operations.report);assert.equal(packet.operations.reorders.length,3);assert.equal(JSON.stringify(frozen),before);
 const complete=make('COMP-REORDER','Complete');complete.operations.reorders=[{id:'complete-reorder',status:'Approved',reason:'Complete reorder excluded',items:[]}];
 const bytes=await completionBatchPdf('reorder-batch',[{job:packet,labor:{omitLabor:true}},{job:complete,labor:{omitLabor:true}}]);
 const doc=await pdfjs.getDocument({data:new Uint8Array(bytes),isEvalSupported:false}).promise;
 try{const pages=[];for(let i=1;i<=doc.numPages;i++)pages.push((await (await doc.getPage(i)).getTextContent()).items.map(v=>v.str||'').join(' '));
 assert.match(pages[1],/COMP-REORDER/);assert.match(pages[2],/INC-REORDER/);
 const reorder=pages.slice(3).join(' ');assert.match(reorder,/Contractor Reorder Form/);assert.match(reorder,/INC-REORDER/);assert.match(reorder,/Approved broken frame/);assert.match(reorder,/SERIAL-123/);assert.doesNotMatch(reorder,/Declined reorder excluded|Pending reorder excluded|Complete reorder excluded/);
 }finally{await doc.destroy();}
 const {reorderFormPdf}=await vite.ssrLoadModule('/lib/reorder-form-pdf.ts');
 const sharp=(await import('sharp')).default,jpeg=await sharp({create:{width:4,height:4,channels:3,background:'#fff'}}).jpeg().toBuffer();let loaded=0;
 const photoPdf=await reorderFormPdf(live,{status:'Approved',reason:'Photo reorder',items:[{type:'Frame',window:'Kitchen',quantity:1,photos:[{key:'test-photo',name:'Frame photo'}]}]},async(job,photo)=>{assert.equal(job.id,live.id);assert.equal(photo.key,'test-photo');loaded++;return jpeg;});
 const {PDFDocument}=await import('pdf-lib');assert.equal(loaded,1);assert.ok((await PDFDocument.load(photoPdf)).getPageCount()>=2);
});


test('collapsed approval selection groups reviewed paperwork and excludes pending items',async()=>{
 const {clearableJobApprovals}=await vite.ssrLoadModule('/lib/approval-paperwork.ts');
 const job={id:'job-id',version:4,operations:{report:{certificate:{id:'cert-one'},approved:true},laborSheets:[
  {id:'matched',status:'Approved',reportKey:'cert-one'},
  {id:'standalone',status:'Approved',reportKey:'cert-other'},
  {id:'pending',status:'Submitted'},
  {id:'cleared',status:'Approved',approvalDismissed:true}
 ],reorders:[{id:'reorder-reviewed',status:'Approved'},{id:'reorder-pending',status:'Submitted'},{id:'reorder-cleared',status:'Approved',approvalDismissed:true}]}};
 const items=clearableJobApprovals(job);
 assert.deepEqual(items.map(v=>[v.kind,v.recordId]),[['report',undefined],['labor','standalone'],['reorder','reorder-reviewed']]);
 assert.ok(items.every(v=>v.jobId===job.id&&v.version===4));
 job.operations.report.pending=true;
 assert.deepEqual(clearableJobApprovals(job).map(v=>[v.kind,v.recordId]),[['labor','matched'],['labor','standalone'],['reorder','reorder-reviewed']]);
 assert.deepEqual(clearableJobApprovals({id:'empty',version:1,operations:{report:{pending:true},laborSheets:[{id:'pending',status:'Submitted'}],reorders:[{id:'pending',status:'Submitted'}]}}),[]);
});

test('dashboard loads older jobs with non-text sales reps and irregular history', async () => {
  const id = crypto.randomUUID();
  const job = {id, number:'LEGACY-DECODE', customer:'Legacy job', stage:'Incomplete', salesRep:123, history:[null]};
  await pg.query('INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)', [id, JSON.stringify(job), new Date().toISOString()]);
  try {
    const loaded = (await operationsData(admin)).jobs.find(job => job.id === id);
    assert.ok(loaded);
    assert.equal(loaded.salesRep, '');
    assert.deepEqual(loaded.history, []);
  } finally {
    await pg.query('DELETE FROM production.jobs WHERE id=$1', [id]);
  }
});

test('dashboard and sales directory recover legacy merged contact arrays', async () => {
 const {salesRepData} = await vite.ssrLoadModule('/lib/sales-reps.ts');
 const name = 'Legacy Merged Rep';
 const key = 'sales-rep:legacy merged rep';
 const original = {name, email:'old@example.com', inactive:true};
 const current = {name, email:'new@example.com'};
 await pg.query('INSERT INTO production.operations_config(id,payload,updated_by,updated) VALUES($1,$2,$3,$4)', [key, JSON.stringify([JSON.stringify(original), JSON.stringify(current)]), admin.id, new Date().toISOString()]);
 try {
  assert.ok(!(await operationsData(admin)).salesReps.some(rep => rep.name === name));
  const directory = await salesRepData(admin);
  const rep = directory.salesReps.find(rep => rep.name === name);
  assert.equal(rep.email, current.email);
  assert.equal(rep.inactive, true);
  await operation(pa,{action:'create',data:{number:'LEGACY-REP-MERGE',customer:'Legacy rep test',address:'1 Test Street',amount:0,salesRep:name,salesRepEmail:current.email}});
  const stored = (await pg.query('SELECT payload FROM production.operations_config WHERE id=$1',[key])).rows[0].payload;
  assert.equal(stored.email,current.email);
  assert.equal(stored.inactive,true);
  assert.ok(!Array.isArray(stored));
 } finally {
  await pg.query("DELETE FROM production.jobs WHERE payload::jsonb->>'number'='LEGACY-REP-MERGE'");
  await pg.query('DELETE FROM production.operations_config WHERE id=$1',[key]);
 }
});

test('installer call and text initiations record the saved number, installer and time', async()=>{
 const id=crypto.randomUUID();
 const job={id,number:'INSTALLER-CONTACT',customer:'Contact Test',phone:'813-555-0100',phone2:'727-555-0101',installerId:installer.id,operations:{},history:[]};
 await pg.query('INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)',[id,JSON.stringify(job),today]);
 try {
  for(const [version,method,phoneField] of [[1,'Call','phone'],[2,'Text','phone2']]){
   await operation(installer,{action:'contactStart',jobId:id,version,data:{id:crypto.randomUUID(),method,phoneField}});
  }
  const saved=JSON.parse((await pg.query('SELECT payload FROM production.jobs WHERE id=$1',[id])).rows[0].payload);
  assert.deepEqual(saved.operations.contacts.map(c=>[c.method,c.number,c.byId]),[['Text',job.phone2,installer.id],['Call',job.phone,installer.id]]);
  assert.ok(saved.operations.contacts.every(c=>c.at&&!c.outcome));
  assert.match(saved.history[0].text,/Text initiated.*Outcome not yet confirmed/);
  assert.equal(saved.history[0].by,installer.name);
 } finally {
  await pg.query('DELETE FROM production.jobs WHERE id=$1',[id]);
 }
});

test('labor alerts appear once per submission for each reviewer', async()=>{
 const {unreadJobAlerts}=await vite.ssrLoadModule('/lib/job-alerts.ts');
 const jobId=crypto.randomUUID(), message='Example job (#123): installer labor ready for review.';
 const ids=[crypto.randomUUID(),crypto.randomUUID(),crypto.randomUUID(),crypto.randomUUID()];
 const created=new Date().toISOString();
 const insert=(id,recipient,body,at)=>pg.query('INSERT INTO production.notifications(id,recipient_id,job_id,message,created) VALUES($1,$2,$3,$4,$5)',[id,recipient,jobId,body,at]);
 const alerts=async(member)=>(await unreadJobAlerts(member,'2020-01-01')).filter(alert=>alert.job_id===jobId).map(alert=>alert.id);
 try {
  await insert(ids[0],admin.id,message,created);
  await insert(ids[1],fs.id,message,created);
  await insert(ids[2],fs.id,'Another job alert.',created);
  await insert(ids[3],admin.id,message,new Date(Date.now()+1000).toISOString());
  assert.deepEqual(new Set(await alerts(admin)),new Set([ids[0],ids[2],ids[3]]));
  assert.deepEqual(new Set(await alerts(fs)),new Set([ids[1],ids[2]]));
  await pg.query('UPDATE production.notifications SET read_at=$1 WHERE id=$2',[created,ids[0]]);
  assert.deepEqual(new Set(await alerts(admin)),new Set([ids[2],ids[3]]));
  assert.ok((await alerts(fs)).includes(ids[1]));
 } finally {
  await pg.query('DELETE FROM production.notifications WHERE job_id=$1',[jobId]);
 }
});

test('bonus planner lists month-end aging separately and simulates closures without mutating jobs', async()=>{
 const {bonusPlannerJobs,monthEnd,projectBonus}=await vite.ssrLoadModule('/lib/bonus-planner.ts');
 const today='2026-11-20', cutoff='2026-11-24';
 const jobs=[
  {id:'aged',stage:'Production',installed:'2026-11-10',amount:500},
  {id:'cutoff',stage:'Incomplete',incompleteSince:'2026-10-10',amount:700},
  {id:'month-end',stage:'Received',received:'2026-10-30',amount:900},
  {id:'excluded',stage:'PO',received:'2026-10-10',amount:800},
 ];
 const surveys=[{completed_on:'2026-11-19',ratings:[5,5,5,5]}];
 const config={period:cutoff,pool:1000,dollars:[500,1000,1500,2000],jobs:[1,2,3,4],quality:[4,3.9,3.8,3.7,3.6]};
 assert.equal(monthEnd(today),'2026-11-30');
 assert.deepEqual(bonusPlannerJobs(jobs,today,monthEnd(today)).map(({id,ageDate,aged})=>[id,ageDate,aged]),[
  ['aged','2026-11-18',true],['cutoff',cutoff,false],['month-end','2026-11-30',false],
 ]);
 const base=projectBonus(jobs,surveys,config,today,cutoff,new Set());
 const plan=projectBonus(jobs,surveys,config,today,cutoff,new Set(['aged']));
 assert.equal(base.amount,1200);
 assert.equal(plan.amount,700);
 assert.equal(plan.count,1);
 assert.ok(plan.estimate>base.estimate);
 assert.equal(plan.score,base.score);
 const monthPlan=projectBonus(jobs,surveys,config,today,monthEnd(today),new Set(['aged']));
 assert.equal(monthPlan.amount,1600);
 assert.equal(monthPlan.period.end,cutoff);
 assert.notEqual(monthPlan.estimate,null);
 assert.equal(jobs[0].stage,'Production');
});

test('installer paperwork dates preserve calendar dates and show timestamps in Tampa time',async()=>{
 const {formDate,formDateTime}=await vite.ssrLoadModule('/lib/display-date.ts');
 assert.equal(formDate('2026-12-09'),'12/09/2026');
 assert.equal(formDate('2026-12-09T01:15:00Z'),'12/08/2026');
 assert.equal(formDateTime('2026-12-09T01:15:00Z'),'12/08/2026 8:15 PM EST');
 assert.equal(formDateTime(null),'');
});

test('installer completion visits on closed and service jobs keep the stage and original install date',async()=>{
 const {installAppointments}=await vite.ssrLoadModule('/lib/install-calendar.ts');
 for(const stage of ['Closed','SVC']){
 const id=crypto.randomUUID(),date=addDays(today,4),original=stage==='Closed'?today:'';
 const payload={id,number:'COMPLETION-'+stage,customer:'Return visit',stage,install:original,scheduleCompletedOn:today,noPermitRequired:true,operations:{},history:[]};
 await pg.query('INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)',[id,JSON.stringify(payload),today]);
 await operation(pa,{action:'schedule',jobId:id,version:1,data:{workType:'Completion',dateAction:'add',date,period:'AM',stop:1,installerId:installer.id,additionalInstructions:'Adjust sash'}});
 const job=JSON.parse((await pg.query('SELECT payload FROM production.jobs WHERE id=$1',[id])).rows[0].payload);
 assert.equal(job.stage,stage);assert.equal(job.install,original);
 const [visit]=installAppointments(job,[date]);assert.equal(visit.workType,'Completion');assert.equal(visit.installerId,installer.id);assert.equal(visit.scheduleInstructions,'Adjust sash');
 }
});

test("ACH persists through job entry, edits, payments, certificates and approval", async () => {
  const { parseLeadsCustomerScan } = await vite.ssrLoadModule("/lib/customer-scan.ts");
  const { certificatePaymentMethod } = await vite.ssrLoadModule("/lib/payment-status.ts");
  const { certificateSnapshot, certificateEmailHtml } = await vite.ssrLoadModule("/lib/job-certificate.ts");
  const { jobCertificatePrintHtml } = await vite.ssrLoadModule("/lib/print-job-certificate.ts");
  const { laborPaymentSummary } = await vite.ssrLoadModule("/lib/labor-approval.ts");
  assert.equal(parseLeadsCustomerScan("MOP: ACH").values.paymentMethod, "ACH");
  await act(pa, "create", {
    number: "PAYMENT-TEST-1", customer: "Test Customer", address: "1 Main St",
    amount: 100, paymentMethod: "ACH",
  });
  assert.equal(j.paymentMethod, "ACH");
  await act(admin, "edit", { paymentMethod: "CHK" });
  assert.equal(j.paymentMethod, "CHK");
  await assert.rejects(() => act(fs, "edit", { paymentMethod: "ACH", amount: 0 }), /protected job amounts/i);
  await act(fs, "edit", { paymentMethod: "ACH" });
  assert.equal(j.paymentMethod, "ACH");
  assert.equal(j.amount, 100);
  assert.match(j.history[0].text, /Payment method changed from CHK to ACH/);
  await act(fs, "edit", { paymentMethod: "CC" });
  await act(pa, "edit", { paymentMethod: "ACH" });
  assert.equal(j.paymentMethod, "ACH");
  assert.equal(j.amount, 100);
  await assert.rejects(() => act(pa, "payment", { paymentAmount: 25, paymentType: "ACH" }), /Administrator/);
  await act(admin, "payment", { paymentAmount: 25, paymentType: "ACH" });
  assert.equal(j.amount, 75);
  assert.equal(j.paymentMethod, "ACH");
  for (const type of ["Complete", "Incomplete"]) {
    const record = certificateSnapshot(j, installer, {
      ...certificate(type), paymentMethod: certificatePaymentMethod(j), paymentAmount: 75,
    }, {}, new Date().toISOString());
    assert.equal(record.paymentMethod, "ACH");
    assert.match(jobCertificatePrintHtml(record), /\bACH\b/);
    assert.match(certificateEmailHtml(record), /Method: ACH\b/);
    const summary = laborPaymentSummary({ operations: { report: { certificate: record } } });
    assert.equal(summary.method, "ACH");
    assert.equal(summary.checkNumber, "");
  }
});

test("certificate payment overrides persist independently of job defaults on both results", async () => {
  const { laborPaymentSummary } = await vite.ssrLoadModule("/lib/labor-approval.ts");
  const { certificateInputSchema } = await vite.ssrLoadModule("/lib/job-certificate.ts");
  for (const status of ["Complete", "Incomplete"]) {
    const id = crypto.randomUUID();
    const job = { id, number: "METHOD-" + status, customer: "Test Customer", address: "1 Main St",
      stage: "Production", amount: 100, paymentMethod: "CHK", installerId: installer.id,
      supervisorId: fs.id, history: [], operations: {} };
    await pg.query("INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)",
      [id, JSON.stringify(job), new Date().toISOString()]);
    const method = status === "Complete" ? "ACH" : "Credit Card";
    const signed = { ...certificate(status), paymentAmount: 75, paymentMethod: method,
      cardLastFour: method === "Credit Card" ? "1234" : "" };
    assert.equal(certificateInputSchema.safeParse({ ...signed, paymentReference: "003" }).success, false);
    assert.equal(certificateInputSchema.safeParse({ ...signed, paymentMethod: "" }).success, false);
    assert.equal(certificateInputSchema.safeParse({ ...signed, paymentMethod: "invalid" }).success, false);
    const data = { id: crypto.randomUUID(), status, installed: today, notes: "", reason: "Damaged sash",
      certificate: signed, measurementSurvey: { stars: 5 } };
    const draft = await saveReportDraft(installer, { jobId: id, data, certificateOnly: true });
    assert.equal(draft.draft.certificate.paymentMethod, method);
    const attachments = [];
    for (const kind of requiredReportKinds(status)) {
      const key = "jobs/" + id + "/" + kind + "/" + crypto.randomUUID();
      const name = kind + ".jpg";
      await pg.query("INSERT INTO production.attachment_uploads(key,staging_key,job_id,kind,member_id,name,expires,status,sha256) VALUES($1,$1,$2,$3,$4,$5,0,'ready',$1)",
        [key,id,kind,installer.id,name]);
      attachments.push({ kind, key, name });
    }
    await operation(installer, { action: "report", jobId: id, version: draft.version, data: { ...data, attachments } });
    const saved = JSON.parse((await pg.query("SELECT payload FROM production.jobs WHERE id=$1", [id])).rows[0].payload);
    assert.equal(saved.paymentMethod, "CHK");
    assert.equal(saved.amount, 100);
    assert.equal(saved.operations.report.certificate.paymentMethod, method);
    assert.equal(saved.operations.report.certificate.cardLastFour, signed.cardLastFour);
    assert.equal(laborPaymentSummary(saved).method, method === "Credit Card" ? "CC" : "ACH");
    const mail = (await pg.query("SELECT body FROM production.operations_email WHERE id=$1",
      [saved.operations.report.certificateEmailId])).rows[0];
    assert.equal(JSON.parse(mail.body).certificate.paymentMethod, method);
  }
});

test("moving a calendar appointment keeps workdays, assignment and unrelated visits", async () => {
  const { installAppointments, movedInstallEnd } = await vite.ssrLoadModule("/lib/install-calendar.ts");
  assert.equal(movedInstallEnd("2027-01-07","2027-01-08","2027-01-08"),"2027-01-11");
  assert.equal(movedInstallEnd("2027-01-07","2027-01-08","2027-01-09"),null);
  assert.equal(movedInstallEnd("2027-01-07","2027-01-07","2027-01-09"),"2027-01-09");
  assert.equal(movedInstallEnd("2027-01-08","2027-01-18","2027-01-04"),"2027-01-12");
  const id = crypto.randomUUID();
  const extra = { workType:"Completion", install:"2027-01-20", installEnd:"2027-01-20",
    crew:installer.name, installerId:installer.id, stopNumber:3, scheduleInstructions:"Adjust sash", installPeriod:"PM" };
  const job = {id, number:"CAL-MOVE", customer:"Move test", stage:"Received", noPermitRequired:true,
    install:"2027-01-04", installEnd:"2027-01-05", installerId:installer.id, supervisorId:fs.id,
    crew:installer.name, installTime:"10:00", installPeriod:"AM", stopNumber:2, scheduleInstructions:"Use gate",
    operations:{additionalInstallations:[extra], routing:{
      "2027-01-04":{installation:{stop:4},other:{stop:5}},
      "2027-01-05":{installation:{stop:2}},
      "2027-01-20":{installation:{stop:6}},
    }},history:[]};
  await pg.query("INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)",[id,JSON.stringify(job),today]);
  const read = async () => JSON.parse((await pg.query("SELECT payload FROM production.jobs WHERE id=$1",[id])).rows[0].payload);
  const move = (who, from, date, version=1) => operation(who,{action:"moveSchedule",jobId:id,version,data:{from,date}});
  await assert.rejects(()=>move(installer,job.install,"2027-01-08"),/permission|access/i);
  await assert.rejects(()=>move({...fs,can_edit_jobs:0},job.install,"2027-01-08"),/permission/i);
  await assert.rejects(()=>move(pa,"2027-01-03","2027-01-08"),/no longer exists/);
  await assert.rejects(()=>move(pa,job.install,"2027-01-09"),/weekday/);
  await assert.rejects(()=>move(pa,job.install,"2027-01-19"),/overlap/);
  await assert.rejects(()=>move(pa,job.install,job.install),/different date/);
  await assert.rejects(()=>move(pa,job.install,"2027-02-31"));
  const off = "day-off:"+installer.id+":2027-01-11";
  await pg.query("INSERT INTO production.operations_config(id,payload,updated_by,updated) VALUES($1,$2,$3,$4)",
    [off,JSON.stringify({installerId:installer.id,date:"2027-01-11"}),admin.id,today]);
  await assert.rejects(()=>move(fs,job.install,"2027-01-08"),/NOT WORKING/);
  await pg.query("DELETE FROM production.operations_config WHERE id=$1",[off]);
  assert.equal((await read()).install,job.install);
  await move(fs,job.install,"2027-01-08");
  const moved = await read();
  assert.deepEqual(installAppointments(moved,["2027-01-04","2027-01-05","2027-01-08","2027-01-09","2027-01-10","2027-01-11"]).map(v=>v.date),
    ["2027-01-08","2027-01-11"]);
  for(const key of ["stage","installerId","supervisorId","crew","stopNumber","installTime","installPeriod","scheduleInstructions"]){
    assert.equal(moved[key],job[key]);
  }
  assert.equal(moved.operations.routing[job.install].installation,undefined);
  assert.equal(moved.operations.routing[job.install].other.stop,5);
  assert.equal(moved.operations.routing[extra.install].installation.stop,6);
  assert.deepEqual(moved.operations.additionalInstallations,[extra]);
  assert.match(moved.history[0].text,/01\/04\/2027.*01\/08\/2027.*01\/11\/2027/);
  await assert.rejects(()=>move(pa,extra.install,"2027-01-21"),/job changed/i);
  await move(pa,extra.install,"2027-01-21",2);
  const second = await read();
  assert.equal(second.install,moved.install);
  assert.deepEqual(second.operations.additionalInstallations,[{...extra,install:"2027-01-21",installEnd:"2027-01-21"}]);
});

test("calendar service moves keep request dates in sync and leave finished installations alone", async () => {
  const id=crypto.randomUUID(), serviceId=crypto.randomUUID(), from="2027-02-01", date="2027-02-02";
  const service={id:serviceId,date:from,period:"PM",installerId:installer.id,crew:installer.name,details:"Fix lock"};
  const job={id,number:"CAL-SVC",stage:"SVC",install:"2026-09-01",scheduleCompletedOn:"2026-09-01",
    noPermitRequired:true,history:[],operations:{services:[service,{...service,id:"second"}],
      requests:[{id:serviceId,serviceDate:from}],routing:{[from]:{[serviceId]:{stop:4},second:{stop:6}}}}};
  await pg.query("INSERT INTO production.jobs(id,payload,version,updated) VALUES($1,$2,1,$3)",[id,JSON.stringify(job),today]);
  const move=data=>operation(pa,{action:"moveSchedule",jobId:id,version:1,data});
  await assert.rejects(()=>move({from:job.install,date}),/completed/i);
  await assert.rejects(()=>move({from,date,serviceId:"missing"}),/no longer exists/);
  await move({from,date,serviceId});
  const saved=JSON.parse((await pg.query("SELECT payload FROM production.jobs WHERE id=$1",[id])).rows[0].payload);
  assert.equal(saved.stage,job.stage);
  assert.equal(saved.install,job.install);
  assert.deepEqual(saved.operations.services,[{...service,date},job.operations.services[1]]);
  assert.equal(saved.operations.requests[0].serviceDate,date);
  assert.deepEqual(saved.operations.routing[from],{second:{stop:6}});
});
