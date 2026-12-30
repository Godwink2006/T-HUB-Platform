import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("grades filters include one exact-date input and status control", async () => {
  const html = await readFile(path.join(projectRoot, "html", "grades.html"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "grades.js"), "utf8");

  for (const id of ["gradeToolbarStartDate", "gradeToolbarStatusSelect"]) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.doesNotMatch(html, /gradeToolbarEndDate/);
  assert.equal((html.match(/type="date"/g) || []).length, 1);
  assert.match(source, /if \(selectedStatus && itemStatus !== selectedStatus\) return false;/);
  assert.match(source, /if \(startDate && itemDate !== startDate\) return false;/);
  assert.doesNotMatch(source, /gradeToolbarEndDate|endDateFilter/);
});

test("grade creator identity renders name, profile photo, and staff or user ID safely", async () => {
  const source = await readFile(path.join(projectRoot, "js", "grades.js"), "utf8");
  const helperSource = [
    source.match(/function escapeGradeHtml\(value\) \{[\s\S]*?\n\}/)?.[0],
    source.match(/function renderGradeCreator\(profile\) \{[\s\S]*?\n\}/)?.[0],
  ];
  assert.ok(helperSource.every(Boolean), "creator identity helpers exist");

  const context = vm.createContext({ window: { DEFAULT_PROFILE_AVATAR: "/avatar.png" } });
  vm.runInContext(
    `${helperSource.join("\n")}\nglobalThis.render = renderGradeCreator;`,
    context,
  );

  const html = context.render(
    {
      id: "profile-1",
      full_name: "<Teacher>",
      photo_url: "/photo.png",
      teachers: { staff_id: "ST-001" },
    },
  );
  assert.match(html, /&lt;Teacher&gt;/);
  assert.match(html, /src="\/photo\.png"/);
  assert.match(html, /Staff ID: ST-001/);
  assert.doesNotMatch(html, /<Teacher>/);

  const fallback = context.render(null);
  assert.match(fallback, /Unknown/);
  assert.match(fallback, /No ID found/);

  const admin = context.render(
    { role: "admin", full_name: "School Admin", photo_url: "" },
  );
  assert.match(admin, /No ID found/);
});

test("enter and edit grade modals show the grade creator identity", async () => {
  const html = await readFile(path.join(projectRoot, "html", "grades.html"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "grades.js"), "utf8");

  assert.match(html, /id="enterGradeModalCreator"/);
  assert.match(html, /id="editModalCreator"/);
  assert.match(source, /getCurrentGradeActorMarkup\(client\)/);
  assert.match(source, /elCreator\.innerHTML = gradeCreatorMarkup/);
  assert.doesNotMatch(html, /Editing By|editModalEditor/);
});

test("grades table omits creator identity while grade detail modals retain it", async () => {
  const html = await readFile(path.join(projectRoot, "html", "grades.html"), "utf8");
  const listSource = await readFile(path.join(projectRoot, "js", "grades.js"), "utf8");
  const tableHeader = html.match(/<thead>[\s\S]*?<\/thead>/)?.[0];
  const listRenderer = listSource.match(/async function loadGradesList\(\) \{[\s\S]*?\n\}/)?.[0];

  assert.ok(tableHeader);
  assert.ok(listRenderer);
  assert.doesNotMatch(tableHeader, /Entered By/);
  assert.doesNotMatch(listRenderer, /renderGradeCreator|creatorProfiles/);
  assert.match(html, /id="viewModalCreator"/);
  assert.match(html, /id="editModalCreator"/);
  assert.doesNotMatch(html, /Editing By|editModalEditor/);
});

test("grade statuses have distinct badge colors and every grade modal is viewport constrained on mobile", async () => {
  const css = await readFile(path.join(projectRoot, "css", "grades.css"), "utf8");
  const html = await readFile(path.join(projectRoot, "html", "grades.html"), "utf8");

  assert.match(css, /\.badge-drafted\s*\{[\s\S]*?background:\s*#fef3c7/);
  assert.match(css, /\.badge-submitted\s*\{[\s\S]*?background:\s*#dcfce7/);
  assert.match(css, /@media screen and \(max-width: 768px\)[\s\S]*?\.enterGrade-modal-content,[\s\S]*?\.editGrade-modal-content[\s\S]*?max-height: 92vh/);
  assert.match(css, /\.toolbar input,[\s\S]*?flex:\s*1 1 calc\(50% - 8px\)/);
  assert.match(html, /id="viewModalCreator"/);
  assert.match(html, /id="editModalCreator"/);
});

test("semester filter restores All Semesters option in markup and dropdown rendering", async () => {
  const html = await readFile(path.join(projectRoot, "html", "grades.html"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "grades.js"), "utf8");

  assert.match(
    html,
    /<select id="gradeToolbarTermSelect"[^>]*>\s*<option value="">All Semesters<\/option>\s*<\/select>/,
  );
  assert.match(source, /new Option\("All Semesters", ""\)/);
  assert.match(source, /if \(selectedTerm === ""\) \{\s*termFilter\.value = "";/);

  const renderTermsMatch = source.match(/const renderTerms = \(\) => \{[\s\S]*?\n    \};/);
  assert.ok(renderTermsMatch?.[0], "renderTerms helper exists");

  const createSelect = (initialOptions = []) => {
    const select = {
      options: initialOptions,
      _value: initialOptions[0]?.value ?? "",
      disabled: true,
      selectedIndex: 0,
      get value() {
        return this._value;
      },
      set value(v) {
        const idx = this.options.findIndex((o) => String(o.value) === String(v));
        if (idx >= 0) {
          this.selectedIndex = idx;
          this._value = String(v);
        }
      },
      get selectedOptions() {
        return this.options[this.selectedIndex] ? [this.options[this.selectedIndex]] : [];
      },
      replaceChildren(...opts) {
        this.options = opts;
        this.selectedIndex = 0;
        this._value = opts[0]?.value ?? "";
      },
    };
    return select;
  };

  const termFilter = createSelect([{ textContent: "All Semesters", value: "" }]);
  const yearFilter = createSelect([{ textContent: "2026-2027", value: "y2" }]);
  const terms = [
    { id: "t1", name: "1st Semester", academic_year_id: "y1", status: "Inactive" },
    { id: "t2", name: "2nd Semester", academic_year_id: "y1", status: "Inactive" },
    { id: "t3", name: "1st Semester", academic_year_id: "y2", status: "Active" },
    { id: "t4", name: "2nd Semester", academic_year_id: "y2", status: "Inactive" },
  ];

  const ctx = vm.createContext({
    termFilter,
    yearFilter,
    terms,
    isGradeLookupActive: (status) => String(status || "").trim().toLowerCase() === "active",
    Option: function (text, value) {
      return { textContent: String(text), value: String(value) };
    },
  });
  vm.runInContext(`${renderTermsMatch[0]}\nglobalThis.renderTerms = renderTerms;`, ctx);

  ctx.renderTerms();
  assert.equal(termFilter.disabled, false);
  assert.equal(termFilter.options[0].textContent, "All Semesters");
  assert.equal(termFilter.options[0].value, "");
  assert.equal(termFilter.value, "");
  assert.deepEqual(
    termFilter.options.map((o) => [o.textContent, o.value]),
    [
      ["All Semesters", ""],
      ["1st Semester", "t3"],
      ["2nd Semester", "t4"],
    ],
  );

  termFilter.value = "t3";
  yearFilter.options = [{ textContent: "2025-2026", value: "y1" }];
  yearFilter.value = "y1";
  ctx.renderTerms();
  assert.equal(termFilter.value, "t1");

  termFilter.value = "";
  yearFilter.options = [{ textContent: "2026-2027", value: "y2" }];
  yearFilter.value = "y2";
  ctx.renderTerms();
  assert.equal(termFilter.value, "");
});

test("gradebook calculates student percentages and renders selected student percentage summary safely", async () => {
  const html = await readFile(path.join(projectRoot, "html", "grades.html"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "grades.js"), "utf8");

  assert.match(html, /id="gradebookStudentSelect"/);
  assert.match(html, /id="gradebookStudentSummary"/);

  const helperNames = [
    "escapeGradeHtml",
    "getGradebookSessionMax",
    "formatGradebookPoints",
    "formatGradebookPercentage",
    "summarizeGradebookSessions",
    "renderGradebookStudentSummaryHtml",
    "resetGradebookStudentControls",
    "updateGradebookStudentSelection",
    "renderGradebookView",
  ];
  const extracted = helperNames.map((name) => {
    const match = source.match(new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`));
    assert.ok(match?.[0], `expected helper ${name} to exist`);
    return match[0];
  });

  function createOption(text, value) {
    return { textContent: String(text), value: String(value) };
  }
  const createRowEl = (studentId) => {
    const classes = new Set();
    const attrs = new Map();
    return {
      dataset: { studentId },
      classList: {
        toggle: (cls, force) => (force ? classes.add(cls) : classes.delete(cls)),
        contains: (cls) => classes.has(cls),
      },
      setAttribute: (k, v) => attrs.set(k, v),
      getAttribute: (k) => attrs.get(k),
    };
  };

  let renderedRows = [];
  const elements = {
    gradebookHead: { innerHTML: "" },
    gradebookBody: {
      _innerHTML: "",
      get innerHTML() {
        return this._innerHTML;
      },
      set innerHTML(val) {
        this._innerHTML = val;
        renderedRows = [...val.matchAll(/data-student-id="([^"]+)"/g)].map((m) =>
          createRowEl(m[1]),
        );
      },
      querySelectorAll: () => renderedRows,
    },
    gradebookHint: { textContent: "" },
    gradebookStudentSelect: {
      options: [],
      value: "",
      disabled: true,
      replaceChildren(...opts) {
        this.options = opts;
      },
    },
    gradebookStudentSummary: {
      innerHTML: "",
      hidden: true,
    },
  };

  const context = vm.createContext({
    Option: function (text, value) {
      return createOption(text, value);
    },
    document: {
      getElementById: (id) => elements[id] || null,
    },
  });

  vm.runInContext(
    `
      let selectedGradebookStudentId = "";
      let currentGradebookSummary = null;
      ${extracted.join("\n")}
      globalThis.api = {
        getGradebookSessionMax,
        formatGradebookPoints,
        formatGradebookPercentage,
        summarizeGradebookSessions,
        renderGradebookStudentSummaryHtml,
        renderGradebookView,
        updateGradebookStudentSelection,
      };
    `,
    context,
  );

  const sessions = [
    {
      id: "s1",
      status: "submitted",
      assessment_categories: { name: "Quiz", marks: 20 },
      assessments: { name: "1st Period", maximum_marks: 100 },
      grade_records: [
        {
          student_id: "stu-1",
          score: 18,
          students: { student_id: "ST-1", profiles: { full_name: "Alice <One>" } },
        },
        {
          student_id: "stu-2",
          score: 0,
          students: { student_id: "ST-2", profiles: { full_name: "Bob Two" } },
        },
      ],
    },
    {
      id: "s2",
      status: "drafted",
      assessment_categories: { name: "Exam", marks: 80 },
      assessments: { name: "1st Period", maximum_marks: 100 },
      grade_records: [
        {
          student_id: "stu-1",
          score: 67,
          students: { student_id: "ST-1", profiles: { full_name: "Alice <One>" } },
        },
      ],
    },
  ];

  context.api.renderGradebookView(sessions, "");

  assert.match(elements.gradebookHead.innerHTML, /<th>Points<\/th><th>Percentage<\/th>/);
  assert.match(elements.gradebookBody.innerHTML, /85 \/ 100/);
  assert.match(elements.gradebookBody.innerHTML, /85%/);
  assert.match(elements.gradebookBody.innerHTML, /0 \/ 100/);
  assert.match(elements.gradebookBody.innerHTML, /0%/);
  assert.match(elements.gradebookBody.innerHTML, /Alice &lt;One&gt;/);
  assert.doesNotMatch(elements.gradebookBody.innerHTML, /Alice <One>/);
  assert.equal(elements.gradebookStudentSelect.disabled, false);
  assert.equal(elements.gradebookStudentSelect.options.length, 3);
  assert.equal(elements.gradebookStudentSelect.options[0].value, "");
  assert.match(elements.gradebookHint.textContent, /Class average: 42\.5%/);
  assert.equal(elements.gradebookStudentSummary.hidden, true);

  context.api.updateGradebookStudentSelection("stu-2");
  assert.equal(elements.gradebookStudentSummary.hidden, false);
  assert.equal(elements.gradebookStudentSelect.value, "stu-2");
  assert.equal(renderedRows[1].classList.contains("gradebook-row-selected"), true);
  assert.match(elements.gradebookStudentSummary.innerHTML, /Bob Two/);
  assert.match(elements.gradebookStudentSummary.innerHTML, /0 \/ 100/);
  assert.match(elements.gradebookStudentSummary.innerHTML, /0%/);
  assert.match(elements.gradebookStudentSummary.innerHTML, /Graded Avg \(0 \/ 20\)/);
  assert.match(elements.gradebookStudentSummary.innerHTML, /1 \/ 2/);

  context.api.updateGradebookStudentSelection("stu-1");
  assert.equal(elements.gradebookStudentSelect.value, "stu-1");
  assert.equal(renderedRows[0].classList.contains("gradebook-row-selected"), true);
  assert.equal(renderedRows[1].classList.contains("gradebook-row-selected"), false);
  assert.match(elements.gradebookStudentSummary.innerHTML, /Alice &lt;One&gt;/);
  assert.match(elements.gradebookStudentSummary.innerHTML, /85 \/ 100/);
  assert.match(elements.gradebookStudentSummary.innerHTML, /85%/);
  assert.doesNotMatch(elements.gradebookStudentSummary.innerHTML, /Graded Avg/);
  assert.match(elements.gradebookStudentSummary.innerHTML, /2 \/ 2/);

  context.api.updateGradebookStudentSelection("");
  assert.equal(elements.gradebookStudentSummary.hidden, true);
  assert.equal(renderedRows[0].classList.contains("gradebook-row-selected"), false);
});

test("grade notifications omit student scores and marks", async () => {
  const source = await readFile(path.join(projectRoot, "js", "grades.js"), "utf8");
  const helperFn = source.match(
    /^function buildGradeNotificationContent\([\s\S]*?^\}\r?$/m,
  )?.[0];
  assert.ok(helperFn, "buildGradeNotificationContent helper exists");

  const context = vm.createContext({});
  vm.runInContext(
    `${helperFn}\nglobalThis.buildGradeNotificationContent = buildGradeNotificationContent;`,
    context,
  );

  const posted = context.buildGradeNotificationContent("posted", "Mathematics", "Quiz");
  assert.equal(posted.title, "New Grade Posted");
  assert.equal(posted.message, "A new grade for Mathematics (Quiz) has been posted.");
  assert.doesNotMatch(posted.message, /Score|marks|\d/i);

  const updated = context.buildGradeNotificationContent("updated", "English", "Exam");
  assert.equal(updated.title, "Grade Updated");
  assert.equal(updated.message, "Your grade for English (Exam) has been updated.");
  assert.doesNotMatch(updated.message, /Score|marks|\d/i);

  const fallback = context.buildGradeNotificationContent("posted");
  assert.equal(fallback.message, "A new grade has been posted.");

  assert.doesNotMatch(source, /Score:\s*\$\{record\.score\}|New Score:\s*\$\{scoreText\}/);
});

test("upgraded grades workspace markup, class pills, and KPI summary helper work", async () => {
  const html = await readFile(path.join(projectRoot, "html", "grades.html"), "utf8");
  const css = await readFile(path.join(projectRoot, "css", "grades.css"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "grades.js"), "utf8");

  assert.match(html, /<body\s+class="grades-page"/);
  for (const id of [
    "gradesScopeChip",
    "refreshGradesBtn",
    "gradesKpiTotal",
    "gradesKpiSubmitted",
    "gradesKpiDrafts",
    "gradesKpiStudents",
    "clearGradeFiltersBtn",
    "gradesTableSummary",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in html/grades.html`);
  }

  assert.match(css, /body\.grades-page/);
  assert.match(css, /\.grades-kpis/);
  assert.match(css, /\.grades-class-pill/);

  assert.match(source, /grades-class-pill/);

  const summaryFn = source.match(
    /function summarizeGradeSessionRows\(list = \[\]\) \{[\s\S]*?\r?\n\}/,
  )?.[0];
  assert.ok(summaryFn, "summarizeGradeSessionRows helper exists");

  const ctx = vm.createContext({});
  vm.runInContext(
    `${summaryFn}\nglobalThis.summarize = summarizeGradeSessionRows;`,
    ctx,
  );

  assert.deepEqual(
    { ...ctx.summarize([]) },
    {
      total: 0,
      submitted: 0,
      drafted: 0,
      totalStudents: 0,
    },
  );

  assert.deepEqual(
    {
      ...ctx.summarize([
        { status: "submitted", _studentCount: 30 },
        { status: "Drafted", _studentCount: 25 },
        { status: "draft", _studentCount: 10 },
        { status: "Submitted" },
      ]),
    },
    {
      total: 4,
      submitted: 2,
      drafted: 2,
      totalStudents: 65,
    },
  );
});
