import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("user guide page exposes modern layout, KPIs, compact view toggle, and safe patterns", async () => {
  const html = await readFile(path.join(projectRoot, "html", "user-guide.html"), "utf8");
  const css = await readFile(path.join(projectRoot, "css", "user-guide.css"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "user-guide.js"), "utf8");

  assert.match(html, /<body\s+class="user-guide-page"/);
  assert.ok(html.includes("https://fonts.googleapis.com"), "Uses valid Google Fonts preconnect URL");

  for (const id of [
    "openSetupChecklistLink",
    "ugToggleCompactBtn",
    "guideCurrentRoleLabel",
    "guideSchoolLabel",
    "ugFilterMyRoleBtn",
    "ugKpiTotal",
    "ugKpiTotalSub",
    "ugKpiRoleCard",
    "ugKpiRoleCount",
    "ugKpiRoleSub",
    "ugKpiActions",
    "ugKpiActionsSub",
    "ugKpiMatched",
    "ugKpiMatchedSub",
    "guideSearchInput",
    "guideClearSearchBtn",
    "ugResetFiltersBtn",
    "guideResultCount",
    "ugTocTopBtn",
    "guideToc",
    "guideContent",
    "ugBackToTopBtn",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in html/user-guide.html`);
  }

  const chips = html.match(/<button[^>]*class="ug-chip[^"]*"[^>]*>/g) || [];
  assert.ok(chips.length >= 10, "Retains all role and module filter chips");
  for (const chip of chips) {
    assert.match(chip, /data-no-auto-icon="true"/);
  }

  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "No inline event handlers in html/user-guide.html");
  assert.doesNotMatch(html, /<script(?![^>]*src=)[^>]*>/i, "No inline scripts in html/user-guide.html");

  assert.match(css, /body\.user-guide-page/);
  assert.match(css, /\.ug-kpis/);
  assert.match(css, /\.ug-content\.is-compact/);
  assert.match(css, /\.ug-back-top-btn/);
  assert.match(css, /@media print[\s\S]*\.ug-card-details/);

  assert.doesNotMatch(source, /\.catch\(/);
  assert.doesNotMatch(
    source,
    /\bon(?:blur|change|click|dblclick|error|focus|input|keydown|keypress|keyup|load|mousedown|mouseup|reset|select|submit)\s*=\s*["']/i,
  );
  assert.match(source, /navigator\.clipboard/);
  assert.match(source, /data-toggle-section/);
  assert.match(source, /data-copy-section/);
});

test("summarizeGuideLibrary aggregates total topics, role matches, actions, and rules", async () => {
  const source = await readFile(path.join(projectRoot, "js", "user-guide.js"), "utf8");
  const match = source.match(/function summarizeGuideLibrary\([\s\S]*?\n  \}/);
  assert.ok(match?.[0], "expected summarizeGuideLibrary helper to exist");

  const ctx = vm.createContext({});
  vm.runInContext(`${match[0]}\nglobalThis.summarize = summarizeGuideLibrary;`, ctx);

  const allSections = [
    {
      id: "s1",
      category: "getting-started",
      roles: ["admin"],
      actions: [{ name: "A" }, { name: "B" }],
      rules: ["R1"],
    },
    {
      id: "s2",
      category: "academics",
      roles: ["admin", "teacher"],
      actions: [{ name: "C" }],
      rules: ["R2", "R3"],
    },
    {
      id: "s3",
      category: "finance-library",
      roles: ["admin", "accountant"],
      actions: [{ name: "D" }, { name: "E" }, { name: "F" }],
      rules: [],
    },
  ];

  const summary = ctx.summarize(allSections, allSections.slice(0, 2), "teacher");
  assert.equal(summary.total, 3);
  assert.equal(summary.matched, 2);
  assert.equal(summary.categoryCount, 2);
  assert.equal(summary.roleCount, 1);
  assert.equal(summary.actionCount, 3);
  assert.equal(summary.ruleCount, 3);

  const adminSummary = ctx.summarize(allSections, allSections, "admin");
  assert.equal(adminSummary.roleCount, 3);
  assert.equal(adminSummary.categoryCount, 3);
  assert.equal(adminSummary.actionCount, 6);
});
