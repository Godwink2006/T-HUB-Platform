import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("system users page exposes modern layout, KPIs, aligned columns, edit fields, and safe patterns", async () => {
  const html = await readFile(path.join(projectRoot, "html", "system-users.html"), "utf8");
  const css = await readFile(path.join(projectRoot, "css", "system-users.css"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "system-users.js"), "utf8");

  assert.match(html, /<body\s+class="system-users-page"/);
  assert.ok(html.includes("https://fonts.googleapis.com"), "Uses valid Google Fonts preconnect URL");
  assert.doesNotMatch(html, /\bbx-upload\b/, "No broken Boxicons class");

  for (const id of [
    "suActiveSeatsChip",
    "suCountChip",
    "refreshSystemUsersBtn",
    "addSystemUser",
    "suKpiTotal",
    "suKpiSeatsCard",
    "suKpiSeats",
    "suKpiSupport",
    "suKpiFinance",
    "searchInput",
    "roleFilter",
    "statusFilter",
    "suResetFiltersBtn",
    "suShownPill",
    "usersTable",
    "suTableFooter",
    "suFooterSummary",
    "systemUserModal",
    "systemUserForm",
    "fullName",
    "email",
    "phoneNumber",
    "role",
    "newPassword",
    "confirmPassword",
    "status",
    "editSystemUserModal",
    "editSystemUserForm",
    "editFullName",
    "editEmail",
    "editPhone",
    "editRole",
    "editStatus",
    "updateSystemUserBtn",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in html/system-users.html`);
  }

  assert.match(html, /id="editPhone"[^>]*type="tel"/, "Edit phone uses type=tel so leading zero is preserved");
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "No inline event handlers in html/system-users.html");
  assert.doesNotMatch(html, /<script(?![^>]*src=)[^>]*>/i, "No inline scripts in html/system-users.html");

  assert.match(css, /body\.system-users-page/);
  assert.match(css, /\.su-kpis/);
  assert.match(css, /\.su-table-scroll/);
  assert.match(css, /\.su-role-pill--librarian/);
  assert.match(css, /\.systemUsers-status-active/);
  assert.match(css, /\.systemUsers-status-inactive/);

  assert.doesNotMatch(source, /\.catch\(/);
  assert.doesNotMatch(source, /assets\/default-avatar\.png/);
  assert.match(source, /window\.bindPageRefreshButton\("refreshSystemUsersBtn",\s*loadSystemUsers\)/);

  // Verify table row Status cell renders BEFORE Created At / Updated At matching <thead>
  const rowRenderBlock = source.slice(
    source.indexOf("<td>${escapeHTML(user.phone_number"),
    source.indexOf("class=\"systemUsers-actions-btn edit-SystemUser\""),
  );
  assert.ok(
    rowRenderBlock.indexOf("systemUsers-status-") < rowRenderBlock.indexOf("formatDateTime(user.created_at)"),
    "Status column renders before Created At matching <thead> order",
  );
});

test("system users validation, filtering, summary, and singleton error helpers work accurately", async () => {
  const source = await readFile(path.join(projectRoot, "js", "system-users.js"), "utf8");
  const start = source.indexOf("const SYSTEM_USER_ROLES");
  const end = source.indexOf("async function getSystemUserErrorMessage(");
  assert.ok(start !== -1 && end > start, "Pure system-users helper block exists");

  const ctx = vm.createContext({});
  vm.runInContext(
    `${source.slice(start, end)}\nglobalThis.api = { validateSystemUserPayload, filterSystemUserRecords, summarizeSystemUserRecords, systemUserErrorMessage };`,
    ctx,
  );

  assert.equal(
    ctx.api.validateSystemUserPayload(
      {
        full_name: "Mary Doe",
        email: "mary@gmail.com",
        phone_number: "0771234567",
        role: "receptionist",
        status: "active",
        password: "StrongPassword!123",
        confirmPassword: "StrongPassword!123",
      },
      { requireCredentials: true },
    ),
    null,
  );

  assert.match(
    ctx.api.validateSystemUserPayload(
      {
        full_name: "Single",
        phone_number: "0771234567",
        role: "librarian",
        status: "active",
      },
      { requireCredentials: false },
    ),
    /2 to 4 words/,
  );

  assert.match(
    ctx.api.validateSystemUserPayload(
      {
        full_name: "John Doe",
        phone_number: "0551234567",
        role: "accountant",
        status: "active",
      },
      { requireCredentials: false },
    ),
    /077 or 088/,
  );

  const sampleUsers = [
    {
      id: "u1",
      full_name: "Alice Johnson",
      email: "alice@school.org",
      phone_number: "0771112222",
      role: "librarian",
      status: "active",
    },
    {
      id: "u2",
      full_name: "Bob Flomo",
      email: "bob@school.org",
      phone_number: "0883334444",
      role: "accountant",
      status: "active",
    },
    {
      id: "u3",
      full_name: "Grace Kollie",
      email: "grace@school.org",
      phone_number: "0775556666",
      role: "receptionist",
      status: "inactive",
    },
  ];

  const summary = ctx.api.summarizeSystemUserRecords(sampleUsers);
  assert.equal(summary.total, 3);
  assert.equal(summary.activeCount, 2);
  assert.equal(summary.inactiveCount, 1);
  assert.equal(summary.filledActiveSeats, 2);
  assert.equal(summary.byRole.librarian, 1);
  assert.equal(summary.byRole.accountant, 1);
  assert.equal(summary.byRole.receptionist, 1);

  assert.equal(ctx.api.filterSystemUserRecords(sampleUsers, { role: "librarian" }).length, 1);
  assert.equal(ctx.api.filterSystemUserRecords(sampleUsers, { status: "active" }).length, 2);
  assert.equal(ctx.api.filterSystemUserRecords(sampleUsers, { query: "088333" }).length, 1);

  assert.match(
    ctx.api.systemUserErrorMessage(
      { code: "23505", message: "duplicate key value violates unique constraint unique_active_singleton_roles" },
      "update",
    ),
    /active.*already exists/i,
  );
});
