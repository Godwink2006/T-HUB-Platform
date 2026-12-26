import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

class Element {
  constructor(tag, text = "") {
    this.tag = tag;
    this.textContent = text;
    this.children = [];
  }
  append(...children) {
    this.children.push(...children);
  }
}

function render(snapshot) {
  const window = { location: { href: "https://example.com/html/student-report-cards.html" } };
  const document = {
    createElement: (tag) => new Element(tag),
    createTextNode: (text) => new Element("#text", text),
  };
  const source = readFileSync(new URL("../js/student-report-snapshot.js", import.meta.url), "utf8");
  vm.runInNewContext(source, { window, document, URL });
  return window.StudentReportSnapshot.render(snapshot);
}

function find(node, tag) {
  return [...(node.tag === tag ? [node] : []), ...node.children.flatMap((child) => find(child, tag))];
}

test("renders saved grades, averages and attendance from the snapshot", () => {
  const report = render({
    school: { name: "Example School", logo_url: "https://example.com/logo.png" },
    student: { name: "Alex" },
    columns: [{ key: "a", name: "Assessment" }],
    column_groups: [{ label: "Term", count: 1 }],
    subjects: [{ id: "math", name: "Mathematics" }],
    grades: [{ subject_id: "math", column_key: "a", score: 80, maximum_marks: 100 }],
    overall_average: 80,
    attendance: { present: 8, absent: 2, total_marks: 10 },
  });
  assert.equal(find(report, "table").length, 1);
  assert.equal(find(report, "img")[0]?.src, "https://example.com/logo.png");
  assert.ok(find(report, "th").some((cell) => cell.textContent === "80.0%"));
  assert.ok(find(report, "span").some((cell) => cell.textContent === "Present · 80.0%"));
});

test("ignores unsafe school logo protocols in saved report snapshots", () => {
  const report = render({
    school: { name: "Example School", logo_url: "javascript:alert(1)" },
  });
  assert.equal(find(report, "img").length, 0);
});

test("renders empty states when no grades or attendance exist", () => {
  const report = render({});
  assert.equal(find(report, "table").length, 0);
  assert.ok(find(report, "div").some((node) => node.textContent.includes("No submitted attendance")));
});

test("student report publishing migration secures table access, notifications, and audit logs", () => {
  const migrationSql = readFileSync(
    new URL("../supabase/migrations/20261226122500_student_report_cards_publishing.sql", import.meta.url),
    "utf8",
  );

  assert.match(migrationSql, /CREATE TABLE IF NOT EXISTS public\.student_report_cards/);
  assert.match(migrationSql, /ALTER TABLE public\.student_report_cards ENABLE ROW LEVEL SECURITY;/);
  assert.match(migrationSql, /REVOKE ALL ON TABLE public\.student_report_cards FROM PUBLIC, anon, authenticated;/);
  assert.match(migrationSql, /GRANT SELECT ON TABLE public\.student_report_cards TO authenticated;/);
  assert.match(migrationSql, /CREATE POLICY "active_user_guard"[\s\S]*?ON public\.student_report_cards[\s\S]*?AS RESTRICTIVE/);
  assert.match(migrationSql, /CREATE POLICY "student_librarian_premium_student_report_cards"[\s\S]*?check_school_access\(school_id, 'premium'::text\)/);
  assert.match(migrationSql, /CREATE POLICY "parent_portal_read_only_student_report_cards_delete"/);
  assert.match(migrationSql, /CREATE POLICY "tenant_active_guard_delete"[\s\S]*?public\.is_school_active\(school_id\)/);
  assert.match(migrationSql, /CREATE POLICY "student_report_cards_select_authenticated"[\s\S]*?parent_portal_can_access_student\(student_id\)/);
  assert.match(migrationSql, /CREATE OR REPLACE FUNCTION public\.publish_student_report_card\(p_report jsonb\)[\s\S]*?SECURITY DEFINER[\s\S]*?SET search_path = ''/);
  assert.match(migrationSql, /public\.is_school_active\(v_school\) IS DISTINCT FROM TRUE/);
  assert.match(migrationSql, /CREATE TRIGGER student_report_cards_notify_published\s+AFTER INSERT ON public\.student_report_cards/);
  assert.match(migrationSql, /CREATE POLICY "Only database events create report card notices"/);
  assert.match(migrationSql, /CREATE TRIGGER audit_student_report_cards_published\s+AFTER INSERT ON public\.student_report_cards/);
  assert.match(migrationSql, /ALTER PUBLICATION supabase_realtime ADD TABLE public\.student_report_cards;/);
});

test("student report cards foreign key index migration covers class, academic year, term, and sent_by", () => {
  const indexSql = readFileSync(
    new URL("../supabase/migrations/20261226190500_index_student_report_cards_foreign_keys.sql", import.meta.url),
    "utf8",
  );

  assert.match(indexSql, /CREATE INDEX IF NOT EXISTS student_report_cards_class_id_idx\s+ON public\.student_report_cards \(class_id\);/);
  assert.match(indexSql, /CREATE INDEX IF NOT EXISTS student_report_cards_academic_year_id_idx\s+ON public\.student_report_cards \(academic_year_id\);/);
  assert.match(indexSql, /CREATE INDEX IF NOT EXISTS student_report_cards_term_id_idx\s+ON public\.student_report_cards \(term_id\);/);
  assert.match(indexSql, /CREATE INDEX IF NOT EXISTS student_report_cards_sent_by_idx\s+ON public\.student_report_cards \(sent_by\);/);
});

test("student report cards UI uses styled dialog confirmation and supports bulk sending", () => {
  const html = readFileSync(new URL("../html/student-report-cards.html", import.meta.url), "utf8");
  const js = readFileSync(new URL("../js/student-report-cards.js", import.meta.url), "utf8");

  assert.doesNotMatch(js, /window\.confirm/);
  assert.match(html, /id="confirmSendDialog"/);
  assert.match(html, /id="sendSelectedReports"/);
  assert.match(html, /id="selectAllStudents"/);
  assert.match(js, /publish_student_report_card/);
  assert.match(js, /runBulkSend/);
  assert.match(js, /computeReportScopeKey/);
});
