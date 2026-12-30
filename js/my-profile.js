const DEFAULT_AVATAR =
  "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 128 128' width='128' height='128'><circle cx='64' cy='64' r='64' fill='%23E4E6EB'/><circle cx='64' cy='46' r='22' fill='%23B0B3B8'/><path d='M24 112c0-22 18-40 40-40s40 18 40 40' fill='%23B0B3B8'/></svg>";

let currentProfileData = null;
let myProfileDetailsReadOnly = false;
let removeProfilePhotoRequested = false;
let myProfileCacheKey = null;
let myProfileChannel = null;

function formatProfileRoleLabel(role) {
  const key = String(role || "").trim().toLowerCase();
  const labels = {
    admin: "Administrator",
    teacher: "Teacher",
    accountant: "Accountant",
    librarian: "Librarian",
    receptionist: "Receptionist",
    student: "Student",
    parent: "Parent",
  };
  return labels[key] || "Account User";
}

function formatProfileUpdatedDate(isoString) {
  if (!isoString) return "Not set";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "Not set";
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function evaluatePasswordStrengthChecklist(password = "") {
  const value = String(password || "");
  const lengthOk = value.length >= 12 && value.length <= 20;
  const noSpaces = value.length > 0 && !/\s/.test(value);
  const hasUpper = /[A-Z]/.test(value);
  const hasLower = /[a-z]/.test(value);
  const hasSpecial = /[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(value);
  return {
    lengthOk,
    noSpaces,
    hasUpper,
    hasLower,
    hasSpecial,
    isValid: lengthOk && noSpaces && hasUpper && hasLower && hasSpecial,
  };
}

function validatePasswordRequirements(password) {
  if (!password) {
    return { isValid: false, message: "Password is required." };
  }

  const checks = evaluatePasswordStrengthChecklist(password);

  if (!checks.lengthOk) {
    return {
      isValid: false,
      message: "Password must be between 12 and 20 characters long.",
    };
  }
  if (!checks.noSpaces) {
    return { isValid: false, message: "Password must not contain spaces." };
  }
  if (!checks.hasUpper) {
    return {
      isValid: false,
      message: "Password must include at least one uppercase letter.",
    };
  }
  if (!checks.hasLower) {
    return {
      isValid: false,
      message: "Password must include at least one lowercase letter.",
    };
  }
  if (!checks.hasSpecial) {
    return {
      isValid: false,
      message: "Password must include at least one special character.",
    };
  }

  return { isValid: true, message: "" };
}

function validateProfileInputs(fullName, email, phone) {
  if (!fullName || fullName.length < 3 || fullName.length > 100) {
    return "Invalid full name length (must be 3-100 characters).";
  }
  const words = fullName.split(/\s+/);
  if (words.length < 2 || words.length > 4) {
    return "Full name must contain between 2 and 4 words.";
  }

  const emailRegex = /^[a-zA-Z0-9._+-]+@gmail\.com$/i;
  if (!email || !emailRegex.test(email)) {
    return "Email must be a valid @gmail.com address.";
  }

  if (!phone || !/^(077|088)\d{7}$/.test(phone)) {
    return "Invalid phone number. Must start with 077 or 088 and contain 10 digits.";
  }

  return null;
}

function getMyProfileErrorMessage(error, context = "profile", action = "update") {
  const code = String(error?.code || "").toLowerCase();
  const status = Number(error?.status || error?.statusCode || 0);
  const diagnostic = `${error?.message || ""} ${error?.details || ""} ${error?.hint || ""}`.toLowerCase();

  if (/school.{0,30}inactive|inactive.{0,30}school|school is not active/.test(diagnostic)) {
    return "This school is inactive, so this change is not allowed right now. Contact your school administrator for help.";
  }
  if (
    code === "42501" ||
    status === 403 ||
    /row-level security|permission denied|insufficient privilege|not authorized|unauthorized|access denied|not allowed/.test(diagnostic)
  ) {
    if (action === "load") {
      return `Could not load your ${context} because your account does not have permission. Contact your school administrator if you need help.`;
    }
    if (context === "password") {
      return "Your account is not allowed to change the password here. Sign in again or contact support for help.";
    }
    return "Your profile could not be saved because your account or school does not have permission for this change. Contact your school administrator if you need help.";
  }
  if (
    status === 401 ||
    code === "pgrst301" ||
    /invalid jwt|session.*expired|refresh token/.test(diagnostic)
  ) {
    return "Your session has expired. Sign in again and retry.";
  }
  if (/failed to fetch|network|connection|timeout|timed out/.test(diagnostic)) {
    return `Could not connect to ${action} your ${context}. Check your internet connection and try again.`;
  }
  if (code === "pgrst116") {
    return "Your profile could not be found. Sign in again or contact your school administrator.";
  }
  if (
    code === "23505" ||
    code === "email_exists" ||
    code === "user_already_exists" ||
    /already registered|email.*already|phone_number/.test(diagnostic)
  ) {
    if (/phone_number|phone number/.test(diagnostic)) {
      return "That phone number is already registered to another account.";
    }
    return "An account with that email address already exists. Use a different email address.";
  }
  if (code === "invalid_credentials" || /invalid login credentials|current password.*incorrect|password.*incorrect/.test(diagnostic)) {
    return "The current password is incorrect. Check it and try again.";
  }
  if (/same password|different from the old password/.test(diagnostic) || code === "same_password") {
    return "Choose a new password that is different from your current password.";
  }
  if (/weak password|password should be at least|password.*too short/.test(diagnostic)) {
    return "That password does not meet the security requirements. Choose a stronger password and try again.";
  }
  if (/email rate limit|rate limit/.test(diagnostic)) {
    return "Too many attempts were made. Wait a little while, then try again.";
  }
  if (/file size|payload too large|object.*too large/.test(diagnostic) || status === 413) {
    return "The profile photo is too large. Choose a smaller image and try again.";
  }
  return `Could not update your ${context}. Please try again.`;
}

function showMyProfileError(error, context = "profile", action = "update") {
  console.error(`My Profile ${context} error:`, error);
  const message = getMyProfileErrorMessage(error, context, action);
  if (typeof showToast === "function") showToast(message, "error");
  return message;
}

function syncProfileIdentityUI(profileData) {
  const roleLabel = formatProfileRoleLabel(profileData?.role);
  const isActive =
    String(profileData?.status || "active").trim().toLowerCase() === "active";

  const roleChip = document.getElementById("mpRoleChip");
  if (roleChip) {
    roleChip.textContent = roleLabel;
    roleChip.hidden = false;
  }

  const statusChip = document.getElementById("mpStatusChip");
  if (statusChip) {
    statusChip.textContent = isActive ? "Active" : "Inactive";
    statusChip.classList.toggle("is-inactive", !isActive);
    statusChip.hidden = false;
  }

  const modeChip = document.getElementById("mpModeChip");
  if (modeChip) {
    modeChip.hidden = !myProfileDetailsReadOnly;
  }

  const kpiRole = document.getElementById("mpKpiRole");
  if (kpiRole) kpiRole.textContent = roleLabel;

  const kpiStatusCard = document.getElementById("mpKpiStatusCard");
  const kpiStatus = document.getElementById("mpKpiStatus");
  const kpiStatusSub = document.getElementById("mpKpiStatusSub");
  if (kpiStatusCard) kpiStatusCard.classList.toggle("is-active", isActive);
  if (kpiStatus) kpiStatus.textContent = isActive ? "Active" : "Inactive";
  if (kpiStatusSub) {
    kpiStatusSub.textContent = isActive
      ? "Portal access enabled"
      : "Account currently deactivated";
  }

  const kpiModeCard = document.getElementById("mpKpiModeCard");
  const kpiMode = document.getElementById("mpKpiMode");
  const kpiModeSub = document.getElementById("mpKpiModeSub");
  if (kpiModeCard) {
    kpiModeCard.classList.toggle("is-readonly", myProfileDetailsReadOnly);
  }
  if (kpiMode) {
    kpiMode.textContent = myProfileDetailsReadOnly ? "Read-Only" : "Editable";
  }
  if (kpiModeSub) {
    kpiModeSub.textContent = myProfileDetailsReadOnly
      ? "Password update still enabled"
      : "Profile details & photo controls";
  }

  const kpiUpdated = document.getElementById("mpKpiUpdated");
  if (kpiUpdated) {
    kpiUpdated.textContent = formatProfileUpdatedDate(profileData?.updatedAt);
  }

  const displayName = document.getElementById("mpDisplayName");
  const displayEmail = document.getElementById("mpDisplayEmail");
  if (displayName) {
    displayName.textContent = profileData?.fullName || "Unnamed Account";
  }
  if (displayEmail) {
    displayEmail.textContent = profileData?.email || "No email on file";
  }
}

function populateProfileForm(data) {
  const fullNameEl = document.getElementById("fullName");
  const emailEl = document.getElementById("emailAddress");
  const phoneEl = document.getElementById("phoneNumber");
  const avatarEl = document.getElementById("profileAvatar");

  if (fullNameEl) fullNameEl.value = data.fullName || "";
  if (emailEl) emailEl.value = data.email || "";
  if (phoneEl) phoneEl.value = data.phone || "";
  if (avatarEl) avatarEl.src = data.photoUrl || DEFAULT_AVATAR;

  syncProfileIdentityUI(data);
}

function applyMyProfileReadOnlyState() {
  myProfileDetailsReadOnly = true;
  document
    .getElementById("profileInformationSection")
    ?.classList.add("graduated-profile-readonly");
  const notice = document.getElementById("profileInformationNotice");
  if (notice) {
    notice.textContent =
      "Your enrollment is marked as graduated or transferred. Profile details are read-only; you can still change your password below.";
    notice.hidden = false;
  }
  ["fullName", "emailAddress", "phoneNumber", "myProfilePhoto"].forEach((id) => {
    const field = document.getElementById(id);
    if (field) field.disabled = true;
  });
  document
    .getElementById("saveProfileInfo")
    ?.style.setProperty("display", "none", "important");
  document
    .getElementById("resetProfileInfo")
    ?.style.setProperty("display", "none", "important");
  document
    .getElementById("profilePhotoActions")
    ?.style.setProperty("display", "none", "important");
  if (currentProfileData) syncProfileIdentityUI(currentProfileData);
}

async function syncStudentEnrollmentReadOnlyState(userId, profile) {
  const saveBtn = document.getElementById("saveProfileInfo");
  const profileSection = document.getElementById("profileInformationSection");
  if (!profile) return;

  if (String(profile.role || "").trim().toLowerCase() !== "student") {
    profileSection?.classList.add("profile-information-editable");
    if (saveBtn) saveBtn.style.display = "inline-flex";
    return;
  }

  try {
    let enrollmentQuery = supabaseClient
      .from("student_enrollments")
      .select("enrollment_status")
      .eq("student_id", userId);
    if (profile.school_id) {
      enrollmentQuery = enrollmentQuery.eq("school_id", profile.school_id);
    }
    const { data: enrollment, error: dbError } = await enrollmentQuery;

    if (dbError) {
      showMyProfileError(dbError, "enrollment information", "load");
      return;
    }

    const isRestrictedType = (enrollment || []).some((record) =>
      ["graduated", "transferred", "transfered"].includes(
        String(record.enrollment_status || "").trim().toLowerCase(),
      ),
    );

    if (isRestrictedType) {
      applyMyProfileReadOnlyState();
    } else {
      profileSection?.classList.add("profile-information-editable");
      if (saveBtn) saveBtn.style.display = "inline-flex";
    }
  } catch (error) {
    showMyProfileError(error, "enrollment information", "load");
  }
}

async function loadMyProfile({ silent = false } = {}) {
  try {
    const { data, error: authError } = await supabaseClient.auth.getUser();
    if (authError) throw authError;
    const user = data?.user;

    if (!user) {
      showMyProfileError({ status: 401 }, "profile", "load");
      return;
    }

    myProfileCacheKey = `my-profile:${user.id}`;
    const cachedProfile = window.PageDataCache?.get(myProfileCacheKey);
    if (cachedProfile && typeof cachedProfile === "object") {
      currentProfileData = {
        ...cachedProfile,
        email: user.email || cachedProfile.email || "",
      };
      populateProfileForm(currentProfileData);
      checkProfileChanges();
    }
    subscribeToMyProfileChanges(user.id);

    const { data: profile, error } = await supabaseClient
      .from("profiles")
      .select("photo_url, full_name, email, phone_number, role, status, school_id, updated_at")
      .eq("id", user.id)
      .single();

    if (error) {
      if (!silent || !cachedProfile) showMyProfileError(error, "profile", "load");
      return;
    }

    let avatarUrl = profile.photo_url || DEFAULT_AVATAR;
    if (profile.photo_url && !profile.photo_url.includes("?t=")) {
      avatarUrl = `${profile.photo_url}?t=${Date.now()}`;
    }

    currentProfileData = {
      fullName: profile.full_name || "",
      email: user.email || profile.email || "",
      phone: profile.phone_number || "",
      photoUrl: avatarUrl,
      role: profile.role || "",
      status: profile.status || "active",
      school_id: profile.school_id || null,
      updatedAt: profile.updated_at || null,
    };

    window.PageDataCache?.set(myProfileCacheKey, currentProfileData);
    populateProfileForm(currentProfileData);
    await syncStudentEnrollmentReadOnlyState(user.id, profile);
    checkProfileChanges();
  } catch (error) {
    if (!silent || !currentProfileData) {
      showMyProfileError(error, "profile", "load");
    }
  }
}

function subscribeToMyProfileChanges(userId) {
  const client = window.supabaseClient || supabaseClient;
  if (!client || typeof client.channel !== "function" || myProfileChannel) return;
  myProfileChannel = client
    .channel(`my-profile:${userId}`)
    .on(
      "postgres_changes",
      {
        event: "UPDATE",
        schema: "public",
        table: "profiles",
        filter: `id=eq.${userId}`,
      },
      () => {
        void loadMyProfile({ silent: true });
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
        const authContext = await window.getAuthContext?.(true);
        let enrollmentQuery = client
          .from("student_enrollments")
          .select("enrollment_status")
          .eq("student_id", userId);
        if (authContext?.profile?.school_id) {
          enrollmentQuery = enrollmentQuery.eq(
            "school_id",
            authContext.profile.school_id,
          );
        }
        const { data, error } = await enrollmentQuery;
        if (error) return;
        const restricted = (data || []).some((record) =>
          ["graduated", "transferred", "transfered"].includes(
            String(record.enrollment_status || "").trim().toLowerCase(),
          ),
        );
        if (restricted) applyMyProfileReadOnlyState();
      },
    )
    .subscribe();

  const cleanup = () => {
    if (!myProfileChannel) return;
    void client.removeChannel(myProfileChannel);
    myProfileChannel = null;
  };
  window.addEventListener("pagehide", cleanup, { once: true });
  window.addEventListener("thub:page-dispose", cleanup, { once: true });
}

function compressImageToBlob(file, maxWidth = 800, quality = 0.7) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);

    reader.onload = (event) => {
      const img = new Image();
      img.src = event.target.result;

      img.onload = () => {
        let width = img.width;
        let height = img.height;

        if (width > maxWidth) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        }

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);

        canvas.toBlob(
          (blob) => {
            blob ? resolve(blob) : reject(new Error("Canvas encoding failed."));
          },
          "image/jpeg",
          quality,
        );
      };

      img.onerror = (err) => reject(err);
    };

    reader.onerror = (err) => reject(err);
  });
}

function updateRemovePhotoButtonState() {
  const removeBtn = document.getElementById("removeProfilePhotoBtn");
  const avatarImg = document.getElementById("profileAvatar");
  if (!removeBtn || !avatarImg) return;
  const isDefaultAvatar = avatarImg.src === DEFAULT_AVATAR;
  removeBtn.disabled = myProfileDetailsReadOnly || isDefaultAvatar;
}

function checkProfileChanges() {
  const saveBtn = document.getElementById("saveProfileInfo");
  if (saveBtn) saveBtn.disabled = false;

  const unsavedPill = document.getElementById("mpUnsavedPill");
  if (unsavedPill && currentProfileData && !myProfileDetailsReadOnly) {
    const fullName = document.getElementById("fullName")?.value.trim() ?? "";
    const email = document.getElementById("emailAddress")?.value.trim() ?? "";
    const phone = document.getElementById("phoneNumber")?.value.trim() ?? "";
    const fileInput = document.getElementById("myProfilePhoto");
    const hasNewFile = Boolean(fileInput?.files?.length);
    const hasTextChanged =
      fullName !== (currentProfileData.fullName ?? "") ||
      email !== (currentProfileData.email ?? "") ||
      phone !== (currentProfileData.phone ?? "");
    unsavedPill.hidden = !(hasTextChanged || hasNewFile || removeProfilePhotoRequested);
  } else if (unsavedPill) {
    unsavedPill.hidden = true;
  }

  updateRemovePhotoButtonState();
}

function syncPasswordStrengthUI() {
  const newPassword = document.getElementById("newPassword")?.value || "";
  const confirmPassword = document.getElementById("confirmPassword")?.value || "";
  const checks = evaluatePasswordStrengthChecklist(newPassword);

  const ruleMap = [
    ["pwRuleLength", checks.lengthOk],
    ["pwRuleSpaces", checks.noSpaces],
    ["pwRuleUpper", checks.hasUpper],
    ["pwRuleLower", checks.hasLower],
    ["pwRuleSpecial", checks.hasSpecial],
  ];

  ruleMap.forEach(([id, met]) => {
    const item = document.getElementById(id);
    if (!item) return;
    item.classList.toggle("is-met", met);
    const icon = item.querySelector("i");
    if (icon) {
      icon.className = met
        ? "fa-solid fa-circle-check"
        : "fa-regular fa-circle";
    }
  });

  const matchHint = document.getElementById("confirmPasswordHint");
  if (matchHint) {
    if (!confirmPassword) {
      matchHint.hidden = true;
      matchHint.textContent = "";
      matchHint.classList.remove("is-match", "is-mismatch");
    } else if (newPassword === confirmPassword) {
      matchHint.hidden = false;
      matchHint.textContent = "Passwords match";
      matchHint.classList.add("is-match");
      matchHint.classList.remove("is-mismatch");
    } else {
      matchHint.hidden = false;
      matchHint.textContent = "Passwords do not match yet";
      matchHint.classList.add("is-mismatch");
      matchHint.classList.remove("is-match");
    }
  }
}

async function handleUpdateProfile(event) {
  if (event) event.preventDefault();
  if (myProfileDetailsReadOnly) {
    showToast(
      "Graduated or transferred students cannot edit profile information.",
      "error",
    );
    return;
  }

  let user;
  try {
    const { data, error } = await supabaseClient.auth.getUser();
    if (error) throw error;
    user = data?.user;
    if (!user) {
      showMyProfileError({ status: 401 }, "profile");
      return;
    }
  } catch (error) {
    showMyProfileError(error, "profile");
    return;
  }

  const fullName = document.getElementById("fullName").value.trim();
  const email = document.getElementById("emailAddress").value.trim();
  const fileInput = document.getElementById("myProfilePhoto");
  const phoneInput = document.getElementById("phoneNumber").value.trim();
  const saveBtn = document.getElementById("saveProfileInfo");

  const avatarFile = fileInput && fileInput.files ? fileInput.files[0] : null;

  const origName = currentProfileData?.fullName ?? "";
  const origEmail = currentProfileData?.email ?? "";
  const origPhone = currentProfileData?.phone ?? "";

  const hasTextChanged =
    fullName !== origName || email !== origEmail || phoneInput !== origPhone;

  const hasNewFile = Boolean(avatarFile);

  if (!hasTextChanged && !hasNewFile && !removeProfilePhotoRequested) {
    showToast("No changes detected.", "info");
    return;
  }

  const validationError = validateProfileInputs(fullName, email, phoneInput);
  if (validationError) {
    showToast(validationError, "error");
    return;
  }

  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = "Saving...";
  }

  let uploadedAvatarPath = null;
  let emailUpdateRequested = false;

  try {
    let photoUrl = currentProfileData?.photoUrl;

    if (fileInput && fileInput.files[0]) {
      const file = fileInput.files[0];
      const compressedBlob = await compressImageToBlob(file, 800, 0.7);

      const versionId =
        globalThis.crypto?.randomUUID?.() ||
        `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const filePath = `${user.id}/${versionId}.jpg`;

      const { error: uploadError } = await supabaseClient.storage
        .from("avatars")
        .upload(filePath, compressedBlob, {
          contentType: "image/jpeg",
          upsert: false,
        });

      if (uploadError) throw uploadError;
      uploadedAvatarPath = filePath;

      const { data: urlData } = supabaseClient.storage
        .from("avatars")
        .getPublicUrl(filePath);

      photoUrl = `${urlData.publicUrl}?t=${Date.now()}`;
      removeProfilePhotoRequested = false;
    } else if (removeProfilePhotoRequested) {
      photoUrl = null;
    }

    const isEmailChanging = email !== user.email;
    if (isEmailChanging) {
      const { error: authError } = await supabaseClient.auth.updateUser({
        email,
      });
      if (authError) throw authError;
      emailUpdateRequested = true;
    }

    const { data: updatedProfile, error: updateError } = await supabaseClient
      .from("profiles")
      .update({
        full_name: fullName,
        phone_number: phoneInput,
        photo_url: photoUrl,
      })
      .eq("id", user.id)
      .select("id");

    if (updateError) throw updateError;

    if (!updatedProfile || updatedProfile.length === 0) {
      const noProfileRowError = new Error("Profile update returned no rows.");
      noProfileRowError.code = "42501";
      throw noProfileRowError;
    }

    uploadedAvatarPath = null;
    removeProfilePhotoRequested = false;

    if (isEmailChanging) {
      showToast(
        "Profile saved! Check your new email address to confirm the change.",
        "info",
      );
    } else {
      showToast("Profile updated successfully!", "success");
    }

    const fileNameEl = document.getElementById("profilePhotoFileName");
    if (fileNameEl) {
      fileNameEl.textContent = "";
      fileNameEl.hidden = true;
    }

    await loadMyProfile();

    if (fileInput) fileInput.value = "";
    checkProfileChanges();
  } catch (err) {
    if (uploadedAvatarPath) {
      try {
        const { error: cleanupError } = await supabaseClient.storage
          .from("avatars")
          .remove([uploadedAvatarPath]);
        if (cleanupError) {
          console.error("Could not remove unused profile photo upload:", cleanupError);
        }
      } catch (cleanupError) {
        console.error("Could not remove unused profile photo upload:", cleanupError);
      }
    }

    let message = getMyProfileErrorMessage(err, "profile");
    if (emailUpdateRequested) {
      message = `Your email change request was sent, but the rest of your profile could not be saved. ${message}`;
    }
    console.error("My Profile save error:", err);
    showToast(message, "error");
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = "Save Changes";
    }
  }
}

async function handleChangePassword(event) {
  if (event) event.preventDefault();

  const currentPassword = document.getElementById("currentPassword").value;
  const newPassword = document.getElementById("newPassword").value;
  const confirmPassword = document.getElementById("confirmPassword").value;
  const saveBtn =
    document.getElementById("savePasswordBtn") ||
    document.querySelector("#changeMyPassword .savepassword-btn, #changeMyPassword .save-btn");

  if (!currentPassword) {
    showToast("Please enter your current password.", "error");
    return;
  }

  if (newPassword !== confirmPassword) {
    showToast("New passwords do not match.", "error");
    return;
  }

  const validation = validatePasswordRequirements(newPassword);
  if (!validation.isValid) {
    showToast(validation.message, "error");
    return;
  }

  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = "Updating...";
  }

  try {
    const { error } = await supabaseClient.auth.updateUser({
      password: newPassword,
      current_password: currentPassword,
    });
    if (error) throw error;

    showToast("Password updated successfully!", "success");
    document.getElementById("changeMyPassword")?.reset();
    syncPasswordStrengthUI();
  } catch (err) {
    showMyProfileError(err, "password");
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = "Update Password";
    }
  }
}

function bindMyProfilePageHandlers() {
  const profileForm = document.getElementById("myProfileForm");
  const fileInput = document.getElementById("myProfilePhoto");

  if (profileForm && !profileForm.dataset.bound) {
    profileForm.dataset.bound = "true";
    profileForm.addEventListener("submit", handleUpdateProfile);

    profileForm.addEventListener("reset", (e) => {
      e.preventDefault();
      removeProfilePhotoRequested = false;
      if (currentProfileData) populateProfileForm(currentProfileData);
      if (fileInput) fileInput.value = "";
      const fileNameEl = document.getElementById("profilePhotoFileName");
      if (fileNameEl) {
        fileNameEl.textContent = "";
        fileNameEl.hidden = true;
      }
      checkProfileChanges();
    });
  }

  const removePhotoBtn = document.getElementById("removeProfilePhotoBtn");
  if (removePhotoBtn && !removePhotoBtn.dataset.bound) {
    removePhotoBtn.dataset.bound = "true";
    removePhotoBtn.addEventListener("click", async () => {
      if (myProfileDetailsReadOnly) return;

      const hasPendingLocalFile = Boolean(fileInput?.files?.length);
      const hasSavedPhoto = Boolean(
        currentProfileData?.photoUrl &&
        currentProfileData.photoUrl !== DEFAULT_AVATAR,
      );

      if (fileInput) fileInput.value = "";
      const fileNameEl = document.getElementById("profilePhotoFileName");
      if (fileNameEl) {
        fileNameEl.textContent = "";
        fileNameEl.hidden = true;
      }
      const avatarImg = document.getElementById("profileAvatar");

      if (!hasSavedPhoto && hasPendingLocalFile) {
        if (avatarImg) avatarImg.src = DEFAULT_AVATAR;
        removeProfilePhotoRequested = false;
        checkProfileChanges();
        return;
      }

      if (!hasSavedPhoto) {
        if (avatarImg) avatarImg.src = DEFAULT_AVATAR;
        removeProfilePhotoRequested = false;
        checkProfileChanges();
        return;
      }

      const originalLabel = removePhotoBtn.innerHTML;
      removePhotoBtn.disabled = true;
      removePhotoBtn.textContent = "Deleting...";

      try {
        const { data: authData, error: authError } =
          await supabaseClient.auth.getUser();
        if (authError) throw authError;
        const user = authData?.user;
        if (!user) {
          showMyProfileError({ status: 401 }, "profile", "update");
          return;
        }

        const { error: updateError } = await supabaseClient
          .from("profiles")
          .update({ photo_url: null })
          .eq("id", user.id);

        if (updateError) throw updateError;

        removeProfilePhotoRequested = false;
        if (currentProfileData) {
          currentProfileData.photoUrl = DEFAULT_AVATAR;
          window.PageDataCache?.set(myProfileCacheKey, currentProfileData);
        }
        if (avatarImg) avatarImg.src = DEFAULT_AVATAR;
        showToast("Profile photo deleted.", "success");
      } catch (err) {
        console.error("Delete profile photo error:", err);
        showToast(getMyProfileErrorMessage(err, "profile", "update"), "error");
      } finally {
        removePhotoBtn.innerHTML = originalLabel;
        checkProfileChanges();
      }
    });
  }

  const passwordForm = document.getElementById("changeMyPassword");
  if (passwordForm && !passwordForm.dataset.bound) {
    passwordForm.dataset.bound = "true";
    passwordForm.addEventListener("submit", handleChangePassword);
    passwordForm.addEventListener("reset", () => {
      setTimeout(syncPasswordStrengthUI, 0);
    });
  }

  const newPasswordInput = document.getElementById("newPassword");
  if (newPasswordInput && !newPasswordInput.dataset.bound) {
    newPasswordInput.dataset.bound = "true";
    newPasswordInput.addEventListener("input", syncPasswordStrengthUI);
  }

  const confirmPasswordInput = document.getElementById("confirmPassword");
  if (confirmPasswordInput && !confirmPasswordInput.dataset.bound) {
    confirmPasswordInput.dataset.bound = "true";
    confirmPasswordInput.addEventListener("input", syncPasswordStrengthUI);
  }

  if (fileInput && !fileInput.dataset.bound) {
    fileInput.dataset.bound = "true";
    fileInput.addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      removeProfilePhotoRequested = false;
      const fileNameEl = document.getElementById("profilePhotoFileName");
      if (fileNameEl) {
        fileNameEl.textContent = `Selected: ${file.name}`;
        fileNameEl.hidden = false;
      }
      const reader = new FileReader();
      reader.onload = (event) => {
        const avatarImg = document.getElementById("profileAvatar");
        if (avatarImg) avatarImg.src = event.target.result;
        checkProfileChanges();
      };
      reader.readAsDataURL(file);
    });
  }

  ["fullName", "emailAddress", "phoneNumber"].forEach((id) => {
    const el = document.getElementById(id);
    if (el && !el.dataset.bound) {
      el.dataset.bound = "true";
      el.addEventListener("input", checkProfileChanges);
    }
  });

  const backBtn = document.getElementById("backBtn");
  if (backBtn && !backBtn.dataset.bound) {
    backBtn.dataset.bound = "true";
    backBtn.addEventListener("click", () => {
      window.location.replace("settings.html");
    });
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", () => {
    bindMyProfilePageHandlers();
    syncPasswordStrengthUI();
    loadMyProfile();

    if (typeof window.bindPageRefreshButton === "function") {
      window.bindPageRefreshButton("refreshProfileBtn", async () => {
        window.PageDataCache?.remove(myProfileCacheKey);
        await loadMyProfile();
      });
    }
  });
}
