import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("fee structure semester filter removes All Semesters and deduplicates filter options", async () => {
  const html = await readFile(path.join(projectRoot, "html", "structures.html"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "structures.js"), "utf8");

  assert.match(
    html,
    /<select id="filterSemesterSelect"[^>]*><\/select>/,
  );
  assert.match(
    html,
    /<select id="filterAcademicYearSelect"[^>]*><\/select>/,
  );
  assert.doesNotMatch(html, /All Semesters|All Academic Years/);

  const helperNames = [
    "isStructureLookupActive",
    "parseStructureFilterIds",
    "encodeStructureFilterIds",
    "buildUniqueStructureFilterOptions",
    "populateFilterDropdowns",
  ];
  const extracted = helperNames.map((name) => {
    const match = source.match(
      new RegExp(`(?:async )?function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`),
    );
    assert.ok(match?.[0], `expected helper ${name} to exist`);
    return match[0];
  });

  const createSelect = (initialOptions = []) => ({
    options: initialOptions,
    _value: initialOptions[0]?.value ?? "",
    disabled: false,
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
  });

  const elements = {
    filterAcademicYearSelect: createSelect(),
    filterClassSelect: createSelect([{ textContent: "All Classes", value: "" }]),
    filterSemesterSelect: createSelect(),
  };

  const mockStructures = [
    {
      academic_year_id: "y1",
      academic_years: { id: "y1", year_label: "2025-2026", status: "Inactive" },
      class_id: "c1",
      classes: { id: "c1", name: "Grade 10" },
      term_id: "t1",
      terms: { id: "t1", name: "1st Semester", status: "Inactive" },
    },
    {
      academic_year_id: "y1",
      academic_years: { id: "y1", year_label: "2025-2026", status: "Inactive" },
      class_id: "c1",
      classes: { id: "c1", name: "Grade 10" },
      term_id: "t2",
      terms: { id: "t2", name: "2nd Semester", status: "Inactive" },
    },
    {
      academic_year_id: "y2",
      academic_years: { id: "y2", year_label: "2026-2027", status: "Active" },
      class_id: "c2",
      classes: { id: "c2", name: "Grade 10" },
      term_id: "t3",
      terms: { id: "t3", name: "1st Semester", status: "Active" },
    },
    {
      academic_year_id: "y2",
      academic_years: { id: "y2", year_label: "2026-2027", status: "Active" },
      class_id: "c3",
      classes: { id: "c3", name: "Grade 9" },
      term_id: "t4",
      terms: { id: "t4", name: "2nd Semester", status: "Inactive" },
    },
  ];

  const ctx = vm.createContext({
    supabaseClient: {
      from: () => ({
        select: async () => ({ data: mockStructures, error: null }),
      }),
    },
    Option: function (text, value) {
      return { textContent: String(text), value: String(value) };
    },
    document: {
      getElementById: (id) => elements[id] || null,
    },
    showFeeStructureError: (err) => {
      throw err;
    },
  });

  vm.runInContext(
    `${extracted.join("\n")}\nglobalThis.populate = populateFilterDropdowns;\nglobalThis.parseIds = parseStructureFilterIds;`,
    ctx,
  );

  await ctx.populate();

  assert.deepEqual(
    elements.filterSemesterSelect.options.map((o) => o.textContent),
    ["1st Semester", "2nd Semester"],
  );
  assert.doesNotMatch(
    elements.filterSemesterSelect.options.map((o) => o.textContent).join(","),
    /All Semesters/,
  );
  assert.deepEqual(Array.from(ctx.parseIds(elements.filterSemesterSelect.value)), ["t1", "t3"]);

  assert.deepEqual(
    elements.filterClassSelect.options.map((o) => o.textContent),
    ["All Classes", "Grade 9", "Grade 10"],
  );
  assert.deepEqual(
    elements.filterAcademicYearSelect.options.map((o) => o.textContent),
    ["2026-2027", "2025-2026"],
  );
  assert.equal(elements.filterAcademicYearSelect.value, "y2");
});

test("copy fee structure modal closes on backdrop click and Escape key", async () => {
  const source = await readFile(path.join(projectRoot, "js", "structures.js"), "utf8");

  assert.match(source, /if \(e\.target === copyStructureModal\) \{\s*closeCopyStructureModal\(\);\s*\}/);
  assert.match(source, /e\.key === "Escape"[\s\S]*?copyStructureModal\.style\.display === "flex"[\s\S]*?closeCopyStructureModal\(\)/);
});

test("CSV import defers row and database validation until Import Structures is clicked in preview modal", async () => {
  const source = await readFile(path.join(projectRoot, "js", "structures.js"), "utf8");
  const helperNames = [
    "feeImportKey",
    "formatFeeImportAmountInput",
    "parseFeeImportAmount",
    "computeFeeImportGroupTotal",
    "validateAndNormalizePreviewGroups",
    "buildPreviewGroupsFromCsvRows",
    "resolvePreviewGroupsAgainstDatabase",
  ];
  const extracted = helperNames.map((name) => {
    const match = source.match(
      new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`),
    );
    assert.ok(match?.[0], `expected helper ${name} to exist`);
    return match[0];
  });

  const ctx = vm.createContext({
    FEE_STRUCTURE_CURRENCIES: {
      LRD: { label: "Liberian Dollar (LD)", symbol: "LD" },
      USD: { label: "US Dollar (USD)", symbol: "USD" },
    },
  });
  vm.runInContext(extracted.join("\n"), ctx);

  // Even a CSV with bad amount, blank fee name, unknown class/year/semester, and mixed currency builds preview groups without throwing
  const previewGroups = ctx.buildPreviewGroupsFromCsvRows(
    ["academic_year", "semester", "class", "currency", "status", "fee_name", "amount"],
    [
      ["2026/2027", "1st Semester", "Unknown Class", "LRD", "Active", "Tuition Fee", "100.00"],
      ["2026/2027", "1st Semester", "Unknown Class", "USD", "Active", "", "-5"],
    ],
  );
  assert.equal(previewGroups.length, 1);
  assert.equal(previewGroups[0].currencyConflict, "LRD, USD");
  assert.equal(previewGroups[0].items.length, 2);

  // Validation inside preview flags mixed currency, blank fee name, and invalid amount
  const initialValidation = ctx.validateAndNormalizePreviewGroups(previewGroups);
  assert.equal(initialValidation.valid, false);
  assert.deepEqual(
    JSON.parse(JSON.stringify(initialValidation.issues.map((i) => i.field))),
    ["currency", "name", "amount"],
  );

  assert.equal(
    ctx.computeFeeImportGroupTotal([
      { name: "Tuition", rawAmount: "10.10", amount: 10.1 },
      { name: "Lab", rawAmount: "20.20", amount: 20.2 },
    ]),
    30.3,
  );

  const validResult = ctx.validateAndNormalizePreviewGroups([
    {
      yearLabel: "2026/2027",
      semesterName: "1st Semester",
      className: "Grade 1",
      currency: "LRD",
      status: "Active",
      items: [
        { name: "  Tuition Fee ", rawAmount: "11562.50", amount: 11562.5 },
        { name: "Exam Fee", rawAmount: "1250", amount: 1250 },
      ],
    },
  ]);
  assert.equal(validResult.valid, true);
  assert.deepEqual(
    JSON.parse(JSON.stringify(validResult.normalizedGroups[0].items)),
    [
      { name: "Tuition Fee", amount: 11562.5 },
      { name: "Exam Fee", amount: 1250 },
    ],
  );

  const invalidResult = ctx.validateAndNormalizePreviewGroups([
    {
      yearLabel: "",
      semesterName: "",
      className: "Grade 1",
      currency: "LRD",
      status: "Active",
      items: [
        { name: "Tuition Fee", rawAmount: "100.00" },
        { name: " tuition fee ", rawAmount: "12.345" },
        { name: "", rawAmount: "-5" },
      ],
    },
  ]);
  assert.equal(invalidResult.valid, false);
  assert.deepEqual(
    JSON.parse(JSON.stringify(invalidResult.issues.map((i) => i.field))),
    ["yearLabel", "semesterName", "name", "amount", "name", "amount"],
  );

  // Database resolution checks academic year, semester, class, and existing structures
  const lookups = {
    yearsData: [{ id: "y1", year_label: "2026/2027" }],
    termsData: [
      { id: "t1", name: "1st Semester", academic_year_id: "y1" },
      { id: "t2", name: "2nd Semester", academic_year_id: "y1" },
    ],
    classesData: [
      { id: "c1", name: "Grade 1" },
      { id: "c2", name: "Grade 2" },
    ],
    structuresData: [
      { academic_year_id: "y1", term_id: "t1", class_id: "c1" },
    ],
  };

  const missingRefRes = ctx.resolvePreviewGroupsAgainstDatabase(
    [{ yearLabel: "2026/2027", semesterName: "3rd Semester", className: "Nope", currency: "LRD", status: "Active", items: [] }],
    lookups,
  );
  assert.equal(missingRefRes.valid, false);
  assert.deepEqual(
    JSON.parse(JSON.stringify(missingRefRes.issues.map((i) => i.field))),
    ["className", "semesterName"],
  );

  const allExistingRes = ctx.resolvePreviewGroupsAgainstDatabase(
    [{ yearLabel: "2026/2027", semesterName: "1st Semester", className: "Grade 1", currency: "LRD", status: "Active", items: [] }],
    lookups,
  );
  assert.equal(allExistingRes.valid, false);
  assert.equal(allExistingRes.issues[0].field, "semesterName");

  const okRes = ctx.resolvePreviewGroupsAgainstDatabase(
    [
      { yearLabel: "2026/2027", semesterName: "1st Semester", className: "Grade 1", currency: "LRD", status: "Active", items: [] },
      { yearLabel: "2026/2027", semesterName: "2nd Semester", className: "Grade 2", currency: "LRD", status: "Active", items: [] },
    ],
    lookups,
  );
  assert.equal(okRes.valid, true);
  assert.equal(okRes.skippedCount, 1);
  assert.equal(okRes.toCreate.length, 1);
  assert.equal(okRes.toCreate[0].cls.id, "c2");
});

test("CSV import preview modal edits all fields, runs async validation on Import click, and keeps modal open on failure", async () => {
  const html = await readFile(path.join(projectRoot, "html", "structures.html"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "structures.js"), "utf8");

  assert.match(html, /id="feeImportPreviewError"/);
  assert.match(html, /id="closeFeeImportPreviewBtn"[^>]*aria-label="Close"[^>]*data-no-auto-icon/);
  assert.match(html, /id="addFeeStructurePreviewRowBtn"/);

  const helperNames = [
    "formatFeeStructureMoney",
    "feeImportKey",
    "formatFeeImportAmountInput",
    "parseFeeImportAmount",
    "computeFeeImportGroupTotal",
    "validateAndNormalizePreviewGroups",
    "showFeeStructureImportPreview",
  ];
  const extracted = helperNames.map((name) => {
    const match = source.match(
      new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`),
    );
    assert.ok(match?.[0], `expected helper ${name} to exist`);
    return match[0];
  });

  const makeEl = (tagName = "div") => {
    const classes = new Set();
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    const el = {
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
      className: "",
      classList: {
        add: (...names) => names.forEach((n) => classes.add(n)),
        remove: (...names) => names.forEach((n) => classes.delete(n)),
        contains: (n) => classes.has(n),
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => attrs.get(k) ?? null,
      addEventListener: (evt, fn) => {
        if (!listeners.has(evt)) listeners.set(evt, []);
        listeners.get(evt).push(fn);
      },
      dispatchEvent: (evt) => {
        (listeners.get(evt.type) || []).forEach((fn) => fn(evt));
        if (typeof el[`on${evt.type}`] === "function") el[`on${evt.type}`](evt);
      },
      add: (opt) => {
        el.options.push(opt);
        if (el.options.length === 1) el._value = opt.value;
      },
      append: (...nodes) => children.push(...nodes),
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
            }
            walk(child);
          }
        };
        walk(el);
        return results;
      },
      querySelector: (selector) => {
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

  const elements = {
    feeImportPreviewModal: makeEl("div"),
    feeImportPreviewSummary: makeEl("p"),
    feeImportPreviewError: makeEl("p"),
    feeImportPreviewBody: makeEl("tbody"),
    cancelFeeStructureImportBtn: makeEl("button"),
    closeFeeImportPreviewBtn: makeEl("button"),
    confirmFeeStructureImportBtn: makeEl("button"),
    importFeeStructuresBtn: makeEl("button"),
  };

  const ctx = vm.createContext({
    FEE_STRUCTURE_CURRENCIES: {
      LRD: { label: "Liberian Dollar (LD)", symbol: "LD" },
      USD: { label: "US Dollar (USD)", symbol: "USD" },
    },
    importFeeStructuresBtn: elements.importFeeStructuresBtn,
    Option: function (text, value) {
      return { textContent: String(text), value: String(value) };
    },
    document: {
      getElementById: (id) => elements[id] || null,
      createElement: (tag) => makeEl(tag),
    },
    lockBodyScroll: () => {},
    unLockBodyScroll: () => {},
  });

  vm.runInContext(extracted.join("\n"), ctx);

  let attempt = 0;
  const promise = ctx.showFeeStructureImportPreview(
    [
      {
        yearLabel: "2026/2027",
        semesterName: "Bad Semester",
        className: "ABC",
        currency: "LRD",
        status: "Active",
        items: [
          { name: "Tuition Fee", amount: 11125, rawAmount: "11125.00" },
          { name: "Exam Fee", amount: 1000, rawAmount: "1000.00" },
        ],
      },
    ],
    async (normalized) => {
      attempt += 1;
      if (normalized[0].semesterName === "Bad Semester") {
        return {
          ok: false,
          issues: [{ groupIndex: 0, itemIndex: -1, field: "semesterName", message: "ABC: semester not found." }],
        };
      }
      return { ok: true, result: normalized };
    },
  );

  const row = elements.feeImportPreviewBody.children[0];
  const totalCell = row.children[5];
  assert.equal(totalCell.textContent, "LD 12,125.00");

  // Edit first item amount to invalid, confirm should block synchronously and display error
  const firstAmountInput = elements.feeImportPreviewBody.querySelector(
    '[data-group-index="0"][data-item-index="0"][data-field="amount"]',
  );
  firstAmountInput.value = "-10";
  firstAmountInput.dispatchEvent({ type: "input" });
  await elements.confirmFeeStructureImportBtn.onclick();
  assert.equal(attempt, 0);
  assert.equal(elements.feeImportPreviewError.hidden, false);
  assert.equal(firstAmountInput.classList.contains("is-invalid"), true);

  // Fix amount, edit currency/items/status, then click Import: async callback should reject Bad Semester and keep modal open
  firstAmountInput.value = "10000.50";
  firstAmountInput.dispatchEvent({ type: "input" });
  assert.equal(totalCell.textContent, "LD 11,000.50");

  const currencySelect = elements.feeImportPreviewBody.querySelector(
    '[data-group-index="0"][data-field="currency"]',
  );
  currencySelect.value = "USD";
  currencySelect.dispatchEvent({ type: "change" });
  assert.equal(totalCell.textContent, "USD 11,000.50");

  const itemsWrap = elements.feeImportPreviewBody.querySelector(
    '[data-group-index="0"][data-field="items"]',
  );
  const addItemBtn = itemsWrap.children[itemsWrap.children.length - 1];
  addItemBtn.dispatchEvent({ type: "click" });

  const newNameInput = elements.feeImportPreviewBody.querySelector(
    '[data-group-index="0"][data-item-index="2"][data-field="name"]',
  );
  const newAmountInput = elements.feeImportPreviewBody.querySelector(
    '[data-group-index="0"][data-item-index="2"][data-field="amount"]',
  );
  newNameInput.value = "Library Fee";
  newNameInput.dispatchEvent({ type: "input" });
  newAmountInput.value = "499.50";
  newAmountInput.dispatchEvent({ type: "input" });
  assert.equal(totalCell.textContent, "USD 11,500.00");

  // Remove the second item (Exam Fee = 1000) and confirm live total updates
  const secondItemRow = itemsWrap.children[1];
  const removeExamBtn = secondItemRow.children[2];
  removeExamBtn.dispatchEvent({ type: "click" });
  assert.equal(totalCell.textContent, "USD 10,500.00");

  const statusSelect = elements.feeImportPreviewBody.querySelector(
    '[data-group-index="0"][data-field="status"]',
  );
  statusSelect.value = "Inactive";
  statusSelect.dispatchEvent({ type: "change" });

  await elements.confirmFeeStructureImportBtn.onclick();
  assert.equal(attempt, 1);
  assert.equal(elements.feeImportPreviewModal.classList.contains("is-open"), true);
  assert.equal(elements.feeImportPreviewError.hidden, false);

  const semesterInput = elements.feeImportPreviewBody.querySelector(
    '[data-group-index="0"][data-field="semesterName"]',
  );
  assert.equal(semesterInput.classList.contains("is-invalid"), true);

  // Fix semester inline and click Import again -> succeeds and closes modal
  semesterInput.value = "2nd Semester";
  semesterInput.dispatchEvent({ type: "input" });
  assert.equal(semesterInput.classList.contains("is-invalid"), false);

  await elements.confirmFeeStructureImportBtn.onclick();
  const result = await promise;
  assert.equal(attempt, 2);
  assert.equal(elements.feeImportPreviewModal.classList.contains("is-open"), false);
  assert.equal(result.length, 1);
  assert.equal(result[0].semesterName, "2nd Semester");
  assert.equal(result[0].currency, "USD");
  assert.equal(result[0].status, "Inactive");
  assert.deepEqual(
    JSON.parse(JSON.stringify(result[0].items)),
    [
      { name: "Tuition Fee", amount: 10000.5 },
      { name: "Library Fee", amount: 499.5 },
    ],
  );
});

test("CSV import preview disables Import button when all structure rows are removed", async () => {
  const source = await readFile(path.join(projectRoot, "js", "structures.js"), "utf8");
  const helperNames = [
    "formatFeeStructureMoney",
    "feeImportKey",
    "formatFeeImportAmountInput",
    "parseFeeImportAmount",
    "computeFeeImportGroupTotal",
    "validateAndNormalizePreviewGroups",
    "showFeeStructureImportPreview",
  ];
  const extracted = helperNames.map((name) => {
    const match = source.match(
      new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`),
    );
    assert.ok(match?.[0], `expected helper ${name} to exist`);
    return match[0];
  });

  const makeEl = (tagName = "div") => {
    const classes = new Set();
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    const el = {
      tagName: tagName.toUpperCase(),
      children,
      dataset: {},
      style: {},
      hidden: false,
      disabled: false,
      textContent: "",
      innerHTML: "",
      value: "",
      options: [],
      className: "",
      classList: {
        add: (...names) => names.forEach((n) => classes.add(n)),
        remove: (...names) => names.forEach((n) => classes.delete(n)),
        contains: (n) => classes.has(n),
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      addEventListener: (evt, fn) => {
        if (!listeners.has(evt)) listeners.set(evt, []);
        listeners.get(evt).push(fn);
      },
      dispatchEvent: (evt) => {
        (listeners.get(evt.type) || []).forEach((fn) => fn(evt));
        if (typeof el[`on${evt.type}`] === "function") el[`on${evt.type}`](evt);
      },
      add: (opt) => el.options.push(opt),
      append: (...nodes) => children.push(...nodes),
      replaceChildren: (...nodes) => {
        children.length = 0;
        children.push(...nodes);
      },
      focus: () => {},
      scrollIntoView: () => {},
      querySelectorAll: () => [],
      querySelector: () => null,
    };
    return el;
  };

  const elements = {
    feeImportPreviewModal: makeEl("div"),
    feeImportPreviewSummary: makeEl("p"),
    feeImportPreviewError: makeEl("p"),
    feeImportPreviewBody: makeEl("tbody"),
    addFeeStructurePreviewRowBtn: makeEl("button"),
    cancelFeeStructureImportBtn: makeEl("button"),
    closeFeeImportPreviewBtn: makeEl("button"),
    confirmFeeStructureImportBtn: makeEl("button"),
    importFeeStructuresBtn: makeEl("button"),
  };

  const ctx = vm.createContext({
    FEE_STRUCTURE_CURRENCIES: {
      LRD: { label: "Liberian Dollar (LD)", symbol: "LD" },
      USD: { label: "US Dollar (USD)", symbol: "USD" },
    },
    importFeeStructuresBtn: elements.importFeeStructuresBtn,
    Option: function (text, value) {
      return { textContent: String(text), value: String(value) };
    },
    document: {
      getElementById: (id) => elements[id] || null,
      createElement: (tag) => makeEl(tag),
    },
    lockBodyScroll: () => {},
    unLockBodyScroll: () => {},
  });
  vm.runInContext(extracted.join("\n"), ctx);

  const promise = ctx.showFeeStructureImportPreview([
    {
      yearLabel: "2026/2027",
      semesterName: "2nd Semester",
      className: "ABC",
      currency: "LRD",
      status: "Active",
      items: [{ name: "Tuition Fee", amount: 11125, rawAmount: "11125.00" }],
    },
  ]);

  assert.equal(elements.confirmFeeStructureImportBtn.disabled, false);
  const row = elements.feeImportPreviewBody.children[0];
  const removeRowBtn = row.children[7].children[0];
  removeRowBtn.dispatchEvent({ type: "click" });
  assert.equal(elements.confirmFeeStructureImportBtn.disabled, true);

  // Add a new fee structure row via + Add Fee Structure button
  elements.addFeeStructurePreviewRowBtn.onclick();
  assert.equal(elements.confirmFeeStructureImportBtn.disabled, false);
  assert.equal(elements.feeImportPreviewBody.children.length, 1);
  const newRow = elements.feeImportPreviewBody.children[0];
  assert.equal(newRow.children[0].children[0].value, "");
  assert.equal(newRow.children[1].children[0].value, "2026/2027");
  assert.equal(newRow.children[2].children[0].value, "2nd Semester");
  assert.equal(newRow.children[3].children[0].value, "LRD");

  // Fill the newly added fee structure and import
  const classInput = newRow.children[0].children[0];
  classInput.value = "Grade 1";
  classInput.dispatchEvent({ type: "input" });
  const itemRow = newRow.children[4].children[0].children[0];
  itemRow.children[0].value = "Tuition Fee";
  itemRow.children[0].dispatchEvent({ type: "input" });
  itemRow.children[1].value = "15000.00";
  itemRow.children[1].dispatchEvent({ type: "input" });

  await elements.confirmFeeStructureImportBtn.onclick();
  const result = await promise;
  assert.equal(result.length, 1);
  assert.equal(result[0].className, "Grade 1");
  assert.equal(result[0].yearLabel, "2026/2027");
  assert.equal(result[0].semesterName, "2nd Semester");
  assert.deepEqual(JSON.parse(JSON.stringify(result[0].items)), [
    { name: "Tuition Fee", amount: 15000 },
  ]);
});

test("smart CSV template pulls active academic year, semesters, and active classes in natural order", async () => {
  const source = await readFile(path.join(projectRoot, "js", "structures.js"), "utf8");
  const sampleConstMatch = source.match(/const FEE_TEMPLATE_SAMPLE_ITEMS = Object\.freeze\(\{[\s\S]*?\n\}\);/);
  assert.ok(sampleConstMatch?.[0], "expected FEE_TEMPLATE_SAMPLE_ITEMS constant");

  const helperNames = [
    "isStructureLookupActive",
    "parseFeeStructureCsv",
    "buildFeeStructureTemplateData",
    "downloadFeeStructureImportTemplate",
  ];
  const extracted = helperNames.map((name) => {
    const match = source.match(
      new RegExp(`(?:async )?function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`),
    );
    assert.ok(match?.[0], `expected helper ${name} to exist`);
    return match[0];
  });

  const downloads = [];
  const toasts = [];
  const templateBtn = {
    disabled: false,
    innerHTML: '<i class="fa-solid fa-download"></i> Template',
  };

  let failQueries = false;
  const makeQuery = (table) => ({
    select() { return this; },
    order() { return this; },
    limit() { return this; },
    then(resolve) {
      if (failQueries) {
        return resolve({ data: null, error: new Error("Network failure") });
      }
      if (table === "academic_years") {
        return resolve({
          data: [
            { id: "y-old", year_label: "2025/2026", status: "Inactive" },
            { id: "y-act", year_label: "2026/2027", status: "Active" },
          ],
          error: null,
        });
      }
      if (table === "terms") {
        return resolve({
          data: [
            { id: "t-old", name: "1st Semester", academic_year_id: "y-old", status: "Inactive" },
            { id: "t-2", name: "2nd Semester", academic_year_id: "y-act", status: "Inactive" },
            { id: "t-1", name: "1st Semester", academic_year_id: "y-act", status: "Active" },
          ],
          error: null,
        });
      }
      if (table === "classes") {
        return resolve({
          data: [
            { id: "c10", name: "Grade 10", status: "active" },
            { id: "c2", name: "Grade 2", status: "active" },
            { id: "c1", name: "Grade 1", status: "active" },
            { id: "c0", name: "ABC", status: "active" },
            { id: "cx", name: "Archived Class", status: "inactive" },
          ],
          error: null,
        });
      }
      if (table === "fee_structures") {
        return resolve({ data: [{ currency_code: "LRD" }], error: null });
      }
      return resolve({ data: [], error: null });
    },
  });

  const ctx = vm.createContext({
    FEE_STRUCTURE_CURRENCIES: {
      LRD: { label: "Liberian Dollar (LD)", symbol: "LD" },
      USD: { label: "US Dollar (USD)", symbol: "USD" },
    },
    supabaseClient: { from: (table) => makeQuery(table) },
    Blob: class {
      constructor(parts) {
        this.text = parts.join("");
      }
    },
    URL: {
      createObjectURL: (blob) => {
        ctx._lastBlobText = blob.text;
        return "blob:test";
      },
      revokeObjectURL: () => {},
    },
    document: {
      getElementById: (id) => (id === "downloadFeeStructureTemplateBtn" ? templateBtn : null),
      createElement: () => ({
        href: "",
        download: "",
        click() {
          downloads.push({ filename: this.download, csv: ctx._lastBlobText });
        },
        remove() {},
      }),
      body: { append() {} },
    },
    showToast: (msg, type) => toasts.push({ msg, type }),
    console: { warn: () => {} },
  });

  vm.runInContext(`${sampleConstMatch[0]}\n${extracted.join("\n")}`, ctx);

  // 1. Dynamic download for active year (2026/2027), 2 semesters, 4 active classes (natural order)
  await ctx.downloadFeeStructureImportTemplate();
  assert.equal(templateBtn.disabled, false);
  assert.equal(downloads.length, 1);
  assert.equal(downloads[0].filename, "fee-structures-template-2026-2027.csv");

  const parsed = ctx.parseFeeStructureCsv(downloads[0].csv);
  // 1st Semester: 4 classes * 6 items = 24; 2nd Semester: 4 classes * 5 items (no registration) = 20 => 44 + 1 header = 45
  assert.equal(parsed.length, 45);
  assert.deepEqual(
    JSON.parse(JSON.stringify(parsed[0])),
    ["academic_year", "semester", "class", "currency", "status", "fee_name", "amount"],
  );
  // Natural order: ABC first in 1st Semester, Grade 10 last in 1st Semester
  assert.equal(parsed[1][1], "1st Semester");
  assert.equal(parsed[1][2], "ABC");
  assert.equal(parsed[1][3], "LRD");
  assert.equal(parsed[19][2], "Grade 10");
  // 2nd Semester starts at row 25 and excludes Registration fee
  assert.equal(parsed[25][1], "2nd Semester");
  assert.equal(parsed[25][2], "ABC");
  const secondSemItems = parsed.slice(25).map((r) => r[5]);
  assert.equal(secondSemItems.some((name) => /registration/i.test(name)), false);
  assert.match(toasts[0].msg, /2026\/2027.*2 semesters.*4 classes/);

  // 2. Fallback when Supabase fails still downloads a valid CSV
  failQueries = true;
  await ctx.downloadFeeStructureImportTemplate();
  assert.equal(templateBtn.disabled, false);
  assert.equal(downloads.length, 2);
  const fallbackParsed = ctx.parseFeeStructureCsv(downloads[1].csv);
  assert.ok(fallbackParsed.length > 1);
  assert.equal(toasts[1].type, "info");
});

test("fee structures page exposes modern layout, KPIs, multi-currency summary helper, and safe patterns", async () => {
  const html = await readFile(path.join(projectRoot, "html", "structures.html"), "utf8");
  const css = await readFile(path.join(projectRoot, "css", "structures.css"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "structures.js"), "utf8");

  assert.match(html, /<body\s+class="structures-page"/);
  assert.ok(html.includes("https://fonts.googleapis.com"), "Uses valid Google Fonts preconnect URL");

  for (const id of [
    "strActiveChip",
    "strCountChip",
    "refreshStructuresBtn",
    "downloadFeeStructureTemplateBtn",
    "importFeeStructuresBtn",
    "printAllStructuresBtn",
    "addStructure",
    "strKpiTotal",
    "strKpiTotalSub",
    "strKpiActiveCard",
    "strKpiActive",
    "strKpiActiveSub",
    "strKpiLrdTotal",
    "strKpiLrdSub",
    "strKpiUsdTotal",
    "strKpiUsdSub",
    "searchStructureInput",
    "filterSemesterSelect",
    "filterClassSelect",
    "filterAcademicYearSelect",
    "filterStatusSelect",
    "strResetFiltersBtn",
    "strShownPill",
    "selectAllStructures",
    "feeStructuresBody",
    "strTableFooter",
    "strFooterSummary",
    "strSelectionBadge",
    "strSelectionCount",
    "strClearSelectionBtn",
    "feeImportPreviewModal",
    "structureModal",
    "editStructureModal",
    "addItemModal",
    "viewStructureModal",
    "copyStructureModal",
    "structurePrintSheet",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in html/structures.html`);
  }

  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "No inline event handlers in html/structures.html");
  assert.doesNotMatch(html, /<script(?![^>]*src=)[^>]*>/i, "No inline scripts in html/structures.html");

  assert.match(css, /body\.structures-page/);
  assert.match(css, /\.str-kpis/);
  assert.match(css, /\.str-table-scroll/);
  assert.match(css, /\.str-money-pill/);
  assert.match(css, /\.structures-status-active/);
  assert.match(css, /\.structures-status-inactive/);
  assert.match(css, /@media\s+print[\s\S]*\.structure-print-sheet/);

  assert.doesNotMatch(source, /\.catch\(/);
  assert.doesNotMatch(
    source,
    /\bon(?:blur|change|click|dblclick|error|focus|input|keydown|keypress|keyup|load|mousedown|mouseup|reset|select|submit)\s*=\s*["']/i,
  );
  assert.match(source, /window\.bindPageRefreshButton\("refreshStructuresBtn",\s*async/);

  const match = source.match(/function summarizeFeeStructureRecords\([^)]*\) \{[\s\S]*?\n\}/);
  assert.ok(match?.[0], "expected summarizeFeeStructureRecords helper to exist");

  const ctx = vm.createContext({});
  vm.runInContext(`${match[0]}\nglobalThis.summarize = summarizeFeeStructureRecords;`, ctx);

  const summary = ctx.summarize([
    { id: "1", status: "Active", currency_code: "LRD", total_amount: 12500 },
    { id: "2", status: "Active", currency_code: "USD", total_amount: 450.5 },
    { id: "3", status: "Inactive", currency_code: "LRD", total_amount: 8000 },
    { id: "4", status: "Active", currency_code: "USD", total_amount: 300 },
  ]);

  assert.equal(summary.total, 4);
  assert.equal(summary.activeCount, 3);
  assert.equal(summary.inactiveCount, 1);
  assert.equal(summary.lrdCount, 2);
  assert.equal(summary.lrdTotal, 20500);
  assert.equal(summary.usdCount, 2);
  assert.equal(summary.usdTotal, 750.5);
  assert.equal(summary.otherCount, 0);
});
