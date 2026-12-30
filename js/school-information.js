let originalSchoolData = {};
let schoolInformationUser = null;
let schoolInformationSchoolId = null;
let schoolInformationCacheKey = null;
let schoolInformationChannel = null;
let existingRecordId = null;

const SCHOOL_PROFILE_TRACKED_FIELDS = [
  "school_name",
  "school_motto",
  "email",
  "alternative_phone",
  "website",
  "address",
  "city",
  "country",
  "principal_name",
  "principal_email",
  "principal_phone",
  "school_type",
  "education_level",
];

function summarizeSchoolProfile(data = {}) {
  const record = data && typeof data === "object" ? data : {};
  let completedCount = 0;
  SCHOOL_PROFILE_TRACKED_FIELDS.forEach((field) => {
    const val = String(record[field] ?? "").trim();
    if (val) completedCount += 1;
  });

  const totalFields = SCHOOL_PROFILE_TRACKED_FIELDS.length;
  const completenessPercent = Math.round((completedCount / totalFields) * 100);
  const schoolName = String(record.school_name || "").trim() || "School Profile";
  const motto =
    String(record.school_motto || "").trim() || "No official school motto set yet.";
  const typeLabel = String(record.school_type || "").trim() || "Not specified";
  const levelLabel = String(record.education_level || "").trim() || "Level pending";
  const city = String(record.city || "").trim();
  const country = String(record.country || "").trim();
  const locationLabel = [city, country].filter(Boolean).join(", ") || "Location pending";
  const addressLabel = String(record.address || "").trim() || "Campus address pending";
  const principalName = String(record.principal_name || "").trim() || "Unassigned";
  const principalContact =
    String(record.principal_phone || "").trim() ||
    String(record.principal_email || "").trim() ||
    "Leadership contact pending";

  const statusNorm = String(record.status || "active").trim().toLowerCase();
  const isInactive = statusNorm === "inactive";
  const statusLabel = isInactive ? "Inactive School" : "Active Campus";

  let updatedLabel = "Not updated yet";
  if (record.updated_at) {
    const parsed = new Date(record.updated_at);
    if (!Number.isNaN(parsed.getTime())) {
      updatedLabel = parsed.toLocaleDateString("en-US", {
        year: "numeric",
        month: "short",
        day: "numeric",
      });
    }
  }

  return {
    completedCount,
    totalFields,
    completenessPercent,
    schoolName,
    motto,
    typeLabel,
    levelLabel,
    locationLabel,
    addressLabel,
    principalName,
    principalContact,
    statusLabel,
    isInactive,
    updatedLabel,
  };
}

function validateSchoolProfileInput(formData = {}) {
  if (
    !formData.school_name ||
    !formData.email ||
    !formData.address ||
    !formData.city ||
    !formData.country ||
    !formData.principal_name ||
    !formData.principal_email ||
    !formData.principal_phone ||
    !formData.school_type ||
    !formData.education_level
  ) {
    return { valid: false, error: "Please fill out all required fields." };
  }

  const gmailRegex = /^[a-zA-Z0-9._%+-]+@gmail\.com$/;
  if (!gmailRegex.test(formData.email)) {
    return { valid: false, error: "School email must end with @gmail.com" };
  }

  if (!gmailRegex.test(formData.principal_email)) {
    return { valid: false, error: "Principal email must end with @gmail.com" };
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(formData.email) || !emailRegex.test(formData.principal_email)) {
    return {
      valid: false,
      error: "Please enter valid email addresses for the school and principal.",
    };
  }

  const phoneRegex = /^(077|088)\d{7}$/;
  if (formData.alternative_phone && !phoneRegex.test(formData.alternative_phone)) {
    return {
      valid: false,
      error: "Alternative phone number must start with 077 or 088 and contain 10 digits.",
    };
  }

  if (!phoneRegex.test(formData.principal_phone)) {
    return {
      valid: false,
      error: "Principal phone number must start with 077 or 088 and contain 10 digits.",
    };
  }

  if (String(formData.country).trim().toLowerCase() !== "liberia") {
    return { valid: false, error: "Country must be Liberia." };
  }

  if (formData.website && !String(formData.website).startsWith("https://")) {
    return { valid: false, error: "School website URL must start with https://" };
  }

  return { valid: true, error: "" };
}

function schoolInformationErrorMessage(error, action = "load") {
  const code = String(error?.code || "").toLowerCase();
  const status = Number(error?.status || error?.statusCode || 0);
  const diagnostic = `${error?.message || ""} ${error?.details || ""}`.toLowerCase();

  if (status === 401 || /invalid jwt|session.*expired|refresh token/.test(diagnostic)) {
    return "Your session has expired. Sign in again, then reopen School Information.";
  }
  if (/school.{0,30}inactive|inactive.{0,30}school/.test(diagnostic)) {
    return "This school is inactive. You can view its information, but changes are unavailable until the school is active.";
  }
  if (
    code === "42501" ||
    status === 403 ||
    /row-level security|permission denied|not authorized|access denied/.test(diagnostic)
  ) {
    return action === "save"
      ? "School information could not be saved because your account or school does not have permission to make changes."
      : "You do not have permission to load some school information. Contact your school administrator for help.";
  }
  if (/failed to fetch|network|connection|timeout/.test(diagnostic)) {
    return `Could not connect to ${action === "save" ? "save" : "load"} school information. Check your internet connection and try again.`;
  }
  if (code === "pgrst116") return "The requested school information could not be found.";
  return action === "save"
    ? "School information could not be saved. Please try again."
    : "School information could not be loaded. Refresh the page or contact your school administrator.";
}

async function compressImageToBlob(file, maxWidth = 800, quality = 0.7) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = (e) => {
      const img = new Image();
      img.src = e.target.result;
      img.onload = () => {
        const canvas = document.createElement("canvas");
        let width = img.width;
        let height = img.height;

        if (width > maxWidth) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        }

        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);

        canvas.toBlob(
          (blob) => (blob ? resolve(blob) : reject(new Error("Canvas export failed"))),
          "image/jpeg",
          quality,
        );
      };
      img.onerror = (err) => reject(err);
    };
    reader.onerror = (err) => reject(err);
  });
}

async function checkAdminAuth() {
  if (!window.supabaseClient) {
    throw new Error("The database client is unavailable.");
  }

  const { data, error: userError } = await window.supabaseClient.auth.getUser();
  if (userError) throw userError;
  const user = data?.user;

  if (!user) {
    const error = new Error("Your session has expired. Sign in again.");
    error.status = 401;
    throw error;
  }

  const { data: profile, error: profileError } = await window.supabaseClient
    .from("profiles")
    .select("role, school_id, status")
    .eq("id", user.id)
    .single();
  if (profileError) throw profileError;

  const role = String(profile?.role || "").trim().toLowerCase();
  let isGraduatedStudent = false;
  if (role === "student") {
    let enrollmentQuery = window.supabaseClient
      .from("student_enrollments")
      .select("enrollment_status")
      .eq("student_id", user.id);

    if (profile.school_id) {
      enrollmentQuery = enrollmentQuery.eq("school_id", profile.school_id);
    }

    const { data: enrollments, error: enrollmentError } = await enrollmentQuery;
    if (enrollmentError) throw enrollmentError;
    isGraduatedStudent = (enrollments || []).some((enrollment) =>
      ["graduated", "transferred", "transfered"].includes(
        String(enrollment.enrollment_status || "").trim().toLowerCase(),
      ),
    );
  }

  return {
    isAdmin: role === "admin" && String(profile?.status || "active").toLowerCase() === "active",
    isGraduatedStudent,
    profile,
    user,
  };
}

function showSchoolInformationMessage(message, type = "info") {
  const notice = document.getElementById("schoolInformationNotice");
  if (notice) {
    notice.textContent = message;
    notice.dataset.type = type;
    notice.hidden = false;
  }
  if (type === "error" && typeof showToast === "function") showToast(message, "error");
}

function updateSchoolAccessChip(isAdmin) {
  const accessChip = document.getElementById("siAccessChip");
  if (!accessChip) return;
  accessChip.classList.toggle("is-readonly", !isAdmin);
  accessChip.innerHTML = isAdmin
    ? '<i class="fa-solid fa-pen-to-square" aria-hidden="true"></i> Admin Edit Mode'
    : '<i class="fa-solid fa-eye" aria-hidden="true"></i> Read-Only View';
}

function updateDirtyStateIndicator(isDirty) {
  const noteEl = document.getElementById("siUnsavedNote");
  if (!noteEl) return;
  noteEl.classList.toggle("is-dirty", Boolean(isDirty));
  noteEl.innerHTML = isDirty
    ? '<i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i> Unsaved edits pending — click Save Changes to apply.'
    : '<i class="fa-solid fa-shield-check" aria-hidden="true"></i> Updates are recorded in school activity logs.';
}

function updateSchoolInfoDashboard(data = {}) {
  const summary = summarizeSchoolProfile(data);

  const typeEl = document.getElementById("siKpiType");
  const levelEl = document.getElementById("siKpiLevel");
  const locationEl = document.getElementById("siKpiLocation");
  const addressEl = document.getElementById("siKpiAddress");
  const principalEl = document.getElementById("siKpiPrincipal");
  const principalContactEl = document.getElementById("siKpiPrincipalContact");
  const compCardEl = document.getElementById("siKpiCompletenessCard");
  const compEl = document.getElementById("siKpiCompleteness");
  const compSubEl = document.getElementById("siKpiCompletenessSub");

  const heroNameEl = document.getElementById("siHeroName");
  const heroMottoEl = document.getElementById("siHeroMotto");
  const heroTypeBadge = document.getElementById("siHeroTypeBadge");
  const heroLevelBadge = document.getElementById("siHeroLevelBadge");
  const updatedBadge = document.getElementById("siUpdatedBadge");
  const statusChip = document.getElementById("siStatusChip");

  if (typeEl) typeEl.textContent = summary.typeLabel;
  if (levelEl) levelEl.textContent = summary.levelLabel;
  if (locationEl) locationEl.textContent = summary.locationLabel;
  if (addressEl) addressEl.textContent = summary.addressLabel;
  if (principalEl) principalEl.textContent = summary.principalName;
  if (principalContactEl) principalContactEl.textContent = summary.principalContact;

  if (compCardEl) {
    compCardEl.classList.toggle("is-complete", summary.completenessPercent === 100);
  }
  if (compEl) compEl.textContent = `${summary.completenessPercent}%`;
  if (compSubEl) {
    compSubEl.textContent = `${summary.completedCount} of ${summary.totalFields} profile fields filled`;
  }

  if (heroNameEl) heroNameEl.textContent = summary.schoolName;
  if (heroMottoEl) heroMottoEl.textContent = summary.motto;
  if (heroTypeBadge) heroTypeBadge.textContent = `Type: ${summary.typeLabel}`;
  if (heroLevelBadge) heroLevelBadge.textContent = `Level: ${summary.levelLabel}`;
  if (updatedBadge) updatedBadge.textContent = `Updated: ${summary.updatedLabel}`;

  if (statusChip) {
    statusChip.classList.toggle("is-inactive", summary.isInactive);
    statusChip.innerHTML = summary.isInactive
      ? '<i class="fa-solid fa-circle-pause" aria-hidden="true"></i> Inactive School'
      : '<i class="fa-solid fa-circle-check" aria-hidden="true"></i> Active Campus';
  }
}

function enableFormInputs(form) {
  if (!form) return;

  const inputs = form.querySelectorAll("input, select, textarea, button");
  inputs.forEach((input) => {
    input.disabled = false;
  });

  const buttonsToShow = form.querySelectorAll(
    '.save-btn, .cancel-btn, .reset-btn, button[type="submit"], button[type="reset"]',
  );
  buttonsToShow.forEach((btn) => {
    btn.style.display = "";
  });

  const actionsBar = document.getElementById("siFormActions");
  if (actionsBar) actionsBar.style.display = "";

  const logoWrapper = document.getElementById("changeSchoolLogo");
  if (logoWrapper) {
    logoWrapper.style.display = "";
  }

  const changeLogoBtn = document.querySelector('.upload-btn, label[for="schoolLogo"]');
  if (changeLogoBtn) {
    changeLogoBtn.style.display = "";
  }

  updateSchoolAccessChip(true);
}

function disableFormInputs(form) {
  if (!form) return;

  const inputs = form.querySelectorAll("input, select, textarea, button");
  inputs.forEach((input) => {
    input.disabled = true;
  });

  const buttonsToHide = form.querySelectorAll(
    '.save-btn, .cancel-btn, .reset-btn, button[type="submit"], button[type="reset"]',
  );
  buttonsToHide.forEach((btn) => {
    btn.style.display = "none";
  });

  const actionsBar = document.getElementById("siFormActions");
  if (actionsBar) actionsBar.style.display = "none";

  const logoWrapper = document.getElementById("changeSchoolLogo");
  if (logoWrapper) {
    logoWrapper.style.display = "none";
  }

  const changeLogoBtn = document.querySelector('.upload-btn, label[for="schoolLogo"]');
  if (changeLogoBtn) {
    changeLogoBtn.style.display = "none";
  }

  updateSchoolAccessChip(false);
}

async function initFormProtection() {
  const form =
    document.getElementById("schoolInformationForm") ||
    document.getElementById("schoolProfileForm") ||
    document.querySelector("form");
  const loader = document.getElementById("formLoader");

  if (!form) return;

  const { isAdmin } = await checkAdminAuth();

  if (isAdmin) {
    enableFormInputs(form);
  } else {
    disableFormInputs(form);
  }

  if (loader) {
    loader.style.display = "none";
  }

  form.classList.add("auth-ready");
}

function applySchoolProfile(data) {
  if (!data) return;
  existingRecordId = data.id;
  const logoImg = document.getElementById("schoolLogoPreview");
  if (logoImg && data.logo_url) {
    logoImg.src = data.logo_url;
  }
  setValue("schoolName", data.school_name);
  setValue("schoolMotto", data.school_motto);
  setValue("schoolEmail", data.email);
  setValue("alternativePhone", data.alternative_phone);
  setValue("schoolWebsite", data.website);
  setValue("schoolAddress", data.address);
  setValue("schoolCity", data.city);
  setValue("schoolCountry", data.country);
  setValue("principalName", data.principal_name);
  setValue("principalEmail", data.principal_email);
  setValue("principalPhone", data.principal_phone);
  setValue("schoolType", data.school_type);
  setValue("educationLevel", data.education_level);
  originalSchoolData = { ...data };

  const logoFileNameEl = document.getElementById("siLogoFileName");
  if (logoFileNameEl) {
    logoFileNameEl.textContent = "PNG or JPG logo (auto-compressed)";
  }

  updateSchoolInfoDashboard(data);
  updateDirtyStateIndicator(false);
}

async function loadSchoolProfile() {
  try {
    const user = schoolInformationUser;
    if (!user) return;

    if (!schoolInformationSchoolId) {
      showSchoolInformationMessage("Your account is not linked to a school.", "error");
      return;
    }

    const { data, error } = await supabaseClient
      .from("schools")
      .select("*")
      .eq("id", schoolInformationSchoolId)
      .maybeSingle();

    if (error) throw error;

    if (data) {
      applySchoolProfile(data);
      window.PageDataCache?.set(schoolInformationCacheKey, data);
    } else {
      updateSchoolInfoDashboard({});
    }
  } catch (err) {
    console.error("Error loading school profile:", err);
    showSchoolInformationMessage(schoolInformationErrorMessage(err), "error");
  }
}

function subscribeToSchoolInformationChanges(userId, schoolId) {
  const client = window.supabaseClient || supabaseClient;
  if (!client || typeof client.channel !== "function" || schoolInformationChannel) return;
  schoolInformationChannel = client
    .channel(`school-information:${userId}:${schoolId}`)
    .on(
      "postgres_changes",
      {
        event: "UPDATE",
        schema: "public",
        table: "schools",
        filter: `id=eq.${schoolId}`,
      },
      () => {
        void loadSchoolProfile();
      },
    )
    .on(
      "postgres_changes",
      {
        event: "UPDATE",
        schema: "public",
        table: "profiles",
        filter: `id=eq.${userId}`,
      },
      async () => {
        try {
          const access = await checkAdminAuth();
          schoolInformationUser = access.user;
          if (access.isGraduatedStudent) {
            window.PageDataCache?.remove(schoolInformationCacheKey);
            const form =
              document.getElementById("schoolInformationForm") || document.querySelector("form");
            if (form) form.style.display = "none";
            const kpiSection = document.getElementById("siKpiSection");
            if (kpiSection) kpiSection.hidden = true;
            document.getElementById("schoolInformationPage")?.classList.add("graduated-school-access");
            showSchoolInformationMessage(
              "School Information is unavailable because your enrollment is marked as graduated or transferred. Contact your school administrator if you think this is a mistake.",
            );
            return;
          }
          const nextSchoolId = access.profile?.school_id;
          if (!nextSchoolId) {
            window.PageDataCache?.remove(schoolInformationCacheKey);
            const form =
              document.getElementById("schoolInformationForm") || document.querySelector("form");
            if (form) form.style.display = "none";
            showSchoolInformationMessage("Your account is not linked to a school.", "error");
            return;
          }
          if (nextSchoolId && nextSchoolId !== schoolInformationSchoolId) {
            void client.removeChannel(schoolInformationChannel);
            schoolInformationChannel = null;
            schoolInformationSchoolId = nextSchoolId;
            schoolInformationCacheKey = `school-information:${access.user.id}:${nextSchoolId}`;
            const cached = window.PageDataCache?.get(schoolInformationCacheKey);
            if (cached) applySchoolProfile(cached);
            subscribeToSchoolInformationChanges(access.user.id, nextSchoolId);
            void loadSchoolProfile();
          } else if (!access.isAdmin) {
            disableFormInputs(
              document.getElementById("schoolInformationForm") || document.querySelector("form"),
            );
          } else {
            enableFormInputs(
              document.getElementById("schoolInformationForm") || document.querySelector("form"),
            );
          }
        } catch (error) {
          disableFormInputs(
            document.getElementById("schoolInformationForm") || document.querySelector("form"),
          );
          showSchoolInformationMessage(schoolInformationErrorMessage(error), "error");
        }
      },
    )
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "student_enrollments",
        filter: `student_id=eq.${userId}`,
      },
      async () => {
        try {
          const access = await checkAdminAuth();
          if (access.isGraduatedStudent) {
            window.PageDataCache?.remove(schoolInformationCacheKey);
            const form =
              document.getElementById("schoolInformationForm") || document.querySelector("form");
            if (form) form.style.display = "none";
            const kpiSection = document.getElementById("siKpiSection");
            if (kpiSection) kpiSection.hidden = true;
            document.getElementById("schoolInformationPage")?.classList.add("graduated-school-access");
            showSchoolInformationMessage(
              "School Information is unavailable because your enrollment is marked as graduated or transferred. Contact your school administrator if you think this is a mistake.",
            );
          }
        } catch (error) {
          disableFormInputs(
            document.getElementById("schoolInformationForm") || document.querySelector("form"),
          );
          showSchoolInformationMessage(schoolInformationErrorMessage(error), "error");
        }
      },
    )
    .subscribe();
  const cleanup = () => {
    if (!schoolInformationChannel) return;
    void client.removeChannel(schoolInformationChannel);
    schoolInformationChannel = null;
  };
  window.addEventListener("pagehide", cleanup, { once: true });
  window.addEventListener("thub:page-dispose", cleanup, { once: true });
}

async function handleFormSubmit() {
  const formData = {
    school_name: getValue("schoolName").trim(),
    school_motto: getValue("schoolMotto").trim(),
    email: getValue("schoolEmail").trim(),
    alternative_phone: getValue("alternativePhone").trim(),
    website: getValue("schoolWebsite").trim(),
    address: getValue("schoolAddress").trim(),
    city: getValue("city") ? getValue("city").trim() : getValue("schoolCity").trim(),
    country: getValue("country")
      ? getValue("country").trim()
      : getValue("schoolCountry").trim(),
    principal_name: getValue("principalName").trim(),
    principal_email: getValue("principalEmail").trim(),
    principal_phone: getValue("principalPhone").trim(),
    school_type: getValue("schoolType"),
    education_level: getValue("educationLevel"),
  };

  const logoInput = document.getElementById("schoolLogo");
  const logoFile = logoInput?.files?.[0];

  let hasChanges = Boolean(logoFile);
  const changedFields = [];
  if (logoFile) changedFields.push("School Logo");

  for (const key in formData) {
    const currentValue = formData[key] ?? "";
    const originalValue = originalSchoolData[key] ?? "";

    if (currentValue.toString().trim() !== originalValue.toString().trim()) {
      hasChanges = true;
      changedFields.push(key.replace(/_/g, " "));
    }
  }

  if (!hasChanges) {
    showToast("No changes detected.", "info");
    return;
  }

  const validation = validateSchoolProfileInput(formData);
  if (!validation.valid) {
    showToast(validation.error, "error");
    return;
  }

  const saveBtn = document.querySelector(
    '#schoolInformationForm .save-btn, #schoolInformationForm button[type="submit"]',
  );
  let uploadedLogoPath = null;

  try {
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Saving...';
    }

    if (logoFile && existingRecordId) {
      const compressedBlob = await compressImageToBlob(logoFile, 800, 0.7);

      // Keep each uploaded logo at its own path so audit history can still
      // display the previous image after a later logo change.
      const versionId =
        globalThis.crypto?.randomUUID?.() ||
        `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const filePath = `school-logos/${existingRecordId}/${versionId}.jpg`;

      const { error: uploadError } = await supabaseClient.storage
        .from("avatars")
        .upload(filePath, compressedBlob, {
          contentType: "image/jpeg",
          upsert: false,
        });

      if (uploadError) throw uploadError;
      uploadedLogoPath = filePath;

      const { data: publicUrlData } = supabaseClient.storage
        .from("avatars")
        .getPublicUrl(filePath);

      formData.logo_url = `${publicUrlData.publicUrl}?t=${Date.now()}`;
    }

    let savedRecord;
    let error;
    const isNewRecord = !existingRecordId;

    if (existingRecordId) {
      const { data, error: updateErr } = await supabaseClient
        .from("schools")
        .update({ ...formData, updated_at: new Date().toISOString() })
        .eq("id", existingRecordId)
        .select()
        .maybeSingle();

      error = updateErr;
      savedRecord = data;
    } else {
      const { data, error: insertErr } = await supabaseClient
        .from("schools")
        .insert([formData])
        .select()
        .single();

      error = insertErr;
      savedRecord = data;
    }

    if (error) throw error;

    if (existingRecordId && !savedRecord) {
      if (uploadedLogoPath) {
        const { error: cleanupError } = await supabaseClient.storage
          .from("avatars")
          .remove([uploadedLogoPath]);
        if (cleanupError) {
          console.error("Could not remove the unused school logo upload:", cleanupError);
        }
        uploadedLogoPath = null;
      }
      showToast(
        "School information was not saved. This school may be inactive or your account may not have permission to update it.",
        "error",
      );
      return;
    }

    if (savedRecord) {
      existingRecordId = savedRecord.id;
      applySchoolProfile(savedRecord);
      window.PageDataCache?.set(schoolInformationCacheKey, savedRecord);
      uploadedLogoPath = null;
    }

    if (logoInput) {
      logoInput.value = "";
    }

    showToast("School information saved successfully!", "success");

    if (typeof logActivity === "function" && savedRecord) {
      const schoolId = savedRecord.id;
      let activityMessage = "School information updated";

      if (isNewRecord) {
        activityMessage = `School profile initialized: ${savedRecord.school_name || "New School"}`;
      } else if (changedFields.length > 0) {
        const formattedFields = changedFields
          .map((f) => f.charAt(0).toUpperCase() + f.slice(1))
          .join(", ");
        activityMessage = `School details updated: ${formattedFields}`;
      }

      await logActivity(schoolId, activityMessage, "purple", "Everyone");
    }
  } catch (err) {
    console.error("Error saving profile:", err);

    if (uploadedLogoPath) {
      const { error: cleanupError } = await supabaseClient.storage
        .from("avatars")
        .remove([uploadedLogoPath]);
      if (cleanupError) {
        console.error("Could not remove the unused school logo upload:", cleanupError);
      }
    }

    showSchoolInformationMessage(schoolInformationErrorMessage(err, "save"), "error");
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.innerHTML = '<i class="fa-solid fa-floppy-disk" aria-hidden="true"></i> Save Changes';
    }
  }
}

function getValue(id) {
  const el = document.getElementById(id);
  return el ? el.value : "";
}

function setValue(id, val) {
  const el = document.getElementById(id);
  if (!el || val === null || val === undefined) return;
  if (el.tagName === "SELECT") {
    const strVal = String(val);
    const matchingOpt = Array.from(el.options || []).find(
      (opt) => opt.value === strVal || opt.value.toLowerCase() === strVal.trim().toLowerCase(),
    );
    if (matchingOpt) {
      el.value = matchingOpt.value;
      return;
    }
  }
  el.value = val;
}

function resetToOriginalData() {
  if (!originalSchoolData || Object.keys(originalSchoolData).length === 0) {
    return;
  }

  applySchoolProfile(originalSchoolData);

  const logoInput = document.getElementById("schoolLogo");
  if (logoInput) {
    logoInput.value = "";
  }

  const logoImg = document.getElementById("schoolLogoPreview");
  if (logoImg) {
    logoImg.src = originalSchoolData.logo_url || logoImg.dataset.fallbackSrc || "";
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", async () => {
    const form =
      document.getElementById("schoolInformationForm") ||
      document.getElementById("schoolProfileForm") ||
      document.querySelector("form");
    const loader = document.getElementById("formLoader");
    const kpiSection = document.getElementById("siKpiSection");

    let access = { isAdmin: false, isGraduatedStudent: false, user: null };
    try {
      access = await checkAdminAuth();
      schoolInformationUser = access.user;
    } catch (error) {
      console.error("Could not determine School Information access:", error);
      showSchoolInformationMessage(schoolInformationErrorMessage(error), "error");
    }

    if (access.isAdmin) enableFormInputs(form);
    else disableFormInputs(form);

    if (access.isGraduatedStudent) {
      const page = document.getElementById("schoolInformationPage");
      page?.classList.add("graduated-school-access");
      if (kpiSection) kpiSection.hidden = true;
      if (form) {
        form.style.display = "none";
        form.classList.add("auth-ready");
      }
      if (loader) loader.style.display = "none";
      showSchoolInformationMessage(
        "School Information is unavailable because your enrollment is marked as graduated or transferred. Contact your school administrator if you think this is a mistake.",
      );
      return;
    }

    schoolInformationSchoolId = access.profile?.school_id || null;
    if (schoolInformationSchoolId && access.user) {
      schoolInformationCacheKey = `school-information:${access.user.id}:${schoolInformationSchoolId}`;
      const cachedSchool = window.PageDataCache?.get(schoolInformationCacheKey);
      if (cachedSchool) {
        applySchoolProfile(cachedSchool);
        if (loader) loader.style.display = "none";
        if (form) form.classList.add("auth-ready");
      }
      subscribeToSchoolInformationChanges(access.user.id, schoolInformationSchoolId);
    }

    window.bindPageRefreshButton?.("refreshSchoolInformationBtn", async () => {
      window.PageDataCache?.remove(schoolInformationCacheKey);
      await loadSchoolProfile();
    });

    await loadSchoolProfile();

    if (loader) loader.style.display = "none";
    if (form) form.classList.add("auth-ready");

    if (form && access.isAdmin) {
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        await handleFormSubmit();
      });

      form.addEventListener("reset", (e) => {
        e.preventDefault();
        resetToOriginalData();
        if (typeof showToast === "function") {
          showToast("Reverted unsaved changes.", "info");
        }
      });

      const markDirty = () => updateDirtyStateIndicator(true);
      form.addEventListener("input", markDirty);
      form.addEventListener("change", markDirty);
    }

    const logoInput = document.getElementById("schoolLogo");
    const logoPreview = document.getElementById("schoolLogoPreview");
    const logoFileNameEl = document.getElementById("siLogoFileName");

    if (logoInput && logoPreview) {
      logoInput.addEventListener("change", (event) => {
        const file = event.target.files?.[0];
        if (!file) {
          logoPreview.src =
            originalSchoolData.logo_url || logoPreview.dataset.fallbackSrc || "";
          if (logoFileNameEl) {
            logoFileNameEl.textContent = "PNG or JPG logo (auto-compressed)";
          }
          return;
        }
        if (file.type && !file.type.startsWith("image/")) {
          if (typeof showToast === "function") {
            showToast("Please select a valid image file for the school logo.", "error");
          }
          logoInput.value = "";
          return;
        }
        if (logoFileNameEl) {
          const kb = Math.max(1, Math.round(file.size / 1024));
          logoFileNameEl.textContent = `Selected: ${file.name} (${kb} KB)`;
        }
        const reader = new FileReader();
        reader.onload = (e) => {
          logoPreview.src = e.target.result;
        };
        reader.readAsDataURL(file);
        updateDirtyStateIndicator(true);
      });
    }
  });
}
