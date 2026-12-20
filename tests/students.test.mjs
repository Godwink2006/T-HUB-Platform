import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function extractBatchHelpers(source) {
  const eligStart = source.indexOf("function isEligibleClassName(");
  const eligEnd = source.indexOf("function compressToBase64(");
  const batchStart = source.indexOf("// BATCH STUDENT IMPORT");
  const batchEnd = source.indexOf("async function invokeCreateStudentApi(");
  assert.ok(eligStart >= 0 && eligEnd > eligStart, "expected eligibility helpers");
  assert.ok(batchStart >= 0 && batchEnd > batchStart, "expected batch student import helper block");
  return `${source.slice(eligStart, eligEnd)}\n${source.slice(batchStart, batchEnd)}`;
}

test("student batch import markup includes modern editable review modal controls and crisp close button", async () => {
  const html = await readFile(path.join(projectRoot, "html", "students.html"), "utf8");

  assert.match(html, /id="batchImportModal"[^>]*class="modal-student batch-import-modal"/);
  assert.match(html, /id="closeBatchImportModal"[^>]*aria-label="Close"[^>]*data-no-auto-icon/);
  assert.match(html, /id="batchImportErrorBanner"/);
  assert.match(html, /id="downloadStudentTemplateBtn"/);
  assert.match(html, /id="batchCsvFileInput"/);
  assert.match(html, /id="batchPhotosFileInput"/);
  assert.match(html, /<th>Photo<\/th>/);
  assert.match(html, /id="addBatchStudentRowBtn"/);
  assert.match(html, /id="removeInvalidBatchRowsBtn"/);
  assert.match(html, /id="filterBatchErrorsBtn"/);
  assert.match(html, /id="applyBatchDefaultsBtn"/);
});

test("smart student CSV template uses active year, naturally sorted active classes, and unique non-colliding IDs", async () => {
  const source = await readFile(path.join(projectRoot, "js", "students.js"), "utf8");
  const ctx = vm.createContext({
    cachedClasses: [],
    cachedAcademicYears: [],
  });
  vm.runInContext(extractBatchHelpers(source), ctx);

  const template = ctx.buildStudentTemplateData({
    years: [
      { id: "y-old", year_label: "2025/2026", status: "Inactive" },
      { id: "y-act", year_label: "2026/2027", status: "Active" },
    ],
    classes: [
      { id: "c10", name: "Grade 10", status: "active" },
      { id: "c1", name: "Grade 1", status: "active" },
      { id: "c0", name: "ABC", status: "active" },
      { id: "cx", name: "Graduated", status: "inactive" },
    ],
    existingStudentIds: new Set(["st-1001", "st-1002"]),
    today: "2026-09-01",
  });

  assert.equal(template.yearLabel, "2026/2027");
  assert.equal(template.classCount, 3);
  assert.equal(template.filename, "students-import-template-2026-2027.csv");
  assert.deepEqual(
    JSON.parse(JSON.stringify(template.rows.map((r) => r.class_name))),
    ["ABC", "Grade 1", "Grade 10"],
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(template.rows.map((r) => r.student_id))),
    ["ST-1003", "ST-1004", "ST-1005"],
  );
  assert.equal(template.rows[0].email, "");
  assert.equal(template.rows[0].password, "");
  assert.match(template.rows[2].email, /@school\.edu$/);
  assert.ok(template.rows[2].password.length >= 6);
});

test("student batch parser, date/gender/status normalization, defaults, and validation handle messy CSVs safely", async () => {
  const source = await readFile(path.join(projectRoot, "js", "students.js"), "utf8");
  const ctx = vm.createContext({
    cachedClasses: [],
    cachedAcademicYears: [],
  });
  vm.runInContext(extractBatchHelpers(source), ctx);

  // Date & quote validation
  assert.equal(ctx.normalizeBatchDate("2026-02-30"), null);
  assert.equal(ctx.normalizeBatchDate("2012-04-15"), "2012-04-15");
  assert.equal(ctx.normalizeBatchDate("15/04/2012"), "2012-04-15");
  assert.equal(ctx.normalizeBatchGender("f"), "Female");
  assert.equal(ctx.normalizeBatchGender("alien"), null);
  assert.equal(ctx.normalizeBatchStatus("active"), "Active");
  assert.equal(ctx.normalizeBatchStatus("paused"), null);
  assert.throws(() => ctx.parseDelimitedText('student_id,first_name\n"ST-1,Martha'), /unclosed quoted/i);

  const classes = [
    { id: "c7", name: "Grade 7" },
    { id: "c10", name: "Grade 10" },
  ];
  const academicYears = [{ id: "y1", year_label: "2026/2027" }];

  // Load messy CSV with unknown class, impossible DOB, invalid gender, missing email/password for Grade 10, duplicate ID
  const rawCsv = [
    "student_id,first_name,last_name,gender,date_of_birth,class_name,academic_year,admission_date,status,email,password",
    "ST-10,Martha,Kollie,f,2012-05-10,,2026/2027,,,",
    "ST-10,Joseph,Weah,unknown,2010-02-30,Unknown Grade,2026/2027,2026-09-01,Active,,",
    "ST-11,Grace,Toe,Female,2009-08-20,Grade 10,2026/2027,2026-09-01,Active,bad-email,123",
  ].join("\n");

  const rows = ctx.buildStudentPreviewRowsFromDelimitedText(
    rawCsv,
    { classes, academicYears },
    {
      classId: "c7",
      academicYearId: "y1",
      admissionDate: "2026-09-01",
      status: "Active",
      password: "",
    },
  );
  assert.equal(rows.length, 3);
  assert.equal(rows[0].classValue, "c7");
  assert.equal(rows[0].genderRaw, "Female");
  assert.equal(rows[1].classValue, "__raw__:Unknown Grade");
  assert.equal(rows[1].dobRaw, "2010-02-30");

  // Validate flags issues across rows without dropping any row
  const res = ctx.validateEditableStudentRows(rows, {
    classes,
    academicYears,
    existingStudentIds: new Set(["st-existing"]),
  });
  assert.equal(res.valid, false);
  assert.equal(res.readyCount, 1);
  assert.equal(res.errorCount, 2);

  assert.equal(res.rowResults[1].fieldErrors.has("studentId"), true);
  assert.equal(res.rowResults[1].fieldErrors.has("genderRaw"), true);
  assert.equal(res.rowResults[1].fieldErrors.has("dobRaw"), true);
  assert.equal(res.rowResults[1].fieldErrors.has("classValue"), true);
  assert.equal(res.rowResults[2].fieldErrors.has("email"), true);
  assert.equal(res.rowResults[2].fieldErrors.has("password"), true);

  // Applying defaults fills blank cells without clobbering existing values
  rows[2].password = "";
  const updated = ctx.applyBatchDefaultsToRows(
    rows,
    { password: "DefaultPass123" },
    classes,
  );
  assert.equal(updated, 1);
  assert.equal(rows[2].password, "DefaultPass123");
});

test("student batch photo matcher and validator handle filename hints, IDs, full names, and photo errors", async () => {
  const source = await readFile(path.join(projectRoot, "js", "students.js"), "utf8");
  const ctx = vm.createContext({
    cachedClasses: [],
    cachedAcademicYears: [],
  });
  vm.runInContext(extractBatchHelpers(source), ctx);

  assert.equal(ctx.validateBatchPhotoFile({ name: "a.jpg", type: "image/jpeg", size: 1024 }), "");
  assert.match(ctx.validateBatchPhotoFile({ name: "doc.pdf", type: "application/pdf", size: 1024 }), /image file/i);
  assert.match(ctx.validateBatchPhotoFile({ name: "huge.png", type: "image/png", size: 12 * 1024 * 1024 }), /10 MB/i);

  const classes = [{ id: "c7", name: "Grade 7" }];
  const academicYears = [{ id: "y1", year_label: "2026/2027" }];
  const csv = [
    "student_id,first_name,last_name,gender,date_of_birth,class_name,academic_year,photo_file",
    "ST-201,Alice,Johnson,Female,2012-03-01,Grade 7,2026/2027,custom_alice.png",
    "ST-202,Bob,Williams,Male,2012-06-12,Grade 7,2026/2027,",
    "ST-203,Clara,Davis,Female,2012-08-22,Grade 7,2026/2027,",
  ].join("\n");

  const rows = ctx.buildStudentPreviewRowsFromDelimitedText(
    csv,
    { classes, academicYears },
    { admissionDate: "2026-09-01", status: "Active" },
  );
  assert.equal(rows[0].photoHint, "custom_alice.png");

  const files = [
    { name: "custom_alice.png", type: "image/png", size: 2000 },
    { name: "st_202.jpg", type: "image/jpeg", size: 3000 },
    { name: "Clara Davis.webp", type: "image/webp", size: 2500 },
    { name: "stray-image.jpg", type: "image/jpeg", size: 1500 },
  ];
  const matched = ctx.matchPhotoFilesToStudentRows(files, rows);
  assert.deepEqual(
    JSON.parse(JSON.stringify(matched.matches.map((m) => ({ rowIndex: m.rowIndex, name: m.file.name })))),
    [
      { rowIndex: 0, name: "custom_alice.png" },
      { rowIndex: 1, name: "st_202.jpg" },
      { rowIndex: 2, name: "Clara Davis.webp" },
    ],
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(matched.unmatched.map((f) => f.name))),
    ["stray-image.jpg"],
  );

  rows[0].photoDataUrl = "data:image/jpeg;base64,abc123";
  rows[1].photoError = "Choose an image file (JPG, PNG, or WebP).";
  const res = ctx.validateEditableStudentRows(rows, {
    classes,
    academicYears,
    existingStudentIds: new Set(),
  });
  assert.equal(res.valid, false);
  assert.equal(res.rowResults[0].payload.photo, "data:image/jpeg;base64,abc123");
  assert.equal(res.rowResults[1].fieldErrors.has("photo"), true);
  assert.equal(res.rowResults[2].payload.photo, null);
});

test("student batch modal defers import until validation passes, supports inline edit, add row, remove invalid, and invokes API", async () => {
  const source = await readFile(path.join(projectRoot, "js", "students.js"), "utf8");
  const helpers = extractBatchHelpers(source);
  const domStart = source.indexOf("async function invokeCreateStudentApi");
  const batchDomSection = source.slice(domStart);

  const makeEl = (tagName = "div", id = "") => {
    const classes = new Set();
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    const el = {
      id,
      tagName: tagName.toUpperCase(),
      children,
      dataset: {},
      style: {},
      hidden: false,
      disabled: false,
      _textContent: "",
      _innerHTML: "",
      _value: "",
      options: [],
      selectedIndex: 0,
      files: [],
      className: "",
      classList: {
        add: (...names) => names.forEach((n) => classes.add(n)),
        remove: (...names) => names.forEach((n) => classes.delete(n)),
        toggle: (n, force) => {
          const shouldAdd = force !== undefined ? Boolean(force) : !classes.has(n);
          if (shouldAdd) classes.add(n);
          else classes.delete(n);
          return shouldAdd;
        },
        contains: (n) => classes.has(n),
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => attrs.get(k) ?? null,
      addEventListener: (evt, fn) => {
        if (!listeners.has(evt)) listeners.set(evt, []);
        listeners.get(evt).push(fn);
      },
      dispatchEvent: async (evt) => {
        for (const fn of listeners.get(evt.type) || []) {
          await fn(evt);
        }
      },
      add: (opt) => {
        el.options.push(opt);
        if (el.options.length === 1) el._value = opt.value;
      },
      append: (...nodes) => children.push(...nodes),
      appendChild: (node) => {
        children.push(node);
        return node;
      },
      replaceChildren: (...nodes) => {
        children.length = 0;
        children.push(...nodes);
      },
      focus: () => {},
      scrollIntoView: () => {},
      get textContent() {
        return el._textContent;
      },
      set textContent(v) {
        el._textContent = String(v);
      },
      get innerHTML() {
        return el._innerHTML;
      },
      set innerHTML(v) {
        el._innerHTML = String(v);
      },
      get value() {
        return el._value;
      },
      set value(v) {
        el._value = String(v);
      },
      querySelectorAll: (selector) => {
        const results = [];
        const walk = (node) => {
          for (const child of node.children || []) {
            if (selector === ".is-invalid" && child.classList?.contains("is-invalid")) {
              results.push(child);
            } else if (selector === "[data-field]" && child.dataset?.field) {
              results.push(child);
            }
            walk(child);
          }
        };
        walk(el);
        return results;
      },
      querySelector: (selector) => {
        if (selector.startsWith(".")) {
          const cls = selector.slice(1);
          const walkCls = (node) => {
            for (const child of node.children || []) {
              if (String(child.className || "").split(/\s+/).includes(cls)) return child;
              const found = walkCls(child);
              if (found) return found;
            }
            return null;
          };
          return walkCls(el);
        }
        const attrMatches = [...selector.matchAll(/\[([^=\]]+)="([^"]+)"\]/g)];
        if (!attrMatches.length) return null;
        const walk = (node) => {
          for (const child of node.children || []) {
            const ok = attrMatches.every(([, attrName, attrVal]) => {
              const camel = attrName.replace(/^data-/, "").replace(/-([a-z])/g, (_, c) => c.toUpperCase());
              return child.dataset?.[camel] === attrVal;
            });
            if (ok) return child;
            const found = walk(child);
            if (found) return found;
          }
          return null;
        };
        return walk(el);
      },
    };
    return el;
  };

  const ids = [
    "batchImportStudentsBtn",
    "batchImportModal",
    "closeBatchImportModal",
    "cancelBatchImportBtn",
    "batchImportSummary",
    "batchImportErrorBanner",
    "batchDefaultClass",
    "batchDefaultAcademicYear",
    "batchDefaultAdmissionDate",
    "batchDefaultStatus",
    "batchPasswordGroup",
    "batchDefaultPassword",
    "applyBatchDefaultsBtn",
    "downloadStudentTemplateBtn",
    "batchCsvFileInput",
    "batchPhotosFileInput",
    "toggleBatchPasteBtn",
    "toggleBatchDefaultsBtn",
    "batchDefaultsPanel",
    "batchPastePanel",
    "clearBatchInputBtn",
    "batchPasteInput",
    "loadBatchPasteBtn",
    "appendBatchPasteBtn",
    "batchSummaryBar",
    "filterBatchErrorsBtn",
    "removeInvalidBatchRowsBtn",
    "batchPreviewBody",
    "addBatchStudentRowBtn",
    "batchProgressWrap",
    "batchProgressText",
    "batchProgressCounts",
    "batchProgressBar",
    "batchResultActions",
    "downloadFailedBatchBtn",
    "startBatchImportBtn",
  ];
  const elements = Object.fromEntries(ids.map((id) => [id, makeEl("div", id)]));
  const docListeners = new Map();
  const createdPayloads = [];
  const toasts = [];

  const ctx = vm.createContext({
    cachedClasses: [{ id: "c7", name: "Grade 7", status: "active" }],
    cachedAcademicYears: [{ id: "y1", year_label: "2026/2027", status: "Active" }],
    DEFAULT_AVATAR: "data:image/svg+xml;base64,default-avatar",
    compressToBase64: async (file) =>
      file?._corrupt ? null : `data:image/jpeg;base64,compressed_${file.name}`,
    escapeHTML: (s) => String(s),
    showToast: (msg, type) => toasts.push({ msg, type }),
    showStudentError: (err) => { throw err; },
    lockBodyScroll: () => {},
    unLockBodyScroll: () => {},
    loadStudentsTable: async () => {},
    Option: function (text, value) {
      return { textContent: String(text), value: String(value) };
    },
    window: {
      getAuthContext: async () => ({ schoolId: "s1" }),
      invalidateSupabaseReadCache: async () => {},
    },
    supabaseClient: {
      auth: {
        getSession: async () => ({ data: { session: { access_token: "tok" } }, error: null }),
      },
      functions: {
        invoke: async (name, opts) => {
          assert.equal(name, "create-student");
          createdPayloads.push(opts.body);
          return { data: { success: true }, error: null };
        },
      },
      from: (table) => ({
        select() { return this; },
        eq() { return this; },
        order() { return this; },
        then(resolve) {
          if (table === "students") return resolve({ data: [{ student_id: "ST-001" }], error: null });
          if (table === "classes") return resolve({ data: [{ id: "c7", name: "Grade 7", status: "active" }], error: null });
          if (table === "academic_years") return resolve({ data: [{ id: "y1", year_label: "2026/2027", status: "Active" }], error: null });
          return resolve({ data: [], error: null });
        },
      }),
    },
    document: {
      getElementById: (id) => elements[id] || null,
      createElement: (tag) => makeEl(tag),
      addEventListener: (evt, fn) => {
        if (!docListeners.has(evt)) docListeners.set(evt, []);
        docListeners.get(evt).push(fn);
      },
    },
    setTimeout,
    console,
  });

  vm.runInContext(`${helpers}\n${batchDomSection}`, ctx);
  for (const fn of docListeners.get("DOMContentLoaded") || []) {
    await fn();
  }

  // Open modal
  await elements.batchImportStudentsBtn.dispatchEvent({ type: "click" });
  assert.equal(elements.batchImportModal.style.display, "flex");

  // Load CSV with 1 valid row and 1 invalid row (missing last_name + existing ID)
  elements.batchPasteInput.value = [
    "student_id,first_name,last_name,gender,date_of_birth,class_name,academic_year",
    "ST-001,Broken,,Female,2012-01-01,Grade 7,2026/2027",
    "ST-002,Martha,Kollie,Female,2012-04-15,Grade 7,2026/2027",
  ].join("\n");
  await elements.loadBatchPasteBtn.dispatchEvent({ type: "click" });
  assert.equal(elements.batchPreviewBody.children.length, 2);
  assert.equal(elements.batchPastePanel.hidden, true);

  // Clicking Import should block & highlight row 0 instead of sending partial batch
  await elements.startBatchImportBtn.dispatchEvent({ type: "click" });
  assert.equal(createdPayloads.length, 0);
  assert.equal(elements.batchImportErrorBanner.hidden, false);
  const badIdInput = elements.batchPreviewBody.querySelector('[data-row-index="0"][data-field="studentId"]');
  assert.equal(badIdInput.classList.contains("is-invalid"), true);

  // Remove invalid rows with one click
  await elements.removeInvalidBatchRowsBtn.dispatchEvent({ type: "click" });
  assert.equal(elements.batchPreviewBody.children.length, 1);
  assert.equal(elements.batchImportErrorBanner.hidden, true);

  // Add another student inline using + Add Student
  await elements.addBatchStudentRowBtn.dispatchEvent({ type: "click" });
  assert.equal(elements.batchPreviewBody.children.length, 2);

  // Fill the added row
  const row1First = elements.batchPreviewBody.querySelector('[data-row-index="1"][data-field="firstName"]');
  const row1Last = elements.batchPreviewBody.querySelector('[data-row-index="1"][data-field="lastName"]');
  const row1Gender = elements.batchPreviewBody.querySelector('[data-row-index="1"][data-field="genderRaw"]');
  const row1Dob = elements.batchPreviewBody.querySelector('[data-row-index="1"][data-field="dobRaw"]');
  const row1Class = elements.batchPreviewBody.querySelector('[data-row-index="1"][data-field="classValue"]');
  row1First.value = "Samuel";
  await row1First.dispatchEvent({ type: "input" });
  row1Last.value = "Flomo";
  await row1Last.dispatchEvent({ type: "input" });
  row1Gender.value = "Male";
  await row1Gender.dispatchEvent({ type: "change" });
  row1Dob.value = "2012-09-10";
  await row1Dob.dispatchEvent({ type: "input" });
  row1Class.value = "c7";
  await row1Class.dispatchEvent({ type: "change" });

  // Bulk photo upload matches ST-002 by ID and Samuel Flomo by full name
  elements.batchPhotosFileInput.files = [
    { name: "ST-002.jpg", type: "image/jpeg", size: 1024 },
    { name: "Samuel_Flomo.png", type: "image/png", size: 2048 },
    { name: "not-matched.jpg", type: "image/jpeg", size: 512 },
  ];
  await elements.batchPhotosFileInput.dispatchEvent({
    type: "change",
    target: elements.batchPhotosFileInput,
  });

  // Per-row invalid upload on row 1 blocks import until cleared or replaced
  const row1PhotoInput = elements.batchPreviewBody.querySelector('[data-row-index="1"][data-field="photoInput"]');
  row1PhotoInput.files = [{ name: "notes.txt", type: "text/plain", size: 120 }];
  await row1PhotoInput.dispatchEvent({
    type: "change",
    target: row1PhotoInput,
  });
  await elements.startBatchImportBtn.dispatchEvent({ type: "click" });
  assert.equal(createdPayloads.length, 0);
  const badPhotoWrap = elements.batchPreviewBody.querySelector('[data-row-index="1"][data-field="photo"]');
  assert.equal(badPhotoWrap.classList.contains("is-invalid"), true);

  // Replace row 1 photo via per-row clear + valid image pick
  const row1PhotoClear = elements.batchPreviewBody.querySelector('[data-row-index="1"][data-field="photoClear"]');
  await row1PhotoClear.dispatchEvent({ type: "click" });
  const row1PhotoRetryInput = elements.batchPreviewBody.querySelector('[data-row-index="1"][data-field="photoInput"]');
  row1PhotoRetryInput.files = [{ name: "samuel-fixed.jpg", type: "image/jpeg", size: 1500 }];
  await row1PhotoRetryInput.dispatchEvent({
    type: "change",
    target: row1PhotoRetryInput,
  });

  // Now Import succeeds for both rows with compressed photo payloads
  await elements.startBatchImportBtn.dispatchEvent({ type: "click" });
  assert.equal(createdPayloads.length, 2);
  assert.equal(createdPayloads[0].student_id, "ST-002");
  assert.equal(createdPayloads[0].photo, "data:image/jpeg;base64,compressed_ST-002.jpg");
  assert.equal(createdPayloads[1].full_name, "Samuel Flomo");
  assert.equal(createdPayloads[1].photo, "data:image/jpeg;base64,compressed_samuel-fixed.jpg");
  assert.equal(toasts[toasts.length - 1].type, "success");
});
