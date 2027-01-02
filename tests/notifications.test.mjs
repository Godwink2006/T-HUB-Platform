import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("notifications page subscribes to Supabase Realtime and refreshes safely on changes", async () => {
  const source = await readFile(path.join(projectRoot, "js", "notifications.js"), "utf8");

  const docListeners = new Map();
  const winListeners = new Map();
  const changeHandlers = [];
  let statusHandler = null;
  const removedChannels = [];
  let fetchCount = 0;

  let currentRows = [
    {
      id: "notif-1",
      user_id: "user-123",
      title: "Welcome",
      message: "Initial notification",
      created_at: "2026-12-13T10:00:00Z",
      is_read: false,
    },
  ];

  const listEl = { innerHTML: "" };
  const markAllReadBtn = {
    disabled: false,
    style: {},
    addEventListener() {},
  };
  const tabs = [
    {
      dataset: { filter: "all" },
      classList: { toggle() {}, add() {}, remove() {} },
      addEventListener() {},
    },
    {
      dataset: { filter: "unread" },
      classList: { toggle() {}, add() {}, remove() {} },
      addEventListener() {},
    },
    {
      dataset: { filter: "read" },
      classList: { toggle() {}, add() {}, remove() {} },
      addEventListener() {},
    },
  ];

  const channelObj = {
    topic: "realtime:notifications-page:user-123",
    on(kind, spec, cb) {
      assert.equal(kind, "postgres_changes");
      changeHandlers.push({ spec, cb });
      return this;
    },
    subscribe(cb) {
      statusHandler = cb;
      return this;
    },
  };

  const consoleErrors = [];
  const context = vm.createContext({
    setTimeout,
    clearTimeout,
    Intl,
    console: {
      log() {},
      warn() {},
      error(...args) {
        consoleErrors.push(args.map(String).join(" "));
      },
    },
    escapeHTML(val) {
      return String(val ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    },
    document: {
      addEventListener(type, cb) {
        docListeners.set(type, cb);
      },
      getElementById(id) {
        if (id === "fullNotificationList") return listEl;
        if (id === "markAllReadBtn") return markAllReadBtn;
        return {
          disabled: false,
          textContent: "",
          innerHTML: "",
          style: {},
          classList: { toggle() {}, add() {}, remove() {} },
          addEventListener() {},
        };
      },
      querySelectorAll(selector) {
        if (selector === ".notif-tab") return tabs;
        return [];
      },
      createElement() {
        return {
          className: "",
          textContent: "",
          innerHTML: "",
          dataset: {},
          classList: { toggle() {}, add() {}, remove() {} },
          appendChild() {},
          addEventListener() {},
          querySelector() { return null; },
          querySelectorAll() { return []; },
        };
      },
    },
    window: {
      escapeHTML(val) {
        return String(val ?? "")
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;");
      },
      addEventListener(type, cb) {
        winListeners.set(type, cb);
      },
      supabaseClient: {
        auth: {
          async getSession() {
            return { data: { session: { user: { id: "user-123" } } } };
          },
        },
        getChannels() {
          return [];
        },
        removeChannel(ch) {
          removedChannels.push(ch);
          return Promise.resolve("ok");
        },
        channel(name) {
          assert.equal(name, "notifications-page:user-123");
          return channelObj;
        },
        from(table) {
          assert.equal(table, "notifications");
          const chain = {
            select() {
              return this;
            },
            eq(col, val) {
              assert.equal(col, "user_id");
              assert.equal(val, "user-123");
              return this;
            },
            order() {
              fetchCount += 1;
              return Promise.resolve({ data: currentRows, error: null });
            },
          };
          return chain;
        },
      },
      location: { href: "" },
    },
  });

  vm.runInContext(source, context);
  const readyHandler = docListeners.get("DOMContentLoaded");
  assert.ok(readyHandler, "DOMContentLoaded handler should be registered");
  await readyHandler();
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.deepEqual(consoleErrors, []);
  assert.equal(fetchCount, 1);
  assert.match(listEl.innerHTML, /Initial notification/);

  assert.deepEqual(
    changeHandlers.map((h) => ({ event: h.spec.event, table: h.spec.table, filter: h.spec.filter })),
    [
      { event: "INSERT", table: "notifications", filter: "user_id=eq.user-123" },
      { event: "UPDATE", table: "notifications", filter: "user_id=eq.user-123" },
      { event: "DELETE", table: "notifications", filter: undefined },
    ],
  );

  currentRows = [
    {
      id: "notif-2",
      user_id: "user-123",
      title: "Book Borrowed",
      message: 'The book "<Clean Code>" has been checked out to you.',
      created_at: "2026-12-13T10:05:00Z",
      is_read: false,
    },
    ...currentRows,
  ];
  changeHandlers[0].cb({ new: currentRows[0] });
  await new Promise((resolve) => setTimeout(resolve, 180));

  assert.equal(fetchCount, 2);
  assert.match(listEl.innerHTML, /Book Borrowed/);
  assert.match(listEl.innerHTML, /&lt;Clean Code&gt;/);

  currentRows = [currentRows[1]];
  changeHandlers[2].cb({ old: { id: "notif-2" } });
  await new Promise((resolve) => setTimeout(resolve, 180));
  assert.equal(fetchCount, 3);
  assert.doesNotMatch(listEl.innerHTML, /Book Borrowed/);

  assert.ok(typeof statusHandler === "function");
  const pagehideHandler = winListeners.get("pagehide");
  assert.ok(pagehideHandler, "pagehide cleanup should be registered");
  pagehideHandler();
  assert.equal(removedChannels.length, 1);
});

test("push notification edge function supports library notifications without sign-in/view prompts for parents", async () => {
  const pushFn = await readFile(
    path.join(projectRoot, "supabase", "functions", "send-push-notification", "index.ts"),
    "utf8",
  );
  const settings = await readFile(path.join(projectRoot, "js", "settings.js"), "utf8");

  assert.match(pushFn, /library:\s*\{\s*category:\s*"library",\s*parentTitle:\s*"Library Update"\s*\}/);
  assert.match(pushFn, /book:\s*\{\s*category:\s*"library",\s*parentTitle:\s*"Library Update"\s*\}/);
  assert.match(pushFn, /url:\s*"\/html\/notifications\.html"/);
  assert.match(settings, /Grades, attendance, library, and other updates/);

  const helperTs = pushFn.match(
    /function buildParentLibraryBody\([\s\S]*?\n\}/,
  )?.[0];
  assert.ok(helperTs, "buildParentLibraryBody helper exists");
  const helperJs = helperTs.replace(
    "function buildParentLibraryBody(studentName: string, message?: string): string {",
    "function buildParentLibraryBody(studentName, message) {",
  );

  const context = vm.createContext({});
  vm.runInContext(
    `${helperJs}\nglobalThis.buildParentLibraryBody = buildParentLibraryBody;`,
    context,
  );

  const borrowed = context.buildParentLibraryBody(
    "Alice",
    'The book "Clean Code" has been checked out to you. Due date: 2026-12-24.',
  );
  assert.equal(
    borrowed,
    'The book "Clean Code" was checked out to Alice. Due date: 2026-12-24.',
  );
  assert.doesNotMatch(borrowed, /sign in|view it|to you/i);

  const returned = context.buildParentLibraryBody(
    "Alice",
    'The book "Clean Code" has been marked as returned on 2026-12-13.',
  );
  assert.equal(
    returned,
    'The book "Clean Code" borrowed by Alice was marked as returned on 2026-12-13.',
  );
  assert.doesNotMatch(returned, /sign in|view it/i);

  const emptyFallback = context.buildParentLibraryBody("Alice", "");
  assert.equal(emptyFallback, "There is a new library update for Alice.");
  assert.doesNotMatch(emptyFallback, /sign in|view it/i);

  const customMessage = context.buildParentLibraryBody(
    "Alice",
    'Overdue reminder for "Clean Code". Sign in to T-HUB to view it.',
  );
  assert.equal(customMessage, 'Alice: Overdue reminder for "Clean Code".');
  assert.doesNotMatch(customMessage, /sign in|view it/i);
});

test("parent_student_links trigger notifies parents on link and unlink with cross-school access", async () => {
  const migrationSql = await readFile(
    path.join(
      projectRoot,
      "supabase",
      "migrations",
      "20261221032343_notify_parent_student_link_changes.sql",
    ),
    "utf8",
  );

  assert.match(migrationSql, /CREATE SCHEMA IF NOT EXISTS private;/);
  assert.match(
    migrationSql,
    /CREATE OR REPLACE FUNCTION private\.notify_parent_student_link_change\(\)[\s\S]*?SECURITY DEFINER[\s\S]*?SET search_path = ''/,
  );
  assert.match(
    migrationSql,
    /REVOKE ALL ON FUNCTION private\.notify_parent_student_link_change\(\)\s*FROM PUBLIC, anon, authenticated;/,
  );
  assert.match(
    migrationSql,
    /CREATE TRIGGER parent_student_links_notify_change\s+AFTER INSERT OR UPDATE ON public\.parent_student_links/,
  );
  assert.match(migrationSql, /IF TG_OP = 'INSERT' THEN/);
  assert.match(migrationSql, /v_old_status = 'active' AND v_new_status = 'revoked'/);
  assert.match(migrationSql, /school\.school_name/);
  assert.match(migrationSql, /student\.student_id/);
  assert.match(migrationSql, /'Student Linked to Your Account'/);
  assert.match(migrationSql, /'Student Access Removed'/);
  assert.match(migrationSql, /'parent_link'/);
  assert.match(
    migrationSql,
    /CREATE POLICY "Only database events create parent link notices"[\s\S]*?AS RESTRICTIVE[\s\S]*?pg_catalog\.pg_trigger_depth\(\) > 0/,
  );
  assert.match(
    migrationSql,
    /CREATE POLICY "Parents can view their own link and reply notifications"[\s\S]*?FOR SELECT/,
  );
  assert.match(
    migrationSql,
    /CREATE POLICY "Parents can update their own link and reply notifications"[\s\S]*?FOR UPDATE[\s\S]*?USING[\s\S]*?WITH CHECK/,
  );
  assert.match(
    migrationSql,
    /CREATE POLICY "Parents can delete their own link and reply notifications"[\s\S]*?FOR DELETE/,
  );
  assert.match(
    migrationSql,
    /ALTER PUBLICATION supabase_realtime ADD TABLE public\.notifications;/,
  );
});

test("push notification edge function routes direct parent notifications to parent dashboard", async () => {
  const pushFn = await readFile(
    path.join(projectRoot, "supabase", "functions", "send-push-notification", "index.ts"),
    "utf8",
  );
  const manageLinksFn = await readFile(
    path.join(projectRoot, "supabase", "functions", "manage-parent-links", "index.ts"),
    "utf8",
  );

  assert.match(pushFn, /if \(parentUserIds\.length === 0\)/);
  assert.match(pushFn, /\.from\("profiles"\)\s*\.select\("role"\)/);
  assert.match(
    pushFn,
    /const isDirectParentNotification =\s*normalizedType === "parent_link" \|\|\s*normalizedType === "parent_message_reply" \|\|\s*recipientRole === "parent";/,
  );
  assert.match(
    pushFn,
    /const recipientPayload = isDirectParentNotification[\s\S]*?url:\s*"\/html\/parent-dashboard\.html"/,
  );
  assert.match(
    pushFn,
    /parentUserIdSet\.has\(subscription\.user_id\)\s*\?\s*parentPayload\s*:\s*recipientPayload/,
  );
  assert.match(
    manageLinksFn,
    /Parent access to this student has been removed and the parent has been notified\./,
  );
});

test("push notification edge function builds non-score parent pushes for sent report cards and grade sheets", async () => {
  const pushFn = await readFile(
    path.join(projectRoot, "supabase", "functions", "send-push-notification", "index.ts"),
    "utf8",
  );

  assert.match(pushFn, /report_card:\s*\{\s*category:\s*"report_card",\s*parentTitle:\s*"Report Card Available",?\s*\}/);
  assert.match(pushFn, /grade_sheet:\s*\{\s*category:\s*"grade_sheet",\s*parentTitle:\s*"Grade Sheet Available",?\s*\}/);

  const helperTs = pushFn.match(
    /function buildParentReportBody\([\s\S]*?\n\}/,
  )?.[0];
  assert.ok(helperTs, "buildParentReportBody helper exists");
  const helperJs = helperTs
    .replace("function buildParentReportBody(", "function buildParentReportBody(")
    .replace("studentName: string,", "studentName,")
    .replace("category: string,", "category,")
    .replace("message?: string,", "message,")
    .replace("): string {", ") {");

  const context = vm.createContext({});
  vm.runInContext(
    `${helperJs}\nglobalThis.buildParentReportBody = buildParentReportBody;`,
    context,
  );

  const reportCardBody = context.buildParentReportBody(
    "Alice",
    "report_card",
    "Your Report Card for 2026/2027 · 1st Semester (Version 1) is now available.",
  );
  assert.equal(
    reportCardBody,
    "Alice's report card for 2026/2027 · 1st Semester (Version 1) is available in T-HUB.",
  );
  assert.doesNotMatch(reportCardBody, /sign in|view it|score|%/i);

  const gradeSheetFallback = context.buildParentReportBody("Alice", "grade_sheet", "");
  assert.equal(gradeSheetFallback, "Alice's new grade sheet is available in T-HUB.");
});

test("notifications center helpers categorize, group, format, and filter alerts accurately", async () => {
  const source = await readFile(path.join(projectRoot, "js", "notifications.js"), "utf8");
  const helperCode = source.slice(0, source.indexOf('document.addEventListener("DOMContentLoaded"'));
  const context = vm.createContext({ globalThis: {}, Date, Intl });
  vm.runInContext(
    `${helperCode}
    globalThis.__notifHelpers = {
      getNotificationMeta,
      getNotificationDayGroup,
      formatNotificationRelativeTime,
      filterNotificationItems,
    };`,
    context,
  );

  const {
    getNotificationMeta,
    getNotificationDayGroup,
    formatNotificationRelativeTime,
    filterNotificationItems,
  } = context.globalThis.__notifHelpers;

  assert.equal(getNotificationMeta("front_desk_visitor").category, "front_desk");
  assert.equal(getNotificationMeta("front_desk_visitor").label, "Front Desk");
  assert.equal(getNotificationMeta("parent_message_reply").category, "messages");
  assert.equal(getNotificationMeta("report_card").category, "academics");
  assert.equal(getNotificationMeta("attendance").category, "attendance");
  assert.equal(getNotificationMeta("fees").category, "fees");
  assert.equal(getNotificationMeta("library").category, "library");

  const now = new Date("2026-12-29T18:00:00");
  assert.equal(getNotificationDayGroup("2026-12-29T10:00:00", now), "Today");
  assert.equal(getNotificationDayGroup("2026-12-28T15:00:00", now), "Yesterday");
  assert.equal(getNotificationDayGroup("2026-12-20T09:00:00", now), "Earlier");
  assert.equal(formatNotificationRelativeTime("2026-12-29T17:45:00", now), "15m ago");
  assert.equal(formatNotificationRelativeTime("2026-12-29T15:00:00", now), "3h ago");

  const sampleItems = [
    {
      id: "1",
      type: "front_desk_visitor",
      title: "Visitor Arrived at Front Desk",
      message: "Mary Doe checked in for Fee inquiry.",
      is_read: false,
    },
    {
      id: "2",
      type: "fees",
      title: "Fee Payment Recorded",
      message: "Receipt #104 completed.",
      is_read: true,
    },
  ];
  assert.equal(filterNotificationItems(sampleItems, { status: "unread" }).length, 1);
  assert.equal(
    filterNotificationItems(sampleItems, { status: "all", category: "front_desk" }).length,
    1,
  );
  assert.equal(
    filterNotificationItems(sampleItems, { status: "all", category: "all", search: "receipt" })[0].id,
    "2",
  );
});

test("teacher workflow notifications map metadata, deep links, push routing, and hardened SQL triggers/cron", async () => {
  const [migrationSql, pushFn, notifJs, notifHtml] = await Promise.all([
    readFile(
      path.join(
        projectRoot,
        "supabase",
        "migrations",
        "20261231000400_teacher_workflow_notifications.sql",
      ),
      "utf8",
    ),
    readFile(
      path.join(projectRoot, "supabase", "functions", "send-push-notification", "index.ts"),
      "utf8",
    ),
    readFile(path.join(projectRoot, "js", "notifications.js"), "utf8"),
    readFile(path.join(projectRoot, "html", "notifications.html"), "utf8"),
  ]);

  // 1. UI helper coverage for all 5 teacher types
  const helperCode = notifJs.slice(0, notifJs.indexOf('document.addEventListener("DOMContentLoaded"'));
  const uiCtx = vm.createContext({ globalThis: {}, Date, Intl });
  vm.runInContext(
    `${helperCode}
    globalThis.__teacherNotifHelpers = { getNotificationMeta, getNotificationAction };`,
    uiCtx,
  );
  const { getNotificationMeta, getNotificationAction } = uiCtx.globalThis.__teacherNotifHelpers;

  assert.deepEqual(JSON.parse(JSON.stringify(getNotificationMeta("teacher_assignment"))), {
    category: "academics",
    label: "Teaching Load",
    icon: "fa-chalkboard-user",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(getNotificationMeta("timetable_update"))), {
    category: "academics",
    label: "Timetable",
    icon: "fa-table-cells",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(getNotificationMeta("deadline_reminder"))), {
    category: "academics",
    label: "Deadline Alert",
    icon: "fa-hourglass-half",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(getNotificationMeta("class_roster"))), {
    category: "academics",
    label: "Class Roster",
    icon: "fa-user-plus",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(getNotificationMeta("parent_message_sla"))), {
    category: "messages",
    label: "Message SLA",
    icon: "fa-clock-rotate-left",
  });

  assert.equal(getNotificationAction({ type: "teacher_assignment" }, "teacher")?.href, "my-assignments.html");
  assert.equal(getNotificationAction({ type: "teacher_assignment" }, "admin"), null);
  assert.equal(getNotificationAction({ type: "timetable_update" }, "teacher")?.href, "my-timetable.html");
  assert.equal(getNotificationAction({ type: "class_roster" }, "teacher")?.href, "attendance.html");
  assert.equal(
    getNotificationAction({ type: "deadline_reminder", message: "2 drafted grade sheet(s)" }, "teacher")?.href,
    "grades.html",
  );
  assert.equal(
    getNotificationAction({ type: "deadline_reminder", message: "1 drafted attendance session(s)" }, "teacher")?.href,
    "attendance.html",
  );
  assert.equal(getNotificationAction({ type: "parent_message_sla" }, "teacher")?.href, "parent-messages.html");
  assert.match(notifHtml, /<option value="academics">/);

  // 2. Push notification deep linking & parent fan-out bypass
  assert.match(pushFn, /STAFF_ONLY_NOTIFICATION_TYPES/);
  assert.match(pushFn, /!STAFF_ONLY_NOTIFICATION_TYPES\.has\(normalizedType\)/);

  const pushHelperTs = pushFn.match(/function resolveStaffNotificationUrl\([\s\S]*?\r?\n\}/)?.[0];
  assert.ok(pushHelperTs, "resolveStaffNotificationUrl exists in send-push-notification/index.ts");
  const pushHelperJs = pushHelperTs.replace(
    /function resolveStaffNotificationUrl\([\s\S]*?\)\s*:\s*string\s*\{/,
    "function resolveStaffNotificationUrl(normalizedType, message, title) {",
  );
  const pushCtx = vm.createContext({});
  vm.runInContext(
    `${pushHelperJs}\nglobalThis.resolveStaffNotificationUrl = resolveStaffNotificationUrl;`,
    pushCtx,
  );
  assert.equal(pushCtx.resolveStaffNotificationUrl("teacher_assignment"), "/html/my-assignments.html");
  assert.equal(pushCtx.resolveStaffNotificationUrl("timetable_update"), "/html/my-timetable.html");
  assert.equal(pushCtx.resolveStaffNotificationUrl("class_roster"), "/html/my-assignments.html");
  assert.equal(
    pushCtx.resolveStaffNotificationUrl("deadline_reminder", "You have 1 drafted grade sheet(s)."),
    "/html/grades.html",
  );
  assert.equal(
    pushCtx.resolveStaffNotificationUrl("deadline_reminder", "You have 1 drafted attendance session(s)."),
    "/html/attendance.html",
  );
  assert.equal(pushCtx.resolveStaffNotificationUrl("parent_message_sla"), "/html/parent-messages.html");
  assert.equal(pushCtx.resolveStaffNotificationUrl("front_desk_visitor"), "/html/front-desk.html");

  // 3. SQL migration security & completeness checks
  assert.doesNotMatch(migrationSql, /CREATE(?:\s+OR\s+REPLACE)?\s+FUNCTION\s+public\.[\s\S]*?SECURITY\s+DEFINER/i);
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS private\.notification_dispatch_log/);
  assert.match(migrationSql, /REVOKE ALL ON TABLE private\.notification_dispatch_log FROM PUBLIC, anon, authenticated;/);
  assert.match(migrationSql, /CREATE TRIGGER teacher_assignments_notify_insert_stmt/);
  assert.match(migrationSql, /CREATE TRIGGER teacher_assignments_notify_row_change/);
  assert.match(migrationSql, /CREATE TRIGGER timetable_lessons_notify_insert_stmt/);
  assert.match(migrationSql, /CREATE TRIGGER timetable_lessons_notify_update_stmt/);
  assert.match(migrationSql, /CREATE TRIGGER timetable_lessons_notify_delete_stmt/);
  assert.match(migrationSql, /CREATE TRIGGER timetables_notify_status_change/);
  assert.match(migrationSql, /CREATE TRIGGER timetables_notify_before_delete/);
  assert.match(migrationSql, /CREATE TRIGGER periods_notify_teachers_on_update/);
  assert.match(migrationSql, /CREATE TRIGGER student_enrollments_notify_teachers_insert/);
  assert.match(migrationSql, /CREATE TRIGGER student_enrollments_notify_teachers_update/);
  assert.match(migrationSql, /private\.process_teacher_deadline_and_sla_notifications\(\)/);
  assert.doesNotMatch(migrationSql, /CREATE\s+EXTENSION[\s\S]*?pg_cron/i);
  assert.match(migrationSql, /cron\.schedule\(\s*'notify-teacher-deadlines-and-sla'/);
  assert.match(
    migrationSql,
    /CREATE POLICY "Only database events create teacher workflow notices"[\s\S]*?AS RESTRICTIVE[\s\S]*?'teacher_assignment'[\s\S]*?'timetable_update'[\s\S]*?'deadline_reminder'[\s\S]*?'class_roster'[\s\S]*?'parent_message_sla'[\s\S]*?pg_catalog\.pg_trigger_depth\(\) > 0/,
  );
});

test("admin workflow notifications map metadata, deep links, push routing, and hardened SQL triggers/cron", async () => {
  const [migrationSql, pushFn, notifJs, notifHtml] = await Promise.all([
    readFile(
      path.join(
        projectRoot,
        "supabase",
        "migrations",
        "20270101000100_admin_workflow_notifications.sql",
      ),
      "utf8",
    ),
    readFile(
      path.join(projectRoot, "supabase", "functions", "send-push-notification", "index.ts"),
      "utf8",
    ),
    readFile(path.join(projectRoot, "js", "notifications.js"), "utf8"),
    readFile(path.join(projectRoot, "html", "notifications.html"), "utf8"),
  ]);

  // 1. UI helper coverage for all 5 Admin notification types
  const helperCode = notifJs.slice(0, notifJs.indexOf('document.addEventListener("DOMContentLoaded"'));
  const uiCtx = vm.createContext({ globalThis: {}, Date, Intl });
  vm.runInContext(
    `${helperCode}
    globalThis.__adminNotifHelpers = { getNotificationMeta, getNotificationAction };`,
    uiCtx,
  );
  const { getNotificationMeta, getNotificationAction } = uiCtx.globalThis.__adminNotifHelpers;

  assert.deepEqual(JSON.parse(JSON.stringify(getNotificationMeta("admin_submission_digest"))), {
    category: "academics",
    label: "Submission Digest",
    icon: "fa-clipboard-check",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(getNotificationMeta("subscription_expiry_warning"))), {
    category: "subscription",
    label: "Subscription",
    icon: "fa-credit-card",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(getNotificationMeta("transfer_action_alert"))), {
    category: "enrollment",
    label: "Transfer Action",
    icon: "fa-right-left",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(getNotificationMeta("term_readiness_reminder"))), {
    category: "academics",
    label: "Term Readiness",
    icon: "fa-hourglass-end",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(getNotificationMeta("parent_message_overdue_admin"))), {
    category: "messages",
    label: "Overdue Message",
    icon: "fa-triangle-exclamation",
  });

  assert.equal(
    getNotificationAction(
      { type: "admin_submission_digest", title: "Grade Sheet Submitted for Review" },
      "admin",
    )?.href,
    "grades.html",
  );
  assert.equal(
    getNotificationAction(
      { type: "admin_submission_digest", title: "Attendance Sheet Submitted for Review" },
      "admin",
    )?.href,
    "attendance.html",
  );
  assert.equal(getNotificationAction({ type: "admin_submission_digest" }, "teacher"), null);
  assert.equal(getNotificationAction({ type: "subscription_expiry_warning" }, "admin")?.href, "subscription.html");
  assert.equal(getNotificationAction({ type: "subscription_expiry_warning" }, "teacher"), null);
  assert.equal(getNotificationAction({ type: "transfer_action_alert" }, "admin")?.href, "enrollment.html");
  assert.equal(getNotificationAction({ type: "term_readiness_reminder" }, "admin")?.href, "grades.html");
  assert.equal(getNotificationAction({ type: "parent_message_overdue_admin" }, "admin")?.href, "parent-messages.html");
  assert.match(notifHtml, /<option value="enrollment">/);
  assert.match(notifHtml, /<option value="subscription">/);

  // 2. Push notification deep linking & parent fan-out bypass
  for (const adminType of [
    "admin_submission_digest",
    "subscription_expiry_warning",
    "transfer_action_alert",
    "term_readiness_reminder",
    "parent_message_overdue_admin",
  ]) {
    assert.ok(
      pushFn.includes(`"${adminType}"`),
      `send-push-notification registers ${adminType}`,
    );
  }

  const pushHelperTs = pushFn.match(/function resolveStaffNotificationUrl\([\s\S]*?\r?\n\}/)?.[0];
  assert.ok(pushHelperTs, "resolveStaffNotificationUrl exists in send-push-notification/index.ts");
  const pushHelperJs = pushHelperTs.replace(
    /function resolveStaffNotificationUrl\([\s\S]*?\)\s*:\s*string\s*\{/,
    "function resolveStaffNotificationUrl(normalizedType, message, title) {",
  );
  const pushCtx = vm.createContext({});
  vm.runInContext(
    `${pushHelperJs}\nglobalThis.resolveStaffNotificationUrl = resolveStaffNotificationUrl;`,
    pushCtx,
  );
  assert.equal(
    pushCtx.resolveStaffNotificationUrl("admin_submission_digest", "", "Grade Sheet Submitted for Review"),
    "/html/grades.html",
  );
  assert.equal(
    pushCtx.resolveStaffNotificationUrl("admin_submission_digest", "", "Attendance Sheet Submitted for Review"),
    "/html/attendance.html",
  );
  assert.equal(pushCtx.resolveStaffNotificationUrl("subscription_expiry_warning"), "/html/subscription.html");
  assert.equal(pushCtx.resolveStaffNotificationUrl("transfer_action_alert"), "/html/enrollment.html");
  assert.equal(pushCtx.resolveStaffNotificationUrl("term_readiness_reminder"), "/html/grades.html");
  assert.equal(pushCtx.resolveStaffNotificationUrl("parent_message_overdue_admin"), "/html/parent-messages.html");

  // 3. SQL migration security, trigger syntax, & completeness checks
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS private\.notification_dispatch_log/);
  assert.match(migrationSql, /CREATE OR REPLACE FUNCTION private\.notify_active_school_admins\(/);
  assert.match(migrationSql, /SET row_security = off/);
  assert.match(migrationSql, /CREATE TRIGGER grades_notify_admins_insert_stmt/);
  assert.match(migrationSql, /CREATE TRIGGER grades_notify_admins_update_stmt/);
  assert.match(migrationSql, /CREATE TRIGGER attendance_notify_admins_insert_stmt/);
  assert.match(migrationSql, /CREATE TRIGGER attendance_notify_admins_update_stmt/);
  assert.match(migrationSql, /CREATE TRIGGER student_transfers_notify_pending_action/);
  assert.doesNotMatch(
    migrationSql,
    /AFTER UPDATE OF[\s\S]{0,120}REFERENCING/,
    "PostgreSQL forbids UPDATE OF <col> combined with REFERENCING transition tables",
  );
  assert.match(migrationSql, /private\.notify_transfer_preview\(/);
  assert.match(migrationSql, /REVOKE ALL ON FUNCTION public\.preview_student_transfer\(text\) FROM PUBLIC, anon;/);
  assert.match(migrationSql, /private\.process_admin_workflow_notifications\(\)/);
  assert.doesNotMatch(migrationSql, /CREATE\s+EXTENSION[\s\S]*?pg_cron/i);
  assert.match(migrationSql, /cron\.schedule\(\s*'notify-admin-workflow-alerts'/);
  assert.match(
    migrationSql,
    /CREATE POLICY "Only database events create admin workflow notices"[\s\S]*?AS RESTRICTIVE[\s\S]*?'admin_submission_digest'[\s\S]*?'subscription_expiry_warning'[\s\S]*?'transfer_action_alert'[\s\S]*?'term_readiness_reminder'[\s\S]*?'parent_message_overdue_admin'[\s\S]*?pg_catalog\.pg_trigger_depth\(\) > 0/,
  );
});

test("accountant workflow notifications map metadata, deep links, push routing, and hardened SQL triggers/cron", async () => {
  const [migrationSql, pushFn, notifJs, notifHtml, notifCss] = await Promise.all([
    readFile(
      path.join(
        projectRoot,
        "supabase",
        "migrations",
        "20270102000100_accountant_workflow_notifications.sql",
      ),
      "utf8",
    ),
    readFile(
      path.join(projectRoot, "supabase", "functions", "send-push-notification", "index.ts"),
      "utf8",
    ),
    readFile(path.join(projectRoot, "js", "notifications.js"), "utf8"),
    readFile(path.join(projectRoot, "html", "notifications.html"), "utf8"),
    readFile(path.join(projectRoot, "css", "notifications.css"), "utf8"),
  ]);

  // 1. UI helper coverage for all 4 Accountant notification types
  const helperCode = notifJs.slice(0, notifJs.indexOf('document.addEventListener("DOMContentLoaded"'));
  const uiCtx = vm.createContext({ globalThis: {}, Date, Intl });
  vm.runInContext(
    `${helperCode}
    globalThis.__acctNotifHelpers = { getNotificationMeta, getNotificationAction };`,
    uiCtx,
  );
  const { getNotificationMeta, getNotificationAction } = uiCtx.globalThis.__acctNotifHelpers;

  assert.deepEqual(JSON.parse(JSON.stringify(getNotificationMeta("accountant_unpaid_bills_digest"))), {
    category: "fees",
    label: "Unpaid Term Bills",
    icon: "fa-file-invoice-dollar",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(getNotificationMeta("overdue_fees_digest"))), {
    category: "fees",
    label: "Overdue Fees Digest",
    icon: "fa-clock",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(getNotificationMeta("missing_fee_structure"))), {
    category: "fees",
    label: "Missing Fee Structure",
    icon: "fa-layer-group",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(getNotificationMeta("payment_audit_alert"))), {
    category: "fees",
    label: "Payment Audit Alert",
    icon: "fa-shield-halved",
  });

  assert.equal(getNotificationAction({ type: "accountant_unpaid_bills_digest" }, "accountant")?.href, "finance.html");
  assert.equal(getNotificationAction({ type: "accountant_unpaid_bills_digest" }, "teacher"), null);
  assert.equal(getNotificationAction({ type: "overdue_fees_digest" }, "accountant")?.href, "finance.html");
  assert.equal(getNotificationAction({ type: "overdue_fees_digest" }, "teacher"), null);
  assert.equal(getNotificationAction({ type: "missing_fee_structure" }, "accountant")?.href, "structures.html");
  assert.equal(getNotificationAction({ type: "missing_fee_structure" }, "teacher"), null);
  assert.equal(getNotificationAction({ type: "payment_audit_alert" }, "accountant")?.href, "finance.html");
  assert.equal(getNotificationAction({ type: "payment_audit_alert" }, "admin"), null);

  assert.match(notifHtml, /<option value="fees">/);
  assert.match(notifCss, /\.open-notification-target\s*\{/);

  // 2. Push notification deep linking & parent fan-out bypass
  for (const acctType of [
    "accountant_unpaid_bills_digest",
    "overdue_fees_digest",
    "missing_fee_structure",
    "payment_audit_alert",
  ]) {
    assert.ok(
      pushFn.includes(`"${acctType}"`),
      `send-push-notification registers ${acctType}`,
    );
  }

  const pushHelperTs = pushFn.match(/function resolveStaffNotificationUrl\([\s\S]*?\r?\n\}/)?.[0];
  assert.ok(pushHelperTs, "resolveStaffNotificationUrl exists in send-push-notification/index.ts");
  const pushHelperJs = pushHelperTs.replace(
    /function resolveStaffNotificationUrl\([\s\S]*?\)\s*:\s*string\s*\{/,
    "function resolveStaffNotificationUrl(normalizedType, message, title) {",
  );
  const pushCtx = vm.createContext({});
  vm.runInContext(
    `${pushHelperJs}\nglobalThis.resolveStaffNotificationUrl = resolveStaffNotificationUrl;`,
    pushCtx,
  );
  assert.equal(pushCtx.resolveStaffNotificationUrl("accountant_unpaid_bills_digest"), "/html/finance.html");
  assert.equal(pushCtx.resolveStaffNotificationUrl("overdue_fees_digest"), "/html/finance.html");
  assert.equal(pushCtx.resolveStaffNotificationUrl("missing_fee_structure"), "/html/structures.html");
  assert.equal(pushCtx.resolveStaffNotificationUrl("payment_audit_alert"), "/html/finance.html");

  // 3. SQL migration security, trigger syntax, & completeness checks
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS private\.notification_dispatch_log/);
  assert.match(migrationSql, /CREATE OR REPLACE FUNCTION private\.notify_active_school_accountants\(/);
  assert.match(migrationSql, /SET row_security = off/);
  assert.match(migrationSql, /CREATE TRIGGER student_fees_notify_accountant_bills_stmt/);
  assert.match(migrationSql, /CREATE TRIGGER student_enrollments_check_missing_fee_structure_stmt/);
  assert.match(migrationSql, /CREATE TRIGGER fee_structures_check_missing_update_stmt/);
  assert.match(migrationSql, /CREATE TRIGGER fee_structures_check_missing_delete_stmt/);
  assert.match(migrationSql, /CREATE TRIGGER payment_transactions_notify_accountant_audit/);
  assert.doesNotMatch(
    migrationSql,
    /AFTER UPDATE OF[\s\S]{0,120}REFERENCING/,
    "PostgreSQL forbids UPDATE OF <col> combined with REFERENCING transition tables",
  );
  assert.match(migrationSql, /private\.emit_missing_fee_structure_alerts\(/);
  assert.match(migrationSql, /private\.process_accountant_workflow_notifications\(\)/);
  assert.doesNotMatch(migrationSql, /CREATE\s+EXTENSION[\s\S]*?pg_cron/i);
  assert.match(migrationSql, /cron\.schedule\(\s*'notify-accountant-workflow-alerts'/);
  assert.match(
    migrationSql,
    /CREATE POLICY "Only database events create accountant workflow notices"[\s\S]*?AS RESTRICTIVE[\s\S]*?'accountant_unpaid_bills_digest'[\s\S]*?'overdue_fees_digest'[\s\S]*?'missing_fee_structure'[\s\S]*?'payment_audit_alert'[\s\S]*?pg_catalog\.pg_trigger_depth\(\) > 0/,
  );
});

test("receptionist workflow notifications map metadata, deep links, push routing, and hardened SQL triggers/cron", async () => {
  const [migrationSql, pushFn, notifJs, notifHtml, notifCss] = await Promise.all([
    readFile(
      path.join(
        projectRoot,
        "supabase",
        "migrations",
        "20270102000300_receptionist_workflow_notifications.sql",
      ),
      "utf8",
    ),
    readFile(
      path.join(projectRoot, "supabase", "functions", "send-push-notification", "index.ts"),
      "utf8",
    ),
    readFile(path.join(projectRoot, "js", "notifications.js"), "utf8"),
    readFile(path.join(projectRoot, "html", "notifications.html"), "utf8"),
    readFile(path.join(projectRoot, "css", "notifications.css"), "utf8"),
  ]);

  // 1. UI helper coverage for all 3 Receptionist workflow notification types
  const helperCode = notifJs.slice(0, notifJs.indexOf('document.addEventListener("DOMContentLoaded"'));
  const uiCtx = vm.createContext({ globalThis: {}, Date, Intl });
  vm.runInContext(
    `${helperCode}
    globalThis.__recNotifHelpers = { getNotificationMeta, getNotificationAction };`,
    uiCtx,
  );
  const { getNotificationMeta, getNotificationAction } = uiCtx.globalThis.__recNotifHelpers;

  assert.deepEqual(JSON.parse(JSON.stringify(getNotificationMeta("receptionist_late_arrival"))), {
    category: "front_desk",
    label: "Late Arrival / Excuse",
    icon: "fa-user-clock",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(getNotificationMeta("front_desk_closing_reminder"))), {
    category: "front_desk",
    label: "Closing Reminder",
    icon: "fa-right-from-bracket",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(getNotificationMeta("front_desk_student_onboarding"))), {
    category: "front_desk",
    label: "Student Onboarding",
    icon: "fa-id-card",
  });

  assert.equal(getNotificationAction({ type: "receptionist_late_arrival" }, "receptionist")?.href, "front-desk.html");
  assert.equal(getNotificationAction({ type: "receptionist_late_arrival" }, "teacher"), null);
  assert.equal(getNotificationAction({ type: "front_desk_closing_reminder" }, "receptionist")?.href, "front-desk.html");
  assert.equal(getNotificationAction({ type: "front_desk_closing_reminder" }, "admin"), null);
  assert.equal(getNotificationAction({ type: "front_desk_student_onboarding" }, "receptionist")?.href, "front-desk.html");
  assert.equal(getNotificationAction({ type: "front_desk_student_onboarding" }, "accountant"), null);

  assert.match(notifHtml, /<option value="front_desk">/);
  assert.match(notifCss, /\.open-notification-target\s*\{/);

  // 2. Push notification deep linking & parent fan-out bypass
  for (const recType of [
    "receptionist_late_arrival",
    "front_desk_closing_reminder",
    "front_desk_student_onboarding",
  ]) {
    assert.ok(
      pushFn.includes(`"${recType}"`),
      `send-push-notification registers ${recType}`,
    );
  }

  const pushHelperTs = pushFn.match(/function resolveStaffNotificationUrl\([\s\S]*?\r?\n\}/)?.[0];
  assert.ok(pushHelperTs, "resolveStaffNotificationUrl exists in send-push-notification/index.ts");
  const pushHelperJs = pushHelperTs.replace(
    /function resolveStaffNotificationUrl\([\s\S]*?\)\s*:\s*string\s*\{/,
    "function resolveStaffNotificationUrl(normalizedType, message, title) {",
  );
  const pushCtx = vm.createContext({});
  vm.runInContext(
    `${pushHelperJs}\nglobalThis.resolveStaffNotificationUrl = resolveStaffNotificationUrl;`,
    pushCtx,
  );
  assert.equal(pushCtx.resolveStaffNotificationUrl("receptionist_late_arrival"), "/html/front-desk.html");
  assert.equal(pushCtx.resolveStaffNotificationUrl("front_desk_closing_reminder"), "/html/front-desk.html");
  assert.equal(pushCtx.resolveStaffNotificationUrl("front_desk_student_onboarding"), "/html/front-desk.html");

  // 3. SQL migration security, trigger syntax, & completeness checks
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS private\.notification_dispatch_log/);
  assert.match(migrationSql, /CREATE OR REPLACE FUNCTION private\.notify_active_school_receptionists\(/);
  assert.match(migrationSql, /SET row_security = off/);
  assert.doesNotMatch(migrationSql, /pg_catalog\.nullif/i);
  assert.match(migrationSql, /CREATE TRIGGER parent_messages_notify_receptionist_late_arrival/);
  assert.match(migrationSql, /CREATE TRIGGER student_transfers_notify_receptionist_onboarding/);
  assert.match(migrationSql, /CREATE TRIGGER students_notify_receptionist_onboarding_stmt/);
  assert.match(migrationSql, /CREATE TRIGGER student_enrollments_notify_receptionist_onboarding_stmt/);
  assert.doesNotMatch(
    migrationSql,
    /AFTER UPDATE OF[\s\S]{0,120}REFERENCING/,
    "PostgreSQL forbids UPDATE OF <col> combined with REFERENCING transition tables",
  );
  assert.match(migrationSql, /private\.process_receptionist_workflow_notifications\(\)/);
  assert.doesNotMatch(migrationSql, /CREATE\s+EXTENSION[\s\S]*?pg_cron/i);
  assert.match(migrationSql, /cron\.schedule\(\s*'notify-receptionist-workflow-alerts'/);
  assert.match(
    migrationSql,
    /CREATE POLICY "Only database events create receptionist workflow notices"[\s\S]*?AS RESTRICTIVE[\s\S]*?'receptionist_late_arrival'[\s\S]*?'front_desk_closing_reminder'[\s\S]*?'front_desk_student_onboarding'[\s\S]*?pg_catalog\.pg_trigger_depth\(\) > 0/,
  );
});

test("parent safety and urgency notifications distinguish Absent vs Present, push routing, and hardened SQL triggers/cron", async () => {
  const [migrationSql, pushFn, notifJs] = await Promise.all([
    readFile(
      path.join(
        projectRoot,
        "supabase",
        "migrations",
        "20270102000400_parent_safety_and_urgency_notifications.sql",
      ),
      "utf8",
    ),
    readFile(
      path.join(projectRoot, "supabase", "functions", "send-push-notification", "index.ts"),
      "utf8",
    ),
    readFile(path.join(projectRoot, "js", "notifications.js"), "utf8"),
  ]);

  // 1. UI metadata & role-gated actions
  const helperCode = notifJs.slice(0, notifJs.indexOf('document.addEventListener("DOMContentLoaded"'));
  const uiCtx = vm.createContext({ globalThis: {}, Date, Intl });
  vm.runInContext(
    `${helperCode}
    globalThis.__parentNotifHelpers = { getNotificationMeta, getNotificationAction };`,
    uiCtx,
  );
  const { getNotificationMeta, getNotificationAction } = uiCtx.globalThis.__parentNotifHelpers;

  assert.deepEqual(JSON.parse(JSON.stringify(getNotificationMeta("attendance_absent"))), {
    category: "attendance",
    label: "Absence",
    icon: "fa-triangle-exclamation",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(getNotificationMeta("attendance_present"))), {
    category: "attendance",
    label: "Present",
    icon: "fa-calendar-check",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(getNotificationMeta("attendance_absence_streak"))), {
    category: "attendance",
    label: "Absence Alert",
    icon: "fa-triangle-exclamation",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(getNotificationMeta("library_due_alert"))), {
    category: "library",
    label: "Library Due Alert",
    icon: "fa-book-open",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(getNotificationMeta("parent_fee_due_reminder"))), {
    category: "fees",
    label: "Fee Due Reminder",
    icon: "fa-file-invoice-dollar",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(getNotificationMeta("parent_front_desk_pickup"))), {
    category: "front_desk",
    label: "Campus Visitor Alert",
    icon: "fa-shield-halved",
  });

  for (const parentType of [
    "attendance_absence_streak",
    "library_due_alert",
    "parent_fee_due_reminder",
    "parent_front_desk_pickup",
  ]) {
    assert.equal(getNotificationAction({ type: parentType }, "parent")?.href, "parent-dashboard.html");
    assert.equal(getNotificationAction({ type: parentType }, "teacher"), null);
    assert.ok(pushFn.includes(`"${parentType}"`), `send-push-notification registers ${parentType}`);
  }

  // 2. Push Edge Function attendance Absent vs Present + Consecutive Absence formatting
  const attHelperTs = pushFn.match(
    /function buildParentAttendancePayload\([\s\S]*?\r?\n\}/,
  )?.[0];
  assert.ok(attHelperTs, "buildParentAttendancePayload exists in send-push-notification/index.ts");
  const attHelperJs = attHelperTs.replace(
    /function buildParentAttendancePayload\([\s\S]*?\)\s*:\s*\{[\s\S]*?\}\s*\{/,
    "function buildParentAttendancePayload(studentName, title, message, normalizedType) {",
  );
  const pushCtx = vm.createContext({});
  vm.runInContext(
    `${attHelperJs}\nglobalThis.buildParentAttendancePayload = buildParentAttendancePayload;`,
    pushCtx,
  );

  const absentPush = pushCtx.buildParentAttendancePayload(
    "Alice",
    "Absence Recorded",
    "Marked Absent on 2027-01-02 (Grade 10 · Math).",
    "attendance_absent",
  );
  assert.equal(absentPush.title, "Absence Alert");
  assert.equal(absentPush.body, "Alice was marked Absent on 2027-01-02 (Grade 10 · Math).");

  const presentPush = pushCtx.buildParentAttendancePayload(
    "Alice",
    "Attendance: Present",
    "Marked Present on 2027-01-02 (Grade 10 · Math).",
    "attendance_present",
  );
  assert.equal(presentPush.title, "Attendance: Present");
  assert.equal(presentPush.body, "Alice was marked Present on 2027-01-02 (Grade 10 · Math).");

  const streakPush = pushCtx.buildParentAttendancePayload(
    "Alice",
    "Urgent: 3 Consecutive Absences",
    "Alice has been marked Absent for 3 consecutive attendance days (latest: 2027-01-02).",
    "attendance_absence_streak",
  );
  assert.equal(streakPush.title, "Urgent: 3 Consecutive Absences");
  assert.match(streakPush.body, /3 consecutive attendance days/);

  assert.match(pushFn, /DIRECT_PARENT_NO_FANOUT_TYPES = new Set\(/);

  // 3. SQL migration security, trigger syntax, & completeness checks
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS private\.notification_dispatch_log/);
  assert.match(migrationSql, /CREATE OR REPLACE FUNCTION private\.notify_student_linked_parents\(/);
  assert.match(migrationSql, /CREATE OR REPLACE FUNCTION private\.check_consecutive_absences_for_headers\(/);
  assert.match(migrationSql, /CREATE OR REPLACE FUNCTION private\.notify_attendance_header_submitted\(/);
  assert.match(migrationSql, /CREATE OR REPLACE FUNCTION public\.bulk_submit_attendance\(/);
  assert.match(migrationSql, /CREATE TRIGGER front_desk_visits_notify_linked_parents/);
  assert.match(migrationSql, /private\.process_parent_urgency_notifications\(\)/);
  assert.match(migrationSql, /SET row_security = off/);
  assert.doesNotMatch(migrationSql, /pg_catalog\.nullif/i);
  assert.doesNotMatch(migrationSql, /CREATE\s+EXTENSION[\s\S]*?pg_cron/i);
  assert.match(migrationSql, /cron\.schedule\(\s*'notify-parent-urgency-alerts'/);
  assert.match(
    migrationSql,
    /CREATE POLICY "Only database events create parent urgency notices"[\s\S]*?AS RESTRICTIVE[\s\S]*?'attendance_absent'[\s\S]*?'attendance_present'[\s\S]*?'attendance_absence_streak'[\s\S]*?'library_due_alert'[\s\S]*?'parent_fee_due_reminder'[\s\S]*?'parent_front_desk_pickup'[\s\S]*?pg_catalog\.pg_trigger_depth\(\) > 0/,
  );
});

test("Student workflow notifications support library due, timetable changes, and fee reminders across UI, push, and SQL", async () => {
  const notificationsJs = await readFile(
    path.join(projectRoot, "js", "notifications.js"),
    "utf8",
  );
  const pushFn = await readFile(
    path.join(projectRoot, "supabase", "functions", "send-push-notification", "index.ts"),
    "utf8",
  );
  const migrationSql = await readFile(
    path.join(
      projectRoot,
      "supabase",
      "migrations",
      "20270102000500_student_workflow_notifications.sql",
    ),
    "utf8",
  );

  // 1. UI helper metadata & action links
  const metaMatch = notificationsJs.match(/function getNotificationMeta\([\s\S]*?\r?\n\}/);
  const actionMatch = notificationsJs.match(/function getNotificationAction\([\s\S]*?\r?\n\}/);
  assert.ok(metaMatch && actionMatch);

  const uiCtx = vm.createContext({});
  vm.runInContext(
    `${metaMatch[0]}\n${actionMatch[0]}\nglobalThis.getNotificationMeta = getNotificationMeta;\nglobalThis.getNotificationAction = getNotificationAction;`,
    uiCtx,
  );

  assert.equal(uiCtx.getNotificationMeta("student_library_due_alert").category, "library");
  assert.equal(uiCtx.getNotificationMeta("student_timetable_update").category, "academics");
  assert.equal(uiCtx.getNotificationMeta("student_fee_due_reminder").category, "fees");

  assert.equal(
    uiCtx.getNotificationAction({ type: "student_timetable_update" }, "student")?.href,
    "my-timetable.html",
  );
  assert.equal(
    uiCtx.getNotificationAction({ type: "student_library_due_alert" }, "student")?.href,
    "books.html",
  );
  assert.equal(
    uiCtx.getNotificationAction({ type: "student_fee_due_reminder" }, "student")?.href,
    "finance.html",
  );
  assert.equal(
    uiCtx.getNotificationAction({ type: "student_timetable_update" }, "parent"),
    null,
  );

  // 2. Push notification routing & duplicate-fanout guard
  assert.match(pushFn, /STUDENT_ONLY_NO_FANOUT_TYPES = new Set\([\s\S]*?"student_library_due_alert"[\s\S]*?"student_timetable_update"[\s\S]*?"student_fee_due_reminder"/);
  const studentUrlHelperTs = pushFn.match(
    /function resolveStudentNotificationUrl\([\s\S]*?\r?\n\}/,
  )?.[0];
  assert.ok(studentUrlHelperTs, "resolveStudentNotificationUrl exists in send-push-notification/index.ts");
  const studentUrlHelperJs = studentUrlHelperTs.replace(
    /function resolveStudentNotificationUrl\([^)]*\)\s*:\s*string\s*\{/,
    "function resolveStudentNotificationUrl(normalizedType) {",
  );
  const pushCtx = vm.createContext({});
  vm.runInContext(
    `${studentUrlHelperJs}\nglobalThis.resolveStudentNotificationUrl = resolveStudentNotificationUrl;`,
    pushCtx,
  );

  assert.equal(
    pushCtx.resolveStudentNotificationUrl("student_timetable_update"),
    "/html/my-timetable.html?refresh=1",
  );
  assert.equal(
    pushCtx.resolveStudentNotificationUrl("student_library_due_alert"),
    "/html/books.html",
  );
  assert.equal(
    pushCtx.resolveStudentNotificationUrl("student_fee_due_reminder"),
    "/html/my-fees.html",
  );
  assert.equal(
    pushCtx.resolveStudentNotificationUrl("report_card"),
    "/html/my-report-cards.html?type=report_card",
  );

  // 3. SQL migration triggers, cron scheduler, and RESTRICTIVE insert policy
  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS private\.notification_dispatch_log/);
  assert.match(migrationSql, /CREATE OR REPLACE FUNCTION private\.notify_class_students_timetable_change\(/);
  assert.match(migrationSql, /CREATE TRIGGER timetable_lessons_notify_students_insert_stmt/);
  assert.match(migrationSql, /CREATE TRIGGER timetable_lessons_notify_students_update_stmt/);
  assert.match(migrationSql, /CREATE TRIGGER timetable_lessons_notify_students_delete_stmt/);
  assert.match(migrationSql, /CREATE TRIGGER timetables_notify_students_published/);
  assert.match(migrationSql, /CREATE CONSTRAINT TRIGGER timetables_notify_students_deactivated_deferred/);
  assert.match(migrationSql, /CREATE TRIGGER timetables_notify_students_before_delete/);
  assert.match(migrationSql, /CREATE TRIGGER periods_notify_students_on_update/);
  assert.match(migrationSql, /private\.process_student_workflow_notifications\(\)/);
  assert.match(migrationSql, /SET row_security = off/);
  assert.doesNotMatch(migrationSql, /pg_catalog\.nullif/i);
  assert.doesNotMatch(migrationSql, /CREATE\s+EXTENSION[\s\S]*?pg_cron/i);
  assert.match(migrationSql, /cron\.schedule\(\s*'notify-student-workflow-alerts'/);
  assert.match(
    migrationSql,
    /CREATE POLICY "Only database events create student workflow notices"[\s\S]*?AS RESTRICTIVE[\s\S]*?'student_library_due_alert'[\s\S]*?'student_timetable_update'[\s\S]*?'student_fee_due_reminder'[\s\S]*?pg_catalog\.pg_trigger_depth\(\) > 0/,
  );
});

test("parent notification tenant active guard allows verified linked parents to mark read and delete", async () => {
  const migrationSql = await readFile(
    path.join(
      projectRoot,
      "supabase",
      "migrations",
      "20270102000600_fix_parent_notification_tenant_guard.sql",
    ),
    "utf8",
  );

  assert.match(
    migrationSql,
    /CREATE POLICY "tenant_active_guard_update"[\s\S]*?AS RESTRICTIVE[\s\S]*?FOR UPDATE[\s\S]*?public\.is_school_active\(school_id\)[\s\S]*?private\.current_profile_role\(\)[\s\S]*?= 'parent'[\s\S]*?'parent_link', 'parent_message_reply'[\s\S]*?public\.parent_student_links[\s\S]*?public\.schools/,
  );
  assert.match(
    migrationSql,
    /CREATE POLICY "tenant_active_guard_delete"[\s\S]*?AS RESTRICTIVE[\s\S]*?FOR DELETE[\s\S]*?public\.is_school_active\(school_id\)[\s\S]*?private\.current_profile_role\(\)[\s\S]*?= 'parent'[\s\S]*?'parent_link', 'parent_message_reply'[\s\S]*?public\.parent_student_links[\s\S]*?public\.schools/,
  );
});

test("Librarian workflow notifications support daily due digests, leaving borrowers, and out-of-stock alerts across UI, push, and SQL", async () => {
  const notificationsJs = await readFile(
    path.join(projectRoot, "js", "notifications.js"),
    "utf8",
  );
  const pushFn = await readFile(
    path.join(projectRoot, "supabase", "functions", "send-push-notification", "index.ts"),
    "utf8",
  );
  const migrationSql = await readFile(
    path.join(
      projectRoot,
      "supabase",
      "migrations",
      "20270102000700_librarian_workflow_notifications.sql",
    ),
    "utf8",
  );

  // 1. UI helper metadata & action links
  const metaMatch = notificationsJs.match(/function getNotificationMeta\([\s\S]*?\r?\n\}/);
  const actionMatch = notificationsJs.match(/function getNotificationAction\([\s\S]*?\r?\n\}/);
  assert.ok(metaMatch && actionMatch);

  const uiCtx = vm.createContext({});
  vm.runInContext(
    `${metaMatch[0]}\n${actionMatch[0]}\nglobalThis.getNotificationMeta = getNotificationMeta;\nglobalThis.getNotificationAction = getNotificationAction;`,
    uiCtx,
  );

  assert.equal(uiCtx.getNotificationMeta("library_daily_due_digest").category, "library");
  assert.equal(uiCtx.getNotificationMeta("library_leaving_student_unreturned").category, "library");
  assert.equal(uiCtx.getNotificationMeta("library_out_of_stock").category, "library");

  assert.equal(
    uiCtx.getNotificationAction({ type: "library_daily_due_digest" }, "librarian")?.href,
    "library.html",
  );
  assert.equal(
    uiCtx.getNotificationAction({ type: "library_leaving_student_unreturned" }, "librarian")?.href,
    "library.html",
  );
  assert.equal(
    uiCtx.getNotificationAction({ type: "library_out_of_stock" }, "librarian")?.href,
    "library.html",
  );
  assert.equal(
    uiCtx.getNotificationAction({ type: "library_out_of_stock" }, "student"),
    null,
  );

  // 2. Push notification staff-only guard & deep link
  assert.match(pushFn, /STAFF_ONLY_NOTIFICATION_TYPES = new Set\([\s\S]*?"library_daily_due_digest"[\s\S]*?"library_leaving_student_unreturned"[\s\S]*?"library_out_of_stock"/);
  assert.match(
    pushFn,
    /case "library_daily_due_digest":[\s\S]*?case "library_leaving_student_unreturned":[\s\S]*?case "library_out_of_stock":[\s\S]*?return "\/html\/library\.html";/,
  );

  // 3. SQL triggers, daily digest cron, and RESTRICTIVE insert policy
  assert.match(migrationSql, /CREATE OR REPLACE FUNCTION private\.notify_active_school_librarians\(/);
  assert.match(migrationSql, /CREATE TRIGGER book_borrowings_notify_librarians_out_of_stock/);
  assert.match(migrationSql, /CREATE TRIGGER books_notify_librarians_out_of_stock/);
  assert.match(migrationSql, /CREATE TRIGGER student_enrollments_notify_librarians_leaving_insert_stmt/);
  assert.match(migrationSql, /CREATE TRIGGER student_enrollments_notify_librarians_leaving_update_stmt/);
  assert.match(migrationSql, /private\.process_librarian_workflow_notifications\(\)/);
  assert.match(migrationSql, /SET row_security = off/);
  assert.doesNotMatch(migrationSql, /pg_catalog\.nullif/i);
  assert.doesNotMatch(migrationSql, /CREATE\s+EXTENSION[\s\S]*?pg_cron/i);
  assert.match(migrationSql, /cron\.schedule\(\s*'notify-librarian-daily-due-digest'/);
  assert.match(
    migrationSql,
    /CREATE POLICY "Only database events create librarian workflow notices"[\s\S]*?AS RESTRICTIVE[\s\S]*?'library_daily_due_digest'[\s\S]*?'library_leaving_student_unreturned'[\s\S]*?'library_out_of_stock'[\s\S]*?pg_catalog\.pg_trigger_depth\(\) > 0/,
  );
});
