import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("my profile page exposes modern layout, KPIs, password rules checklist, and safe patterns", async () => {
  const html = await readFile(path.join(projectRoot, "html", "my-profile.html"), "utf8");
  const css = await readFile(path.join(projectRoot, "css", "my-profile.css"), "utf8");
  const source = await readFile(path.join(projectRoot, "js", "my-profile.js"), "utf8");

  assert.match(html, /<body\s+class="my-profile-body"/);
  assert.ok(html.includes("https://fonts.googleapis.com"), "Uses valid Google Fonts preconnect URL");
  assert.doesNotMatch(html, /\bbx-upload\b/, "No broken Boxicons class");
  assert.doesNotMatch(html, /flaticon\.com/, "No external flaticon fallback dependency");

  for (const id of [
    "myProfile",
    "mpRoleChip",
    "mpStatusChip",
    "mpModeChip",
    "refreshProfileBtn",
    "backBtn",
    "mpKpiRole",
    "mpKpiStatusCard",
    "mpKpiStatus",
    "mpKpiModeCard",
    "mpKpiMode",
    "mpKpiUpdated",
    "myProfileForm",
    "profileInformationSection",
    "mpUnsavedPill",
    "profileInformationNotice",
    "profileAvatar",
    "mpDisplayName",
    "mpDisplayEmail",
    "profilePhotoActions",
    "myProfilePhoto",
    "removeProfilePhotoBtn",
    "fullName",
    "emailAddress",
    "phoneNumber",
    "resetProfileInfo",
    "saveProfileInfo",
    "changeMyPassword",
    "currentPassword",
    "newPassword",
    "confirmPassword",
    "confirmPasswordHint",
    "pwRuleLength",
    "pwRuleSpaces",
    "pwRuleUpper",
    "pwRuleLower",
    "pwRuleSpecial",
    "savePasswordBtn",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in html/my-profile.html`);
  }

  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "No inline event handlers in html/my-profile.html");
  assert.doesNotMatch(html, /<script(?![^>]*src=)[^>]*>/i, "No inline scripts in html/my-profile.html");

  assert.match(css, /body\.my-profile-body/);
  assert.match(css, /\.mp-kpis/);
  assert.match(css, /\.mp-workspace-grid/);
  assert.match(css, /\.mp-password-rules/);
  assert.match(css, /\.mp-rule-item\.is-met/);

  assert.doesNotMatch(source, /\.catch\(/);
  assert.doesNotMatch(source, /\son[a-z]+\s*=/i);
  assert.match(source, /window\.bindPageRefreshButton(?:\?\.)?\("refreshProfileBtn"/);
});

test("my profile password checklist, input validation, and role/date helpers work accurately", async () => {
  const source = await readFile(path.join(projectRoot, "js", "my-profile.js"), "utf8");
  const start = source.indexOf("function formatProfileRoleLabel(role)");
  const end = source.indexOf("function showMyProfileError(");
  assert.ok(start !== -1 && end > start, "Pure my-profile helper block exists");

  const ctx = vm.createContext({});
  vm.runInContext(
    `${source.slice(start, end)}\nglobalThis.api = { formatProfileRoleLabel, formatProfileUpdatedDate, evaluatePasswordStrengthChecklist, validatePasswordRequirements, validateProfileInputs, getMyProfileErrorMessage };`,
    ctx,
  );

  assert.equal(ctx.api.formatProfileRoleLabel("receptionist"), "Receptionist");
  assert.equal(ctx.api.formatProfileRoleLabel("unknown"), "Account User");
  assert.equal(ctx.api.formatProfileUpdatedDate(null), "Not set");

  const strong = ctx.api.evaluatePasswordStrengthChecklist("CampusGuard#2026");
  assert.equal(strong.isValid, true);
  assert.equal(strong.lengthOk, true);
  assert.equal(strong.noSpaces, true);
  assert.equal(strong.hasUpper, true);
  assert.equal(strong.hasLower, true);
  assert.equal(strong.hasSpecial, true);

  assert.equal(ctx.api.validatePasswordRequirements("CampusGuard#2026").isValid, true);
  assert.match(ctx.api.validatePasswordRequirements("Short!1").message, /12 and 20/);
  assert.match(ctx.api.validatePasswordRequirements("Has Space!1234").message, /spaces/);

  assert.equal(ctx.api.validateProfileInputs("Mary Doe", "mary@gmail.com", "0771234567"), null);
  assert.match(ctx.api.validateProfileInputs("Mary", "mary@gmail.com", "0771234567"), /2 and 4 words/);
  assert.match(ctx.api.validateProfileInputs("Mary Doe", "mary@yahoo.com", "0771234567"), /@gmail\.com/);
  assert.match(ctx.api.validateProfileInputs("Mary Doe", "mary@gmail.com", "0551234567"), /077 or 088/);

  assert.match(
    ctx.api.getMyProfileErrorMessage({ code: "invalid_credentials" }, "password"),
    /current password is incorrect/i,
  );
});
