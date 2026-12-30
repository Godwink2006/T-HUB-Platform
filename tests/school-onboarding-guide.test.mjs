import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("school onboarding guide exposes modernized shell, controls, print rules, and safe CSP patterns", async () => {
  const html = await readFile(path.join(projectRoot, "html", "school-onboarding-guide.html"), "utf8");
  const css = await readFile(path.join(projectRoot, "css", "school-onboarding-guide.css"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "school-onboarding-guide.js"), "utf8");

  assert.match(html, /<body\s+class="onboarding-guide-page"/);
  assert.ok(html.includes('href="/css/utils.css"'), "Loads shared utils stylesheet");
  assert.ok(
    html.includes('href="/css/school-onboarding-guide.css"'),
    "Loads dedicated school onboarding guide stylesheet",
  );
  assert.ok(html.includes('src="/js/supabase.js"'), "Loads supabase client script");
  assert.ok(html.includes('src="/js/utils.js"'), "Loads shared utils script");
  assert.ok(html.includes('src="/js/school-onboarding-guide.js"'), "Loads onboarding guide script");
  assert.ok(html.includes('src="/js/app-icons.js"'), "Loads Lucide app icons script");

  assert.match(html, /data-print-page="true"/, "Uses CSP-safe data-print-page attribute");
  assert.match(html, /href="user-guide\.html"/, "Links back to User Guide");
  assert.match(html, /Joining Mid-Year \(2nd Semester\)/, "Retains mid-year onboarding guidance");
  assert.equal(
    (html.match(/<li><strong>Subjects<\/strong>/g) || []).length,
    1,
    "Keeps exact single Subjects bullet item",
  );
  assert.doesNotMatch(
    html,
    /Receptionists cover front-desk\/parent messaging/,
    "Does not include outdated receptionist copy",
  );

  for (const id of [
    "ogResetProgressBtn",
    "ogKpiProgressCard",
    "ogKpiProgress",
    "ogKpiProgressSub",
    "ogKpiTime",
    "ogKpiTimeSub",
    "ogKpiNextStep",
    "ogKpiNextPath",
    "ogKpiSchoolName",
    "ogKpiYearSem",
    "ogProgressLabel",
    "ogProgressFill",
    "ogHideDoneToggle",
    "ogPhase1Block",
    "ogPhase2Block",
    "ogPhase3Block",
    "toastContainer",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in html/school-onboarding-guide.html`);
  }

  for (const phase of ["all", "phase-1", "phase-2", "phase-3"]) {
    assert.ok(
      html.includes(`data-phase-filter="${phase}"`),
      `Missing phase filter pill ${phase}`,
    );
  }

  for (let step = 1; step <= 10; step += 1) {
    assert.ok(
      html.includes(`data-step-check="${step}"`),
      `Missing step checkbox for step ${step}`,
    );
  }

  const chips = html.match(/<button[^>]*class="[^"]*\bog-chip\b[^"]*"[^>]*>/g) || [];
  assert.equal(chips.length, 5, "Expected 4 phase filter pills plus Hide Completed toggle");
  for (const chip of chips) {
    assert.match(chip, /data-no-auto-icon="true"/);
  }

  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "No inline event handlers in HTML");
  assert.doesNotMatch(html, /<script(?![^>]*src=)[^>]*>/i, "No inline scripts in HTML");
  assert.doesNotMatch(html, /javascript:/i, "No javascript: URLs in HTML");

  assert.match(css, /body\.onboarding-guide-page/);
  assert.match(css, /\.og-kpis/);
  assert.match(css, /\.og-progress-fill/);
  assert.match(css, /\.step-card\.is-done/);
  assert.match(
    css,
    /@media print[\s\S]*\.guide-toolbar[\s\S]*\.og-kpis[\s\S]*\.og-controls[\s\S]*\.step-open-link/,
  );

  assert.doesNotMatch(source, /\.catch\(/);
  assert.doesNotMatch(
    source,
    /\bon(?:blur|change|click|dblclick|error|focus|input|keydown|keypress|keyup|load|mousedown|mouseup|reset|select|submit)\s*=\s*["']/i,
  );
  assert.match(source, /window\.getAuthContext/);
  assert.match(source, /dataset\.stepCheck/);
  assert.match(source, /data-phase-filter/);
  assert.match(source, /dataset\.phaseFilter/);
});

test("summarizeOnboardingProgress computes completion, remaining estimate, next step, and deduplication", async () => {
  const source = await readFile(path.join(projectRoot, "js", "school-onboarding-guide.js"), "utf8");

  const totalMatch = source.match(/const TOTAL_ONBOARDING_STEPS\s*=\s*\d+;/);
  const minutesMatch = source.match(/const MINUTES_PER_STEP\s*=\s*\d+;/);
  const metaMatch = source.match(/([ \t]*)const STEP_META\s*=\s*\{[\s\S]*?\n\1\};/);
  const fnMatch = source.match(/([ \t]*)function summarizeOnboardingProgress\([\s\S]*?\n\1\}/);

  assert.ok(totalMatch?.[0], "expected TOTAL_ONBOARDING_STEPS constant");
  assert.ok(minutesMatch?.[0], "expected MINUTES_PER_STEP constant");
  assert.ok(metaMatch?.[0], "expected STEP_META map");
  assert.ok(fnMatch?.[0], "expected summarizeOnboardingProgress helper");

  const ctx = vm.createContext({});
  vm.runInContext(
    `${totalMatch[0]}\n${minutesMatch[0]}\n${metaMatch[0]}\n${fnMatch[0]}\nglobalThis.summarize = summarizeOnboardingProgress;\nglobalThis.STEP_META = STEP_META;`,
    ctx,
  );

  const empty = ctx.summarize([]);
  assert.equal(empty.completedCount, 0);
  assert.equal(empty.totalSteps, 10);
  assert.equal(empty.percent, 0);
  assert.equal(empty.estimatedMinutes, 40);
  assert.equal(empty.estimatedLabel, "~40 mins");
  assert.equal(empty.nextStepLabel, "Step 1");
  assert.equal(empty.nextStepTitle, ctx.STEP_META[1]);
  assert.equal(empty.isAllDone, false);

  const half = ctx.summarize([1, 2, 4, 5, 6]);
  assert.equal(half.completedCount, 5);
  assert.equal(half.totalSteps, 10);
  assert.equal(half.percent, 50);
  assert.equal(half.estimatedMinutes, 20);
  assert.equal(half.estimatedLabel, "~20 mins");
  assert.equal(half.nextStepLabel, "Step 3");
  assert.equal(half.nextStepTitle, ctx.STEP_META[3]);
  assert.equal(half.isAllDone, false);

  const full = ctx.summarize([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(full.completedCount, 10);
  assert.equal(full.totalSteps, 10);
  assert.equal(full.percent, 100);
  assert.equal(full.estimatedMinutes, 0);
  assert.equal(full.estimatedLabel, "Complete!");
  assert.equal(full.nextStepLabel, "All Done");
  assert.equal(full.isAllDone, true);

  const noisy = ctx.summarize([1, 1, 2, 0, 11, -3, "bad", null, undefined, 2.5]);
  assert.equal(noisy.completedCount, 2);
  assert.equal(noisy.percent, 20);
  assert.equal(noisy.estimatedMinutes, 32);
  assert.equal(noisy.estimatedLabel, "~32 mins");
  assert.equal(noisy.nextStepLabel, "Step 3");
  assert.equal(noisy.isAllDone, false);
});
