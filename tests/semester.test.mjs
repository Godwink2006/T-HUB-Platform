import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("semester page exposes modern layout, KPIs, filters, modal accessibility, and safe queries", async () => {
  const html = await readFile(path.join(projectRoot, "html", "semester.html"), "utf8");
  const css = await readFile(path.join(projectRoot, "css", "semester.css"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "semester.js"), "utf8");

  assert.match(html, /<body\s+class="semester-page"/);
  assert.ok(html.includes('href="/css/semester.css"'), "Loads dedicated semester stylesheet");
  assert.ok(html.includes("https://fonts.googleapis.com"), "Uses valid Google Fonts preconnect URL");

  for (const id of [
    "semActiveChip",
    "semCountChip",
    "refreshSemestersBtn",
    "addTerm",
    "semKpiActiveCard",
    "semKpiActiveName",
    "semKpiActiveWindow",
    "semKpiTotal",
    "semKpiYears",
    "semSearchInput",
    "semYearFilter",
    "semStatusFilter",
    "semResetFiltersBtn",
    "semShownPill",
    "semTableFooter",
    "semFooterSummary",
    "termModal",
    "termForm",
    "addAcademicYearSelect",
    "addSemesterNameSelect",
    "addStartDate",
    "addEndDate",
    "addStatusSelect",
    "closeTermModal",
    "cancelTermModal",
    "editTermModal",
    "editTermForm",
    "editAcademicYearSelect",
    "editSemesterNameSelect",
    "editStartDate",
    "editEndDate",
    "editStatusSelect",
    "closeEditTermModal",
    "cancelEditTermModal",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in html/semester.html`);
  }

  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "No inline event handlers in html/semester.html");
  assert.doesNotMatch(html, /<script(?![^>]*src=)[^>]*>/i, "No inline scripts in html/semester.html");

  assert.match(css, /body\.semester-page/);
  assert.match(css, /\.sem-kpis/);
  assert.match(css, /\.sem-controls-bar/);
  assert.match(css, /\.sem-table-scroll/);
  assert.match(css, /\.terms-status-active/);
  assert.match(css, /\.terms-status-inactive/);

  assert.doesNotMatch(source, /\.catch\(/);
  assert.doesNotMatch(source, /\son[a-z]+\s*=/i);
  assert.match(source, /window\.bindPageRefreshButton\("refreshSemestersBtn",\s*refreshSemestersPage\)/);
  assert.match(source, /validateTermDates/);
  assert.match(source, /handleSingleActiveStatus/);
});

test("filterSemesterRecords and duration/summary helpers compute metrics and filters accurately", async () => {
  const source = await readFile(path.join(projectRoot, "js", "semester.js"), "utf8");

  const start = source.indexOf("function parseIsoDateUtcMs(dateString)");
  const end = source.indexOf("function getSemesterFilterValues()");
  assert.ok(start !== -1 && end > start, "Pure semester helper block exists");

  const script = [
    source.slice(start, end),
    "globalThis.api = { computeSemesterDurationDays, formatSemesterDurationLabel, formatDate, filterSemesterRecords, summarizeSemesterRecords };",
  ].join("\n\n");

  const ctx = vm.createContext({});
  vm.runInContext(script, ctx);

  assert.equal(ctx.api.computeSemesterDurationDays("2026-09-01", "2026-09-30"), 30);
  assert.equal(ctx.api.computeSemesterDurationDays("2026-09-30", "2026-09-01"), null);
  assert.equal(ctx.api.formatSemesterDurationLabel("2026-09-01", "2026-09-30"), "30 days · 4 wks");
  assert.equal(ctx.api.formatDate("invalid"), "N/A");

  const sampleTerms = [
    {
      id: "t1",
      name: "1st Semester",
      academic_year_id: "y1",
      academic_years: { year_label: "2026/2027" },
      start_date: "2026-09-01",
      end_date: "2027-01-20",
      status: "Active",
    },
    {
      id: "t2",
      name: "2nd Semester",
      academic_year_id: "y1",
      academic_years: { year_label: "2026/2027" },
      start_date: "2027-02-01",
      end_date: "2027-06-15",
      status: "Inactive",
    },
    {
      id: "t3",
      name: "2nd Semester",
      academic_year_id: "y0",
      academic_years: { year_label: "2025/2026" },
      start_date: "2026-02-01",
      end_date: "2026-06-15",
      status: "Inactive",
    },
  ];

  assert.equal(ctx.api.filterSemesterRecords(sampleTerms, {}).length, 3);
  assert.equal(
    ctx.api.filterSemesterRecords(sampleTerms, { academicYearId: "y1" }).length,
    2,
  );
  assert.equal(
    ctx.api.filterSemesterRecords(sampleTerms, { status: "Active" }).length,
    1,
  );
  assert.equal(
    ctx.api.filterSemesterRecords(sampleTerms, { query: "2025/2026" }).length,
    1,
  );

  const summary = ctx.api.summarizeSemesterRecords(
    sampleTerms,
    new Date(Date.UTC(2026, 11, 29)),
  );
  assert.equal(summary.total, 3);
  assert.equal(summary.activeCount, 1);
  assert.equal(summary.inactiveCount, 2);
  assert.equal(summary.academicYearCount, 2);
  assert.equal(summary.activeTerm?.id, "t1");
  assert.match(summary.activeWindowLabel, /Sep 1, 2026 – Jan 20, 2027/);
  assert.match(summary.activeProgressLabel, /In progress · 22 days remaining/);
});

test("modal close buttons use clean xmark icons and app-icons ignores symbol-only close buttons", async () => {
  const semesterHtml = await readFile(path.join(projectRoot, "html", "semester.html"), "utf8");
  const appIconsSource = await readFile(path.join(projectRoot, "js", "app-icons.js"), "utf8");

  assert.match(
    semesterHtml,
    /id="closeTermModal"[^>]*>[\s\r\n]*<i class="fa-solid fa-xmark" aria-hidden="true"><\/i>[\s\r\n]*<\/button>/,
  );
  assert.match(
    semesterHtml,
    /id="closeEditTermModal"[^>]*>[\s\r\n]*<i class="fa-solid fa-xmark" aria-hidden="true"><\/i>[\s\r\n]*<\/button>/,
  );

  const prepended = [];
  const createBtn = (label, text) => ({
    textContent: text,
    querySelector: () => null,
    hasAttribute: () => false,
    getAttribute: (name) => (name === "aria-label" ? label : null),
    prepend(icon) {
      prepended.push({ label, className: icon.className });
    },
  });

  const timesEditClose = createBtn("Close Edit Semester modal", "×");
  const unlabeledClose = createBtn("Close Edit Class modal", "");
  const editButton = createBtn(null, "Edit");

  const doc = {
    matches: () => false,
    querySelectorAll: () => [timesEditClose, unlabeledClose, editButton],
    createElement: () => ({
      className: "",
      setAttribute() {},
    }),
    addEventListener() {},
  };

  const ctx = vm.createContext({ document: doc });
  vm.runInContext(appIconsSource, ctx);
  ctx.addAppActionIcons(doc);

  assert.equal(
    prepended.some((entry) => entry.label === "Close Edit Semester modal"),
    false,
    "Should not inject an extra icon onto × close button",
  );
  const unlabeledEntry = prepended.find((entry) => entry.label === "Close Edit Class modal");
  assert.ok(unlabeledEntry, "Empty close button should receive close icon");
  assert.match(unlabeledEntry.className, /fa-xmark/);
  assert.doesNotMatch(unlabeledEntry.className, /fa-pen-to-square/);

  const editEntry = prepended.find((entry) => entry.label === null);
  assert.ok(editEntry);
  assert.match(editEntry.className, /fa-pen-to-square/);
});
