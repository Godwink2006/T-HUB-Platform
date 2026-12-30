import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("periods page exposes modern layout, KPIs, filters, active modal contract, and safe patterns", async () => {
  const html = await readFile(path.join(projectRoot, "html", "periods.html"), "utf8");
  const css = await readFile(path.join(projectRoot, "css", "periods.css"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "periods.js"), "utf8");

  assert.match(html, /<body\s+class="periods-page"/);
  assert.ok(html.includes("https://fonts.googleapis.com"), "Uses valid Google Fonts preconnect URL");

  for (const id of [
    "prdActiveChip",
    "prdCountChip",
    "refreshPeriodsBtn",
    "addPeriod",
    "prdKpiTotal",
    "prdKpiTotalSub",
    "prdKpiActiveCard",
    "prdKpiActive",
    "prdKpiActiveSub",
    "prdKpiBreaks",
    "prdKpiBreaksSub",
    "prdKpiLevels",
    "prdKpiLevelsSub",
    "searchPeriodInput",
    "filterLevelSelect",
    "filterStatusSelect",
    "prdResetFiltersBtn",
    "prdShownPill",
    "periodsTableBody",
    "prdTableFooter",
    "prdFooterSummary",
    "periodModal",
    "closePeriodModal",
    "cancelPeriodModal",
    "periodModalTitle",
    "periodForm",
    "periodId",
    "periodFormFeedback",
    "schoolLevelSelect",
    "periodNameInput",
    "startTimeInput",
    "endTimeInput",
    "periodStatusSelect",
    "savePeriodBtn",
    "editPeriodModal",
    "closeEditPeriodModal",
    "cancelEditPeriodModal",
    "editPeriodModalTitle",
    "editPeriodForm",
    "editPeriodId",
    "editPeriodFormFeedback",
    "editSchoolLevelInput",
    "editPeriodNameInput",
    "editStartTimeInput",
    "editEndTimeInput",
    "editPeriodStatusSelect",
    "updatePeriodBtn",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in html/periods.html`);
  }

  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "No inline event handlers in html/periods.html");
  assert.doesNotMatch(html, /<script(?![^>]*src=)[^>]*>/i, "No inline scripts in html/periods.html");

  assert.match(css, /body\.periods-page/);
  assert.match(css, /\.prd-kpis/);
  assert.match(css, /\.prd-table-scroll/);
  assert.match(css, /\.prd-scope-pill/);
  assert.match(css, /\.prd-name-icon/);
  assert.match(css, /\.prd-duration-pill/);
  assert.match(css, /\.periods-status-active/);
  assert.match(css, /\.periods-status-inactive/);
  assert.match(css, /\.prd-modal-feedback/);
  assert.match(css, /\.modal-period\.active/);
  assert.match(css, /\.edit-modal-period\.active/);

  assert.doesNotMatch(source, /\.catch\(/);
  assert.doesNotMatch(source, /\son[a-z]+\s*=/i);
  assert.doesNotMatch(source, /window\.showNotification/);
  assert.match(source, /window\.showToast/);
  assert.match(source, /modal\.classList\.add\("active"\)/);
  assert.match(source, /modal\.classList\.remove\("active"\)/);
  assert.match(source, /window\.bindPageRefreshButton\("refreshPeriodsBtn",\s*async/);
});

test("periods helper functions format scopes, times, durations, filters, summaries, and DB errors", async () => {
  const source = await readFile(path.join(projectRoot, "js", "periods.js"), "utf8");
  const start = source.indexOf("const PERIOD_SCOPE_LABELS =");
  const end = source.indexOf("function showPeriodError(");
  assert.ok(start !== -1 && end > start, "Pure periods helper block exists");

  const ctx = vm.createContext({});
  vm.runInContext(
    `${source.slice(start, end)}
globalThis.api = {
  formatPeriodScopeLabel,
  isBreakPeriod,
  parseTimeToMinutes,
  formatTimeDisplay,
  formatPeriodDurationLabel,
  convert12to24,
  filterPeriodRecords,
  summarizePeriodRecords,
  getPeriodErrorMessage,
};`,
    ctx,
  );

  const {
    formatPeriodScopeLabel,
    isBreakPeriod,
    parseTimeToMinutes,
    formatTimeDisplay,
    formatPeriodDurationLabel,
    convert12to24,
    filterPeriodRecords,
    summarizePeriodRecords,
    getPeriodErrorMessage,
  } = ctx.api;

  assert.equal(formatPeriodScopeLabel("junior_primary"), "Junior Primary");
  assert.equal(
    formatPeriodScopeLabel("primary_secondary_and_high_school"),
    "Primary, Secondary & High School",
  );
  assert.equal(formatPeriodScopeLabel("Grade 10"), "Grade 10");
  assert.equal(formatPeriodScopeLabel("early_childhood"), "Early Childhood");
  assert.equal(formatPeriodScopeLabel(""), "Unassigned");

  assert.equal(isBreakPeriod({ name: "Morning Break" }), true);
  assert.equal(isBreakPeriod({ name: "Lunch Recess" }), true);
  assert.equal(isBreakPeriod({ name: "Period 1" }), false);

  assert.equal(parseTimeToMinutes("08:00:00"), 480);
  assert.equal(parseTimeToMinutes("2:30 PM"), 870);
  assert.equal(parseTimeToMinutes("25:00"), null);

  assert.equal(formatTimeDisplay("08:00:00"), "8:00 AM");
  assert.equal(formatTimeDisplay("14:15"), "2:15 PM");
  assert.equal(formatTimeDisplay("00:05"), "12:05 AM");

  assert.equal(formatPeriodDurationLabel("08:00:00", "08:35:00"), "35 mins");
  assert.equal(formatPeriodDurationLabel("10:20:00", "12:00:00"), "1h 40m");
  assert.equal(formatPeriodDurationLabel("09:00", "10:00"), "1h");
  assert.equal(formatPeriodDurationLabel("10:00", "09:00"), "—");

  assert.equal(convert12to24("08:00"), "08:00:00");
  assert.equal(convert12to24("1:45 PM"), "13:45:00");

  const samplePeriods = [
    {
      id: "p1",
      school_level: "junior_primary",
      name: "Period 1",
      start_time: "08:00:00",
      end_time: "08:35:00",
      status: "active",
    },
    {
      id: "p2",
      school_level: "junior_primary",
      name: "Morning Break",
      start_time: "09:45:00",
      end_time: "10:15:00",
      status: "active",
    },
    {
      id: "p3",
      school_level: "Grade 12",
      name: "Period 6",
      start_time: "13:15:00",
      end_time: "14:00:00",
      status: "inactive",
    },
  ];

  const byScopeLabel = filterPeriodRecords(samplePeriods, { searchTerm: "junior primary" });
  assert.equal(byScopeLabel.length, 2);

  const byTimeSearch = filterPeriodRecords(samplePeriods, { searchTerm: "2:00 PM" });
  assert.equal(byTimeSearch.length, 1);
  assert.equal(byTimeSearch[0].id, "p3");

  const byLevelAndStatus = filterPeriodRecords(samplePeriods, {
    levelFilter: "junior_primary",
    statusFilter: "active",
  });
  assert.equal(byLevelAndStatus.length, 2);

  const summary = summarizePeriodRecords(samplePeriods, byTimeSearch);
  assert.equal(summary.total, 3);
  assert.equal(summary.shown, 1);
  assert.equal(summary.activeCount, 2);
  assert.equal(summary.inactiveCount, 1);
  assert.equal(summary.breakCount, 1);
  assert.equal(summary.lessonCount, 2);
  assert.equal(summary.levelCount, 2);
  assert.equal(summary.spanLabel, "8:00 AM – 10:15 AM");

  assert.match(getPeriodErrorMessage({ code: "23P01" }, "create"), /overlap/i);
  assert.match(getPeriodErrorMessage({ code: "23505" }, "create"), /already exists/i);
  assert.match(
    getPeriodErrorMessage({ message: "tenant_active_guard blocked write" }, "update"),
    /inactive/i,
  );
  assert.match(
    getPeriodErrorMessage(
      { code: "23514", message: "This period is already referenced; only its status can be changed." },
      "update",
    ),
    /only its status can be changed/i,
  );
  assert.match(getPeriodErrorMessage({ code: "42501" }, "update"), /permission/i);
});

test("notifyPeriod and showPeriodError display toast and inline modal error alerts", async () => {
  const source = await readFile(path.join(projectRoot, "js", "periods.js"), "utf8");
  const start = source.indexOf("function escapePeriodHtml(");
  const end = source.indexOf("function formatPeriodScopeLabel(");
  const errStart = source.indexOf("function showPeriodError(");
  const errEnd = source.indexOf("function invalidatePeriodRowsCache(");
  assert.ok(start !== -1 && end > start && errStart !== -1 && errEnd > errStart);

  const toastCalls = [];
  const feedbackEl = {
    hidden: true,
    innerHTML: "",
    textContent: "",
    scrollIntoView() {},
  };
  const editModalEl = {
    classList: { contains: (cls) => cls === "active" },
  };
  const addModalEl = {
    classList: { contains: () => false },
  };

  const elements = {
    editPeriodModal: editModalEl,
    periodModal: addModalEl,
    editPeriodFormFeedback: feedbackEl,
  };

  const ctx = vm.createContext({
    window: {
      showToast(message, type) {
        toastCalls.push({ message, type });
      },
    },
    document: {
      getElementById: (id) => elements[id] || null,
    },
  });

  vm.runInContext(
    `${source.slice(start, end)}\n${source.slice(errStart, errEnd)}\nglobalThis.api = { showPeriodError, setPeriodModalFeedback, notifyPeriod };`,
    ctx,
  );

  ctx.api.showPeriodError("This period is already used by attendance; only its status can be changed.");
  assert.equal(toastCalls.length, 1);
  assert.equal(toastCalls[0].type, "error");
  assert.match(toastCalls[0].message, /only its status can be changed/i);
  assert.equal(feedbackEl.hidden, false);
  assert.match(feedbackEl.innerHTML, /only its status can be changed/i);

  ctx.api.setPeriodModalFeedback("editPeriodFormFeedback", "");
  assert.equal(feedbackEl.hidden, true);
  assert.equal(feedbackEl.textContent, "");
});
