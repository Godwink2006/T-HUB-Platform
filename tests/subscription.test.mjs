import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("subscription page exposes modern layout, KPIs, progress meter, history filter, and safe patterns", async () => {
  const html = await readFile(path.join(projectRoot, "html", "subscription.html"), "utf8");
  const css = await readFile(path.join(projectRoot, "css", "subscription.css"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "subscription.js"), "utf8");

  assert.match(html, /<body\s+class="subscription-page"/);
  assert.ok(html.includes("https://fonts.googleapis.com"), "Uses valid Google Fonts preconnect URL");
  assert.doesNotMatch(html, /fa-shield-check/, "Avoids Pro-only Font Awesome class");

  for (const id of [
    "subAdminOnlyChip",
    "subHistoryCountChip",
    "refreshSubscriptionBtn",
    "subscriptionNotice",
    "subscriptionLoader",
    "subscriptionContent",
    "subKpiUnlocked",
    "subKpiUnlockedSub",
    "subKpiTrialCard",
    "subKpiTrial",
    "subKpiTrialSub",
    "subKpiRecords",
    "subKpiRecordsSub",
    "subKpiComplianceCard",
    "subKpiCompliance",
    "subKpiComplianceSub",
    "subPlanHeading",
    "subPlanSummary",
    "subStatusBadge",
    "subWindowProgressLabel",
    "subWindowProgressPct",
    "subWindowProgressFill",
    "subEffectiveTier",
    "subPeriodEnd",
    "subDaysRemaining",
    "subSchoolName",
    "subSchoolCode",
    "subCopyCodeBtn",
    "subSchoolStatus",
    "subTrialEndsAt",
    "subSupportEmail",
    "subPortalAccessPills",
    "subTiersGrid",
    "subHistoryStatusFilter",
    "subHistoryTableBody",
    "subHistoryFooter",
    "subHistoryFooterText",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in html/subscription.html`);
  }

  assert.ok(html.includes('href="legal.html?from=subscription"'));
  assert.ok(html.includes('href="user-guide.html?page=subscription-plans"'));
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "No inline event handlers in html/subscription.html");
  assert.doesNotMatch(html, /<script(?![^>]*src=)[^>]*>/i, "No inline scripts in html/subscription.html");

  assert.match(css, /body\.subscription-page/);
  assert.match(css, /\.sub-kpis/);
  assert.match(css, /\.sub-progress-fill/);
  assert.match(css, /\.sub-portal-pill/);
  assert.match(css, /\.sub-skeleton-wrap\[hidden\]/);
  assert.match(css, /@media print/);

  assert.doesNotMatch(source, /\.catch\(/);
  assert.doesNotMatch(
    source,
    /\bon(?:blur|change|click|dblclick|error|focus|input|keydown|keypress|keyup|load|mousedown|mouseup|reset|select|submit)\s*=\s*["']/i,
  );
  assert.match(source, /role !== "admin"/);
  assert.match(source, /check_school_access/);
});

test("subscription summary, progress meter, and history filter helpers compute metrics cleanly", async () => {
  const source = await readFile(path.join(projectRoot, "js", "subscription.js"), "utf8");
  const start = source.indexOf("function formatDateDisplay(");
  const end = source.indexOf("let cachedHistoryRows =");
  assert.ok(start !== -1 && end > start, "Pure subscription helper block exists");

  const ctx = vm.createContext({});
  vm.runInContext(
    `${source.slice(start, end)}
globalThis.api = {
  sortSubscriptionHistoryNewestFirst,
  formatSubscriptionEventSummary,
  filterSubscriptionHistory,
  computeWindowProgress,
  summarizeSubscriptionState,
  formatDaysRemaining,
  daysBetweenNowAnd,
  formatDateDisplay,
  resolveSubscriptionWindow,
};`,
    ctx,
  );

  const {
    sortSubscriptionHistoryNewestFirst,
    formatSubscriptionEventSummary,
    filterSubscriptionHistory,
    computeWindowProgress,
    summarizeSubscriptionState,
    formatDaysRemaining,
    daysBetweenNowAnd,
    formatDateDisplay,
    resolveSubscriptionWindow,
  } = ctx.api;

  const history = [
    { id: "1", plan: "premium", status: "active" },
    { id: "2", plan: "standard", status: "expired" },
    { id: "3", plan: "trial", status: "inactive" },
  ];

  assert.equal(filterSubscriptionHistory(history, "").length, 3);
  assert.equal(filterSubscriptionHistory(history, "active").length, 1);
  assert.equal(filterSubscriptionHistory(history, "inactive").length, 2);

  const healthyProgress = computeWindowProgress(
    "2026-01-01T00:00:00.000Z",
    "2026-01-31T00:00:00.000Z",
    new Date("2026-01-16T00:00:00.000Z").getTime(),
  );
  assert.equal(healthyProgress.percent, 50);
  assert.equal(healthyProgress.tone, "");

  const warnProgress = computeWindowProgress(
    "2026-01-01T00:00:00.000Z",
    "2026-01-31T00:00:00.000Z",
    new Date("2026-01-27T00:00:00.000Z").getTime(),
  );
  assert.equal(warnProgress.tone, "is-warning");

  const summary = summarizeSubscriptionState({
    school: { status: "Active" },
    accessFlags: { basic: true, standard: true, premium: false },
    subscriptions: history,
    trialDays: 30,
    isInTrialWindow: true,
    trialDaysRemaining: 12,
  });

  assert.equal(summary.unlockedTierCount, 2);
  assert.equal(summary.totalRecordsCount, 3);
  assert.equal(summary.activeRecordsCount, 1);
  assert.equal(summary.pastRecordsCount, 2);
  assert.equal(summary.trialSummary, "Trial Active");
  assert.match(summary.trialSub, /12 days left/);
  assert.equal(summary.complianceLabel, "Verified Active");
  assert.equal(summary.isSchoolActive, true);

  const inactiveSummary = summarizeSubscriptionState({
    school: { status: "Suspended" },
    accessFlags: { basic: false, standard: false, premium: false },
    subscriptions: [],
    isInTrialWindow: false,
  });
  assert.equal(inactiveSummary.unlockedTierCount, 0);
  assert.equal(inactiveSummary.isSchoolActive, false);
  assert.equal(inactiveSummary.complianceLabel, "Suspended");
  assert.equal(formatDaysRemaining(1), "1 day left");

  const nowMs = new Date("2027-01-01T16:00:00.000Z").getTime();
  assert.equal(daysBetweenNowAnd("2027-01-08", nowMs), 7);
  assert.equal(daysBetweenNowAnd("2027-01-01", nowMs), 0);
  assert.equal(formatDateDisplay("2027-01-08"), "Jan 8, 2027");

  const explicitTrialWindow = resolveSubscriptionWindow({
    school: { created_at: "2027-01-01T10:00:00.000Z" },
    subscriptions: [
      {
        id: "sub-trial",
        plan: "trial",
        status: "active",
        start_date: "2026-12-09",
        end_date: "2027-01-08",
      },
    ],
    trialDays: 30,
    renewalWarningDays: 7,
    nowMs,
  });
  assert.equal(explicitTrialWindow.relevantDaysLeft, 7);
  assert.equal(explicitTrialWindow.trialDaysRemaining, 7);
  assert.equal(explicitTrialWindow.badgeLabel, "Expiring Soon");
  assert.equal(explicitTrialWindow.isInTrialWindow, true);
  assert.equal(
    computeWindowProgress(explicitTrialWindow.relevantStartDate, explicitTrialWindow.relevantEndDate, nowMs).percent,
    76,
  );

  const explicitBasicDuringTrial = resolveSubscriptionWindow({
    school: { created_at: "2027-01-01T10:00:00.000Z" },
    subscriptions: [
      {
        id: "sub-basic",
        plan: "basic",
        status: "active",
        start_date: "2027-01-01",
        end_date: "2027-02-01",
      },
    ],
    trialDays: 30,
    renewalWarningDays: 7,
    nowMs,
  });
  assert.equal(explicitBasicDuringTrial.isInTrialWindow, false);
  assert.equal(explicitBasicDuringTrial.autoTrialBonusActive, false);
  assert.equal(explicitBasicDuringTrial.badgeLabel, "Active");

  assert.equal(
    formatSubscriptionEventSummary({ event_type: "plan_changed", previous_plan: "basic" }),
    "Changed from Basic Plan",
  );
  assert.equal(formatSubscriptionEventSummary({ event_type: "renewed" }), "Period renewed / extended");
  assert.equal(formatSubscriptionEventSummary({ event_type: "created" }), "Initial subscription record");

  const streamRows = [
    { id: "h1", plan: "trial", status: "active", event_type: "created", recorded_at: "2026-12-01T10:00:00Z" },
    { id: "h2", plan: "basic", status: "active", event_type: "plan_changed", recorded_at: "2027-01-02T10:00:00Z" },
    { id: "h3", plan: "standard", status: "active", event_type: "plan_changed", recorded_at: "2027-01-02T12:00:00Z" },
  ];
  const sortedStream = sortSubscriptionHistoryNewestFirst(streamRows);
  assert.deepEqual(
    Array.from(sortedStream, (row) => row.id),
    ["h3", "h2", "h1"],
  );
  assert.equal(filterSubscriptionHistory(streamRows, "active").length, 1);
  assert.equal(filterSubscriptionHistory(streamRows, "active")[0].id, "h3");
  assert.equal(filterSubscriptionHistory(streamRows, "inactive").length, 2);

  const historyKpi = summarizeSubscriptionState({
    school: { status: "Active" },
    accessFlags: { basic: true, standard: true, premium: false },
    subscriptions: [{ id: "sub-1", plan: "standard", status: "active" }],
    subscriptionHistory: streamRows,
    isInTrialWindow: false,
  });
  assert.equal(historyKpi.totalRecordsCount, 3);
  assert.equal(historyKpi.activeRecordsCount, 1);
  assert.equal(historyKpi.pastRecordsCount, 2);
});

test("subscription tier and parent standard RLS migration enforces explicit plans first and guards parent tables", async () => {
  const migrationSql = await readFile(
    path.join(
      projectRoot,
      "supabase",
      "migrations",
      "20270102000900_enforce_subscription_tiers_and_parent_standard_access.sql",
    ),
    "utf8",
  );

  assert.match(migrationSql, /CREATE OR REPLACE FUNCTION public\.check_school_access\(/);
  assert.match(migrationSql, /default_trial_days/);
  assert.match(migrationSql, /grace_period_days/);
  assert.match(migrationSql, /IF active_plan IN \('basic', 'standard', 'premium'\) THEN/);
  assert.match(migrationSql, /IF active_plan = 'trial' THEN/);
  assert.match(migrationSql, /NOT has_any_subscription/);
  assert.match(migrationSql, /CREATE OR REPLACE FUNCTION private\.parent_portal_can_view_context\(/);
  assert.match(migrationSql, /CREATE OR REPLACE FUNCTION private\.student_timetable_teacher_names\(/);
  assert.match(migrationSql, /CREATE POLICY parent_portal_standard_profiles[\s\S]*?AS RESTRICTIVE/);
  assert.match(migrationSql, /CREATE POLICY parent_portal_standard_schools[\s\S]*?AS RESTRICTIVE/);
  assert.match(migrationSql, /'parent_student_links'/);
  assert.match(migrationSql, /'student_enrollments'/);
  assert.match(migrationSql, /'student_fees'/);
  assert.match(migrationSql, /'payment_transactions'/);
  assert.match(migrationSql, /'payment_allocations'/);
  assert.match(migrationSql, /'timetables'/);
  assert.match(migrationSql, /'timetable_lessons'/);
  assert.match(migrationSql, /'announcements'/);
  assert.match(migrationSql, /'classes'/);
  assert.match(migrationSql, /ON public\.schools/);
  assert.match(migrationSql, /'parent_portal_standard_' \|\| v_table_name/);
});

test("subscription history tracking migration adds append-only table, trigger, RLS, and backfill", async () => {
  const migrationSql = await readFile(
    path.join(
      projectRoot,
      "supabase",
      "migrations",
      "20270102001000_subscription_history_tracking.sql",
    ),
    "utf8",
  );

  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS public\.subscription_history/);
  assert.match(migrationSql, /CREATE OR REPLACE FUNCTION private\.record_subscription_history\(\)/);
  assert.match(migrationSql, /SET row_security = off/);
  assert.match(migrationSql, /CREATE TRIGGER trg_record_subscription_history[\s\S]*?AFTER INSERT OR UPDATE ON public\.subscriptions/);
  assert.match(migrationSql, /GRANT SELECT ON TABLE public\.subscription_history TO authenticated/);
  assert.match(migrationSql, /REVOKE ALL ON TABLE public\.subscription_history FROM PUBLIC, anon, authenticated/);
  assert.match(migrationSql, /School admins can read own school subscription history/);
  assert.match(migrationSql, /INSERT INTO public\.subscription_history/);
});
