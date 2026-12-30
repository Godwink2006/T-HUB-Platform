import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function extractTopLevelBlock(source, startPattern, terminator = "}") {
  const match = source.match(startPattern);
  assert.ok(match, `Missing expected block matching ${startPattern}`);
  const startIdx = match.index;
  const endMarker = `\n${terminator}`;
  const endIdx = source.indexOf(endMarker, startIdx);
  assert.notEqual(endIdx, -1, `Could not find end of block for ${startPattern}`);
  return source.slice(startIdx, endIdx + endMarker.length);
}

test("audit logs page exposes modern workspace shell, KPIs, quick chips, diff modal, and CSP safety", async () => {
  const html = await readFile(path.join(projectRoot, "html", "audit-logs.html"), "utf8");
  const css = await readFile(path.join(projectRoot, "css", "audit-logs.css"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "audit-logs.js"), "utf8");

  assert.match(html, /<body\s+class="audit-logs-page"/);
  assert.ok(html.includes("https://fonts.googleapis.com"), "Uses valid Google Fonts preconnect URL");
  assert.ok(html.includes('href="/css/audit-logs.css"'));
  assert.ok(html.includes('href="/css/utils.css"'));
  assert.ok(html.includes('href="/css/app-visuals.css"'));
  assert.ok(html.includes('src="/js/supabase.js"'));
  assert.ok(html.includes('src="/js/utils.js"'));
  assert.ok(html.includes('src="/js/audit-logs.js"'));
  assert.ok(html.includes('src="/js/app-icons.js"'));

  for (const id of [
    "auditScopeChip",
    "auditCountChip",
    "refreshAuditLogsBtn",
    "exportAuditCsvBtn",
    "auditKpiTotal",
    "auditKpiTotalSub",
    "auditKpiCreates",
    "auditKpiCreatesSub",
    "auditKpiUpdates",
    "auditKpiUpdatesSub",
    "auditKpiDeletesCard",
    "auditKpiDeletes",
    "auditKpiDeletesSub",
    "auditSearchInput",
    "auditUserInput",
    "auditModuleFilter",
    "auditActionFilter",
    "auditDateFrom",
    "auditDateTo",
    "clearAuditFilters",
    "auditFilterBadge",
    "auditActiveFilterPill",
    "auditLogsTableBody",
    "auditPageSize",
    "auditPageSummary",
    "auditPreviousPage",
    "auditNextPage",
    "auditInspectorModal",
    "closeAuditInspectorBtn",
    "auditInspectorMeta",
    "auditInspectorSummaryPill",
    "auditDiffChangedOnlyToggle",
    "auditInspectorBody",
    "auditInspectorDismissBtn",
    "toastContainer",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in html/audit-logs.html`);
  }

  const chips = html.match(/<button[^>]*class="[^"]*\baudit-chip\b[^"]*"[^>]*>/g) || [];
  assert.equal(chips.length, 12, "Expected 7 action chips + 4 date preset chips + 1 modal toggle");
  for (const chip of chips) {
    assert.match(chip, /data-no-auto-icon="true"/);
  }

  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "No inline event handlers in html/audit-logs.html");
  assert.doesNotMatch(html, /<script(?![^>]*src=)[^>]*>/i, "No inline scripts in html/audit-logs.html");
  assert.doesNotMatch(html, /javascript:/i, "No javascript: URLs in html/audit-logs.html");

  assert.match(css, /body\.audit-logs-page/);
  assert.match(css, /\.audit-kpis/);
  assert.match(css, /\.audit-controls-card/);
  assert.match(css, /\.audit-modal/);
  assert.match(css, /\.audit-diff-row--changed/);

  assert.doesNotMatch(source, /\.catch\(/);
  assert.doesNotMatch(
    source,
    /\bon(?:blur|change|click|dblclick|error|focus|input|keydown|keypress|keyup|load|mousedown|mouseup|reset|select|submit)\s*=\s*["']/i,
  );
  assert.match(source, /function getSafeAuditLogoUrl/);
  assert.match(source, /window\.getAuthContext/);
  assert.match(source, /window\.lockBodyScroll/);
  assert.match(source, /window\.unLockBodyScroll/);
  assert.match(source, /\.from\("audit_logs"\)/);
});

test("audit logs summary, date presets, field diff, CSV sanitization, and actor formatting helpers work accurately", async () => {
  const source = await readFile(path.join(projectRoot, "js", "audit-logs.js"), "utf8");

  const snippets = [
    extractTopLevelBlock(source, /const AUDIT_HIDDEN_FIELDS = new Set\(/, "]);"),
    extractTopLevelBlock(source, /const AUDIT_FIELD_LABELS = \{/, "};"),
    "const auditLogState = { lookups: new Map() };",
    extractTopLevelBlock(source, /function summarizeAuditLogs\(/),
    extractTopLevelBlock(source, /function getDatePresetRange\(/),
    extractTopLevelBlock(source, /function computeAuditFieldDiff\(/),
    extractTopLevelBlock(source, /function sanitizeAuditCsvCell\(/),
    extractTopLevelBlock(source, /function buildAuditCsvContent\(/),
    extractTopLevelBlock(source, /function getActorInitials\(/),
    extractTopLevelBlock(source, /function formatRelativeAuditTime\(/),
    extractTopLevelBlock(source, /function readableAuditFields\(/),
    extractTopLevelBlock(source, /function humanizeAuditField\(/),
    extractTopLevelBlock(source, /function formatAuditFieldValue\(/),
    extractTopLevelBlock(source, /function isUuid\(/),
    extractTopLevelBlock(source, /function auditActionLabel\(/),
    extractTopLevelBlock(source, /function auditModuleLabel\(/),
    extractTopLevelBlock(source, /function formatAuditDate\(/),
  ].join("\n\n");

  const ctx = vm.createContext({});
  vm.runInContext(
    `${snippets}
     globalThis.api = {
       summarizeAuditLogs,
       getDatePresetRange,
       computeAuditFieldDiff,
       sanitizeAuditCsvCell,
       buildAuditCsvContent,
       getActorInitials,
       formatRelativeAuditTime,
     };`,
    ctx,
  );

  const summary = ctx.api.summarizeAuditLogs(
    [
      { action: "INSERT", module: "Students", actor_id: "u1", actor_display_name: "Alice" },
      { action: "PAYMENT", module: "Finance", actor_id: "u2", actor_display_name: "Bob" },
      { action: "UPDATE", module: "Students", actor_id: "u1", actor_display_name: "Alice" },
      { action: "PROMOTE", module: "Enrollment", actor_id: "u1", actor_display_name: "Alice" },
      { action: "DELETE", module: "Grades", actor_id: "u3", actor_display_name: "Carol" },
    ],
    142,
  );
  assert.equal(summary.totalCount, 142);
  assert.equal(summary.pageRows, 5);
  assert.equal(summary.createsAndPayments, 2);
  assert.equal(summary.updatesAndMoves, 2);
  assert.equal(summary.deletesCount, 1);
  assert.equal(summary.actorsCount, 3);
  assert.equal(summary.modulesCount, 4);

  const refDate = new Date(2026, 2, 2, 12, 0, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.api.getDatePresetRange("today", refDate))), {
    from: "2026-03-02",
    to: "2026-03-02",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.api.getDatePresetRange("7d", refDate))), {
    from: "2026-02-24",
    to: "2026-03-02",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.api.getDatePresetRange("30d", refDate))), {
    from: "2026-02-01",
    to: "2026-03-02",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.api.getDatePresetRange("all", refDate))), {
    from: "",
    to: "",
  });

  const diff = ctx.api.computeAuditFieldDiff(
    {
      school_id: "11111111-1111-4111-8111-111111111111",
      password_hash: "secret",
      status: "active",
      full_name: "Mary Doe",
      legacy_note: "Old note",
    },
    {
      school_id: "11111111-1111-4111-8111-111111111111",
      status: "inactive",
      full_name: "Mary Doe",
      section_code: "B2",
    },
  );
  assert.equal(diff.changedCount, 1);
  assert.equal(diff.addedCount, 1);
  assert.equal(diff.removedCount, 1);
  assert.equal(diff.unchangedCount, 1);
  assert.equal(diff.diffCount, 3);
  assert.equal(diff.rows[0].key, "status");
  assert.equal(diff.rows[0].state, "changed");
  assert.equal(diff.rows.at(-1).key, "full_name");
  assert.equal(diff.rows.at(-1).state, "same");
  assert.equal(diff.rows.some((r) => r.key === "password_hash"), false);

  assert.equal(ctx.api.sanitizeAuditCsvCell("=SUM(A1:A2)"), `"'=SUM(A1:A2)"`);
  assert.equal(ctx.api.sanitizeAuditCsvCell('He said "ok"'), `'"He said ""ok"""'`.replace(/^'(.*)'$/, "$1"));
  const csv = ctx.api.buildAuditCsvContent([
    {
      created_at: "2026-03-02T10:30:00.000Z",
      actor_display_name: "Admin User",
      actor_role: "admin",
      module: "school settings",
      action: "UPDATE",
      description: "=Injected formula test",
      old_data: { school_name: "Old High" },
      new_data: { school_name: "New High" },
    },
  ]);
  const lines = csv.split("\r\n");
  assert.equal(lines.length, 2);
  assert.match(lines[1], /"'=Injected formula test"/);
  assert.match(lines[1], /"Schools"/);
  assert.match(lines[1], /"Update"/);
  assert.match(lines[1], /School Name: Old High -> New High/);

  assert.equal(ctx.api.getActorInitials("John Doe"), "JD");
  assert.equal(ctx.api.getActorInitials("Principal"), "PR");
  assert.equal(ctx.api.formatRelativeAuditTime(refDate.toISOString(), refDate), "Just now");
  assert.equal(
    ctx.api.formatRelativeAuditTime(new Date(refDate.getTime() - 15 * 60000).toISOString(), refDate),
    "15m ago",
  );
  assert.equal(
    ctx.api.formatRelativeAuditTime(new Date(refDate.getTime() - 3 * 3600000).toISOString(), refDate),
    "3h ago",
  );
  assert.equal(
    ctx.api.formatRelativeAuditTime(new Date(refDate.getTime() - 25 * 3600000).toISOString(), refDate),
    "Yesterday",
  );
});
