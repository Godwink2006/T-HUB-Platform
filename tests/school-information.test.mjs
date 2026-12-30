import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("school information page exposes modern layout, KPIs, select placeholders, and safe patterns", async () => {
  const html = await readFile(path.join(projectRoot, "html", "school-information.html"), "utf8");
  const css = await readFile(path.join(projectRoot, "css", "school-informations.css"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "school-information.js"), "utf8");

  assert.match(html, /<body\s+class="school-info-page"/);
  assert.ok(html.includes("https://fonts.googleapis.com"), "Uses valid Google Fonts preconnect URL");

  for (const id of [
    "schoolInformationPage",
    "refreshSchoolInformationBtn",
    "siStatusChip",
    "siAccessChip",
    "formLoader",
    "schoolInformationNotice",
    "siKpiSection",
    "siKpiType",
    "siKpiLevel",
    "siKpiLocation",
    "siKpiAddress",
    "siKpiPrincipal",
    "siKpiPrincipalContact",
    "siKpiCompletenessCard",
    "siKpiCompleteness",
    "siKpiCompletenessSub",
    "siUpdatedBadge",
    "schoolInformationForm",
    "schoolLogoPreview",
    "siHeroName",
    "siHeroMotto",
    "siHeroTypeBadge",
    "siHeroLevelBadge",
    "changeSchoolLogo",
    "schoolLogo",
    "siLogoFileName",
    "schoolName",
    "schoolMotto",
    "schoolEmail",
    "alternativePhone",
    "schoolWebsite",
    "schoolAddress",
    "schoolCity",
    "schoolCountry",
    "principalName",
    "principalEmail",
    "principalPhone",
    "schoolType",
    "educationLevel",
    "siFormActions",
    "siUnsavedNote",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in html/school-information.html`);
  }

  assert.match(html, /<select id="schoolType" required>\s*<option value="">/);
  assert.match(html, /<select id="educationLevel" required>\s*<option value="">/);
  assert.match(
    html,
    /id="refreshSchoolInformationBtn"[^>]*class="page-refresh-button"[^>]*>[\s\r\n]*<i class="fa-solid fa-rotate" aria-hidden="true"><\/i>[\s\r\n]*<\/button>/,
    "Refresh button should render spinner icon without text inside page-refresh-button",
  );
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "No inline event handlers in html/school-information.html");
  assert.doesNotMatch(html, /<script(?![^>]*src=)[^>]*>/i, "No inline scripts in html/school-information.html");

  assert.match(css, /body\.school-info-page/);
  assert.match(css, /\.si-kpis/);
  assert.match(css, /\.si-identity-card/);
  assert.match(css, /\.graduated-school-access\s+\.si-kpis/);
  assert.match(css, /\.school-information-notice/);

  assert.doesNotMatch(source, /\.catch\(/);
  assert.doesNotMatch(
    source,
    /\bon(?:blur|change|click|dblclick|error|focus|input|keydown|keypress|keyup|load|mousedown|mouseup|reset|select|submit)\s*=\s*["']/i,
  );
  assert.match(source, /window\.bindPageRefreshButton\?\.\("refreshSchoolInformationBtn"/);
});

test("school information summary, validation, and error message helpers enforce Liberian rules cleanly", async () => {
  const source = await readFile(path.join(projectRoot, "js", "school-information.js"), "utf8");
  const start = source.indexOf("const SCHOOL_PROFILE_TRACKED_FIELDS =");
  const end = source.indexOf("async function compressImageToBlob(");
  assert.ok(start !== -1 && end > start, "Pure school-information helper block exists");

  const ctx = vm.createContext({});
  vm.runInContext(
    `${source.slice(start, end)}
globalThis.api = {
  summarizeSchoolProfile,
  validateSchoolProfileInput,
  schoolInformationErrorMessage,
};`,
    ctx,
  );

  const {
    summarizeSchoolProfile,
    validateSchoolProfileInput,
    schoolInformationErrorMessage,
  } = ctx.api;

  const summary = summarizeSchoolProfile({
    school_name: "Greenfield High School",
    school_motto: "Excellence First",
    email: "greenfield@gmail.com",
    alternative_phone: "0771234567",
    website: "https://greenfield.edu.lr",
    address: "Tubman Blvd",
    city: "Monrovia",
    country: "Liberia",
    principal_name: "Mary Johnson",
    principal_email: "mary@gmail.com",
    principal_phone: "0881234567",
    school_type: "Day & Boarding",
    education_level: "High School",
    status: "Active",
    updated_at: "2026-10-15T12:00:00.000Z",
  });

  assert.equal(summary.completedCount, 13);
  assert.equal(summary.totalFields, 13);
  assert.equal(summary.completenessPercent, 100);
  assert.equal(summary.locationLabel, "Monrovia, Liberia");
  assert.equal(summary.isInactive, false);
  assert.equal(summary.statusLabel, "Active Campus");

  const partialSummary = summarizeSchoolProfile({
    school_name: "Starter Academy",
    city: "Gbarnga",
    status: "Inactive",
  });
  assert.equal(partialSummary.completedCount, 2);
  assert.equal(partialSummary.isInactive, true);
  assert.equal(partialSummary.statusLabel, "Inactive School");

  const validPayload = {
    school_name: "Greenfield High School",
    school_motto: "Truth",
    email: "greenfield@gmail.com",
    alternative_phone: "0771234567",
    website: "https://greenfield.edu.lr",
    address: "Tubman Blvd",
    city: "Monrovia",
    country: "Liberia",
    principal_name: "Mary Johnson",
    principal_email: "mary@gmail.com",
    principal_phone: "0881234567",
    school_type: "Day School",
    education_level: "High School",
  };

  assert.deepEqual(JSON.parse(JSON.stringify(validateSchoolProfileInput(validPayload))), {
    valid: true,
    error: "",
  });

  assert.match(
    validateSchoolProfileInput({ ...validPayload, email: "admin@school.org" }).error,
    /@gmail\.com/,
  );
  assert.match(
    validateSchoolProfileInput({ ...validPayload, principal_phone: "0551234567" }).error,
    /077 or 088/,
  );
  assert.match(
    validateSchoolProfileInput({ ...validPayload, country: "Ghana" }).error,
    /Liberia/,
  );
  assert.match(
    validateSchoolProfileInput({ ...validPayload, website: "http://greenfield.lr" }).error,
    /https:\/\//,
  );
  assert.match(
    validateSchoolProfileInput({ ...validPayload, school_type: "" }).error,
    /required/i,
  );

  assert.match(schoolInformationErrorMessage({ status: 401 }, "load"), /session has expired/i);
  assert.match(
    schoolInformationErrorMessage({ message: "School is inactive" }, "save"),
    /inactive/i,
  );
  assert.match(schoolInformationErrorMessage({ code: "42501" }, "save"), /permission/i);
  assert.match(
    schoolInformationErrorMessage({ message: "Failed to fetch" }, "load"),
    /connect/i,
  );
});
