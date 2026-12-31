import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("legal page exposes modern layout, KPIs, clause search, printable sign-off, and safe patterns", async () => {
  const html = await readFile(path.join(projectRoot, "html", "legal.html"), "utf8");
  const css = await readFile(path.join(projectRoot, "css", "legal.css"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "legal.js"), "utf8");

  assert.match(html, /<body\s+class="legal-page"/);
  assert.ok(html.includes("https://fonts.googleapis.com"), "Uses valid Google Fonts preconnect URL");
  assert.match(html, /Pilot School Beta Agreement/i);
  assert.match(html, /data-print-page="true"/);

  for (const id of [
    "legalBackLink",
    "legalBackLabel",
    "legalAccessChip",
    "legalCopyLinkBtn",
    "legalSupportKpi",
    "legalSearchInput",
    "legalClearSearchBtn",
    "legalMatchCount",
    "legalTocNav",
    "legalSchoolName",
    "legalSupportContact",
    "legalSearchEmpty",
    "legalResetEmptyBtn",
    "legalSignerNameInput",
    "legalSigSchool",
    "legalSigPrincipal",
    "legalSigDate",
    "legalBackToTopBtn",
    "legal-sec-5",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in html/legal.html`);
  }

  assert.match(html, /6 Frontend \+ 7 Backend Safeguards/);
  assert.match(html, /Layer 13 · Integrity &amp; Logs/);
  assert.match(html, /Technical Configuration Note/);
  assert.match(html, /5 of 5 sections/);

  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "No inline event handlers in html/legal.html");
  assert.doesNotMatch(html, /<script(?![^>]*src=)[^>]*>/i, "No inline scripts in html/legal.html");

  assert.match(css, /body\.legal-page/);
  assert.match(css, /\.lg-kpis/);
  assert.match(css, /\.lg-layout/);
  assert.match(css, /\.lg-matrix-box/);
  assert.match(css, /\.lg-layers-grid/);
  assert.match(css, /\.lg-layer-card/);
  assert.match(css, /\.lg-tech-note/);
  assert.match(css, /\.lg-back-top-btn/);
  assert.match(css, /@media print[\s\S]*\.lg-section[\s\S]*display:\s*block\s*!important/);

  assert.doesNotMatch(source, /\.catch\(/);
  assert.doesNotMatch(
    source,
    /\bon(?:blur|change|click|dblclick|error|focus|input|keydown|keypress|keyup|load|mousedown|mouseup|reset|select|submit)\s*=\s*["']/i,
  );
  assert.match(source, /getAuthContext/);
});

test("legal helper functions resolve back destinations and filter clauses safely", async () => {
  const source = await readFile(path.join(projectRoot, "js", "legal.js"), "utf8");
  const start = source.indexOf("function resolveLegalBackDestination(");
  const end = source.indexOf("function applyLegalClauseFilter(");
  assert.ok(start !== -1 && end > start, "Pure legal helper block exists");

  const ctx = vm.createContext({});
  vm.runInContext(
    `${source.slice(start, end)}
globalThis.api = { resolveLegalBackDestination, matchesLegalClauseSearch };`,
    ctx,
  );

  const { resolveLegalBackDestination, matchesLegalClauseSearch } = ctx.api;

  assert.deepEqual(JSON.parse(JSON.stringify(resolveLegalBackDestination("subscription", false))), {
    href: "/index.html",
    label: "Back to Sign In",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(resolveLegalBackDestination("subscription", true))), {
    href: "/html/subscription.html",
    label: "Back to Subscription",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(resolveLegalBackDestination("guide", true))), {
    href: "/html/user-guide.html",
    label: "Back to User Guide",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(resolveLegalBackDestination("settings", true))), {
    href: "/html/settings.html",
    label: "Back to Settings",
  });

  assert.equal(matchesLegalClauseSearch("PostgreSQL Row-Level Security (RLS)", "rls"), true);
  assert.equal(matchesLegalClauseSearch("PostgreSQL Row-Level Security (RLS)", "tuition"), false);
  assert.equal(matchesLegalClauseSearch("Any clause", ""), true);
});
