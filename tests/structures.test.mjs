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
