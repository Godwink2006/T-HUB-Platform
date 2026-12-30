import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const root = process.cwd();
const htmlPath = path.join(root, "html", "feedback.html");
const cssPath = path.join(root, "css", "feedback.css");
const jsPath = path.join(root, "js", "feedback.js");
const sqlPath = path.join(
  root,
  "supabase",
  "migrations",
  "20261230000000_platform_feedback_table.sql",
);
const settingsJsPath = path.join(root, "js", "settings.js");
const guideJsPath = path.join(root, "js", "user-guide.js");
const utilsJsPath = path.join(root, "js", "utils.js");

const html = fs.readFileSync(htmlPath, "utf8");
const css = fs.readFileSync(cssPath, "utf8");
const js = fs.readFileSync(jsPath, "utf8");
const sql = fs.readFileSync(sqlPath, "utf8");
const settingsJs = fs.readFileSync(settingsJsPath, "utf8");
const guideJs = fs.readFileSync(guideJsPath, "utf8");
const utilsJs = fs.readFileSync(utilsJsPath, "utf8");

function extractPureFeedbackHelpers() {
  const startIdx = js.indexOf("const FEEDBACK_PAGE_SIZE =");
  const endIdx = js.indexOf("function escapeFbHtml(");
  assert.notEqual(startIdx, -1, "Expected FEEDBACK_PAGE_SIZE in js/feedback.js");
  assert.notEqual(endIdx, -1, "Expected escapeFbHtml boundary in js/feedback.js");

  const slice = js.slice(startIdx, endIdx);
  const context = {
    Map,
    Set,
    Math,
    Array,
    Object,
    Number,
    String,
    Boolean,
  };
  vm.createContext(context);
  vm.runInContext(
    `${slice}\nthis.__helpers = {
      FEEDBACK_CATEGORY_LABELS,
      FEEDBACK_PRIORITY_LABELS,
      FEEDBACK_STATUS_LABELS,
      resolveFeedbackBackDestination,
      resolveFeedbackPageAreaParam,
      formatFeedbackRoleLabel,
      validateFeedbackDraft,
      buildFeedbackInsertPayload,
      summarizeFeedbackRows,
      filterFeedbackRows,
      sanitizeFeedbackCsvCell,
      buildFeedbackCsvContent,
      formatFeedbackErrorMessage
    };`,
    context,
  );
  return context.__helpers;
}

test("feedback SQL migration creates public.feedback open for signed-in inserts and restricted strictly to Super Admins for reads/updates/deletes", () => {
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.feedback/i);
  assert.match(sql, /ALTER TABLE public\.feedback ENABLE ROW LEVEL SECURITY;/i);
  assert.match(sql, /REVOKE ALL ON public\.feedback FROM PUBLIC, anon, authenticated;/i);
  assert.match(sql, /GRANT SELECT, INSERT, UPDATE, DELETE ON public\.feedback TO authenticated;/i);

  // FK & triage indexes exist
  for (const idx of [
    "feedback_created_at_idx",
    "feedback_status_created_idx",
    "feedback_category_created_idx",
    "feedback_user_id_idx",
    "feedback_school_id_idx",
    "feedback_reviewed_by_idx",
  ]) {
    assert.equal(sql.includes(idx), true, `Missing index ${idx}`);
  }

  // Always open for signed-in users: must NEVER gate INSERT behind active school or subscription checks
  assert.doesNotMatch(sql, /is_school_active/i);
  assert.doesNotMatch(sql, /check_school_access/i);
  assert.doesNotMatch(sql, /tenant_active_guard/i);
  assert.match(sql, /CREATE POLICY "feedback_insert_authenticated"[\s\S]*TO authenticated[\s\S]*user_id = \(SELECT auth\.uid\(\)\)[\s\S]*status = 'new'[\s\S]*admin_notes IS NULL[\s\S]*reviewed_by IS NULL/i);

  // Only Super Admin can SELECT, UPDATE, DELETE
  assert.match(sql, /CREATE POLICY "feedback_select_super_admin"[\s\S]*FOR SELECT[\s\S]*TO authenticated[\s\S]*USING \(\(SELECT public\.is_super_admin\(\)\)\)/i);
  assert.match(sql, /CREATE POLICY "feedback_update_super_admin"[\s\S]*FOR UPDATE[\s\S]*TO authenticated[\s\S]*USING \(\(SELECT public\.is_super_admin\(\)\)\)[\s\S]*WITH CHECK \(\(SELECT public\.is_super_admin\(\)\)\)/i);
  assert.match(sql, /CREATE POLICY "feedback_delete_super_admin"[\s\S]*FOR DELETE[\s\S]*TO authenticated[\s\S]*USING \(\(SELECT public\.is_super_admin\(\)\)\)/i);

  // Safe SECURITY INVOKER trigger with empty search_path and revoked direct execute
  assert.match(sql, /SECURITY INVOKER[\s\S]*SET search_path = ''/i);
  assert.match(sql, /REVOKE ALL ON FUNCTION private\.touch_feedback_updated_at\(\) FROM PUBLIC, anon, authenticated;/i);
});

test("html/feedback.html exposes modern composer, hidden Super Admin inbox, required IDs, and CSP safety", () => {
  assert.match(html, /<body\s+class="feedback-page"/i);
  assert.ok(html.includes("https://fonts.googleapis.com"), "Uses valid Google Fonts URL");
  assert.ok(html.includes("@supabase/supabase-js@2.117.1"), "Pins exact Supabase JS version");

  for (const asset of [
    "/css/utils.css",
    "/css/app-visuals.css",
    "/css/feedback.css",
    "/js/supabase.js",
    "/js/utils.js",
    "/js/feedback.js",
    "/js/app-icons.js",
  ]) {
    assert.equal(html.includes(asset), true, `Missing asset reference: ${asset}`);
  }

  for (const id of [
    "fbAccessChip",
    "fbRoleChip",
    "fbModeTabs",
    "fbTabSubmit",
    "fbTabInbox",
    "fbInboxBadge",
    "refreshFeedbackBtn",
    "feedbackBackBtn",
    "fbStandardOverview",
    "fbContextKpiValue",
    "fbContextKpiSub",
    "fbAdminKpis",
    "fbKpiTotal",
    "fbKpiNew",
    "fbKpiActive",
    "fbKpiResolved",
    "fbSubmitSection",
    "feedbackFormAlert",
    "feedbackForm",
    "fbCategoryPills",
    "fbPageArea",
    "fbPriorityPills",
    "fbRatingPills",
    "fbSubject",
    "fbSubjectCount",
    "fbMessage",
    "fbMessageCount",
    "fbResetBtn",
    "fbSubmitBtn",
    "fbCtxName",
    "fbCtxEmail",
    "fbCtxRole",
    "fbCtxSchool",
    "fbSessionHistoryCard",
    "fbSessionHistoryList",
    "fbInboxSection",
    "fbStatusChips",
    "fbAdminSearch",
    "fbFilterCategory",
    "fbFilterPriority",
    "fbClearFiltersBtn",
    "fbExportCsvBtn",
    "feedbackTableBody",
    "fbPrevPageBtn",
    "fbNextPageBtn",
    "feedbackDetailModal",
    "fbTriageForm",
    "fbModalStatusSelect",
    "fbModalAdminNotes",
    "fbModalDeleteBtn",
    "fbModalSaveBtn",
    "feedbackDeleteDialog",
    "fbDeleteCancelBtn",
    "fbDeleteConfirmBtn",
    "toastContainer",
  ]) {
    assert.equal(html.includes(`id="${id}"`), true, `Missing DOM id="${id}"`);
  }

  // Super Admin controls/sections start hidden in initial markup
  assert.match(html, /id="fbModeTabs"[^>]*\bhidden\b/);
  assert.match(html, /id="fbAdminKpis"[^>]*\bhidden\b/);
  assert.match(html, /id="fbInboxSection"[^>]*\bhidden\b/);
  assert.match(html, /id="feedbackDetailModal"[^>]*\bhidden\b/);

  // Icon-only refresh button
  assert.match(
    html,
    /<button[^>]*id="refreshFeedbackBtn"[^>]*class="[^"]*\bpage-refresh-button\b[^"]*"[^>]*>[\s\S]*?<i\s+class="fa-solid fa-rotate"\s+aria-hidden="true"><\/i>[\s\S]*?<\/button>/,
  );

  // Zero inline scripts / on* handlers / javascript: links
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i);
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i);
  assert.doesNotMatch(html, /href\s*=\s*["']\s*javascript:/i);
});

test("css/feedback.css and js/feedback.js enforce workspace styling, security hygiene, and Settings/Guide/Utils wiring", () => {
  for (const selector of [
    "body.feedback-page",
    ".fb-topbar",
    ".fb-kpis",
    ".fb-workspace-grid",
    ".fb-pill-grid",
    ".fb-inbox-section",
    ".fb-table",
    ".fb-modal",
    ".fb-confirm-dialog",
  ]) {
    assert.equal(css.includes(selector), true, `Missing CSS selector ${selector}`);
  }

  assert.equal(js.includes(".catch("), false, "Avoid raw .catch( chaining");
  assert.equal(js.includes("window.confirm"), false, "Use #feedbackDeleteDialog instead of window.confirm");
  assert.doesNotMatch(js, /\son[a-z]+\s*=/i, "Avoid inline event handler attributes");
  assert.equal(js.includes("window.getAuthContext"), true);
  assert.equal(js.includes('from("feedback")'), true);
  assert.equal(js.includes('from("cp_admins")'), true);
  assert.equal(js.includes('rpc("is_super_admin")'), true);

  // Insert call must NEVER chain .select() so non-super-admins never trigger SELECT RLS
  const insertMatch = js.match(/\.from\("feedback"\)\s*\.insert\(\[payload\]\)[^;]{0,60};/);
  assert.ok(insertMatch, "Expected insert([payload]) statement");
  assert.equal(insertMatch[0].includes(".select("), false, "insert([payload]) must omit .select()");

  // Settings & User Guide link feedback.html without restricting staff roles in utils.js
  assert.match(settingsJs, /id="nav-feedback"[\s\S]*data-nav="feedback\.html\?from=settings"/);
  assert.match(guideJs, /id:\s*"feedback"[\s\S]*href:\s*"feedback\.html\?from=guide"/);

  for (const listName of [
    "ADMIN_ONLY_PAGES",
    "ADMIN_ACCOUNTANT_PAGES",
    "ADMIN_TEACHER_PAGES",
    "TEACHER_ONLY_PAGES",
    "ADMIN_RECEPTIONIST_PAGES",
  ]) {
    const block = utilsJs.match(new RegExp(`const ${listName} = \\[([\\s\\S]*?)\\];`));
    assert.ok(block, `${listName} exists`);
    assert.doesNotMatch(block[1], /"feedback\.html"/, `feedback.html must stay open (not in ${listName})`);
  }
});

test("js/feedback.js pure helper functions validate, build insert payloads, summarize, filter, and sanitize CSV", () => {
  const {
    resolveFeedbackBackDestination,
    resolveFeedbackPageAreaParam,
    formatFeedbackRoleLabel,
    validateFeedbackDraft,
    buildFeedbackInsertPayload,
    summarizeFeedbackRows,
    filterFeedbackRows,
    sanitizeFeedbackCsvCell,
    buildFeedbackCsvContent,
    formatFeedbackErrorMessage,
  } = extractPureFeedbackHelpers();

  assert.deepEqual(JSON.parse(JSON.stringify(resolveFeedbackBackDestination("guide"))), {
    href: "user-guide.html",
    label: "Back",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(resolveFeedbackBackDestination("settings"))), {
    href: "settings.html",
    label: "Back",
  });

  assert.equal(
    resolveFeedbackPageAreaParam("front-desk", ["Dashboard", "Front Desk"]),
    "Front Desk",
  );
  assert.equal(formatFeedbackRoleLabel("admin", false), "Administrator");
  assert.equal(formatFeedbackRoleLabel("admin", true), "Super Admin");

  // Draft validation
  assert.equal(validateFeedbackDraft({ category: "invalid", subject: "abc", message: "hello world" }).valid, false);
  assert.equal(validateFeedbackDraft({ category: "bug", subject: "hi", message: "hello world" }).valid, false);
  assert.equal(validateFeedbackDraft({ category: "bug", subject: "Broken button", message: "hi" }).valid, false);
  assert.equal(validateFeedbackDraft({ category: "bug", subject: "Broken button", message: "Valid details", rating: 7 }).valid, false);

  const validDraft = validateFeedbackDraft({
    category: "bug",
    priority: "urgent",
    rating: 2,
    pageArea: "Grades",
    subject: "Grade entry button unresponsive",
    message: "Clicking Save Draft on Grade 12 Math stays disabled.",
  });
  assert.equal(validDraft.valid, true);
  assert.equal(validDraft.payload.rating, 2);

  // Build payload even when schoolId is null (open for everyone!)
  const { error, payload } = buildFeedbackInsertPayload(
    {
      category: "feature",
      priority: "high",
      rating: 5,
      pageArea: "Front Desk",
      subject: "Add SMS alert",
      message: "Would love SMS alerts for visitor check-ins.",
    },
    {
      userId: "user-123",
      schoolId: null,
      schoolName: "Ignored When No School",
      submitterName: "Mary Principal",
      submitterEmail: "mary@example.com",
      submitterRole: "admin",
      pageUrl: "https://staff.thub.com/html/feedback.html",
    },
  );
  assert.equal(error, null);
  assert.equal(payload.user_id, "user-123");
  assert.equal(payload.school_id, null);
  assert.equal(payload.school_name_snapshot, null);
  assert.equal(payload.status, "new");

  const rows = [
    {
      id: "f1",
      created_at: "2026-12-30T10:00:00Z",
      submitter_name: "Alice",
      submitter_email: "alice@school.org",
      submitter_role: "admin",
      school_name_snapshot: "Greenfield High",
      category: "bug",
      priority: "urgent",
      rating: 2,
      page_area: "Attendance",
      subject: "Attendance filter reset",
      message: "Semester filter resets when changing year.",
      status: "new",
    },
    {
      id: "f2",
      created_at: "2026-12-30T11:00:00Z",
      submitter_name: "Bob",
      submitter_email: "bob@school.org",
      submitter_role: "teacher",
      school_name_snapshot: "Sunrise Academy",
      category: "feature",
      priority: "normal",
      rating: 5,
      page_area: "Grades",
      subject: "Bulk comments",
      message: "Allow preset remarks on report cards.",
      status: "in_review",
    },
    {
      id: "f3",
      created_at: "2026-12-29T08:00:00Z",
      submitter_name: "Clara",
      submitter_email: "clara@school.org",
      submitter_role: "receptionist",
      school_name_snapshot: "Greenfield High",
      category: "general",
      priority: "low",
      rating: 4,
      page_area: "Front Desk",
      subject: "Great dark cancel button",
      message: "Looks clean on mobile.",
      status: "resolved",
    },
  ];

  const stats = summarizeFeedbackRows(rows);
  assert.equal(stats.total, 3);
  assert.equal(stats.newCount, 1);
  assert.equal(stats.inReviewCount, 1);
  assert.equal(stats.activeCount, 1);
  assert.equal(stats.resolvedCount, 1);
  assert.equal(stats.urgentCount, 1);

  assert.deepEqual(
    filterFeedbackRows(rows, { status: "new", priority: "urgent" }).map((r) => r.id),
    ["f1"],
  );
  assert.deepEqual(
    filterFeedbackRows(rows, { query: "sunrise" }).map((r) => r.id),
    ["f2"],
  );
  assert.deepEqual(
    filterFeedbackRows(rows, { category: "general", status: "resolved" }).map((r) => r.id),
    ["f3"],
  );

  // CSV formula-injection neutralization
  assert.equal(sanitizeFeedbackCsvCell("=cmd|'/C calc'!A0"), '"\'=cmd|\'/C calc\'!A0"');
  assert.equal(sanitizeFeedbackCsvCell("+1234"), '"\'+1234"');
  const csvOut = buildFeedbackCsvContent([rows[0]]);
  assert.equal(csvOut.includes("Greenfield High"), true);
  assert.equal(csvOut.includes("Attendance filter reset"), true);

  assert.match(formatFeedbackErrorMessage({ code: "42501" }, "load"), /Super Admins/i);
  assert.match(formatFeedbackErrorMessage({ code: "42P01" }, "submit"), /migration/i);
});
