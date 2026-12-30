import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const root = process.cwd();
const htmlPath = path.join(root, "html", "parent-messages.html");
const cssPath = path.join(root, "css", "parent-messages.css");
const jsPath = path.join(root, "js", "parent-messages.js");

const html = fs.readFileSync(htmlPath, "utf8");
const css = fs.readFileSync(cssPath, "utf8");
const js = fs.readFileSync(jsPath, "utf8");

function extractParentMessageHelpers() {
  const startIdx = js.indexOf("const STAFF_PARENT_MESSAGE_BUCKET =");
  const endIdx = js.indexOf('if (typeof document !== "undefined")');
  assert.notEqual(startIdx, -1, "Expected STAFF_PARENT_MESSAGE_BUCKET in js/parent-messages.js");
  assert.notEqual(endIdx, -1, "Expected document guard boundary in js/parent-messages.js");

  const slice = js.slice(startIdx, endIdx);
  const context = {
    Map,
    Set,
    Math,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Date,
    URL,
  };
  vm.createContext(context);
  vm.runInContext(
    `${slice}\nthis.__helpers = {
      STAFF_PARENT_MESSAGE_BUCKET,
      PM_ALLOWED_ROLES,
      escapePmHtml,
      formatParentMessageCategory,
      formatParentMessageTopic,
      formatParentMessageRole,
      getSafeParentMessageUrl,
      getSafeParentMessagePhotoUrl,
      formatStaffAttachmentSize,
      formatPmRelativeTime,
      isPmReplyFromParent,
      isMessageAwaitingStaffReply,
      summarizeParentMessages,
      filterStaffParentMessages,
      getStaffParentMessageActionError
    };`,
    context,
  );
  return context.__helpers;
}

test("html/parent-messages.html includes modern workspace shell, required IDs, assets, and CSP hygiene", () => {
  assert.match(html, /<body\s+class="parent-messages-page pm-access-checking"/i);
  assert.ok(html.includes("https://fonts.googleapis.com"), "Uses valid Google Fonts URL");
  assert.ok(html.includes("@supabase/supabase-js@2.117.1"), "Pins exact Supabase JS version");

  for (const asset of [
    "/css/utils.css",
    "/css/app-visuals.css",
    "/css/parent-messages.css",
    "/js/supabase.js",
    "/js/utils.js",
    "/js/parent-messages.js",
    "/js/app-icons.js",
  ]) {
    assert.equal(html.includes(asset), true, `Missing asset: ${asset}`);
  }

  for (const id of [
    "pmRoleChip",
    "pmOpenChip",
    "refreshParentMessagesBtn",
    "pmNotificationsLink",
    "pmBackBtn",
    "pmKpiTotal",
    "pmKpiOpen",
    "pmKpiResolved",
    "pmKpiReplies",
    "pmStatusTabs",
    "pmCountOpen",
    "pmCountResolved",
    "pmCountAll",
    "pmNeedsReplyToggle",
    "pmCountNeedsReply",
    "pmSearchInput",
    "messageStatusFilter",
    "messageCategoryFilter",
    "clearPmFilters",
    "pmResultsSummary",
    "pmLastUpdated",
    "parentMessagesNotice",
    "pmWorkspace",
    "parentMessagesList",
    "pmDetailPane",
    "pmAttachmentPreview",
    "pmAttachmentPreviewClose",
    "pmAttachmentPreviewImage",
    "pmAttachmentPreviewCaption",
    "toastContainer",
  ]) {
    assert.equal(html.includes(`id="${id}"`), true, `Missing DOM id="${id}"`);
  }

  assert.match(
    html,
    /<button[^>]*id="refreshParentMessagesBtn"[^>]*class="[^"]*\bpage-refresh-button\b[^"]*"[^>]*>[\s\S]*?<i\s+class="fa-solid fa-rotate"\s+aria-hidden="true"><\/i>[\s\S]*?<\/button>/,
  );
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, "No inline scripts permitted");
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "No inline event handlers permitted");
  assert.doesNotMatch(html, /javascript:/i, "No javascript: URLs permitted");
});

test("css/parent-messages.css styles inbox layout, KPI cards, responsive collapse, and dark mode", () => {
  for (const selector of [
    "body.parent-messages-page",
    ".parent-messages-page [hidden]",
    ".pm-topbar",
    ".pm-kpis",
    ".pm-toolbar",
    ".pm-workspace",
    ".pm-thread-item.is-selected",
    ".pm-detail-pane",
    ".pm-reply.is-parent",
    ".pm-preview-dialog",
    "@media (max-width: 960px)",
    "body.app-dark.parent-messages-page",
  ]) {
    assert.equal(css.includes(selector), true, `Missing CSS rule: ${selector}`);
  }
});

test("js/parent-messages.js maintains security hygiene and platform wiring", () => {
  assert.doesNotMatch(js, /\son[a-z]+\s*=/i);
  assert.doesNotMatch(js, /javascript:/i);
  assert.doesNotMatch(js, /\.catch\(/);
  assert.doesNotMatch(js, /\bwindow\.(?:confirm|alert|prompt)\b/);
  assert.match(js, /window\.getAuthContext/);
  assert.match(js, /window\.bindPageRefreshButton\("refreshParentMessagesBtn"/);
  assert.match(js, /window\.showToast/);
  assert.match(js, /rpc\("reply_to_parent_message"/);
  assert.match(js, /rpc\("resolve_parent_message"/);
});

test("parent-messages pure helpers format, summarize, filter, and guard URLs safely", () => {
  const h = extractParentMessageHelpers();

  assert.equal(h.PM_ALLOWED_ROLES.has("librarian"), true);
  assert.equal(h.PM_ALLOWED_ROLES.has("receptionist"), false);

  assert.equal(h.formatParentMessageCategory("grades"), "Grades & Assessments");
  assert.equal(h.formatParentMessageCategory("unknown"), "Other");
  assert.equal(h.formatParentMessageTopic("late_arrival"), "Expected late arrival");
  assert.equal(h.formatParentMessageRole("accountant"), "Accountant");
  assert.equal(h.formatStaffAttachmentSize(512), "1 KB");
  assert.equal(h.formatStaffAttachmentSize(2 * 1024 * 1024), "2.0 MB");

  assert.equal(h.getSafeParentMessageUrl("https://cdn.example.com/file.png"), "https://cdn.example.com/file.png");
  assert.equal(h.getSafeParentMessageUrl("javascript:alert(1)", ""), "");
  assert.equal(h.getSafeParentMessagePhotoUrl("data:text/html,<script>", "fallback.png"), "fallback.png");

  const sampleMessages = [
    {
      id: "m1",
      sender_id: "parent-1",
      category: "attendance",
      topic: "absence",
      subject: "Sick leave today",
      body: "Student has a fever and will rest today.",
      status: "open",
      student_label: "Jane Doe",
      student_record: { student_id: "ST-101" },
      replies: [],
    },
    {
      id: "m2",
      sender_id: "parent-2",
      category: "fees",
      topic: "fee_question",
      subject: "Tuition receipt follow-up",
      body: "Uploaded bank transfer slip for semester two.",
      status: "open",
      student_label: "John Doe",
      student_record: { student_id: "ST-202" },
      replies: [{ id: "r1", author_id: "staff-1", author_name: "Bursar", body: "Received, verifying." }],
    },
    {
      id: "m3",
      sender_id: "parent-3",
      category: "library",
      topic: "library_question",
      subject: "Returned biology textbook",
      body: "Book handed to librarian yesterday.",
      status: "resolved",
      student_label: "Mary Smith",
      student_record: { student_id: "ST-303" },
      replies: [
        { id: "r2", author_id: "librarian-1", author_name: "Librarian", body: "Cleared from record." },
        { id: "r3", author_id: "parent-3", author_name: "Parent", body: "Thank you!" },
      ],
    },
  ];

  assert.equal(h.isMessageAwaitingStaffReply(sampleMessages[0]), true);
  assert.equal(h.isMessageAwaitingStaffReply(sampleMessages[1]), false);
  assert.equal(h.isMessageAwaitingStaffReply(sampleMessages[2]), false);

  const summary = h.summarizeParentMessages(sampleMessages);
  assert.deepEqual(
    {
      total: summary.total,
      open: summary.open,
      resolved: summary.resolved,
      awaitingReply: summary.awaitingReply,
      repliedOpen: summary.repliedOpen,
      totalReplies: summary.totalReplies,
    },
    {
      total: 3,
      open: 2,
      resolved: 1,
      awaitingReply: 1,
      repliedOpen: 1,
      totalReplies: 3,
    },
  );

  assert.deepEqual(
    h.filterStaffParentMessages(sampleMessages, { status: "open" }).map((m) => m.id),
    ["m1", "m2"],
  );
  assert.deepEqual(
    h.filterStaffParentMessages(sampleMessages, { status: "open", needsReply: true }).map((m) => m.id),
    ["m1"],
  );
  assert.deepEqual(
    h.filterStaffParentMessages(sampleMessages, { status: "all", query: "ST-303" }).map((m) => m.id),
    ["m3"],
  );
  assert.deepEqual(
    h.filterStaffParentMessages(sampleMessages, { status: "all", query: "verifying" }).map((m) => m.id),
    ["m2"],
  );

  assert.match(
    h.getStaffParentMessageActionError({ message: "School is inactive" }, "reply"),
    /school is inactive, so the reply wasn’t sent/i,
  );
  assert.match(
    h.getStaffParentMessageActionError({}, "resolve"),
    /Could not resolve this message/i,
  );
});

test("sidebar navigation exposes Parent Messages button only to permitted roles across workspace pages", () => {
  const sidebarPages = [
    "academics.html",
    "books.html",
    "dashboard.html",
    "finance.html",
    "front-desk.html",
    "library.html",
    "reports.html",
    "settings.html",
    "students.html",
    "teachers.html",
  ];

  for (const page of sidebarPages) {
    const pageHtml = fs.readFileSync(path.join(root, "html", page), "utf8");
    assert.match(
      pageHtml,
      /<li class="parent-messages-role-only">\s*<a href="parent-messages\.html" data-spa="false">\s*<i class="fa-solid fa-comments"><\/i>\s*<span>Parent Messages<\/span>\s*<\/a>\s*<\/li>/,
      `Missing Parent Messages sidebar button in html/${page}`,
    );
  }

  const utilsCss = fs.readFileSync(path.join(root, "css", "utils.css"), "utf8");
  const utilsJs = fs.readFileSync(path.join(root, "js", "utils.js"), "utf8");

  assert.match(
    utilsCss,
    /\.parent-messages-role-only[\s\S]{0,80}display:\s*none\s*!important/,
  );

  const renderFnMatch = utilsJs.match(/function renderNavigation\(userRole\)\s*\{[\s\S]*?\r?\n\}/);
  const rolesMatch = utilsJs.match(/const PARENT_MESSAGE_ROLES = new Set\([^)]+\);/);
  assert.ok(renderFnMatch && rolesMatch, "Expected renderNavigation and PARENT_MESSAGE_ROLES in js/utils.js");

  const createMockElement = () => {
    const props = new Map();
    return {
      style: {
        setProperty(name, value, priority) {
          props.set(name, `${value}${priority ? ` !${priority}` : ""}`);
        },
        removeProperty(name) {
          props.delete(name);
        },
        get(name) {
          return props.get(name) || "";
        },
      },
    };
  };

  const makeSandbox = () => {
    const elementsBySelector = {
      ".admin-only": [createMockElement()],
      ".admin-accountant-only": [createMockElement()],
      ".admin-receptionist-only": [createMockElement()],
      ".admin-teacher-only": [createMockElement()],
      ".teacher-only": [createMockElement()],
      ".parent-messages-role-only": [createMockElement()],
    };
    const sandbox = {
      Set,
      document: {
        querySelectorAll(selector) {
          return elementsBySelector[selector] || [];
        },
      },
      elementsBySelector,
    };
    vm.createContext(sandbox);
    vm.runInContext(`${rolesMatch[0]}\n${renderFnMatch[0]}`, sandbox);
    return sandbox;
  };

  for (const allowedRole of ["admin", "teacher", "accountant", "librarian"]) {
    const sb = makeSandbox();
    sb.renderNavigation(allowedRole);
    assert.equal(
      sb.elementsBySelector[".parent-messages-role-only"][0].style.get("display"),
      "list-item !important",
      `Expected Parent Messages shown for ${allowedRole}`,
    );
  }

  for (const hiddenRole of ["receptionist", null, ""]) {
    const sb = makeSandbox();
    sb.elementsBySelector[".parent-messages-role-only"][0].style.setProperty(
      "display",
      "list-item",
      "important",
    );
    sb.renderNavigation(hiddenRole);
    assert.equal(
      sb.elementsBySelector[".parent-messages-role-only"][0].style.get("display"),
      "",
      `Expected Parent Messages hidden for ${hiddenRole}`,
    );
  }
});
