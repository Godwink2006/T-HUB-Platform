const DEFAULT_AVATAR =
  "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 128 128' width='128' height='128'><circle cx='64' cy='64' r='64' fill='%23E4E6EB'/><circle cx='64' cy='46' r='22' fill='%23B0B3B8'/><path d='M24 112c0-22 18-40 40-40s40 18 40 40' fill='%23B0B3B8'/></svg>";

const SYSTEM_USER_ROLES = ["librarian", "receptionist", "accountant"];

let systemUsers = [];
let systemUsersLoadRequestId = 0;
let systemUsersRefreshTimer = null;
let targetUserToEdit = null;
let originalUserData = null;

function formatSystemUserRoleLabel(role) {
  const key = String(role || "").trim().toLowerCase();
  const labels = {
    librarian: "Librarian",
    receptionist: "Receptionist",
    accountant: "Accountant",
  };
  return labels[key] || "Staff";
}

function validateSystemUserPayload(input = {}, options = {}) {
  const fullName = String(input.full_name || "").trim();
  const words = fullName ? fullName.split(/\s+/) : [];
  if (fullName.length < 3 || fullName.length > 100 || words.length < 2 || words.length > 4) {
    return "Full name must be 2 to 4 words (3-100 characters).";
  }

  const phone = String(input.phone_number || "").trim();
  if (!/^(077|088)\d{7}$/.test(phone)) {
    return "Phone number must start with 077 or 088 and contain 10 digits.";
  }

  const role = String(input.role || "").trim().toLowerCase();
  if (!SYSTEM_USER_ROLES.includes(role)) {
    return "Select a valid role (Librarian, Receptionist, or Accountant).";
  }

  const status = String(input.status || "").trim().toLowerCase();
  if (!["active", "inactive"].includes(status)) {
    return "Select a valid status (Active or Inactive).";
  }

  if (options.requireCredentials) {
    const email = String(input.email || "").trim();
    if (!email || !email.includes("@")) {
      return "Enter a valid email address.";
    }
    const password = String(input.password || "");
    const confirmPassword = String(input.confirmPassword ?? password);
    if (
      password.length < 12 ||
      !/[A-Z]/.test(password) ||
      !/[a-z]/.test(password) ||
      !/[^A-Za-z0-9]/.test(password)
    ) {
      return "Password must be at least 12 characters with uppercase, lowercase, and special characters.";
    }
    if (password !== confirmPassword) {
      return "Passwords do not match.";
    }
  }

  return null;
}

function filterSystemUserRecords(records = [], filters = {}) {
  const query = String(filters.query || "").trim().toLowerCase();
  const roleFilter = String(filters.role || "").trim().toLowerCase();
  const statusFilter = String(filters.status || "").trim().toLowerCase();

  return records.filter((user) => {
    const userRole = String(user?.role || "").trim().toLowerCase();
    const userStatus = String(user?.status || "inactive").trim().toLowerCase();

    if (roleFilter && roleFilter !== "role" && userRole !== roleFilter) {
      return false;
    }

    if (statusFilter && statusFilter !== "status" && userStatus !== statusFilter) {
      return false;
    }

    if (!query) return true;

    const haystack = [
      user?.full_name,
      user?.email,
      user?.phone_number,
      user?.role,
      user?.status,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    return haystack.includes(query);
  });
}

function summarizeSystemUserRecords(records = []) {
  const byRole = {
    librarian: 0,
    receptionist: 0,
    accountant: 0,
  };
  const activeByRole = {
    librarian: 0,
    receptionist: 0,
    accountant: 0,
  };

  let activeCount = 0;
  records.forEach((user) => {
    const role = String(user?.role || "").trim().toLowerCase();
    const isActive = String(user?.status || "").trim().toLowerCase() === "active";
    if (isActive) activeCount += 1;
    if (role in byRole) {
      byRole[role] += 1;
      if (isActive) activeByRole[role] += 1;
    }
  });

  const filledActiveSeats = SYSTEM_USER_ROLES.filter(
    (role) => activeByRole[role] > 0,
  ).length;

  return {
    total: records.length,
    activeCount,
    inactiveCount: Math.max(records.length - activeCount, 0),
    byRole,
    activeByRole,
    filledActiveSeats,
  };
}

function systemUserErrorMessage(error, action = "update") {
  const code = String(error?.code || error?.error_code || "").toLowerCase();
  const status = Number(error?.status || error?.statusCode || error?.context?.status || 0);
  const diagnostic = `${code} ${error?.message || ""} ${error?.details || ""} ${error?.hint || ""}`.toLowerCase();

  if (/school.{0,30}inactive|inactive.{0,30}school/.test(diagnostic)) {
    return "This school is inactive, so system users cannot be changed right now. Contact your school administrator.";
  }
  if (/unique_active_singleton_roles|an active (admin|librarian|receptionist|accountant) already exists|deactivate.*first/.test(diagnostic)) {
    return /^an active /i.test(error?.message || "") && error.message.length < 180
      ? error.message
      : "An active user with this role already exists in your school. Deactivate the current user first.";
  }
  if (
    code === "42501" ||
    status === 403 ||
    code === "forbidden" ||
    /row-level security|permission denied|insufficient privilege|not authorized|unauthorized|access denied|not allowed|admin only|only admins?|only.*admin|administrator required|requires? admin/.test(diagnostic)
  ) {
    return action === "load"
      ? "You do not have permission to view system users. Contact your school administrator."
      : "You do not have permission to manage system users. Contact your school administrator.";
  }
  if (status === 401 || code === "pgrst301" || /invalid jwt|session.*expired|refresh token/.test(diagnostic)) {
    return "Your session has expired. Sign in again and retry.";
  }
  if (/failed to fetch|fetch failed|failed to send a request|network|connection|timeout|timed out/.test(diagnostic)) {
    return `Could not connect to ${action === "load" ? "load" : "save"} system users. Check your internet connection and try again.`;
  }
  if (/phone_number|phone number/.test(diagnostic) && /duplicate|already exists|unique|23505/.test(`${code} ${diagnostic}`)) {
    return "That phone number is already assigned to another user.";
  }
  if (code === "23505" || code === "email_exists" || code === "user_already_exists" || /already registered|user already exists|already in use|email.*already exists/.test(diagnostic)) {
    return "A user with this email address already exists. Use a different email address.";
  }
  if (/weak password|password.*too short|password should be at least/.test(diagnostic)) {
    return "The password does not meet the security requirements. Choose a stronger password and try again.";
  }
  if (/file size|payload too large|object.*too large/.test(diagnostic) || status === 413) {
    return "The photo is too large. Choose a smaller image and try again.";
  }
  if (/canvas|compress|image decode|failed to process.*photo/.test(diagnostic)) {
    return "The photo could not be processed. Choose a different image and try again.";
  }
  if (/function.*(not found|unavailable)|deployment.*not found/.test(diagnostic) || status === 404) {
    return "The user management service is unavailable right now. Contact your administrator.";
  }
  return action === "load"
    ? "System users could not be loaded. Please try again."
    : action === "create"
      ? "The user could not be created. Check the details and try again."
      : "The user could not be updated. Please try again.";
}

async function getSystemUserErrorMessage(error, action) {
  if (error?.context && typeof error.context.json === "function") {
    try {
      const body = await error.context.json();
      if (body && typeof body === "object") {
        error = {
          code: body.code || body.error_code || error.code,
          status: body.status || error.status || error.statusCode,
          message: body.message || body.error || error.message,
          details: body.details || error.details,
          hint: body.hint || error.hint,
        };
      }
    } catch (parseError) {
      // Use the original function error when its response isn't JSON.
    }
  }
  return systemUserErrorMessage(error, action);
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
            if (blob) {
              resolve(blob);
            } else {
              reject(new Error("Canvas encoding failed."));
            }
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

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function formatDateTime(isoString) {
  if (!isoString) return "N/A";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "N/A";

  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function getSystemUserFilterValues() {
  return {
    query: document.getElementById("searchInput")?.value || "",
    role: document.getElementById("roleFilter")?.value || "",
    status: document.getElementById("statusFilter")?.value || "",
  };
}

function updateSystemUserOverviewUI(filteredCount) {
  const summary = summarizeSystemUserRecords(systemUsers);

  const seatsChipEl = document.getElementById("suActiveSeatsChip");
  if (seatsChipEl) {
    seatsChipEl.textContent = `${summary.filledActiveSeats} / 3 active roles`;
    seatsChipEl.classList.toggle("is-full", summary.filledActiveSeats === 3);
    seatsChipEl.hidden = false;
  }

  const countChipEl = document.getElementById("suCountChip");
  if (countChipEl) {
    countChipEl.textContent = `${summary.total} account${summary.total === 1 ? "" : "s"}`;
    countChipEl.hidden = false;
  }

  const totalEl = document.getElementById("suKpiTotal");
  const totalSubEl = document.getElementById("suKpiTotalSub");
  if (totalEl) totalEl.textContent = String(summary.total);
  if (totalSubEl) {
    totalSubEl.textContent = `${summary.activeCount} Active · ${summary.inactiveCount} Inactive`;
  }

  const seatsCardEl = document.getElementById("suKpiSeatsCard");
  const seatsEl = document.getElementById("suKpiSeats");
  const seatsSubEl = document.getElementById("suKpiSeatsSub");
  if (seatsCardEl) {
    seatsCardEl.classList.toggle("is-full", summary.filledActiveSeats === 3);
  }
  if (seatsEl) seatsEl.textContent = `${summary.filledActiveSeats} / 3 Filled`;
  if (seatsSubEl) {
    const activeRoles = SYSTEM_USER_ROLES.filter((r) => summary.activeByRole[r] > 0)
      .map(formatSystemUserRoleLabel);
    seatsSubEl.textContent =
      activeRoles.length > 0
        ? `Active: ${activeRoles.join(", ")}`
        : "No active system roles assigned yet";
  }

  const supportEl = document.getElementById("suKpiSupport");
  const supportSubEl = document.getElementById("suKpiSupportSub");
  const supportCount = summary.byRole.librarian + summary.byRole.receptionist;
  if (supportEl) supportEl.textContent = String(supportCount);
  if (supportSubEl) {
    supportSubEl.textContent = `${summary.byRole.receptionist} Receptionist · ${summary.byRole.librarian} Librarian`;
  }

  const financeEl = document.getElementById("suKpiFinance");
  const financeSubEl = document.getElementById("suKpiFinanceSub");
  if (financeEl) financeEl.textContent = String(summary.byRole.accountant);
  if (financeSubEl) {
    financeSubEl.textContent = `${summary.activeByRole.accountant} active accountant seat`;
  }

  const filters = getSystemUserFilterValues();
  const hasFilters =
    filters.query.trim() !== "" ||
    Boolean(filters.role) ||
    Boolean(filters.status);

  const resetBtn = document.getElementById("suResetFiltersBtn");
  if (resetBtn) resetBtn.hidden = !hasFilters;

  const shownPill = document.getElementById("suShownPill");
  if (shownPill) {
    shownPill.textContent = hasFilters
      ? `${filteredCount} of ${systemUsers.length} shown`
      : `${systemUsers.length} total`;
    shownPill.hidden = systemUsers.length === 0;
  }

  const footerSummary = document.getElementById("suFooterSummary");
  if (footerSummary) {
    footerSummary.textContent = hasFilters
      ? `Showing ${filteredCount} of ${systemUsers.length} staff portal accounts`
      : `Showing all ${systemUsers.length} staff portal account${systemUsers.length === 1 ? "" : "s"}`;
  }
}

function renderTableLoading() {
  const tableBody = document.querySelector("#usersTable tbody");
  if (!tableBody) return;

  tableBody.innerHTML = `
    <tr>
      <td colspan="7" style="text-align: center; padding: 2.2rem; color: #64748b;">
        <i class="fa-solid fa-spinner fa-spin" style="margin-right: 0.5rem;"></i>
        Loading system users...
      </td>
    </tr>
  `;
}

function renderSystemUsersTable() {
  const tableBody = document.querySelector("#usersTable tbody");
  if (!tableBody) return;

  const filters = getSystemUserFilterValues();
  const filteredUsers = filterSystemUserRecords(systemUsers, filters);
  updateSystemUserOverviewUI(filteredUsers.length);

  if (systemUsers.length === 0) {
    tableBody.innerHTML = `<tr><td colspan="7" class="su-empty-row">No system user accounts found yet. Click <strong>Add User</strong> to create your first staff login.</td></tr>`;
    return;
  }

  if (filteredUsers.length === 0) {
    tableBody.innerHTML = `<tr><td colspan="7" class="su-empty-row">No system users match your search or filter selection.</td></tr>`;
    return;
  }

  tableBody.innerHTML = filteredUsers
    .map((user) => {
      const roleKey = String(user.role || "").trim().toLowerCase();
      const isActive = String(user.status || "inactive").trim().toLowerCase() === "active";
      const statusClass = isActive
        ? "systemUsers-status-active"
        : "systemUsers-status-inactive";
      const roleLabel = formatSystemUserRoleLabel(user.role);
      const roleIcon =
        roleKey === "librarian"
          ? "fa-book-open"
          : roleKey === "receptionist"
            ? "fa-bell-concierge"
            : "fa-calculator";

      return `
        <tr>
          <td>
            <span class="app-person-cell">
              <img
                src="${escapeHTML(user.photo_url ? user.photo_url : DEFAULT_AVATAR)}"
                class="systemUser-photo"
                alt="${escapeHTML(user.full_name || "User")}"
                data-fallback-avatar="true"
              />
              <span class="app-person-meta">
                <span>${escapeHTML(user.full_name || "-")}</span>
                <small class="app-person-id">${escapeHTML(user.email || "Email not set")}</small>
              </span>
            </span>
          </td>
          <td>${escapeHTML(user.phone_number || "-")}</td>
          <td>
            <span class="su-role-pill su-role-pill--${escapeHTML(roleKey || "staff")}">
              <i class="fa-solid ${roleIcon}" aria-hidden="true"></i>
              ${escapeHTML(roleLabel)}
            </span>
          </td>
          <td>
            <span class="${statusClass}">
              <span class="su-status-dot" aria-hidden="true"></span>
              ${escapeHTML(isActive ? "Active" : "Inactive")}
            </span>
          </td>
          <td>${escapeHTML(formatDateTime(user.created_at))}</td>
          <td>${escapeHTML(formatDateTime(user.updated_at))}</td>
          <td>
            <button
              type="button"
              class="systemUsers-actions-btn edit-SystemUser"
              data-user-id="${escapeHTML(user.id)}"
              aria-label="Edit ${escapeHTML(user.full_name || "user")}"
            >
              <i class="fa-solid fa-pen" aria-hidden="true"></i>
              <span>Edit</span>
            </button>
          </td>
        </tr>
      `;
    })
    .join("");
}

async function loadSystemUsers() {
  const requestId = ++systemUsersLoadRequestId;
  renderTableLoading();

  const tableBody = document.querySelector("#usersTable tbody");
  if (!tableBody) return;

  try {
    const { data: users, error } = await supabaseClient
      .from("profiles")
      .select(
        "id, full_name, email, phone_number, role, status, photo_url, created_at, updated_at",
      )
      .in("role", SYSTEM_USER_ROLES)
      .order("created_at", { ascending: false });

    if (error) throw error;
    if (requestId !== systemUsersLoadRequestId) return;

    systemUsers = users || [];
    renderSystemUsersTable();
  } catch (error) {
    if (requestId !== systemUsersLoadRequestId) return;
    console.error("System users load failed:", error);
    const message = systemUserErrorMessage(error, "load");
    tableBody.innerHTML = `<tr><td colspan="7" class="su-error-row">${escapeHTML(message)}<br><button type="button" class="su-retry-btn" data-action="retry-load-users">Try again</button></td></tr>`;
  }
}

function openAddSystemUserModal() {
  const modal = document.getElementById("systemUserModal");
  if (!modal) return;
  modal.style.display = "flex";

  const avatarPreview = document.getElementById("addAvatarPreview");
  if (avatarPreview) avatarPreview.src = DEFAULT_AVATAR;

  const fileNameText = document.getElementById("addFileNameDisplay");
  if (fileNameText) fileNameText.textContent = "No file chosen";

  if (typeof lockBodyScroll === "function") lockBodyScroll();
}

function closeAddSystemUserModal() {
  const modal = document.getElementById("systemUserModal");
  if (modal) modal.style.display = "none";
  if (typeof unLockBodyScroll === "function") unLockBodyScroll();
}

function closeEditSystemUserModal() {
  const modal = document.getElementById("editSystemUserModal");
  if (modal) modal.style.display = "none";
  if (typeof unLockBodyScroll === "function") unLockBodyScroll();
  targetUserToEdit = null;
  originalUserData = null;
}

async function handleCreateUser(e) {
  e.preventDefault();

  const addForm = e.target;
  const saveButton = addForm.querySelector(".save-btn");

  const full_name = document.getElementById("fullName")?.value.trim() || "";
  const email = document.getElementById("email")?.value.trim() || "";
  const phone_number = document.getElementById("phoneNumber")?.value.trim() || "";
  const role = (document.getElementById("role")?.value || "").toLowerCase();
  const status = (document.getElementById("status")?.value || "").toLowerCase();
  const password = document.getElementById("newPassword")?.value || "";
  const confirmPassword = document.getElementById("confirmPassword")?.value || "";

  const validationError = validateSystemUserPayload(
    {
      full_name,
      email,
      phone_number,
      role,
      status,
      password,
      confirmPassword,
    },
    { requireCredentials: true },
  );
  if (validationError) {
    showToast(validationError, "error");
    return;
  }

  saveButton.disabled = true;
  saveButton.textContent = "Creating...";

  try {
    const photoInput = document.getElementById("addAvatarInput");
    let photoBase64 = null;

    if (photoInput && photoInput.files[0]) {
      saveButton.textContent = "Compressing photo...";
      const compressedBlob = await compressImageToBlob(
        photoInput.files[0],
        800,
        0.7,
      );
      photoBase64 = await blobToBase64(compressedBlob);
    }

    saveButton.textContent = "Creating user...";

    const { data, error } = await window.supabaseClient.functions.invoke(
      "create-user",
      {
        body: {
          full_name,
          email,
          phone_number,
          password,
          role,
          status,
          photo: photoBase64,
        },
      },
    );

    if (error) throw error;
    if (data && data.success === false) {
      const fnError = new Error(data.message || "Could not create user.");
      fnError.code = data.code || data.error_code;
      fnError.status = data.status;
      throw fnError;
    }

    showToast(data?.message || "User created successfully!", "success");

    addForm.reset();
    const avatarPreview = document.getElementById("addAvatarPreview");
    if (avatarPreview) avatarPreview.src = DEFAULT_AVATAR;
    const fileNameText = document.getElementById("addFileNameDisplay");
    if (fileNameText) fileNameText.textContent = "No file chosen";

    closeAddSystemUserModal();
    await window.invalidateSupabaseReadCache?.();
    await loadSystemUsers();
  } catch (err) {
    console.error("System user creation failed:", err);
    showToast(await getSystemUserErrorMessage(err, "create"), "error");
  } finally {
    saveButton.disabled = false;
    saveButton.textContent = "Save User";
  }
}

async function editUser(userId) {
  targetUserToEdit = userId;

  try {
    const { data: user, error } = await supabaseClient
      .from("profiles")
      .select("full_name, email, phone_number, role, status, photo_url")
      .eq("id", userId)
      .single();

    if (error) throw error;
    if (!user) {
      showToast(
        "This user could not be found. Refresh the list and try again.",
        "error",
      );
      return;
    }

    const fullNameValue = user.full_name || "";
    const phoneValue = user.phone_number || "";
    const statusValue = String(user.status || "inactive").trim().toLowerCase();
    const roleValue = String(user.role || "librarian").trim().toLowerCase();
    const photoUrlValue = user.photo_url || null;

    const fullNameInput = document.getElementById("editFullName");
    const phoneInput = document.getElementById("editPhone");
    const emailInput = document.getElementById("editEmail");
    const statusInput = document.getElementById("editStatus");
    const roleInput = document.getElementById("editRole");

    if (fullNameInput) fullNameInput.value = fullNameValue;
    if (phoneInput) phoneInput.value = phoneValue;
    if (emailInput) emailInput.value = user.email || "";
    if (statusInput) statusInput.value = statusValue;
    if (roleInput) roleInput.value = roleValue;

    const avatarPreview = document.getElementById("editAvatarPreview");
    if (avatarPreview) {
      avatarPreview.src = photoUrlValue || DEFAULT_AVATAR;
    }

    const fileInput = document.getElementById("editAvatarInput");
    const fileNameText = document.getElementById("fileNameDisplay");
    if (fileInput) fileInput.value = "";
    if (fileNameText) fileNameText.textContent = "No new file chosen";

    originalUserData = {
      fullName: fullNameValue,
      phone: phoneValue,
      role: roleValue,
      status: statusValue,
      photoUrl: photoUrlValue,
    };

    const modal = document.getElementById("editSystemUserModal");
    if (modal) {
      modal.style.display = "flex";
      if (typeof lockBodyScroll === "function") lockBodyScroll();
    }
  } catch (error) {
    console.error("Could not load system user details:", error);
    showToast(await getSystemUserErrorMessage(error, "load"), "error");
  }
}

async function handleUpdateUser(event) {
  if (event && event.preventDefault) event.preventDefault();

  const userId = targetUserToEdit;
  if (!userId) return;

  const fullNameInput = document.getElementById("editFullName");
  const phoneInput = document.getElementById("editPhone");
  const statusInput = document.getElementById("editStatus");
  const roleInput = document.getElementById("editRole");
  const fileInput = document.getElementById("editAvatarInput");

  const fullName = fullNameInput ? fullNameInput.value.trim() : "";
  const phone = phoneInput ? phoneInput.value.trim() : "";
  const status = statusInput ? statusInput.value.trim().toLowerCase() : "";

  const rawRole = roleInput ? roleInput.value : originalUserData?.role ?? "";
  const role = rawRole.trim().toLowerCase();

  const avatarFile = fileInput && fileInput.files ? fileInput.files[0] : null;

  const origName = (originalUserData?.fullName ?? "").trim();
  const origPhone = (originalUserData?.phone ?? "").trim();
  const origStatus = (originalUserData?.status ?? "").trim().toLowerCase();
  const origRole = (originalUserData?.role ?? "").trim().toLowerCase();

  const hasTextChanged =
    fullName !== origName ||
    phone !== origPhone ||
    status !== origStatus ||
    role !== origRole;

  const hasNewFile = avatarFile !== null && avatarFile !== undefined;

  if (!hasTextChanged && !hasNewFile) {
    showToast("No changes detected.", "info");
    return;
  }

  const validationError = validateSystemUserPayload(
    {
      full_name: fullName,
      phone_number: phone,
      role,
      status,
    },
    { requireCredentials: false },
  );
  if (validationError) {
    showToast(validationError, "error");
    return;
  }

  const editSystemButton = document.getElementById("updateSystemUserBtn");
  let uploadedPhotoPath = null;
  if (editSystemButton) {
    editSystemButton.disabled = true;
    editSystemButton.textContent = "Updating...";
  }

  try {
    let photoUrl =
      originalUserData?.photoUrl || originalUserData?.photo_url || null;

    if (hasNewFile) {
      if (editSystemButton) {
        editSystemButton.textContent = "Compressing photo...";
      }

      const compressedBlob = await compressImageToBlob(avatarFile, 800, 0.7);
      const versionId =
        globalThis.crypto?.randomUUID?.() ||
        `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const filePath = `${userId}/${versionId}.jpg`;

      if (editSystemButton) editSystemButton.textContent = "Uploading photo...";

      const { error: uploadError } = await supabaseClient.storage
        .from("avatars")
        .upload(filePath, compressedBlob, {
          contentType: "image/jpeg",
          upsert: false,
        });

      if (uploadError) throw uploadError;
      uploadedPhotoPath = filePath;

      const { data: urlData } = supabaseClient.storage
        .from("avatars")
        .getPublicUrl(filePath);

      photoUrl = `${urlData.publicUrl}?t=${Date.now()}`;
    }

    if (editSystemButton) editSystemButton.textContent = "Updating profile...";

    const { data, error } = await supabaseClient.functions.invoke(
      "admin-update-user",
      {
        body: {
          userId,
          full_name: fullName,
          phone_number: phone,
          role,
          status,
          photoUrl,
        },
      },
    );

    if (error) throw error;

    if (data && data.success === false) {
      const functionError = new Error(data.message || "Failed to update user.");
      functionError.code = data.code || data.error_code;
      functionError.status = data.status;
      throw functionError;
    }

    uploadedPhotoPath = null;

    showToast(data.message || "User updated successfully!", "success");

    closeEditSystemUserModal();
    await window.invalidateSupabaseReadCache?.();
    await loadSystemUsers();
  } catch (err) {
    if (uploadedPhotoPath) {
      try {
        const { error: cleanupError } = await supabaseClient.storage
          .from("avatars")
          .remove([uploadedPhotoPath]);
        if (cleanupError) {
          console.error(
            "Could not remove unused system user photo:",
            cleanupError,
          );
        }
      } catch (cleanupError) {
        console.error(
          "Could not remove unused system user photo:",
          cleanupError,
        );
      }
    }
    console.error("System user update failed:", err);
    showToast(await getSystemUserErrorMessage(err, "update"), "error");
  } finally {
    if (editSystemButton) {
      editSystemButton.disabled = false;
      editSystemButton.textContent = "Update User";
    }
  }
}

function bindSystemUsersEventHandlers() {
  const searchInput = document.getElementById("searchInput");
  if (searchInput && !searchInput.dataset.bound) {
    searchInput.dataset.bound = "true";
    searchInput.addEventListener("input", renderSystemUsersTable);
  }

  const roleFilter = document.getElementById("roleFilter");
  if (roleFilter && !roleFilter.dataset.bound) {
    roleFilter.dataset.bound = "true";
    roleFilter.addEventListener("change", renderSystemUsersTable);
  }

  const statusFilter = document.getElementById("statusFilter");
  if (statusFilter && !statusFilter.dataset.bound) {
    statusFilter.dataset.bound = "true";
    statusFilter.addEventListener("change", renderSystemUsersTable);
  }

  const resetBtn = document.getElementById("suResetFiltersBtn");
  if (resetBtn && !resetBtn.dataset.bound) {
    resetBtn.dataset.bound = "true";
    resetBtn.addEventListener("click", () => {
      if (searchInput) searchInput.value = "";
      if (roleFilter) roleFilter.value = "";
      if (statusFilter) statusFilter.value = "";
      renderSystemUsersTable();
      searchInput?.focus();
    });
  }

  const addFileInput = document.getElementById("addAvatarInput");
  if (addFileInput && !addFileInput.dataset.bound) {
    addFileInput.dataset.bound = "true";
    addFileInput.addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const addFileNameText = document.getElementById("addFileNameDisplay");
      const addPreviewImg = document.getElementById("addAvatarPreview");
      if (addFileNameText) addFileNameText.textContent = file.name;
      const reader = new FileReader();
      reader.onload = (event) => {
        if (addPreviewImg) addPreviewImg.src = event.target.result;
      };
      reader.readAsDataURL(file);
    });
  }

  const editFileInput = document.getElementById("editAvatarInput");
  if (editFileInput && !editFileInput.dataset.bound) {
    editFileInput.dataset.bound = "true";
    editFileInput.addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const fileNameText = document.getElementById("fileNameDisplay");
      const previewImg = document.getElementById("editAvatarPreview");
      if (fileNameText) fileNameText.textContent = file.name;
      const reader = new FileReader();
      reader.onload = (event) => {
        if (previewImg) previewImg.src = event.target.result;
      };
      reader.readAsDataURL(file);
    });
  }

  const openModalBtn = document.getElementById("addSystemUser");
  if (openModalBtn && !openModalBtn.dataset.bound) {
    openModalBtn.dataset.bound = "true";
    openModalBtn.addEventListener("click", openAddSystemUserModal);
  }

  const closeAddBtn = document.getElementById("closeSystemUserModal");
  if (closeAddBtn && !closeAddBtn.dataset.bound) {
    closeAddBtn.dataset.bound = "true";
    closeAddBtn.addEventListener("click", closeAddSystemUserModal);
  }

  const cancelAddBtn = document.getElementById("cancelSystemUserModal");
  if (cancelAddBtn && !cancelAddBtn.dataset.bound) {
    cancelAddBtn.dataset.bound = "true";
    cancelAddBtn.addEventListener("click", closeAddSystemUserModal);
  }

  const addForm = document.getElementById("systemUserForm");
  if (addForm && !addForm.dataset.bound) {
    addForm.dataset.bound = "true";
    addForm.addEventListener("submit", handleCreateUser);
  }

  const closeEditBtn = document.getElementById("closeEditSystemUserModal");
  if (closeEditBtn && !closeEditBtn.dataset.bound) {
    closeEditBtn.dataset.bound = "true";
    closeEditBtn.addEventListener("click", closeEditSystemUserModal);
  }

  const cancelEditBtn = document.getElementById("cancelEditSystemUserModal");
  if (cancelEditBtn && !cancelEditBtn.dataset.bound) {
    cancelEditBtn.dataset.bound = "true";
    cancelEditBtn.addEventListener("click", closeEditSystemUserModal);
  }

  const updateSystemUserBtn = document.getElementById("updateSystemUserBtn");
  if (updateSystemUserBtn && !updateSystemUserBtn.dataset.bound) {
    updateSystemUserBtn.dataset.bound = "true";
    updateSystemUserBtn.addEventListener("click", handleUpdateUser);
  }

  const usersTbody = document.querySelector("#usersTable tbody");
  if (usersTbody && !usersTbody.dataset.actionsBound) {
    usersTbody.dataset.actionsBound = "true";
    usersTbody.addEventListener("click", (event) => {
      const editBtn = event.target.closest(
        ".systemUsers-actions-btn.edit-SystemUser[data-user-id]",
      );
      if (editBtn?.dataset.userId) {
        editUser(editBtn.dataset.userId);
        return;
      }
      if (event.target.closest('[data-action="retry-load-users"]')) {
        loadSystemUsers();
      }
    });
  }

  if (!window.__systemUsersModalBackdropBound) {
    window.__systemUsersModalBackdropBound = true;
    window.addEventListener("click", (event) => {
      const systemUserModal = document.getElementById("systemUserModal");
      const editSystemUserModal = document.getElementById("editSystemUserModal");
      if (systemUserModal && event.target === systemUserModal) {
        closeAddSystemUserModal();
      }
      if (editSystemUserModal && event.target === editSystemUserModal) {
        closeEditSystemUserModal();
      }
    });

    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      const editModal = document.getElementById("editSystemUserModal");
      const addModal = document.getElementById("systemUserModal");
      if (editModal?.style.display === "flex") {
        closeEditSystemUserModal();
      } else if (addModal?.style.display === "flex") {
        closeAddSystemUserModal();
      }
    });
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", () => {
    bindSystemUsersEventHandlers();
    loadSystemUsers();

    if (typeof window.bindPageRefreshButton === "function") {
      window.bindPageRefreshButton("refreshSystemUsersBtn", loadSystemUsers);
    }

    const client = window.supabaseClient || supabaseClient;
    if (typeof client?.channel === "function" && !window.__systemUsersRealtimeBound) {
      window.__systemUsersRealtimeBound = true;
      const channel = client
        .channel("system-users-list")
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "profiles",
          },
          () => {
            clearTimeout(systemUsersRefreshTimer);
            systemUsersRefreshTimer = setTimeout(async () => {
              await window.invalidateSupabaseReadCache?.();
              await loadSystemUsers();
            }, 150);
          },
        )
        .subscribe();

      const cleanup = () => {
        clearTimeout(systemUsersRefreshTimer);
        window.__systemUsersRealtimeBound = false;
        void client.removeChannel(channel);
      };
      window.addEventListener("pagehide", cleanup, { once: true });
      window.addEventListener("thub:page-dispose", cleanup, { once: true });
    }
  });
}
