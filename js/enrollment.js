function summarizeEnrollmentStatuses(items = []) {
  let total = 0;
  let standing = 0;
  let transferred = 0;
  let graduated = 0;

  for (const item of items) {
    total += 1;
    const rawStatus =
      typeof item === "string"
        ? item
        : item?.dataset?.status ?? item?.enrollment_status ?? "Normal";
    const status = String(rawStatus || "normal")
      .trim()
      .toLowerCase();

    if (status === "transferred") {
      transferred += 1;
    } else if (status === "graduated") {
      graduated += 1;
    } else if (
      status === "normal" ||
      status === "promoted" ||
      status === "repeating"
    ) {
      standing += 1;
    }
  }

  return { total, standing, transferred, graduated };
}

function updateEnrollmentScopeChip() {
  const scopeChip = document.getElementById("enrScopeChip");
  if (!scopeChip) return;
  const yearLabel =
    document
      .getElementById("filterAcademicYear")
      ?.selectedOptions?.[0]?.textContent?.trim() || "";
  const classLabel =
    document
      .getElementById("filterClass")
      ?.selectedOptions?.[0]?.textContent?.trim() || "";
  const parts = [yearLabel, classLabel].filter(
    (part) => part && !/^no\s/i.test(part),
  );
  scopeChip.textContent = parts.join(" · ");
  scopeChip.hidden = parts.length === 0;
}

function updateEnrollmentSummaryKpis(visibleItems = [], totalLoaded = 0) {
  if (typeof document === "undefined") return;
  const summary = summarizeEnrollmentStatuses(visibleItems);
  const completed = summary.transferred + summary.graduated;

  const totalEl = document.getElementById("enrKpiTotal");
  const totalSubEl = document.getElementById("enrKpiTotalSub");
  if (totalEl) totalEl.textContent = summary.total.toLocaleString();
  if (totalSubEl) {
    totalSubEl.textContent =
      summary.total === totalLoaded
        ? `${totalLoaded.toLocaleString()} loaded in current filter`
        : `of ${totalLoaded.toLocaleString()} loaded`;
  }

  const standingEl = document.getElementById("enrKpiStanding");
  if (standingEl) standingEl.textContent = summary.standing.toLocaleString();

  const completedEl = document.getElementById("enrKpiCompleted");
  const completedSubEl = document.getElementById("enrKpiCompletedSub");
  if (completedEl) completedEl.textContent = completed.toLocaleString();
  if (completedSubEl) {
    completedSubEl.textContent = `${summary.transferred.toLocaleString()} transferred · ${summary.graduated.toLocaleString()} graduated`;
  }

  const footerEl = document.getElementById("enrollmentFooterSummary");
  if (footerEl) {
    footerEl.textContent =
      summary.total === totalLoaded
        ? `Showing ${summary.total.toLocaleString()} enrollment${summary.total === 1 ? "" : "s"}`
        : `Showing ${summary.total.toLocaleString()} of ${totalLoaded.toLocaleString()} enrollments`;
  }

  updateEnrollmentScopeChip();
}

function enrollmentErrorMessage(error, action = "general") {
  const code = String(error?.code || "").toUpperCase();
  const status = Number(error?.status || error?.statusCode || 0);
  const raw = String(error?.message || error?.details || "").toLowerCase();

  if (code === "ENROLLMENT_NO_UPDATE") {
    return "No enrollment records were changed. They may no longer be available, or your account may not be allowed to update them.";
  }
  if (code === "ENROLLMENT_PARTIAL_UPDATE") {
    return "Only some selected records were updated. Refresh the page to review the current enrollment statuses.";
  }
  if (/school.{0,30}(inactive|not active)|inactive.{0,30}school|school is not active/.test(raw)) {
    return "This school is inactive, so enrollment changes cannot be made right now.";
  }
  if (code === "42501" || status === 401 || status === 403 || /permission denied|row-level security|rls|not authorized|unauthorized/.test(raw)) {
    return "You don’t have permission to do this. Contact your school administrator if you think you should.";
  }
  if (/jwt|token.{0,20}(expired|invalid)|session.{0,20}expired|not authenticated/.test(raw)) {
    return "Your session has expired. Sign in again, then retry.";
  }
  if (/not linked to a school|could not determine.*school|active school could not be determined/.test(raw)) {
    return "Your school could not be verified. Refresh the page or contact your school administrator.";
  }
  if (/network|fetch failed|failed to fetch|timeout|timed out|connection/.test(raw)) {
    return "The server could not be reached. Check your connection and try again.";
  }
  if (/secure code generation|crypto|secure context/.test(raw)) {
    return "Secure transfer codes are unavailable in this browser. Open the page over a secure connection and try again.";
  }
  if (/complete 32-character transfer code/.test(raw)) {
    return "Enter the complete transfer code provided by the sending school.";
  }
  if (/transfer code/.test(raw) && /expired|invalid|used|not found|does not exist/.test(raw)) {
    return "This transfer code is invalid, expired, or already used. Ask the sending school for a new code.";
  }
  if (/capacity|class.{0,20}(full|limit|maximum)/.test(raw)) {
    return "The target class may be at capacity. Review the class capacity and try again.";
  }
  if (code === "23505" && action === "transfer") {
    return "That student ID is already in use at the receiving school. Choose a different ID.";
  }
  if (/already.{0,30}enroll|enroll.{0,30}already|duplicate enrollment|student can appear only once/.test(raw) || code === "23505") {
    return "A matching enrollment already exists or the selection contains a duplicate student. Review the selected records.";
  }
  if (/fee structure|fee.{0,20}(missing|invalid|match)/.test(raw)) {
    return "The selected fee structure is unavailable for that class, term, or academic year. Choose a valid fee structure and try again.";
  }
  if (/select a student enrolled in the active academic year/.test(raw)) {
    return "This promotion requires an enrollment from the school's active academic year. Change the Academic year filter to the active year and select that enrollment.";
  }
  if (/active year's first term/.test(raw)) {
    return "This promotion requires an enrollment from the active academic year's first term. Select a first-term enrollment and try again.";
  }
  if (/active academic year|active year|first term|second term|semester term/.test(raw)) {
    return "The required active academic year or term could not be found. Check the school’s academic setup.";
  }
  if (/grade 9|grade 10|student.*grade/.test(raw)) {
    return "The selected enrollment does not meet the grade requirements for this action.";
  }
  if (code === "PGRST116" || /could not be found|no longer exists/.test(raw)) {
    return "Some selected enrollment information is no longer available. Refresh the page and try again.";
  }

  if (action === "load") return "Enrollment records could not be loaded. Please try again.";
  if (action === "options") return "The required enrollment options could not be loaded. Check your connection and try again.";
  if (action === "transfer") return "The student transfer could not be completed. Verify the transfer details and try again.";
  if (action === "transfer-code") return "A transfer code could not be generated. Verify the enrollment and try again.";
  if (action === "preview-transfer") return "The transfer code could not be verified. Check the code and try again.";
  if (action === "promote") return "The promotion could not be completed. Review the selected enrollments and target options, then try again.";
  if (action === "move") return "The enrollment move could not be completed. Review the selected records and target options, then try again.";
  if (action === "status") return "Enrollment status could not be updated. Refresh the page and try again.";
  return "The request could not be completed. Please try again.";
}

function renderEnrollmentLoadError(tbody, message, retry) {
  const row = document.createElement("tr");
  const cell = document.createElement("td");
  cell.colSpan = 6;
  cell.className = "enrollment-empty-state enrollment-error-state";
  const text = document.createElement("p");
  text.textContent = message;
  cell.appendChild(text);
  if (retry) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "enrollment-error-retry";
    button.textContent = "Try again";
    button.addEventListener("click", retry, { once: true });
    cell.appendChild(button);
  }
  row.appendChild(cell);
  tbody.replaceChildren(row);
}

document.addEventListener("DOMContentLoaded", () => {
  const selectAllCheckbox = document.getElementById("selectAll");
  const bulkActionBar = document.getElementById("bulkActionBar");
  const selectedCountSpan = document.getElementById("selectedCount");

  const modalOverlay = document.getElementById("actionModal");
  const modalTitle = document.getElementById("modalTitle");
  const modalBody = document.getElementById("modalBody");
  const modalCancel = document.getElementById("modalCancel");
  const modalConfirm = document.getElementById("modalConfirm");

  let selectedEnrollmentIds = [];

  function getStudentCheckboxes() {
    return document.querySelectorAll(".student-checkbox");
  }

  function updateSelectionState() {
    const checkboxes = Array.from(getStudentCheckboxes());
    checkboxes.forEach((cb) => {
      cb.closest("tr[data-enrollment-row]")?.classList.toggle(
        "is-selected",
        cb.checked,
      );
    });

    selectedEnrollmentIds = checkboxes
      .filter((cb) => cb.checked)
      .map((cb) => cb.value);

    selectedCountSpan.textContent = `${selectedEnrollmentIds.length} record${selectedEnrollmentIds.length === 1 ? "" : "s"} selected`;

    const kpiSelectedEl = document.getElementById("enrKpiSelected");
    const kpiSelectedSubEl = document.getElementById("enrKpiSelectedSub");
    if (kpiSelectedEl) {
      kpiSelectedEl.textContent = selectedEnrollmentIds.length.toLocaleString();
    }
    if (kpiSelectedSubEl) {
      kpiSelectedSubEl.textContent =
        selectedEnrollmentIds.length > 0
          ? "Ready for bulk actions below"
          : "Select rows for bulk actions";
    }

    if (selectedEnrollmentIds.length > 0) {
      bulkActionBar.classList.add("active");
    } else {
      bulkActionBar.classList.remove("active");
    }

    if (selectAllCheckbox) {
      const visibleCheckboxes = checkboxes.filter(
        (checkbox) => !checkbox.closest("tr")?.hidden,
      );
      const allVisibleChecked = visibleCheckboxes.every((cb) => cb.checked);
      const someVisibleChecked = visibleCheckboxes.some((cb) => cb.checked);
      selectAllCheckbox.checked =
        allVisibleChecked && visibleCheckboxes.length > 0;
      selectAllCheckbox.indeterminate =
        someVisibleChecked && !allVisibleChecked;
    }
  }

  document
    .getElementById("enrollmentSearch")
    ?.addEventListener("input", applyEnrollmentFilters);

  document
    .getElementById("filterAcademicYear")
    ?.addEventListener("change", () => {
      populateEnrollmentTermFilterForYear(
        document.getElementById("filterAcademicYear")?.value || "",
      );
      if (typeof loadStudentEnrollments === "function") {
        loadStudentEnrollments();
      }
    });

  ["filterSemester", "filterStatus", "filterClass"].forEach((id) => {
    document.getElementById(id)?.addEventListener("change", () => {
      if (typeof loadStudentEnrollments === "function") {
        loadStudentEnrollments();
      }
    });
  });

  document
    .getElementById("clearEnrollmentFilters")
    ?.addEventListener("click", () => {
      const searchEl = document.getElementById("enrollmentSearch");
      if (searchEl) searchEl.value = "";
      const statusEl = document.getElementById("filterStatus");
      if (statusEl) statusEl.value = "";
      ["filterAcademicYear", "filterClass"].forEach((id) => {
        const field = document.getElementById(id);
        if (field && field.options.length > 0) field.selectedIndex = 0;
      });
      populateEnrollmentTermFilterForYear(
        document.getElementById("filterAcademicYear")?.value || "",
      );
      const termEl = document.getElementById("filterSemester");
      if (termEl && termEl.options.length > 0) termEl.selectedIndex = 0;
      if (typeof loadStudentEnrollments === "function") {
        loadStudentEnrollments();
      }
    });

  function applyEnrollmentFilters() {
    const tbody = document.getElementById("studentTableBody");
    if (!tbody) return;

    const search =
      document.getElementById("enrollmentSearch")?.value.trim().toLowerCase() ||
      "";
    const filters = {
      year: document.getElementById("filterAcademicYear")?.value || "",
      semester: document.getElementById("filterSemester")?.value || "",
      status: document.getElementById("filterStatus")?.value || "",
      className: document.getElementById("filterClass")?.value || "",
    };

    let visibleCount = 0;
    const visibleRows = [];
    const rows = Array.from(tbody.querySelectorAll("tr[data-enrollment-row]"));
    rows.forEach((row) => {
      const matchesSearch = !search || row.dataset.search.includes(search);
      const matches =
        matchesSearch &&
        (!filters.year || row.dataset.year === filters.year) &&
        (!filters.semester || row.dataset.semester === filters.semester) &&
        (!filters.status ||
          String(row.dataset.status || "").toLowerCase() ===
            String(filters.status).toLowerCase()) &&
        (!filters.className || row.dataset.className === filters.className);
      row.hidden = !matches;
      if (matches) {
        visibleCount += 1;
        visibleRows.push(row);
      }
    });

    let emptyRow = tbody.querySelector("#enrollmentNoMatches");
    if (!emptyRow && rows.length > 0) {
      emptyRow = document.createElement("tr");
      emptyRow.id = "enrollmentNoMatches";
      emptyRow.hidden = true;
      emptyRow.innerHTML =
        '<td colspan="6" class="enrollment-empty-state">No enrollments match these filters.</td>';
      tbody.appendChild(emptyRow);
    }
    if (emptyRow) emptyRow.hidden = visibleCount > 0 || rows.length === 0;

    const resultCount = document.getElementById("enrollmentResultCount");
    if (resultCount) {
      resultCount.textContent = `${visibleCount} of ${rows.length} enrollment${rows.length === 1 ? "" : "s"}`;
    }
    updateEnrollmentSummaryKpis(visibleRows, rows.length);
    updateSelectionState();
  }

  function populateEnrollmentFilter(selectId, values, defaultLabel) {
    const select = document.getElementById(selectId);
    if (!select) return;
    const selectedValue = select.value;
    const sortedValues = [...new Set(values.filter(Boolean))].sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }),
    );
    select.innerHTML = `<option value="">${defaultLabel}</option>${sortedValues
      .map(
        (value) =>
          `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`,
      )
      .join("")}`;
    if (sortedValues.includes(selectedValue)) select.value = selectedValue;
  }

  window.applyEnrollmentFilters = applyEnrollmentFilters;
  window.populateEnrollmentFilter = populateEnrollmentFilter;
  window.updateEnrollmentSelectionState = updateSelectionState;

  document
    .getElementById("studentTableBody")
    .addEventListener("change", (e) => {
      if (e.target.classList.contains("student-checkbox")) {
        updateSelectionState();
      }
    });

  if (selectAllCheckbox) {
    selectAllCheckbox.addEventListener("change", (e) => {
      const checkboxes = Array.from(getStudentCheckboxes()).filter(
        (checkbox) => !checkbox.closest("tr")?.hidden,
      );
      checkboxes.forEach((cb) => {
        cb.checked = e.target.checked;
      });
      window.updateEnrollmentSelectionState();
    });
  }

  function openModal() {
    const modalContent = modalOverlay?.querySelector(".modal-content");
    const isClearance = Boolean(modalBody?.querySelector(".transfer-clearance-banner"));
    modalContent?.classList.toggle("is-clearance-wide", isClearance);
    if (modalBody) modalBody.scrollTop = 0;
    modalOverlay.classList.add("active");
    document.body.classList.add("modal-open");
    if (modalBody) modalBody.scrollTop = 0;
  }

  function closeModal() {
    modalOverlay.classList.remove("active");
    modalOverlay?.querySelector(".modal-content")?.classList.remove("is-clearance-wide");
    document.body.classList.remove("modal-open");
    modalConfirm.style.display = "";
    modalConfirm.disabled = false;
    modalConfirm.textContent = "Confirm";
    modalConfirm.onclick = null;
    modalCancel.disabled = false;
    modalCancel.textContent = "Cancel";
  }

  async function copyTextToClipboard(text) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return;
      }
    } catch {}

    const fallback = document.createElement("textarea");
    fallback.value = text;
    fallback.setAttribute("readonly", "");
    fallback.setAttribute("aria-hidden", "true");
    fallback.style.position = "fixed";
    fallback.style.top = "-1000px";
    fallback.style.opacity = "0";
    document.body.appendChild(fallback);
    fallback.focus();
    fallback.select();
    fallback.setSelectionRange(0, fallback.value.length);

    let copied = false;
    try {
      copied = document.execCommand("copy");
    } finally {
      fallback.remove();
    }

    if (!copied) throw new Error("Clipboard copy was rejected.");
  }

  modalCancel.addEventListener("click", closeModal);
  document
    .getElementById("closeActionModal")
    ?.addEventListener("click", closeModal);
  document
    .getElementById("clearEnrollmentSelectionBtn")
    ?.addEventListener("click", () => {
      getStudentCheckboxes().forEach((cb) => {
        cb.checked = false;
      });
      if (selectAllCheckbox) {
        selectAllCheckbox.checked = false;
        selectAllCheckbox.indeterminate = false;
      }
      updateSelectionState();
    });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && modalOverlay.classList.contains("active")) {
      closeModal();
    }
  });
  modalOverlay.addEventListener("click", (e) => {
    if (e.target === modalOverlay) closeModal();
  });

  document
    .getElementById("btnReceiveStudentTransfer")
    ?.addEventListener("click", () => {
      modalTitle.textContent = "Receive a student transfer";
      modalBody.innerHTML = `
        <p class="transfer-code-description">Enter the code provided by the sending school. The code expires after five days and can only be used once.</p>
        <label for="incomingTransferCode">Transfer code</label>
        <input id="incomingTransferCode" class="form-control" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX" />
        <div id="incomingTransferPreview" class="incoming-transfer-preview" aria-live="polite"></div>
      `;
      modalConfirm.style.display = "inline-block";
      modalConfirm.textContent = "Preview code";
      modalConfirm.onclick = () => previewIncomingTransfer();
      openModal();
    });

  async function getTransferCodeHash() {
    const rawCode = (
      document.getElementById("incomingTransferCode")?.value || ""
    )
      .replace(/[-\s]/g, "")
      .toUpperCase();
    if (!/^[0-9A-F]{32}$/.test(rawCode)) {
      throw new Error("Enter the complete 32-character transfer code.");
    }
    const digest = await window.crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(rawCode),
    );
    const codeHash = Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    return codeHash;
  }

  async function loadTransferTargetOptions(client) {
    const {
      data: { user },
      error: authError,
    } = await client.auth.getUser();
    if (authError || !user)
      throw new Error("Your session has expired. Sign in again.");

    const { data: profile, error: profileError } = await client
      .from("profiles")
      .select("role, status, school_id")
      .eq("id", user.id)
      .single();
    if (profileError) throw profileError;
    const role = String(profile.role || "").trim().toLowerCase();
    if (
      !["admin", "accountant"].includes(role) ||
      String(profile.status || "").trim().toLowerCase() !== "active"
    ) {
      throw new Error(
        "Only an active school administrator or accountant can receive a transfer.",
      );
    }
    if (!profile.school_id)
      throw new Error("Your admin profile is not linked to a school.");

    const [classesResult, yearsResult, termsResult, feesResult] =
      await Promise.all([
        client
          .from("classes")
          .select("id, name, status, capacity")
          .eq("school_id", profile.school_id)
          .ilike("status", "active"),
        client
          .from("academic_years")
          .select("id, year_label, status")
          .eq("school_id", profile.school_id)
          .ilike("status", "active"),
        client
          .from("terms")
          .select("id, name, academic_year_id")
          .eq("school_id", profile.school_id),
        client
          .from("fee_structures")
          .select(
            "id, class_id, academic_year_id, term_id, total_amount, currency_code, status",
          )
          .eq("school_id", profile.school_id)
          .ilike("status", "active"),
      ]);
    for (const result of [
      classesResult,
      yearsResult,
      termsResult,
      feesResult,
    ]) {
      if (result.error) throw result.error;
    }
    return {
      schoolId: profile.school_id,
      classes: classesResult.data || [],
      years: yearsResult.data || [],
      terms: termsResult.data || [],
      fees: feesResult.data || [],
    };
  }

  async function previewIncomingTransfer() {
    const client = window.supabaseClient;
    const previewContainer = document.getElementById("incomingTransferPreview");
    if (!client || !previewContainer) return;

    modalConfirm.disabled = true;
    modalConfirm.textContent = "Checking...";
    let failureAction = "preview-transfer";
    try {
      const codeHash = await getTransferCodeHash();
      const [previewResult, optionsResult] = await Promise.allSettled([
        client.rpc("preview_student_transfer", { p_code_hash: codeHash }),
        loadTransferTargetOptions(client),
      ]);

      if (previewResult.status === "rejected") throw previewResult.reason;
      const { data: preview, error: previewError } = previewResult.value;
      if (previewError) throw previewError;

      failureAction = "options";
      if (optionsResult.status === "rejected") throw optionsResult.reason;
      const targetOptions = optionsResult.value;

      const classOptions = targetOptions.classes
        .map(
          (item) =>
            `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`,
        )
        .join("");
      const yearOptions = targetOptions.years
        .map(
          (item) =>
            `<option value="${escapeHtml(item.id)}">${escapeHtml(item.year_label)}</option>`,
        )
        .join("");
      previewContainer.innerHTML = `
        <div class="incoming-transfer-student-card">
          <strong>${escapeHtml(preview.student_name || "Student")}</strong>
          <span>Sending school: ${escapeHtml(preview.source_school_name || preview.source_school_id)}</span>
          <span>Sending school student ID: ${escapeHtml(preview.source_student_code || "Not available")}</span>
          <span>Current class: ${escapeHtml(preview.source_class_name || "Not available")}</span>
          <span>Academic year: ${escapeHtml(preview.source_year_label || "Not available")}</span>
        </div>
        <p class="transfer-code-note">The student's existing login will move to this school. Source records stay at the sending school and are copied to read-only history.</p>
        <div class="transfer-target-fields">
          <label for="transferTargetStudentCode">Student ID in this school</label>
          <input id="transferTargetStudentCode" class="form-control" type="text" maxlength="64" value="${escapeHtml(preview.source_student_code || "")}" autocomplete="off" required />
          <label for="transferTargetClass">Target class</label>
          <select id="transferTargetClass" class="form-control"><option value="">Select class</option>${classOptions}</select>
          <label for="transferTargetYear">Active academic year</label>
          <select id="transferTargetYear" class="form-control"><option value="">Select year</option>${yearOptions}</select>
          <label for="transferTargetTerm">Term</label>
          <select id="transferTargetTerm" class="form-control"><option value="">Select academic year first</option></select>
          <label for="transferTargetFee">Active fee structure</label>
          <select id="transferTargetFee" class="form-control"><option value="">Choose class, year, and term first</option></select>
        </div>
      `;
      const refreshTermsAndFees = () => {
        const classId = document.getElementById("transferTargetClass").value;
        const yearId = document.getElementById("transferTargetYear").value;
        const termSelect = document.getElementById("transferTargetTerm");
        const feeSelect = document.getElementById("transferTargetFee");
        const terms = targetOptions.terms.filter(
          (term) => String(term.academic_year_id) === yearId,
        );
        termSelect.innerHTML = `<option value="">Select term</option>${terms
          .map(
            (term) =>
              `<option value="${escapeHtml(term.id)}">${escapeHtml(term.name)}</option>`,
          )
          .join("")}`;
        feeSelect.innerHTML =
          '<option value="">Choose class, year, and term first</option>';
      };
      const refreshFees = () => {
        const classId = document.getElementById("transferTargetClass").value;
        const yearId = document.getElementById("transferTargetYear").value;
        const termId = document.getElementById("transferTargetTerm").value;
        const feeSelect = document.getElementById("transferTargetFee");
        const fees = targetOptions.fees.filter(
          (fee) =>
            String(fee.class_id) === classId &&
            String(fee.academic_year_id) === yearId &&
            String(fee.term_id) === termId,
        );
        feeSelect.innerHTML = `<option value="">Select fee structure</option>${fees
          .map(
            (fee) =>
              `<option value="${escapeHtml(fee.id)}">Total: ${escapeHtml(window.formatSchoolMoney(fee.total_amount, fee.currency_code))}</option>`,
          )
          .join("")}`;
      };
      document
        .getElementById("transferTargetClass")
        .addEventListener("change", refreshFees);
      document
        .getElementById("transferTargetYear")
        .addEventListener("change", refreshTermsAndFees);
      document
        .getElementById("transferTargetTerm")
        .addEventListener("change", refreshFees);

      modalConfirm.textContent = "Accept transfer";
      modalConfirm.onclick = () =>
        acceptIncomingTransfer(codeHash, targetOptions.schoolId);
    } catch (err) {
      console.error("Could not preview student transfer:", err);
      previewContainer.textContent = enrollmentErrorMessage(err, failureAction);
    } finally {
      modalConfirm.disabled = false;
      if (modalConfirm.textContent === "Checking...")
        modalConfirm.textContent = "Preview code";
    }
  }

  async function acceptIncomingTransfer(codeHash) {
    const values = {
      p_code_hash: codeHash,
      p_target_student_code: document
        .getElementById("transferTargetStudentCode")
        ?.value.trim(),
      p_target_class_id: document.getElementById("transferTargetClass")?.value,
      p_target_academic_year_id:
        document.getElementById("transferTargetYear")?.value,
      p_target_term_id: document.getElementById("transferTargetTerm")?.value,
      p_target_fee_structure_id:
        document.getElementById("transferTargetFee")?.value,
    };
    if (Object.values(values).some((value) => !value)) {
      showToast(
        "Enter a student ID and choose the target class, academic year, term, and fee structure.",
        "info",
      );
      return;
    }
    if (values.p_target_student_code.length > 64) {
      showToast("The student ID must be 64 characters or fewer.", "info");
      return;
    }

    modalConfirm.disabled = true;
    modalCancel.disabled = true;
    modalConfirm.textContent = "Transferring...";
    try {
      const { data, error } = await window.supabaseClient.rpc(
        "accept_student_transfer",
        values,
      );
      if (error) throw error;
      closeModal();
      showToast(
        `${data.student_name} was transferred successfully with student ID ${data.target_student_code}.`,
        "success",
      );
      if (typeof loadStudentEnrollments === "function") {
        try {
          await loadStudentEnrollments();
        } catch (refreshError) {
          console.error(
            "Transfer completed, but enrollments could not be refreshed:",
            refreshError,
          );
          showToast(
            "Transfer completed. Refresh the page to update the enrollment list.",
            "info",
          );
        }
      }
    } catch (err) {
      modalConfirm.disabled = false;
      modalCancel.disabled = false;
      modalConfirm.textContent = "Accept transfer";
      console.error("Student transfer failed:", err);
      showToast(enrollmentErrorMessage(err, "transfer"), "error");
    }
  }

  function buildTransferClearanceWarningHtml({ enrollment, summary, clearanceAvailable }) {
    const studentName = escapeHtml(
      summary?.student_name ||
        enrollment?.student_name_snapshot ||
        enrollment?.profiles?.full_name ||
        "Selected Student",
    );
    const studentCode = escapeHtml(
      summary?.student_code || enrollment?.student_code_snapshot || "",
    );
    const className = escapeHtml(
      summary?.class_name || enrollment?.classes?.name || "",
    );
    const termScope = [summary?.year_label, summary?.term_name]
      .filter(Boolean)
      .map(escapeHtml)
      .join(" · ");

    const unpaidCount = Number(summary?.unpaid_fee_count) || 0;
    const balance = Number(summary?.outstanding_balance) || 0;
    const currencyCode = summary?.currency_code || "";
    const formattedBalance =
      typeof window.formatSchoolMoney === "function"
        ? window.formatSchoolMoney(balance, currencyCode)
        : balance.toFixed(2);
    const unreturnedBooks = Number(summary?.unreturned_book_count) || 0;
    const overdueBooks = Number(summary?.overdue_book_count) || 0;
    const sampleBooks = Array.isArray(summary?.sample_book_titles)
      ? summary.sample_book_titles.filter(Boolean)
      : [];
    const draftGrades = Number(summary?.draft_grade_count) || 0;
    const submittedGrades = Number(summary?.submitted_grade_record_count) || 0;
    const draftAttendance = Number(summary?.draft_attendance_count) || 0;
    const reportCards = Number(summary?.report_card_count) || 0;
    const linkedParents = Number(summary?.linked_parent_count) || 0;
    const linkedParentNames = Array.isArray(summary?.linked_parent_names)
      ? summary.linked_parent_names.filter(Boolean)
      : [];
    const hasUnusedCode = summary?.has_unused_transfer_code === true;

    const checks = clearanceAvailable
      ? [
          {
            title: "Finance & Fee Balances",
            icon: "fa-wallet",
            tone: unpaidCount > 0 ? "warn" : "ok",
            statusLabel: unpaidCount > 0 ? "Settle balance" : "Clear",
            detail:
              unpaidCount > 0
                ? `${unpaidCount} unpaid/partial fee record(s) totaling ${formattedBalance} remain unsettled.`
                : "No unpaid or partial fee balances were found.",
            href: "finance.html",
            linkLabel: "Check Finance",
          },
          {
            title: "Library Books",
            icon: "fa-book-open",
            tone: unreturnedBooks > 0 ? "warn" : "ok",
            statusLabel: unreturnedBooks > 0 ? "Unreturned" : "Clear",
            detail:
              unreturnedBooks > 0
                ? `${unreturnedBooks} book(s) still checked out${overdueBooks > 0 ? ` (${overdueBooks} overdue)` : ""}${sampleBooks.length ? `: ${sampleBooks.map((t) => `"${t}"`).join(", ")}` : "."}`
                : "No active borrowed books are held by this student.",
            href: "library.html",
            linkLabel: "Check Library",
          },
          {
            title: "Grades & Report Cards",
            icon: "fa-graduation-cap",
            tone: draftGrades > 0 || reportCards === 0 ? "warn" : "ok",
            statusLabel:
              draftGrades > 0
                ? "Drafts open"
                : reportCards > 0
                  ? "Published"
                  : "Review",
            detail: `${draftGrades} drafted grade sheet(s) in this class/student scope; ${submittedGrades} submitted grade record(s) and ${reportCards} published report card/grade sheet(s) this year.`,
            href: "grades.html",
            linkLabel: "Check Grades",
          },
          {
            title: "Attendance",
            icon: "fa-calendar-check",
            tone: draftAttendance > 0 ? "warn" : "ok",
            statusLabel: draftAttendance > 0 ? "Drafts open" : "Clear",
            detail:
              draftAttendance > 0
                ? `${draftAttendance} drafted attendance session(s) are still unsubmitted for this class/student.`
                : "No drafted attendance sessions are waiting for submission.",
            href: "attendance.html",
            linkLabel: "Check Attendance",
          },
          {
            title: "Linked Parents",
            icon: "fa-user-group",
            tone: linkedParents > 0 ? "warn" : "ok",
            statusLabel: linkedParents > 0 ? "Unlink needed" : "Clear",
            detail:
              linkedParents > 0
                ? `${linkedParents} active parent link(s) remain attached in this school${linkedParentNames.length ? `: ${linkedParentNames.join(", ")}` : ""}. Unlink them on Parent Invitations before transfer.`
                : "No active parent portal links are attached to this student in this school.",
            href: "parent-invitations.html",
            linkLabel: "Check Parent Links",
          },
        ]
      : [
          {
            title: "Finance & Fee Balances",
            icon: "fa-wallet",
            tone: "warn",
            statusLabel: "Verify",
            detail: "Confirm all tuition, exam, and fee balances are paid or adjusted.",
            href: "finance.html",
            linkLabel: "Open Finance",
          },
          {
            title: "Library Books",
            icon: "fa-book-open",
            tone: "warn",
            statusLabel: "Verify",
            detail: "Confirm all borrowed library books have been returned and cleared.",
            href: "library.html",
            linkLabel: "Open Library",
          },
          {
            title: "Grades & Report Cards",
            icon: "fa-graduation-cap",
            tone: "warn",
            statusLabel: "Verify",
            detail: "Submit any drafted grade sheets and generate/publish report cards before transfer.",
            href: "grades.html",
            linkLabel: "Open Grades",
          },
          {
            title: "Attendance",
            icon: "fa-calendar-check",
            tone: "warn",
            statusLabel: "Verify",
            detail: "Submit any drafted attendance sessions and verify final attendance records.",
            href: "attendance.html",
            linkLabel: "Open Attendance",
          },
          {
            title: "Linked Parents",
            icon: "fa-user-group",
            tone: "warn",
            statusLabel: "Verify",
            detail: "Review and unlink any active parent portal links before completing transfer.",
            href: "parent-invitations.html",
            linkLabel: "Open Parent Links",
          },
        ];

    const attentionCount = checks.filter((item) => item.tone === "warn").length;
    const checksHtml = checks
      .map(
        (item) => `
          <div class="transfer-clearance-item is-${item.tone}">
            <div class="transfer-clearance-item-head">
              <span class="transfer-clearance-item-title">
                <i class="fa-solid ${item.icon}" aria-hidden="true"></i>
                <strong>${escapeHtml(item.title)}</strong>
              </span>
              <span class="transfer-clearance-pill is-${item.tone}">${escapeHtml(item.statusLabel)}</span>
            </div>
            <p class="transfer-clearance-item-detail">${escapeHtml(item.detail)}</p>
            <a class="transfer-clearance-link" href="${escapeHtml(item.href)}" target="_blank" rel="noopener noreferrer">
              <span>${escapeHtml(item.linkLabel)}</span>
              <i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i>
            </a>
          </div>
        `,
      )
      .join("");

    const activeCodeWarning = hasUnusedCode
      ? `<p class="transfer-clearance-subnote">Note: This student already has an unused transfer code. Generating a new one invalidates the previous unused code.</p>`
      : "";

    return `
      <div class="transfer-clearance-banner" role="alert">
        <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
        <div>
          <strong>Settle everything before transferring</strong>
          <p>Once the receiving school accepts this transfer code, the student moves permanently and nothing further can be edited, billed, graded, marked, or returned for them in this school.</p>
        </div>
      </div>
      <div class="transfer-clearance-student">
        <strong>${studentName}</strong>
        <span>${[studentCode ? `ID: ${studentCode}` : "", className ? `Class: ${className}` : "", termScope].filter(Boolean).join(" · ") || "Selected active enrollment"}</span>
      </div>
      <div class="transfer-clearance-summary-bar">
        <span>Pre-transfer clearance check</span>
        <span class="transfer-clearance-summary-badge ${attentionCount > 0 ? "is-warn" : "is-ok"}">
          ${attentionCount > 0 ? `${attentionCount} area(s) need attention` : "All automated checks clear"}
        </span>
      </div>
      <div class="transfer-clearance-list">${checksHtml}</div>
      ${activeCodeWarning}
      <label class="transfer-clearance-ack">
        <input id="confirmTransferClearanceCheck" type="checkbox" />
        <span>I confirm that library, finance, grades, attendance, linked parents, and other clearance items for this student have been checked, and I understand no further changes can be made in this school once moved.</span>
      </label>
    `;
  }

  async function issueStudentTransferCode(enrollmentId, button) {
    const client = window.supabaseClient;
    if (!client || !enrollmentId) return;

    if (!window.crypto?.getRandomValues || !window.crypto?.subtle) {
      throw new Error(
        "Secure code generation is unavailable in this browser.",
      );
    }

    const randomBytes = new Uint8Array(16);
    window.crypto.getRandomValues(randomBytes);
    const rawCode = Array.from(randomBytes, (byte) =>
      byte.toString(16).padStart(2, "0"),
    )
      .join("")
      .toUpperCase();
    const transferCode = rawCode.match(/.{1,8}/g).join("-");
    const digest = await window.crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(rawCode),
    );
    const codeHash = Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");

    const { data: transfer, error: rpcError } = await client.rpc(
      "generate_student_transfer_code",
      {
        p_source_enrollment_id: enrollmentId,
        p_code_hash: codeHash,
      },
    );
    if (rpcError) throw rpcError;

    const expiry = new Date(transfer.expires_at).toLocaleString();
    modalTitle.textContent = "Student transfer code";
    modalBody.innerHTML = `
      <p class="transfer-code-description">Share this code with the receiving school. It expires in five days and is shown only once.</p>
      <div class="transfer-code-card">
        <code id="generatedTransferCode"></code>
        <button id="copyTransferCode" type="button" class="btn-secondary">Copy code</button>
      </div>
      <p class="transfer-code-expiry">Expires: ${escapeHtml(expiry)}</p>
      <p class="transfer-code-note">Generating a new code for this student invalidates their previous unused code.</p>
    `;
    document.getElementById("generatedTransferCode").textContent = transferCode;
    document
      .getElementById("copyTransferCode")
      .addEventListener("click", async (event) => {
        const copyButton = event.currentTarget;
        copyButton.disabled = true;
        try {
          await copyTextToClipboard(transferCode);
          copyButton.textContent = "Copied";
          showToast("Transfer code copied to clipboard.", "success");
        } catch {
          showToast(
            "Copy failed. Select and copy the code manually.",
            "error",
          );
        } finally {
          copyButton.disabled = false;
        }
      });
    modalConfirm.style.display = "none";
    modalCancel.disabled = false;
    modalCancel.textContent = "Close";
    openModal();
    if (button) button.removeAttribute("aria-busy");
  }

  document
    .getElementById("btnGenerateTransferCode")
    ?.addEventListener("click", async () => {
      const enrollmentIds = [...new Set(selectedEnrollmentIds.map(String))];
      if (enrollmentIds.length !== 1) {
        showToast(
          "Select exactly one student enrollment to generate a transfer code.",
          "info",
        );
        return;
      }

      const client = window.supabaseClient;
      if (!client) {
        showToast(
          "The database client is not ready. Refresh and try again.",
          "error",
        );
        return;
      }

      const button = document.getElementById("btnGenerateTransferCode");
      const originalText = button.innerHTML;
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
      button.textContent = "Checking clearance...";

      try {
        const selectedEnrollment =
          loadedEnrollments.find(
            (item) => String(item.id) === String(enrollmentIds[0]),
          ) || null;
        const { data: enrollment, error: enrollmentError } = await client
          .from("student_enrollments")
          .select("id, student_id, school_id, student_name_snapshot, student_code_snapshot")
          .eq("id", enrollmentIds[0])
          .maybeSingle();

        if (enrollmentError) throw enrollmentError;
        if (!enrollment?.student_id || !enrollment?.school_id) {
          throw new Error(
            "Could not verify this enrollment's school and student.",
          );
        }

        let clearanceSummary = null;
        let clearanceAvailable = false;
        const { data: rpcSummary, error: clearanceError } = await client.rpc(
          "get_student_transfer_clearance",
          { p_source_enrollment_id: enrollment.id },
        );
        if (!clearanceError && rpcSummary) {
          clearanceSummary = rpcSummary;
          clearanceAvailable = true;
        } else if (
          clearanceError &&
          !["PGRST202", "42883"].includes(String(clearanceError.code || ""))
        ) {
          throw clearanceError;
        }

        modalTitle.textContent = "Pre-transfer clearance warning";
        modalBody.innerHTML = buildTransferClearanceWarningHtml({
          enrollment: selectedEnrollment || enrollment,
          summary: clearanceSummary,
          clearanceAvailable,
        });
        modalConfirm.style.display = "";
        modalConfirm.textContent = "Generate transfer code";
        modalConfirm.disabled = true;
        modalCancel.textContent = "Cancel";

        const ackCheckbox = document.getElementById(
          "confirmTransferClearanceCheck",
        );
        ackCheckbox?.addEventListener("change", () => {
          modalConfirm.disabled = !ackCheckbox.checked;
        });

        modalConfirm.onclick = async () => {
          if (!ackCheckbox?.checked) {
            showToast(
              "Confirm that you have checked all clearance items before generating a transfer code.",
              "info",
            );
            return;
          }
          modalConfirm.disabled = true;
          modalCancel.disabled = true;
          modalConfirm.textContent = "Generating...";
          try {
            await issueStudentTransferCode(enrollment.id, button);
          } catch (genErr) {
            modalConfirm.disabled = !ackCheckbox?.checked;
            modalCancel.disabled = false;
            modalConfirm.textContent = "Generate transfer code";
            console.error("Error generating student transfer code:", genErr);
            showToast(
              enrollmentErrorMessage(genErr, "transfer-code"),
              "error",
            );
          }
        };

        openModal();
      } catch (err) {
        console.error("Error checking student transfer clearance:", err);
        showToast(enrollmentErrorMessage(err, "transfer-code"), "error");
      } finally {
        button.disabled = false;
        button.removeAttribute("aria-busy");
        button.innerHTML = originalText;
      }
    });

  document.getElementById("btnChangeStatus").addEventListener("click", () => {
    modalTitle.textContent = "Change Enrollment Status";
    modalBody.innerHTML = `
      <label for="statusSelect">Select Status:</label>
      <select id="statusSelect" class="form-control">
        <option value="Normal">Normal</option>
        <option value="Promoted">Promoted</option>
        <option value="Repeating">Repeating</option>
        <option value="Transferred">Transferred</option>
        <option value="Graduated">Graduated</option>
      </select>
    `;
    openModal();

    modalConfirm.onclick = async () => {
      const newStatus = document.getElementById("statusSelect").value;
      if (!newStatus) {
        showToast("Please select a status.", "info");
        return;
      }
      await executeStatusChange(selectedEnrollmentIds, newStatus, modalConfirm);
      closeModal();
    };
  });

  document
    .getElementById("btnPromoteGrade9To10")
    ?.addEventListener("click", async () => {
      if (!selectedEnrollmentIds || selectedEnrollmentIds.length === 0) {
        showToast("Please select an enrollment record.", "info");
        return;
      }

      if (selectedEnrollmentIds.length > 1) {
        showToast(
          "Please select only one student at a time for promotion.",
          "error",
        );
        return;
      }

      modalTitle.textContent =
        "Promote Grade 9 to Grade 10 (Create Auth Account)";
      modalBody.innerHTML = `<p>Loading student details, classes, and fee structures...</p>`;
      openModal();

      try {
        const client = window.supabaseClient || supabaseClient;

        let activeSchoolId = window.currentSchoolId;
        if (!activeSchoolId) {
          const {
            data: { user },
          } = await client.auth.getUser();
          if (user) {
            const { data: userProfile } = await client
              .from("profiles")
              .select("school_id")
              .eq("id", user.id)
              .single();
            activeSchoolId = userProfile?.school_id;
          }
        }

        if (!activeSchoolId) {
          throw new Error("Active school ID could not be determined.");
        }

        const { data: activeYear, error: yearErr } = await client
          .from("academic_years")
          .select("id, year_label")
          .eq("status", "Active")
          .eq("school_id", activeSchoolId)
          .maybeSingle();

        if (yearErr || !activeYear) {
          throw new Error("No active academic year found for this school.");
        }

        const { data: yearTerms, error: termErr } = await client
          .from("terms")
          .select("id, name")
          .eq("academic_year_id", activeYear.id)
          .eq("school_id", activeSchoolId);

        if (termErr) throw termErr;
        const isFirstTerm = (name) =>
          /\b(?:1(?:st)?|first|one|i)\b/i.test(name || "");
        const isSecondTerm = (name) =>
          /\b(?:2(?:nd)?|second|two|ii)\b/i.test(name || "");
        const firstTerms = (yearTerms || []).filter((term) =>
          isFirstTerm(term.name),
        );
        const secondTerms = (yearTerms || []).filter((term) =>
          isSecondTerm(term.name),
        );

        if (firstTerms.length !== 1) {
          throw new Error(
            "Could not identify exactly one 1st term for the active academic year.",
          );
        }
        if (secondTerms.length !== 1) {
          throw new Error(
            "Could not identify exactly one 2nd term for the active academic year.",
          );
        }
        const activeFirstTermId = firstTerms[0].id;
        const activeSecondTermId = secondTerms[0].id;

        const { data: sourceEnrollments, error: fetchErr } = await client
          .from("student_enrollments")
          .select(
            "id, student_id, school_id, academic_year_id, term_id, classes(name)",
          )
          .in("id", selectedEnrollmentIds);

        if (fetchErr) throw fetchErr;
        const enr = sourceEnrollments[0];

        if (enr.academic_year_id !== activeYear.id) {
          showToast(
            "Selected student is not enrolled in the active academic year.",
            "error",
          );
          closeModal();
          return;
        }

        if (enr.term_id && enr.term_id !== activeFirstTermId) {
          showToast(
            "Selected student must be enrolled in the 1st Term of the active year.",
            "error",
          );
          closeModal();
          return;
        }

        const className = enr.classes?.name || "";
        const match = className.match(/(\d+)/);
        const grade = match ? parseInt(match[0]) : null;

        if (grade !== 9) {
          showToast("Selected student is not in Grade 9.", "error");
          closeModal();
          return;
        }

        const { data: classesData, error: classErr } = await client
          .from("classes")
          .select("id, name, capacity")
          .eq("school_id", activeSchoolId)
          .ilike("name", "%10%")
          .eq("status", "active");

        if (classErr) throw classErr;

        const { data: feesData, error: feeErr } = await client
          .from("fee_structures")
          .select(
            "id, total_amount, currency_code, class_id, term_id, terms(name), classes(name)",
          )
          .eq("status", "Active")
          .eq("school_id", activeSchoolId)
          .eq("academic_year_id", activeYear.id)
          .eq("term_id", activeSecondTermId);

        if (feeErr) throw feeErr;

        modalConfirm.style.display = "inline-block";
        modalBody.innerHTML = `
        <div style="margin-bottom: 15px; font-size: 13px; color: #555;">
          <b>Promotion:</b> Grade 9, 1st Term → Grade 10, 2nd Term (${escapeHtml(activeYear.year_label)})
        </div>

        <div style="margin-bottom: 15px;">
          <label for="targetClassSelect"><b>Target Grade 10 Class:</b></label>
          <select id="targetClassSelect" class="form-control">
            <option value="">-- Select Grade 10 Class --</option>
            ${classesData.map((c) => `<option value="${escapeHtml(c.id)}" data-capacity="${Number(c.capacity) || 0}">${escapeHtml(c.name)} (Capacity:${Number(c.capacity) || 0})</option>`).join("")}
          </select>
        </div>

        <div style="margin-bottom: 15px;">
          <label for="targetFeeSelect"><b>Fee Structure:</b></label>
          <select id="targetFeeSelect" class="form-control" disabled>
            <option value="">-- Select Target Class First --</option>
          </select>
        </div>

        <div style="margin-bottom: 15px;">
          <label for="studentEmail"><b>Student Email:</b></label>
          <input type="email" id="studentEmail" class="form-control" placeholder="student@school.com" />
        </div>

        <div style="margin-bottom: 15px;">
          <label for="studentPassword"><b>Temporary Password:</b></label>
          <input type="password" id="studentPassword" class="form-control" placeholder="Min 12 characters" />
        </div>

        <div style="margin-bottom: 15px;">
          <label for="studentPhone"><b>Phone Number:</b></label>
          <input type="text" id="studentPhone" class="form-control" placeholder="Phone number" />
        </div>

        <div id="capacityWarning" style="color: #d9534f; font-size: 13px; margin-top: 5px;"></div>
      `;

        const targetClassSelect = document.getElementById("targetClassSelect");
        const targetFeeSelect = document.getElementById("targetFeeSelect");
        const capacityWarning = document.getElementById("capacityWarning");

        targetClassSelect.onchange = async () => {
          const classId = targetClassSelect.value;
          if (!classId) {
            targetFeeSelect.innerHTML = `<option value="">-- Select Target Class First --</option>`;
            targetFeeSelect.disabled = true;
            capacityWarning.textContent = "";
            return;
          }

          const { count, error: countErr } = await client
            .from("student_enrollments")
            .select("*", { count: "exact", head: true })
            .eq("class_id", classId)
            .eq("academic_year_id", activeYear.id)
            .neq("enrollment_status", "Graduated");

          const selectedOption = targetClassSelect.selectedOptions[0];
          const capacity =
            parseInt(selectedOption.getAttribute("data-capacity")) || 0;

          if (countErr) {
            console.error("Could not check target class capacity:", countErr);
            capacityWarning.textContent =
              "Could not verify class capacity. It will be checked again before saving.";
          } else if (capacity > 0 && count >= capacity) {
            capacityWarning.textContent = `⚠️ Warning: Class has reached capacity (${count}/${capacity}).`;
          } else {
            capacityWarning.textContent = `Class occupancy: ${count || 0} / ${capacity} available.`;
          }

          const matchingFees = feesData.filter(
            (f) => f.class_id === classId && f.term_id === activeSecondTermId,
          );
          if (matchingFees.length > 0) {
            targetFeeSelect.innerHTML = matchingFees
              .map(
                (f) =>
                  `<option value="${escapeHtml(f.id)}">[${escapeHtml(f.classes?.name || "Class")}] ${escapeHtml(f.terms?.name ?? "Term")} - Total: ${window.formatSchoolMoney(f.total_amount, f.currency_code)}</option>`,
              )
              .join("");
            targetFeeSelect.disabled = false;
          } else {
            targetFeeSelect.innerHTML = `<option value="">-- No 2nd-term fee structure found for this class --</option>`;
            targetFeeSelect.disabled = true;
          }
        };

        modalConfirm.onclick = async () => {
          const targetClassId = targetClassSelect.value;
          const feeStructureId = targetFeeSelect.value;
          const email = document.getElementById("studentEmail").value.trim();
          const password = document
            .getElementById("studentPassword")
            .value.trim();
          const phone = document.getElementById("studentPhone").value.trim();

          if (
            !targetClassId ||
            !feeStructureId ||
            !email ||
            !password ||
            !phone
          ) {
            showToast(
              "Please fill in all required fields (Class, Fee Structure, Email, Password, Phone).",
              "info",
            );
            return;
          }

          const originalConfirmText = modalConfirm.textContent;
          const originalCancelDisabled = modalCancel.disabled;
          modalConfirm.disabled = true;
          modalConfirm.setAttribute("aria-busy", "true");
          modalConfirm.textContent = "Creating...";
          modalCancel.disabled = true;

          try {
            const created = await executeGrade9To10Promotion({
              enrollmentIds: selectedEnrollmentIds,
              studentId: enr.student_id,
              targetClassId,
              feeStructureId,
              activeAcademicYearId: activeYear.id,
              email,
              password,
              phone,
            });
            if (created) closeModal();
          } finally {
            modalConfirm.disabled = false;
            modalConfirm.removeAttribute("aria-busy");
            modalConfirm.textContent = originalConfirmText;
            modalCancel.disabled = originalCancelDisabled;
          }
        };
      } catch (err) {
        console.error("Error setting up Grade 9 to 10 promotion modal:", err);
        modalBody.innerHTML = `<p class="enrollment-error-state">${escapeHtml(enrollmentErrorMessage(err, "options"))}</p>`;
      }
    });

  async function executeGrade9To10Promotion({
    enrollmentIds,
    targetClassId,
    feeStructureId,
    email,
    password,
    phone,
  }) {
    try {
      const supabaseClient = window.supabaseClient;
      if (!supabaseClient) throw new Error("Supabase client is not available.");

      const { data: sourceEnrollments, error: fetchErr } = await supabaseClient
        .from("student_enrollments")
        .select("student_id")
        .in("id", enrollmentIds);

      if (fetchErr) throw fetchErr;

      if (!feeStructureId) {
        showToast(
          "Error: Fee Structure is missing or not selected in the modal dropdown!",
          "error",
        );
        return false;
      }

      for (const enr of sourceEnrollments) {
        const { data, error: fnErr } = await supabaseClient.functions.invoke(
          "promote-grade9-to-10",
          {
            body: {
              enrollment_ids: enrollmentIds,
              target_class_id: targetClassId,
              fee_structure_id: feeStructureId,
              email: email,
              phone_number: phone,
              password: password,
            },
          },
        );

        if (fnErr || !data?.success) {
          throw new Error(
            data?.message || fnErr?.message || "Promotion failed.",
          );
        }
      }

      await window.invalidateSupabaseReadCache?.();
      showToast(
        "Successfully promoted student(s) to Grade 10 and generated portal accounts!",
        "success",
      );
      if (typeof loadStudentEnrollments === "function") {
        loadStudentEnrollments();
      }
      return true;
    } catch (err) {
      console.error("Grade 9 to 10 promotion failed:", err);
      showToast(enrollmentErrorMessage(err, "promote"), "error");
      return false;
    }
  }

  async function executeGrade9To10YearlyPromotion({
    enrollmentIds,
    targetAcademicYearId,
    targetClassId,
    feeStructureId,
    email,
    password,
    phone,
  }) {
    try {
      const client = window.supabaseClient || supabaseClient;
      if (!client) throw new Error("Supabase client is not available.");

      if (!Array.isArray(enrollmentIds) || enrollmentIds.length !== 1) {
        throw new Error("Select one Grade 9 student at a time.");
      }

      if (!targetAcademicYearId || !targetClassId || !feeStructureId) {
        throw new Error("Target year, class, and fee structure are required.");
      }

      if (!email || !password || password.length < 12) {
        throw new Error(
          "Enter a valid email and a password of at least 12 characters.",
        );
      }

      const { data, error } = await client.functions.invoke(
        "promote-grade9-to-10-yearly",
        {
          body: {
            enrollment_ids: enrollmentIds,
            target_academic_year_id: targetAcademicYearId,
            target_class_id: targetClassId,
            fee_structure_id: feeStructureId,
            email,
            password,
            phone_number: phone || null,
          },
        },
      );

      if (error) {
        let message = data?.message;

        try {
          const responseText = await error.context?.text();
          if (responseText)
            message = JSON.parse(responseText).message || message;
        } catch {
          // Fall back to the SDK error below.
        }

        throw new Error(message || error.message || "Promotion failed.");
      }

      if (!data?.success) {
        throw new Error(data?.message || "Yearly promotion failed.");
      }

      await window.invalidateSupabaseReadCache?.();
      showToast(
        "Student promoted to Grade 10 for the new academic year.",
        "success",
      );

      if (typeof loadStudentEnrollments === "function") {
        loadStudentEnrollments();
      }

      return true;
    } catch (error) {
      console.error("Yearly Grade 9 to 10 promotion failed:", error);
      showToast(enrollmentErrorMessage(error, "promote"), "error");
      return false;
    }
  }

  document
    .getElementById("btnPromoteGrade9To10yearly")
    ?.addEventListener("click", async () => {
      const selectedIds = [
        ...new Set((selectedEnrollmentIds || []).map(String)),
      ];

      if (selectedIds.length === 0) {
        showToast("Please select a Grade 9 enrollment.", "info");
        return;
      }

      if (selectedIds.length !== 1) {
        showToast(
          "Please select one student at a time so each student can receive their own login credentials.",
          "info",
        );
        return;
      }

      const client = window.supabaseClient || supabaseClient;
      if (!client) {
        showToast("Supabase client is not available.", "error");
        return;
      }

      modalTitle.textContent =
        "Promote Grade 9 to Grade 10 (New Academic Year)";
      modalBody.innerHTML =
        "<p>Loading the selected student and the active target year...</p>";
      modalConfirm.style.display = "none";
      openModal();

      try {
        let schoolId = window.currentSchoolId;

        if (!schoolId) {
          const {
            data: { user },
            error: userError,
          } = await client.auth.getUser();

          if (userError) throw userError;
          if (!user)
            throw new Error("Your session has expired. Please sign in again.");

          const { data: profile, error: profileError } = await client
            .from("profiles")
            .select("school_id")
            .eq("id", user.id)
            .single();

          if (profileError) throw profileError;
          schoolId = profile?.school_id;
        }

        if (!schoolId) {
          throw new Error("Could not determine the active school.");
        }

        const { data: activeYear, error: yearError } = await client
          .from("academic_years")
          .select("id, year_label")
          .eq("school_id", schoolId)
          .ilike("status", "active")
          .maybeSingle();

        if (yearError) throw yearError;
        if (!activeYear) {
          throw new Error("No active academic year was found for this school.");
        }

        const { data: activeTerms, error: activeTermsError } = await client
          .from("terms")
          .select("id, name")
          .eq("school_id", schoolId)
          .eq("academic_year_id", activeYear.id);

        if (activeTermsError) throw activeTermsError;

        const activeFirstTerms = (activeTerms || []).filter((term) =>
          /\b(?:1(?:st)?|first|term\s*1|semester\s*1|one|i)\b/i.test(
            term.name || "",
          ),
        );

        if (activeFirstTerms.length !== 1) {
          throw new Error(
            "The active academic year must have exactly one first term.",
          );
        }

        const targetFirstTermId = activeFirstTerms[0].id;

        const { data: sourceRows, error: sourceError } = await client
          .from("student_enrollments")
          .select(
            "id, student_id, school_id, academic_year_id, term_id, classes(name)",
          )
          .in("id", selectedIds);

        if (sourceError) throw sourceError;
        if (!sourceRows || sourceRows.length !== 1) {
          throw new Error("Could not find the selected enrollment.");
        }

        const sourceEnrollment = sourceRows[0];
        const sourceClassName = sourceEnrollment.classes?.name || "";
        const sourceGrade = Number(sourceClassName.match(/\d+/)?.[0]);

        if (String(sourceEnrollment.school_id) !== String(schoolId)) {
          throw new Error(
            "The selected student does not belong to this school.",
          );
        }
        if (sourceGrade !== 9) {
          throw new Error("The selected student is not in Grade 9.");
        }
        const targetYear = {
          ...activeYear,
          firstTermId: targetFirstTermId,
        };

        const { data: allClasses, error: classesError } = await client
          .from("classes")
          .select("id, name, capacity")
          .eq("school_id", schoolId)
          .ilike("status", "active");

        if (classesError) throw classesError;

        const targetClasses = (allClasses || []).filter((schoolClass) => {
          const gradeNumber = Number(schoolClass.name?.match(/\d+/)?.[0]);
          return gradeNumber === 10;
        });

        if (!targetClasses.length) {
          throw new Error(
            "No active Grade 10 classes were found for this school.",
          );
        }

        const { data: feeStructures, error: feesError } = await client
          .from("fee_structures")
          .select(
            "id, total_amount, currency_code, class_id, academic_year_id, term_id, classes(name), terms(name)",
          )
          .eq("school_id", schoolId)
          .ilike("status", "active")
          .eq("academic_year_id", targetYear.id)
          .eq("term_id", targetYear.firstTermId);

        if (feesError) throw feesError;

        modalBody.innerHTML = `
        <p style="margin-bottom: 15px; color: #555;">
          Promote this Grade 9 student into Grade 10 for
          <b>${escapeHtml(targetYear.year_label)}</b> (first term).
        </p>

        <div style="margin-bottom: 15px;">
          <b>Target Academic Year:</b>
          <span>${escapeHtml(targetYear.year_label)} (Active)</span>
        </div>

        <div style="margin-bottom: 15px;">
          <label for="yearlyTargetClassSelect"><b>Target Grade 10 Class:</b></label>
          <select id="yearlyTargetClassSelect" class="form-control">
            <option value="">-- Select Target Class --</option>
            ${targetClasses
              .map(
                (schoolClass) => `
                  <option
                    value="${escapeHtml(schoolClass.id)}"
                    data-capacity="${Number(schoolClass.capacity) || 0}"
                  >
                    ${escapeHtml(schoolClass.name)}
                  </option>
                `,
              )
              .join("")}
          </select>
        </div>

        <div style="margin-bottom: 15px;">
          <label for="yearlyTargetFeeSelect"><b>First-Term Fee Structure:</b></label>
          <select id="yearlyTargetFeeSelect" class="form-control" disabled>
          <option value="">-- Select Target Class First --</option>
          </select>
        </div>

        <div style="margin-bottom: 15px;">
          <label for="yearlyStudentEmail"><b>Student Email:</b></label>
          <input
            type="email"
            id="yearlyStudentEmail"
            class="form-control"
            placeholder="student@school.com"
            autocomplete="off"
          />
        </div>

        <div style="margin-bottom: 15px;">
          <label for="yearlyStudentPassword"><b>Temporary Password:</b></label>
          <input
            type="password"
            id="yearlyStudentPassword"
            class="form-control"
            placeholder="At least 12 characters"
            minlength="12"
            autocomplete="new-password"
          />
        </div>

        <div style="margin-bottom: 15px;">
          <label for="yearlyStudentPhone"><b>Phone Number (optional):</b></label>
          <input
            type="tel"
            id="yearlyStudentPhone"
            class="form-control"
            placeholder="Phone number"
          />
        </div>

        <div
          id="yearlyCapacityMessage"
          role="status"
          aria-live="polite"
          style="font-size: 13px; margin-top: 5px;"
        ></div>
      `;

        const classSelect = document.getElementById("yearlyTargetClassSelect");
        const feeSelect = document.getElementById("yearlyTargetFeeSelect");
        const capacityMessage = document.getElementById(
          "yearlyCapacityMessage",
        );

        const updateTargetOptions = async () => {
          const targetClassId = classSelect.value;

          feeSelect.innerHTML =
            '<option value="">-- Select Target Class First --</option>';
          feeSelect.disabled = true;
          capacityMessage.textContent = "";

          if (!targetClassId) return;

          const matchingFees = (feeStructures || []).filter(
            (fee) =>
              String(fee.academic_year_id) === String(targetYear.id) &&
              String(fee.term_id) === String(targetYear.firstTermId) &&
              String(fee.class_id) === String(targetClassId),
          );

          if (matchingFees.length !== 1) {
            feeSelect.innerHTML =
              '<option value="">-- Need exactly one active fee structure for this year, class, and first term --</option>';
          } else {
            const fee = matchingFees[0];
            feeSelect.innerHTML = `
            <option value="${escapeHtml(fee.id)}">
              ${escapeHtml(fee.classes?.name || "Grade 10")}
              — ${escapeHtml(fee.terms?.name || "First term")}
              — Total: ${window.formatSchoolMoney(fee.total_amount, fee.currency_code)}
            </option>
          `;
            feeSelect.disabled = false;
          }

          const { count, error: countError } = await client
            .from("student_enrollments")
            .select("*", { count: "exact", head: true })
            .eq("school_id", schoolId)
            .eq("class_id", targetClassId)
            .eq("academic_year_id", targetYear.id)
            .eq("term_id", targetYear.firstTermId)
            .neq("enrollment_status", "Graduated");

          const selectedClass = classSelect.selectedOptions[0];
          const capacity = Number(selectedClass?.dataset.capacity) || 0;

          if (countError) {
            capacityMessage.textContent =
              "Could not check class capacity now. It must be verified when saving.";
            capacityMessage.style.color = "#9a6700";
          } else if (capacity > 0 && (count || 0) + 1 > capacity) {
            capacityMessage.textContent = `This class would exceed capacity (${(count || 0) + 1}/${capacity}).`;
            capacityMessage.style.color = "#b42318";
          } else if (capacity > 0) {
            capacityMessage.textContent = `Class occupancy after promotion: ${(count || 0) + 1}/${capacity}.`;
            capacityMessage.style.color = "#16803c";
          } else {
            capacityMessage.textContent = `Current target-year enrollment: ${count || 0}. No capacity limit is set.`;
            capacityMessage.style.color = "#555";
          }
        };

        classSelect.addEventListener("change", updateTargetOptions);

        modalConfirm.style.display = "inline-block";
        modalConfirm.disabled = false;

        modalConfirm.onclick = async () => {
          const targetYearId = targetYear.id;
          const targetClassId = classSelect.value;
          const feeStructureId = feeSelect.value;
          const email = document
            .getElementById("yearlyStudentEmail")
            .value.trim();
          const password = document.getElementById(
            "yearlyStudentPassword",
          ).value;
          const phone =
            document.getElementById("yearlyStudentPhone").value.trim() || null;

          if (
            !targetClassId ||
            !feeStructureId ||
            !email ||
            !password
          ) {
            showToast(
              "Select the target class and fee structure, then enter the student's email and password.",
              "info",
            );
            return;
          }

          if (password.length < 12) {
            showToast(
              "The temporary password must be at least 12 characters.",
              "info",
            );
            return;
          }

          const originalText = modalConfirm.textContent;
          modalConfirm.disabled = true;
          modalConfirm.textContent = "Promoting...";
          modalConfirm.setAttribute("aria-busy", "true");

          try {
            const promoted = await executeGrade9To10YearlyPromotion({
              enrollmentIds: [sourceEnrollment.id],
              targetAcademicYearId: targetYearId,
              targetClassId,
              feeStructureId,
              email,
              password,
              phone,
            });

            if (promoted) closeModal();
          } catch (error) {
            console.error("Yearly Grade 9 to 10 promotion failed:", error);
            showToast(enrollmentErrorMessage(error, "promote"), "error");
          } finally {
            modalConfirm.disabled = false;
            modalConfirm.textContent = originalText;
            modalConfirm.removeAttribute("aria-busy");
          }
        };
      } catch (error) {
        console.error(
          "Could not set up yearly Grade 9 to 10 promotion:",
          error,
        );
        modalBody.innerHTML = `
        <p style="color: #b42318;">
          ${escapeHtml(enrollmentErrorMessage(error, "options"))}
        </p>
      `;
      }
    });

  document
    .getElementById("btnPromoteStudents")
    ?.addEventListener("click", async () => {
      const enrollmentIds = [...new Set(selectedEnrollmentIds || [])];
      if (enrollmentIds.length === 0) {
        showToast("Please select at least one enrollment record.", "info");
        return;
      }
      if (enrollmentIds.length !== selectedEnrollmentIds.length) {
        showToast(
          "The selection contains duplicate enrollment records.",
          "error",
        );
        return;
      }

      modalTitle.textContent = "Promote Students to Next Class (2nd Semester)";
      modalBody.innerHTML = `<p>Checking the active year, first-term class, and fee structures...</p>`;
      openModal();

      try {
        const client = window.supabaseClient;
        if (!client) throw new Error("Supabase client is not initialized.");

        let activeSchoolId = window.currentSchoolId;
        if (!activeSchoolId) {
          const {
            data: { user },
            error: userError,
          } = await client.auth.getUser();
          if (userError) throw userError;
          if (user) {
            const { data: profile, error: profileError } = await client
              .from("profiles")
              .select("school_id")
              .eq("id", user.id)
              .single();
            if (profileError) throw profileError;
            activeSchoolId = profile?.school_id;
          }
        }
        if (!activeSchoolId)
          throw new Error("Active school could not be determined.");

        const { data: activeYear, error: yearError } = await client
          .from("academic_years")
          .select("id, year_label")
          .eq("school_id", activeSchoolId)
          .eq("status", "Active")
          .maybeSingle();
        if (yearError || !activeYear) {
          throw new Error(
            "Could not find one active academic year for this school.",
          );
        }

        const { data: yearTerms, error: termsError } = await client
          .from("terms")
          .select("id, name")
          .eq("school_id", activeSchoolId)
          .eq("academic_year_id", activeYear.id);
        if (termsError) throw termsError;

        const findTerm = (terms, termNumber) =>
          terms.filter((term) => {
            const name = (term.name || "").toLowerCase();
            return termNumber === 1
              ? /\b(?:1st|first|term\s*1|semester\s*1|one|i)\b/.test(name)
              : /\b(?:2nd|second|term\s*2|semester\s*2|two|ii)\b/.test(name);
          });
        const firstTerms = findTerm(yearTerms || [], 1);
        const secondTerms = findTerm(yearTerms || [], 2);
        if (firstTerms.length !== 1 || secondTerms.length !== 1) {
          throw new Error(
            "The active academic year must have exactly one first term and one second term.",
          );
        }
        const firstTermId = firstTerms[0].id;
        const secondTermId = secondTerms[0].id;

        const { data: sourceEnrollments, error: sourceError } = await client
          .from("student_enrollments")
          .select(
            "id, student_id, school_id, class_id, academic_year_id, term_id, classes(name)",
          )
          .in("id", enrollmentIds);
        if (sourceError) throw sourceError;
        if (
          !sourceEnrollments ||
          sourceEnrollments.length !== enrollmentIds.length
        ) {
          throw new Error(
            "Some selected enrollment records could not be found.",
          );
        }

        const studentIds = sourceEnrollments.map((enrollment) =>
          String(enrollment.student_id),
        );
        const sourceClassIds = [
          ...new Set(
            sourceEnrollments.map((enrollment) => String(enrollment.class_id)),
          ),
        ];
        const allFromFirstTerm = sourceEnrollments.every(
          (enrollment) =>
            String(enrollment.school_id) === String(activeSchoolId) &&
            String(enrollment.academic_year_id) === String(activeYear.id) &&
            String(enrollment.term_id) === String(firstTermId),
        );
        if (!allFromFirstTerm) {
          throw new Error(
            "Select students enrolled in the first term of this school's active academic year only.",
          );
        }
        if (sourceClassIds.length !== 1) {
          throw new Error(
            "Select students from one first-term class at a time.",
          );
        }
        if (new Set(studentIds).size !== studentIds.length) {
          throw new Error(
            "A student appears more than once in the selected enrollment records.",
          );
        }

        const { data: classesData, error: classErr } = await client
          .from("classes")
          .select("id, name, capacity")
          .eq("school_id", activeSchoolId)
          .eq("status", "active");
        if (classErr) throw classErr;
        const availableTargetClasses = (classesData || []).filter(
          (schoolClass) => String(schoolClass.id) !== sourceClassIds[0],
        );

        const { data: feesData, error: feeErr } = await client
          .from("fee_structures")
          .select(
            "id, total_amount, currency_code, class_id, academic_year_id, term_id, school_id, status, classes(name)",
          )
          .eq("school_id", activeSchoolId)
          .eq("academic_year_id", activeYear.id)
          .eq("term_id", secondTermId)
          .eq("status", "Active");
        if (feeErr) throw feeErr;

        modalConfirm.style.display = "inline-block";
        modalBody.innerHTML = `
      <p style="margin-bottom: 10px; color: #555;">
        Promoting <b>${sourceEnrollments.length}</b> student(s) from <b>${escapeHtml(sourceEnrollments[0].classes?.name || "their first-term class")}</b> for the 2nd Semester of ${escapeHtml(activeYear.year_label)}.
      </p>

      <div style="margin-bottom: 15px;">
        <label for="targetClassSelect"><b>Target Class:</b></label>
        <select id="targetClassSelect" class="form-control">
          <option value="">-- Select Target Class --</option>
          ${availableTargetClasses.map((c) => `<option value="${escapeHtml(c.id)}" data-capacity="${Number(c.capacity) || 0}">${escapeHtml(c.name)} (Capacity: ${Number(c.capacity) || "not set"})</option>`).join("")}
        </select>
      </div>

      <div style="margin-bottom: 15px;">
        <label for="targetFeeSelect"><b>2nd Semester Fee Structure:</b></label>
        <select id="targetFeeSelect" class="form-control" disabled>
          <option value="">-- Select a Target Class First --</option>
        </select>
      </div>
      <div id="capacityWarning" role="status" aria-live="polite" style="color: #d9534f; font-size: 13px; margin-top: 5px;"></div>
    `;

        const targetClassSelect = document.getElementById("targetClassSelect");
        const targetFeeSelect = document.getElementById("targetFeeSelect");
        const capacityWarning = document.getElementById("capacityWarning");

        targetClassSelect.onchange = async () => {
          const classId = targetClassSelect.value;

          if (!classId) {
            targetFeeSelect.value = "";
            targetFeeSelect.disabled = true;
            targetFeeSelect.innerHTML = `<option value="">-- Select a Target Class First --</option>`;
            capacityWarning.textContent = "";
            return;
          }

          const { count, error: countErr } = await client
            .from("student_enrollments")
            .select("*", { count: "exact", head: true })
            .eq("school_id", activeSchoolId)
            .eq("class_id", classId)
            .eq("academic_year_id", activeYear.id)
            .eq("term_id", secondTermId)
            .neq("enrollment_status", "Graduated");

          const selectedOption = targetClassSelect.selectedOptions[0];
          const capacity =
            parseInt(selectedOption.getAttribute("data-capacity")) || 0;

          const currentCount = count || 0;
          if (countErr) {
            capacityWarning.textContent =
              "Could not verify capacity. It will be checked again before saving.";
          } else if (
            capacity > 0 &&
            currentCount + sourceEnrollments.length > capacity
          ) {
            capacityWarning.textContent = `This class would exceed capacity (${currentCount + sourceEnrollments.length}/${capacity}).`;
          } else {
            capacityWarning.textContent =
              capacity > 0
                ? `Class occupancy after promotion: ${currentCount + sourceEnrollments.length} / ${capacity}.`
                : `Current second-term enrollment: ${currentCount}. No capacity limit is set.`;
          }

          const matchingFees = (feesData || []).filter(
            (fee) => String(fee.class_id) === String(classId),
          );
          if (matchingFees.length > 0) {
            targetFeeSelect.innerHTML = `<option value="">-- Select fee structure --</option>${matchingFees
              .map(
                (fee) =>
                  `<option value="${escapeHtml(fee.id)}">[${escapeHtml(fee.classes?.name ?? "Class")}] Total: ${window.formatSchoolMoney(fee.total_amount, fee.currency_code)}</option>`,
              )
              .join("")}`;
            targetFeeSelect.disabled = false;
          } else {
            targetFeeSelect.innerHTML = `<option value="">-- No active second-term fee structure for this class --</option>`;
            targetFeeSelect.value = "";
            targetFeeSelect.disabled = true;
          }
        };

        modalConfirm.onclick = async () => {
          const targetClassId = targetClassSelect.value;
          const feeStructureId = targetFeeSelect.value;

          if (!targetClassId || !feeStructureId) {
            capacityWarning.textContent =
              "Choose a target class and its second-term fee structure before confirming.";
            showToast(
              "Please select both a target class and a valid fee structure.",
              "info",
            );
            return;
          }

          capacityWarning.textContent =
            "Validating records and saving the promotion…";
          const originalText = modalConfirm.textContent;
          modalConfirm.disabled = true;
          modalConfirm.textContent = "Promoting...";
          modalConfirm.setAttribute("aria-busy", "true");
          try {
            const succeeded = await executeNextClassPromotion({
              client,
              enrollmentIds,
              targetClassId,
              feeStructureId,
            });
            if (succeeded) closeModal();
          } catch (err) {
            console.error("Second-semester confirmation failed:", err);
            capacityWarning.textContent = enrollmentErrorMessage(err, "promote");
          } finally {
            modalConfirm.disabled = false;
            modalConfirm.textContent = originalText;
            modalConfirm.removeAttribute("aria-busy");
          }
        };
      } catch (err) {
        console.error("Error setting up promotion modal:", err);
        modalBody.innerHTML = `<p class="enrollment-error-state">${escapeHtml(enrollmentErrorMessage(err, "options"))}</p>`;
      }
    });

  async function executeNextClassPromotion({
    client,
    enrollmentIds,
    targetClassId,
    feeStructureId,
  }) {
    try {
      const { data, error } = await client.rpc(
        "promote_regular_students_to_second_term",
        {
          p_enrollment_ids: enrollmentIds,
          p_target_class_id: targetClassId,
          p_fee_structure_id: feeStructureId,
        },
      );

      if (error) throw error;
      if (!data?.success) {
        throw new Error(
          data?.message || "The promotion RPC returned an unsuccessful result.",
        );
      }

      const promotedCount = data.student_count ?? enrollmentIds.length;
      showToast(
        `Successfully promoted ${promotedCount} student(s) to 2nd Semester!`,
        "success",
      );
      if (typeof loadStudentEnrollments === "function")
        loadStudentEnrollments();
      return true;
    } catch (err) {
      const message = enrollmentErrorMessage(err, "promote");
      console.error("Promotion RPC failed:", err);
      const status = document.getElementById("capacityWarning");
      if (status) status.textContent = `Promotion failed: ${message}`;
      showToast(`Promotion failed: ${message}`, "error");
      return false;
    }
  }

  document
    .getElementById("btnPromoteNextYear")
    ?.addEventListener("click", async () => {
      if (!selectedEnrollmentIds || selectedEnrollmentIds.length === 0) {
        showToast("Please select at least one enrollment record.", "info");
        return;
      }

      modalTitle.textContent =
        "Promote Students to New Academic Year (1st Semester)";
      modalBody.innerHTML = `<p>Loading academic years, classes, and fee structures...</p>`;
      openModal();

      try {
        const client = window.supabaseClient || supabaseClient;
        if (!client) throw new Error("Supabase client is not available.");

        let schoolId = window.currentSchoolId;
        if (!schoolId) {
          const {
            data: { user },
            error: userError,
          } = await client.auth.getUser();
          if (userError) throw userError;
          if (user) {
            const { data: profile, error: profileError } = await client
              .from("profiles")
              .select("school_id")
              .eq("id", user.id)
              .single();
            if (profileError) throw profileError;
            schoolId = profile?.school_id;
          }
        }
        if (!schoolId)
          throw new Error("Active school could not be determined.");

        const uniqueEnrollmentIds = [
          ...new Set(selectedEnrollmentIds.map(String)),
        ];
        if (uniqueEnrollmentIds.length !== selectedEnrollmentIds.length) {
          throw new Error(
            "The selection contains duplicate enrollment records.",
          );
        }

        const { data: sourceRows, error: sourceError } = await client
          .from("student_enrollments")
          .select(
            "id, student_id, school_id, academic_year_id, class_id, classes(name)",
          )
          .in("id", uniqueEnrollmentIds);
        if (sourceError) throw sourceError;
        if (!sourceRows || sourceRows.length !== uniqueEnrollmentIds.length) {
          throw new Error(
            "Some selected enrollment records could not be found.",
          );
        }
        if (
          sourceRows.some((row) => String(row.school_id) !== String(schoolId))
        ) {
          throw new Error("All selected students must belong to your school.");
        }
        if (new Set(sourceRows.map((row) => String(row.class_id))).size !== 1) {
          throw new Error("Select students from one source class at a time.");
        }
        if (
          new Set(sourceRows.map((row) => String(row.academic_year_id)))
            .size !== 1
        ) {
          throw new Error("Select students from one academic year at a time.");
        }
        if (
          new Set(sourceRows.map((row) => String(row.student_id))).size !==
          sourceRows.length
        ) {
          throw new Error("A student can appear only once in this promotion.");
        }

        const { data: yearsData, error: yearsErr } = await client
          .from("academic_years")
          .select("id, year_label, status")
          .eq("school_id", schoolId)
          .order("year_label", { ascending: false });

        if (yearsErr || !yearsData)
          throw new Error("Could not fetch academic years.");

        const { data: termsData, error: termErr } = await client
          .from("terms")
          .select("id, name, academic_year_id")
          .eq("school_id", schoolId);

        if (termErr || !termsData) throw new Error("Could not fetch terms.");

        const isFirstTerm = (term) =>
          /(^|[^a-z0-9])(1(st)?|first|one|i)([^a-z0-9]|$)/i.test(
            term?.name || "",
          );
        const firstSemesterTermIds = termsData
          .filter(isFirstTerm)
          .map((term) => term.id);

        const { data: classesData, error: classErr } = await client
          .from("classes")
          .select("id, name, capacity")
          .eq("school_id", schoolId)
          .eq("status", "active");

        if (classErr) throw classErr;

        let feesData = [];
        if (firstSemesterTermIds.length > 0) {
          const { data, error: feeErr } = await client
            .from("fee_structures")
            .select(
              "id, total_amount, currency_code, class_id, academic_year_id, term_id, classes(name)",
            )
            .eq("school_id", schoolId)
            .in("term_id", firstSemesterTermIds)
            .eq("status", "Active");
          if (feeErr) throw feeErr;
          feesData = data || [];
        }

        modalConfirm.style.display = "inline-block";
        modalBody.innerHTML = `
      <p style="margin-bottom: 10px; color: #555;">
        Promoting <b>${sourceRows.length}</b> student(s) from <b>${escapeHtml(sourceRows[0].classes?.name || "one class")}</b> to a new academic year (1st Semester).
      </p>

      <div style="margin-bottom: 15px;">
        <label for="targetAcademicYearSelect"><b>Target Academic Year:</b></label>
        <select id="targetAcademicYearSelect" class="form-control">
          <option value="">-- Select Target Academic Year --</option>
          ${yearsData
            .map(
              (y) => `
            <option value="${escapeHtml(y.id)}" ${y.status === "Active" ? "selected" : ""}>
              ${escapeHtml(y.year_label)}${y.status === "Active" ? "(Active)" : ""}
            </option>
          `,
            )
            .join("")}
        </select>
      </div>

      <div style="margin-bottom: 15px;">
        <label for="targetClassSelect"><b>Target Class:</b></label>
        <select id="targetClassSelect" class="form-control">
          <option value="">-- Select Target Class --</option>
          ${classesData.map((c) => `<option value="${escapeHtml(c.id)}" data-capacity="${Number(c.capacity) || 0}">${escapeHtml(c.name)} (Capacity:${Number(c.capacity) || 0})</option>`).join("")}
        </select>
      </div>

      <div style="margin-bottom: 15px;">
        <label for="targetFeeSelect"><b>1st Semester Fee Structure:</b></label>
        <select id="targetFeeSelect" class="form-control" disabled>
          <option value="">-- Select Target Year & Class First --</option>
        </select>
      </div>
      <div id="capacityWarning" style="color: #d9534f; font-size: 13px; margin-top: 5px;"></div>
    `;

        const targetAcademicYearSelect = document.getElementById(
          "targetAcademicYearSelect",
        );
        const targetClassSelect = document.getElementById("targetClassSelect");
        const targetFeeSelect = document.getElementById("targetFeeSelect");
        const capacityWarning = document.getElementById("capacityWarning");

        const updateFeeOptions = () => {
          const selectedYearId = targetAcademicYearSelect.value;
          const selectedClassId = targetClassSelect.value;

          if (!selectedYearId || !selectedClassId) {
            targetFeeSelect.innerHTML = `<option value="">-- Select Target Year & Class First --</option>`;
            targetFeeSelect.disabled = true;
            return;
          }

          const matchingTerms = termsData.filter(
            (t) =>
              String(t.academic_year_id) === String(selectedYearId) &&
              isFirstTerm(t),
          );

          if (matchingTerms.length !== 1) {
            targetFeeSelect.innerHTML = `<option value="">-- Expected exactly one 1st Semester term for this year --</option>`;
            targetFeeSelect.disabled = true;
            return;
          }
          const targetTerm = matchingTerms[0];

          const matchingFees = feesData.filter(
            (f) =>
              String(f.academic_year_id) === String(selectedYearId) &&
              String(f.term_id) === String(targetTerm.id) &&
              String(f.class_id) === String(selectedClassId),
          );

          if (matchingFees.length > 0) {
            targetFeeSelect.innerHTML = matchingFees
              .map(
                (f) =>
                  `<option value="${escapeHtml(f.id)}" data-class="${escapeHtml(f.class_id)}" data-amount="${Number(f.total_amount) || 0}">[${escapeHtml(f.classes?.name ?? "Class")}] Total: ${window.formatSchoolMoney(f.total_amount, f.currency_code)}</option>`,
              )
              .join("");
            targetFeeSelect.disabled = false;
          } else {
            targetFeeSelect.innerHTML = `<option value="">-- No active fee structure found for this year/class --</option>`;
            targetFeeSelect.disabled = true;
          }
        };

        targetAcademicYearSelect.onchange = updateFeeOptions;

        targetClassSelect.onchange = async () => {
          const classId = targetClassSelect.value;

          if (!classId) {
            capacityWarning.textContent = "";
            updateFeeOptions();
            return;
          }

          const { count, error: countErr } = await client
            .from("student_enrollments")
            .select("*", { count: "exact", head: true })
            .eq("school_id", schoolId)
            .eq("class_id", classId)
            .eq("academic_year_id", targetAcademicYearSelect.value)
            .in("term_id", firstSemesterTermIds)
            .neq("enrollment_status", "Graduated");

          const selectedOption = targetClassSelect.selectedOptions[0];
          const capacity =
            parseInt(selectedOption.getAttribute("data-capacity"), 10) || 0;

          if (countErr) {
            console.error("Could not check target class capacity:", countErr);
            capacityWarning.textContent =
              "Could not verify class capacity. It will be checked again before saving.";
          } else if (
            capacity > 0 &&
            count + sourceRows.length > capacity
          ) {
            capacityWarning.textContent = `⚠️ Warning: Target class has reached or exceeded its capacity (${count}/${capacity}).`;
          } else {
            capacityWarning.textContent = `Class occupancy in target year: ${count || 0} / ${capacity} available.`;
          }

          updateFeeOptions();
        };

        modalConfirm.onclick = async () => {
          const targetAcademicYearId = targetAcademicYearSelect.value;
          const targetClassId = targetClassSelect.value;
          const feeStructureId = targetFeeSelect.value;

          if (!targetAcademicYearId || !targetClassId || !feeStructureId) {
            showToast(
              "Please select an academic year, target class, and a valid fee structure.",
              "info",
            );
            return;
          }

          const matchingTerms = termsData.filter(
            (t) =>
              String(t.academic_year_id) === String(targetAcademicYearId) &&
              isFirstTerm(t),
          );

          if (matchingTerms.length !== 1) {
            showToast(
              "The selected academic year must have exactly one 1st Semester term.",
              "error",
            );
            return;
          }

          const originalText = modalConfirm.textContent;
          modalConfirm.disabled = true;
          modalConfirm.textContent = "Promoting...";
          modalConfirm.setAttribute("aria-busy", "true");
          capacityWarning.textContent = "Validating and saving the promotion…";
          try {
            const succeeded = await executeYearlyPromotion({
              client,
              enrollmentIds: uniqueEnrollmentIds,
              targetAcademicYearId,
              targetClassId,
              feeStructureId,
            });
            if (succeeded) closeModal();
          } finally {
            modalConfirm.disabled = false;
            modalConfirm.textContent = originalText;
            modalConfirm.removeAttribute("aria-busy");
          }
        };
      } catch (err) {
        console.error("Error setting up yearly promotion modal:", err);
        modalBody.innerHTML = `<p class="enrollment-error-state">${escapeHtml(enrollmentErrorMessage(err, "options"))}</p>`;
      }
    });

  async function executeYearlyPromotion({
    client,
    enrollmentIds,
    targetAcademicYearId,
    targetClassId,
    feeStructureId,
  }) {
    try {
      const { data, error } = await client.rpc(
        "promote_students_to_new_academic_year",
        {
          p_enrollment_ids: enrollmentIds,
          p_target_academic_year_id: targetAcademicYearId,
          p_target_class_id: targetClassId,
          p_fee_structure_id: feeStructureId,
        },
      );
      if (error) throw error;
      if (!data?.success)
        throw new Error(data?.message || "The promotion RPC failed.");

      showToast(
        `Successfully promoted ${data.student_count ?? enrollmentIds.length} student(s) to the new academic year (1st Semester)!`,
        "success",
      );
      if (typeof loadStudentEnrollments === "function") {
        loadStudentEnrollments();
      }
      return true;
    } catch (err) {
      console.error("Yearly promotion execution failed:", err);
      const message = enrollmentErrorMessage(err, "promote");
      const status = document.getElementById("capacityWarning");
      if (status) status.textContent = `Promotion failed: ${message}`;
      showToast(`Promotion failed: ${message}`, "error");
      return false;
    }
  }
  async function executeStatusChange(enrollmentIds, newStatus, confirmButton) {
    const originalButtonText = confirmButton?.textContent || "Confirm";
    if (confirmButton) {
      confirmButton.disabled = true;
      confirmButton.setAttribute("aria-busy", "true");
      confirmButton.textContent = "Saving...";
    }

    try {
      const { data: updatedRows, error } = await supabaseClient
        .from("student_enrollments")
        .update({ enrollment_status: newStatus })
        .in("id", enrollmentIds)
        .select("id");

      if (error) throw error;
      if (!updatedRows?.length) {
        const noUpdateError = new Error("No enrollment records were updated.");
        noUpdateError.code = "ENROLLMENT_NO_UPDATE";
        throw noUpdateError;
      }
      if (updatedRows.length !== enrollmentIds.length) {
        const partialUpdateError = new Error("Some enrollment records were not updated.");
        partialUpdateError.code = "ENROLLMENT_PARTIAL_UPDATE";
        throw partialUpdateError;
      }

      showToast(
        `Successfully updated status to "${newStatus}" for ${enrollmentIds.length} enrollment record(s)!`,
        "success",
      );
      if (typeof loadStudentEnrollments === "function") {
        loadStudentEnrollments();
      }
    } catch (err) {
      console.error("Error updating enrollment status:", err);
      showToast(enrollmentErrorMessage(err, "status"), "error");
    } finally {
      if (confirmButton) {
        confirmButton.disabled = false;
        confirmButton.removeAttribute("aria-busy");
        confirmButton.textContent = originalButtonText;
      }
    }
  }

  async function executeSemesterMove(
    studentIds,
    feeStructureId,
    confirmButton,
  ) {
    const originalText = confirmButton?.textContent;
    try {
      const client = window.supabaseClient || supabaseClient;
      if (!client) throw new Error("Supabase client is not available.");
      if (confirmButton) {
        confirmButton.disabled = true;
        confirmButton.textContent = "Moving...";
        confirmButton.setAttribute("aria-busy", "true");
      }
      const { data, error: rpcError } = await client.rpc(
        "promote_students_to_semester",
        {
          p_student_ids: studentIds,
          p_fee_structure_id: feeStructureId,
        },
      );

      if (rpcError) throw rpcError;
      if (!data?.success)
        throw new Error(data?.message || "The semester move failed.");

      showToast(
        `Successfully moved ${data.student_count ?? studentIds.length} student(s) to the 2nd semester!`,
        "success",
      );
      if (typeof loadStudentEnrollments === "function")
        loadStudentEnrollments();
      return true;
    } catch (err) {
      console.error("Error executing semester move:", err);
      showToast(enrollmentErrorMessage(err, "move"), "error");
      return false;
    } finally {
      if (confirmButton) {
        confirmButton.disabled = false;
        confirmButton.textContent = originalText;
        confirmButton.removeAttribute("aria-busy");
      }
    }
  }

  async function executeNewYearMove(
    schoolId,
    studentIds,
    oldAcademicYearId,
    newAcademicYearId,
    newTermId,
    confirmButton,
  ) {
    const originalText = confirmButton?.textContent;
    try {
      const client = window.supabaseClient || supabaseClient;
      if (!client) throw new Error("Supabase client is not available.");
      if (confirmButton) {
        confirmButton.disabled = true;
        confirmButton.textContent = "Moving...";
        confirmButton.setAttribute("aria-busy", "true");
      }
      const { data, error: rpcError } = await client.rpc(
        "move_students_to_new_academic_year",
        {
          p_school_id: schoolId,
          p_student_ids: studentIds,
          p_old_academic_year_id: oldAcademicYearId,
          p_new_academic_year_id: newAcademicYearId,
          p_new_term_id: newTermId,
        },
      );

      if (rpcError) throw rpcError;
      if (!data?.success)
        throw new Error(data?.message || "The academic-year move failed.");

      showToast(
        `Successfully moved ${data.student_count ?? studentIds.length} student(s) to the new academic year!`,
        "success",
      );
      if (typeof loadStudentEnrollments === "function")
        loadStudentEnrollments();
      return true;
    } catch (err) {
      console.error("Error executing new year move:", err);
      showToast(enrollmentErrorMessage(err, "move"), "error");
      return false;
    } finally {
      if (confirmButton) {
        confirmButton.disabled = false;
        confirmButton.textContent = originalText;
        confirmButton.removeAttribute("aria-busy");
      }
    }
  }

  document
    .getElementById("btnSemesterMove")
    ?.addEventListener("click", async () => {
      if (!selectedEnrollmentIds || selectedEnrollmentIds.length === 0) {
        showToast("Please select at least one enrollment record.", "info");
        return;
      }

      modalTitle.textContent = "Move Students to 2nd Semester";
      modalBody.innerHTML = `<p>Loading student details and fee structures...</p>`;
      openModal();

      try {
        const client = window.supabaseClient || supabaseClient;
        if (!client) throw new Error("Supabase client is not available.");
        const enrollmentIds = [...new Set(selectedEnrollmentIds.map(String))];
        if (enrollmentIds.length !== selectedEnrollmentIds.length) {
          throw new Error("The selected enrollments contain duplicates.");
        }

        let schoolId = window.currentSchoolId;
        if (!schoolId) {
          const {
            data: { user },
            error: userError,
          } = await client.auth.getUser();
          if (userError) throw userError;
          if (user) {
            const { data: profile, error: profileError } = await client
              .from("profiles")
              .select("school_id")
              .eq("id", user.id)
              .single();
            if (profileError) throw profileError;
            schoolId = profile?.school_id;
          }
        }
        if (!schoolId)
          throw new Error("Active school could not be determined.");

        const { data: currentEnrollments, error: enrollErr } = await client
          .from("student_enrollments")
          .select(
            "id, school_id, academic_year_id, term_id, student_id, class_id, classes(name)",
          )
          .in("id", enrollmentIds);
        if (enrollErr) throw enrollErr;
        if (
          !currentEnrollments ||
          currentEnrollments.length !== enrollmentIds.length
        ) {
          throw new Error(
            "Some selected enrollment records could not be found.",
          );
        }
        if (
          currentEnrollments.some(
            (row) => String(row.school_id) !== String(schoolId),
          )
        ) {
          throw new Error("All selected students must belong to your school.");
        }
        if (
          new Set(currentEnrollments.map((row) => String(row.class_id)))
            .size !== 1
        ) {
          throw new Error("Select students from one class at a time.");
        }
        if (
          new Set(currentEnrollments.map((row) => String(row.academic_year_id)))
            .size !== 1
        ) {
          throw new Error("Select students from one academic year at a time.");
        }
        if (
          new Set(currentEnrollments.map((row) => String(row.student_id)))
            .size !== currentEnrollments.length
        ) {
          throw new Error(
            "A student can appear only once in this semester move.",
          );
        }
        const sourceYearId = currentEnrollments[0].academic_year_id;
        const { data: yearTerms, error: termsError } = await client
          .from("terms")
          .select("id, name")
          .eq("school_id", schoolId)
          .eq("academic_year_id", sourceYearId);
        if (termsError) throw termsError;
        const isFirstTerm = (term) =>
          /(^|[^a-z0-9])(1(st)?|first|one|i)([^a-z0-9]|$)/i.test(
            term?.name || "",
          );
        const isSecondTerm = (term) =>
          /(^|[^a-z0-9])(2(nd)?|second|two|ii)([^a-z0-9]|$)/i.test(
            term?.name || "",
          );
        const firstTerms = (yearTerms || []).filter(isFirstTerm);
        const secondTerms = (yearTerms || []).filter(isSecondTerm);
        if (firstTerms.length !== 1 || secondTerms.length !== 1) {
          throw new Error(
            "The source academic year must have exactly one first and one second term.",
          );
        }
        if (
          currentEnrollments.some(
            (row) => String(row.term_id) !== String(firstTerms[0].id),
          )
        ) {
          throw new Error(
            "Select students enrolled in the first term of the same academic year.",
          );
        }
        const studentIds = currentEnrollments.map((row) => row.student_id);

        const classId = currentEnrollments[0].class_id;
        const { data: feesData, error: feeErr } = await client
          .from("fee_structures")
          .select(
            "id, total_amount, currency_code, class_id, academic_year_id, term_id, school_id, status, classes(name)",
          )
          .eq("school_id", schoolId)
          .eq("class_id", classId)
          .eq("academic_year_id", sourceYearId)
          .eq("term_id", secondTerms[0].id)
          .eq("status", "Active");

        if (feeErr) throw feeErr;

        modalConfirm.style.display = "inline-block";
        modalBody.innerHTML = `
      <p style="margin-bottom: 10px; color: #555;">Moving <b>${currentEnrollments.length}</b> student(s) from <b>${escapeHtml(currentEnrollments[0].classes?.name || "their current class")}</b> to the 2nd Semester.</p>
      <div style="margin-bottom: 15px;">
        <label for="feeStructureSelect">Select Applicable Fee Structure:</label>
        <select id="feeStructureSelect" class="form-control">
          <option value="">-- Select Fee Structure --</option>
          ${feesData.map((f) => `<option value="${escapeHtml(f.id)}">[${escapeHtml(f.classes?.name ?? "Class")}] Total: ${window.formatSchoolMoney(f.total_amount, f.currency_code)}</option>`).join("")}
        </select>
      </div>
    `;

        const feeStructureSelect =
          document.getElementById("feeStructureSelect");
        modalConfirm.onclick = async () => {
          const feeId = feeStructureSelect.value;
          if (!feeId) {
            showToast("Please select a fee structure.", "info");
            return;
          }
          const succeeded = await executeSemesterMove(
            studentIds,
            feeId,
            modalConfirm,
          );
          if (succeeded) closeModal();
        };
      } catch (err) {
        console.error("Error loading modal data:", err);
        modalBody.innerHTML = `<p class="enrollment-error-state">${escapeHtml(enrollmentErrorMessage(err, "options"))}</p>`;
      }
    });

  document
    .getElementById("btnNewYearMove")
    ?.addEventListener("click", async () => {
      if (!selectedEnrollmentIds || selectedEnrollmentIds.length === 0) {
        showToast("Please select at least one enrollment record.", "info");
        return;
      }

      modalTitle.textContent = "Move Students to New Academic Year";
      modalBody.innerHTML = `<p>Loading academic years and terms...</p>`;
      openModal();

      try {
        const client = window.supabaseClient || supabaseClient;
        if (!client) throw new Error("Supabase client is not available.");
        const enrollmentIds = [...new Set(selectedEnrollmentIds.map(String))];
        if (enrollmentIds.length !== selectedEnrollmentIds.length) {
          throw new Error("The selected enrollments contain duplicates.");
        }

        let schoolId = window.currentSchoolId;
        if (!schoolId) {
          const {
            data: { user },
            error: userError,
          } = await client.auth.getUser();
          if (userError) throw userError;
          if (user) {
            const { data: profile, error: profileError } = await client
              .from("profiles")
              .select("school_id")
              .eq("id", user.id)
              .single();
            if (profileError) throw profileError;
            schoolId = profile?.school_id;
          }
        }
        if (!schoolId)
          throw new Error("Active school could not be determined.");

        const { data: currentEnrollments, error: enrollErr } = await client
          .from("student_enrollments")
          .select(
            "id, school_id, academic_year_id, student_id, class_id, classes(name)",
          )
          .in("id", enrollmentIds);
        if (enrollErr) throw enrollErr;
        if (
          !currentEnrollments ||
          currentEnrollments.length !== enrollmentIds.length
        ) {
          throw new Error(
            "Some selected enrollment records could not be found.",
          );
        }
        if (
          currentEnrollments.some(
            (row) => String(row.school_id) !== String(schoolId),
          )
        ) {
          throw new Error("All selected students must belong to your school.");
        }
        if (
          new Set(currentEnrollments.map((row) => String(row.class_id)))
            .size !== 1
        ) {
          throw new Error("Select students from one source class at a time.");
        }
        if (
          new Set(currentEnrollments.map((row) => String(row.academic_year_id)))
            .size !== 1
        ) {
          throw new Error(
            "Select students from one source academic year at a time.",
          );
        }
        if (
          new Set(currentEnrollments.map((row) => String(row.student_id)))
            .size !== currentEnrollments.length
        ) {
          throw new Error("A student can appear only once in this rollover.");
        }

        const oldAcademicYearId = currentEnrollments[0].academic_year_id;
        const studentIds = currentEnrollments.map((row) => row.student_id);

        const [
          { data: academicYears, error: yearsError },
          { data: terms, error: termsError },
        ] = await Promise.all([
          client
            .from("academic_years")
            .select("id, year_label")
            .eq("school_id", schoolId),
          client
            .from("terms")
            .select("id, name, academic_year_id")
            .eq("school_id", schoolId),
        ]);

        if (yearsError) throw yearsError;
        if (termsError) throw termsError;
        if (!academicYears || academicYears.length === 0)
          throw new Error("No academic years found.");
        const schoolTerms = terms || [];
        const isFirstTerm = (term) =>
          /(^|[^a-z0-9])(1(st)?|first|one|i)([^a-z0-9]|$)/i.test(
            term?.name || "",
          );
        const eligibleYears = academicYears.filter(
          (year) =>
            String(year.id) !== String(oldAcademicYearId) &&
            schoolTerms.filter(
              (term) =>
                String(term.academic_year_id) === String(year.id) &&
                isFirstTerm(term),
            ).length === 1,
        );
        if (eligibleYears.length === 0) {
          throw new Error(
            "No other school academic year with exactly one first term is available.",
          );
        }

        modalConfirm.style.display = "inline-block";
        modalBody.innerHTML = `
      <p style="margin-bottom: 10px; color: #555;">Select the target Academic Year for rollover:</p>
      <div style="margin-bottom: 15px;">
        <label for="newAcademicYearSelect">Target Academic Year:</label>
        <select id="newAcademicYearSelect" class="form-control">
          <option value="">-- Select Academic Year --</option>
          ${eligibleYears
            .map(
              (ay) =>
                `<option value="${escapeHtml(ay.id)}">${escapeHtml(ay.year_label)}</option>`,
            )
            .join("")}
        </select>
      </div>
    `;

        const newAcademicYearSelect = document.getElementById(
          "newAcademicYearSelect",
        );
        modalConfirm.onclick = async () => {
          const newAcademicYearId = newAcademicYearSelect.value;
          if (!newAcademicYearId) {
            showToast("Please select a target academic year.", "info");
            return;
          }
          const targetTerms = schoolTerms.filter(
            (term) =>
              String(term.academic_year_id) === String(newAcademicYearId) &&
              isFirstTerm(term),
          );
          if (targetTerms.length !== 1) {
            showToast(
              "The target academic year must have exactly one first term.",
              "error",
            );
            return;
          }
          const succeeded = await executeNewYearMove(
            schoolId,
            studentIds,
            oldAcademicYearId,
            newAcademicYearId,
            targetTerms[0].id,
            modalConfirm,
          );
          if (succeeded) closeModal();
        };
      } catch (err) {
        console.error("Error loading new year modal data:", err);
        modalBody.innerHTML = `<p class="enrollment-error-state">${escapeHtml(enrollmentErrorMessage(err, "options"))}</p>`;
      }
    });
});

const ENROLLMENTS_FETCH_BATCH_SIZE = 1000;
let enrollmentIsLoading = false;
let enrollmentReloadRequested = false;
let loadedEnrollments = [];
let enrollmentCacheKey = null;
let enrollmentUserId = null;
let enrollmentSchoolId = null;
let enrollmentRealtimeChannel = null;
let enrollmentRealtimeTimer = null;

async function loadStudentEnrollments(options = {}) {
  const tbody = document.getElementById("studentTableBody");
  if (!tbody) return;
  const silent = options.silent === true;

  if (enrollmentIsLoading) {
    enrollmentReloadRequested = options;
    return;
  }
  enrollmentIsLoading = true;

  if (!silent) {
    loadedEnrollments = [];
    tbody.innerHTML =
      '<tr><td colspan="6" style="text-align: center; padding: 2rem; color: #64748b;"><i class="fa-solid fa-spinner fa-spin" style="margin-right: 0.5rem;"></i>Loading enrollment records...</td></tr>';
  }

  try {
    const selectedYearId =
      document.getElementById("filterAcademicYear")?.value || "";
    const selectedTermId =
      document.getElementById("filterSemester")?.value || "";
    const selectedClassId =
      document.getElementById("filterClass")?.value || "";
    const selectedStatus =
      document.getElementById("filterStatus")?.value || "";
    enrollmentCacheKey = getEnrollmentCacheKey({
      selectedYearId,
      selectedTermId,
      selectedClassId,
      selectedStatus,
    });

    let enrollQuery = supabaseClient
      .from("student_enrollments")
      .select(`
        id,
        student_id,
        class_id,
        academic_year_id,
        term_id,
        enrollment_status,
        student_name_snapshot,
        student_code_snapshot,
        profiles (full_name, status, photo_url),
        classes (name),
        academic_years (year_label),
        terms (name)
      `);

    if (enrollmentSchoolId) enrollQuery = enrollQuery.eq("school_id", enrollmentSchoolId);

    if (selectedYearId) {
      enrollQuery = enrollQuery.eq("academic_year_id", selectedYearId);
    }
    if (selectedTermId) {
      enrollQuery = enrollQuery.eq("term_id", selectedTermId);
    }
    if (selectedClassId) {
      enrollQuery = enrollQuery.eq("class_id", selectedClassId);
    }
    if (selectedStatus) {
      enrollQuery = enrollQuery.ilike("enrollment_status", selectedStatus);
    }

    enrollQuery = enrollQuery.order("id", { ascending: false });
    const visibleEnrollments = [];
    let fetchOffset = 0;
    while (true) {
      const { data: page, error: enrollError, status } = await enrollQuery
        .range(fetchOffset, fetchOffset + ENROLLMENTS_FETCH_BATCH_SIZE - 1);
      if (status === 416) break;
      if (enrollError) throw enrollError;
      if (!page?.length) break;
      visibleEnrollments.push(...page);
      fetchOffset += page.length;
    }
    if (visibleEnrollments.length === 0) {
      loadedEnrollments = [];
      window.PageDataCache?.set(enrollmentCacheKey, {
        enrollments: [],
        studentCodes: {},
        hasMore: false,
      });
      tbody.innerHTML =
        '<tr><td colspan="6" class="enrollment-empty-state">No enrollments match the selected filters.</td></tr>';
      const resultCount = document.getElementById("enrollmentResultCount");
      if (resultCount) resultCount.textContent = "0 enrollments";
      updateEnrollmentSummaryKpis([], 0);
      window.updateEnrollmentSelectionState();
      return;
    }

    const studentIds = [
      ...new Set(visibleEnrollments.map((enr) => enr.student_id).filter(Boolean)),
    ];
    const studentCodesById = new Map();
    for (let index = 0; index < studentIds.length; index += 200) {
      const { data: studentRows, error: studentRowsError } =
        await supabaseClient
          .from("students")
          .select("id, student_id")
          .in("id", studentIds.slice(index, index + 200));
      if (studentRowsError) {
        console.warn("Could not load current student IDs:", studentRowsError);
      } else {
        (studentRows || []).forEach((student) => {
          studentCodesById.set(student.id, student.student_id);
        });
      }
    }

    renderEnrollmentPage(visibleEnrollments, studentCodesById);
    window.PageDataCache?.set(enrollmentCacheKey, {
      enrollments: visibleEnrollments,
      studentCodes: Object.fromEntries(studentCodesById),
      hasMore: false,
    });
  } catch (err) {
    console.error("Error loading enrollment table:", err);
    if (!silent) {
      renderEnrollmentLoadError(
        tbody,
        enrollmentErrorMessage(err, "load"),
        () => loadStudentEnrollments(),
      );
    } else if (typeof showToast === "function") {
      showToast(enrollmentErrorMessage(err, "load"), "error");
    }
  } finally {
    enrollmentIsLoading = false;
    if (enrollmentReloadRequested) {
      const reloadOptions = enrollmentReloadRequested;
      enrollmentReloadRequested = false;
      queueMicrotask(() => { void loadStudentEnrollments(reloadOptions); });
    }
  }
}

function renderEnrollmentPage(enrollments, studentCodesById = new Map(), append = false) {
  const tbody = document.getElementById("studentTableBody");
  if (!tbody) return;
  loadedEnrollments = append
    ? loadedEnrollments.concat(enrollments)
    : enrollments.slice();

  const rowsHTML = enrollments
    .map((enr) => {
      const studentName = enr.student_name_snapshot || enr.profiles?.full_name || "Unknown Student";
      const studentPhoto = escapeHtml(
        enr.profiles?.photo_url || window.DEFAULT_PROFILE_AVATAR || "",
      );
      const studentCode = enr.student_code_snapshot || studentCodesById.get(enr.student_id) || "";
      const enrollmentStatus = enr.enrollment_status || "Normal";
      const className = enr.classes?.name || "N/A";
      const academicYearName = enr.academic_years?.year_label || "N/A";
      const termName = enr.terms?.name || "N/A";
      const searchText = `${studentName} ${studentCode} ${className} ${academicYearName} ${termName} ${enrollmentStatus}`;
      const statusClass = enrollmentStatus
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, "-");

      return `
        <tr
          data-enrollment-row
          data-search="${escapeHtml(searchText.toLowerCase())}"
          data-year="${escapeHtml(enr.academic_year_id || "")}"
          data-semester="${escapeHtml(enr.term_id || "")}"
          data-status="${escapeHtml(enrollmentStatus)}"
          data-class-name="${escapeHtml(enr.class_id || "")}"
        >
          <td>
            <input
              type="checkbox"
              class="student-checkbox"
              value="${escapeHtml(enr.id)}"
              aria-label="Select ${escapeHtml(studentName)}"
            />
          </td>
          <td>
            <span class="app-person-cell">
              <img class="app-person-avatar" src="${studentPhoto}" alt="" loading="lazy" />
              <span class="app-person-meta">
                <span>${escapeHtml(studentName)}</span>
                <small class="app-person-id">Student ID: ${escapeHtml(studentCode || "Not assigned")}</small>
              </span>
            </span>
          </td>
          <td><span class="enr-class-pill">${escapeHtml(className)}</span></td>
          <td>${escapeHtml(academicYearName)}</td>
          <td>${escapeHtml(termName)}</td>
          <td><span class="status-badge ${statusClass}">${escapeHtml(enrollmentStatus)}</span></td>
        </tr>
      `;
    })
    .join("");

  if (append) tbody.insertAdjacentHTML("beforeend", rowsHTML);
  else tbody.innerHTML = rowsHTML;
  window.applyEnrollmentFilters();
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

let enrollmentAllTerms = [];

function isEnrollmentLookupActive(status) {
  return String(status || "").trim().toLowerCase() === "active";
}

function populateEnrollmentTermFilterForYear(yearId) {
  const termSelect = document.getElementById("filterSemester");
  if (!termSelect) return;

  const previousLabel =
    termSelect.selectedOptions?.[0]?.textContent?.trim().toLowerCase() || "";
  const previousValue = termSelect.value;

  const sortedTerms = [...enrollmentAllTerms].sort((a, b) => {
    const aYearMatch = yearId && String(a.academic_year_id) === String(yearId) ? 1 : 0;
    const bYearMatch = yearId && String(b.academic_year_id) === String(yearId) ? 1 : 0;
    if (bYearMatch !== aYearMatch) return bYearMatch - aYearMatch;

    const aActive = isEnrollmentLookupActive(a.status) ? 1 : 0;
    const bActive = isEnrollmentLookupActive(b.status) ? 1 : 0;
    if (bActive !== aActive) return bActive - aActive;

    return String(a.name || "").localeCompare(String(b.name || ""), undefined, {
      numeric: true,
      sensitivity: "base",
    });
  });

  const uniqueByName = new Map();
  sortedTerms.forEach((term) => {
    const key = String(term.name || "").trim().toLowerCase();
    if (key && !uniqueByName.has(key)) uniqueByName.set(key, term);
  });

  const dedupedTerms = [...uniqueByName.values()].sort((a, b) => {
    const aActive = isEnrollmentLookupActive(a.status) ? 1 : 0;
    const bActive = isEnrollmentLookupActive(b.status) ? 1 : 0;
    if (bActive !== aActive) return bActive - aActive;

    return String(a.name || "").localeCompare(String(b.name || ""), undefined, {
      numeric: true,
      sensitivity: "base",
    });
  });

  if (!dedupedTerms.length) {
    termSelect.replaceChildren(new Option("No semesters", ""));
    return;
  }

  termSelect.replaceChildren(
    new Option("All Semesters", ""),
    ...dedupedTerms.map((term) => new Option(term.name, String(term.id))),
  );

  const matchById = dedupedTerms.find(
    (t) => String(t.id) === String(previousValue),
  );
  const matchByName = previousLabel
    ? dedupedTerms.find(
        (t) => String(t.name || "").trim().toLowerCase() === previousLabel,
      )
    : null;
  if (matchById) {
    termSelect.value = String(matchById.id);
  } else if (matchByName) {
    termSelect.value = String(matchByName.id);
  } else {
    termSelect.selectedIndex = 0;
  }
}

async function loadEnrollmentFilterLookups() {
  const yearSelect = document.getElementById("filterAcademicYear");
  const classSelect = document.getElementById("filterClass");
  if (!yearSelect || !classSelect) return;

  let schoolId = null;
  if (typeof window.getAuthContext === "function") {
    const authCtx = await window.getAuthContext();
    schoolId = authCtx?.profile?.school_id || null;
  }

  if (!schoolId) {
    const {
      data: { user },
    } = await supabaseClient.auth.getUser();
    if (!user) return;

    const { data: profile, error: profileErr } = await supabaseClient
      .from("profiles")
      .select("school_id")
      .eq("id", user.id)
      .maybeSingle();
    if (profileErr || !profile?.school_id) return;
    schoolId = profile.school_id;
  }
  const [yearsRes, termsRes, classesRes] = await Promise.all([
    supabaseClient
      .from("academic_years")
      .select("id, year_label, status")
      .eq("school_id", schoolId)
      .order("year_label", { ascending: false }),
    supabaseClient
      .from("terms")
      .select("id, name, academic_year_id, status, is_archived, start_date")
      .eq("school_id", schoolId)
      .eq("is_archived", false)
      .order("start_date", { ascending: true }),
    supabaseClient
      .from("classes")
      .select("id, name, status, is_archived")
      .eq("school_id", schoolId)
      .eq("is_archived", false)
      .order("name", { ascending: true }),
  ]);

  if (yearsRes.error) throw yearsRes.error;
  if (termsRes.error) throw termsRes.error;
  if (classesRes.error) throw classesRes.error;

  const yearsSorted = (yearsRes.data || [])
    .filter((yr) => String(yr.status || "").toLowerCase() !== "deleted")
    .sort((a, b) => {
      const activeDiff =
        (isEnrollmentLookupActive(b.status) ? 1 : 0) -
        (isEnrollmentLookupActive(a.status) ? 1 : 0);
      if (activeDiff !== 0) return activeDiff;
      return String(b.year_label || "").localeCompare(
        String(a.year_label || ""),
        undefined,
        { numeric: true, sensitivity: "base" },
      );
    });
  const uniqueYears = new Map();
  yearsSorted.forEach((yr) => {
    const key = String(yr.year_label || "").trim().toLowerCase();
    if (key && !uniqueYears.has(key)) uniqueYears.set(key, yr);
  });
  const years = [...uniqueYears.values()];

  if (years.length) {
    yearSelect.replaceChildren(
      ...years.map((yr) => new Option(yr.year_label, String(yr.id))),
    );
    yearSelect.selectedIndex = 0;
  } else {
    yearSelect.replaceChildren(new Option("No academic years", ""));
  }

  enrollmentAllTerms = termsRes.data || [];
  populateEnrollmentTermFilterForYear(yearSelect.value);

  const classesSorted = (classesRes.data || []).sort((a, b) =>
    String(a.name || "").localeCompare(String(b.name || ""), undefined, {
      numeric: true,
      sensitivity: "base",
    }),
  );
  const uniqueClasses = new Map();
  classesSorted.forEach((cls) => {
    const key = String(cls.name || "").trim().toLowerCase();
    if (key && !uniqueClasses.has(key)) uniqueClasses.set(key, cls);
  });
  const classes = [...uniqueClasses.values()];

  if (classes.length) {
    classSelect.replaceChildren(
      ...classes.map((cls) => new Option(cls.name || "Class", String(cls.id))),
    );
    classSelect.selectedIndex = 0;
  } else {
    classSelect.replaceChildren(new Option("No classes", ""));
  }
}

function getEnrollmentCacheKey(filters = {}) {
  if (!enrollmentUserId || !enrollmentSchoolId) return null;
  return [
    "enrollments-all",
    enrollmentUserId,
    enrollmentSchoolId,
    filters.selectedYearId || "all-years",
    filters.selectedTermId || "all-terms",
    filters.selectedClassId || "all-classes",
    filters.selectedStatus || "all-statuses",
  ].join(":");
}

function subscribeToEnrollmentChanges(schoolId) {
  const client = window.supabaseClient || supabaseClient;
  if (!client || !schoolId || typeof client.channel !== "function" || enrollmentRealtimeChannel) return;
  const refresh = () => {
    clearTimeout(enrollmentRealtimeTimer);
    enrollmentRealtimeTimer = setTimeout(async () => {
      window.PageDataCache?.remove(enrollmentCacheKey);
      await window.invalidateSupabaseReadCache?.();
      await loadStudentEnrollments({ silent: true, skipCache: true });
    }, 150);
  };
  enrollmentRealtimeChannel = client.channel(`enrollment-list:${schoolId}`)
    .on("postgres_changes", {
      event: "*", schema: "public", table: "student_enrollments", filter: `school_id=eq.${schoolId}`,
    }, refresh)
    .on("postgres_changes", {
      event: "*", schema: "public", table: "students", filter: `school_id=eq.${schoolId}`,
    }, refresh)
    .on("postgres_changes", {
      event: "UPDATE", schema: "public", table: "profiles", filter: `school_id=eq.${schoolId}`,
    }, refresh)
    .subscribe();
  const cleanup = () => {
    clearTimeout(enrollmentRealtimeTimer);
    if (!enrollmentRealtimeChannel) return;
    void client.removeChannel(enrollmentRealtimeChannel);
    enrollmentRealtimeChannel = null;
  };
  window.addEventListener("pagehide", cleanup, { once: true });
  window.addEventListener("thub:page-dispose", cleanup, { once: true });
}

async function initializeEnrollmentPage() {
  try {
    await loadEnrollmentFilterLookups();
  } catch (err) {
    console.error("Error loading enrollment filters:", err);
  }
  let hasCachedEnrollments = false;
  try {
    const authContext = await window.getAuthContext?.();
    enrollmentUserId = authContext?.user?.id || null;
    enrollmentSchoolId = authContext?.profile?.school_id || null;
    enrollmentCacheKey = getEnrollmentCacheKey({
      selectedYearId: document.getElementById("filterAcademicYear")?.value || "",
      selectedTermId: document.getElementById("filterSemester")?.value || "",
      selectedClassId: document.getElementById("filterClass")?.value || "",
      selectedStatus: document.getElementById("filterStatus")?.value || "",
    });
    const cached = window.PageDataCache?.get(enrollmentCacheKey);
    if (Array.isArray(cached?.enrollments)) {
      loadedEnrollments = cached.enrollments;
      renderEnrollmentPage(
        cached.enrollments,
        new Map(Object.entries(cached.studentCodes || {})),
      );
      hasCachedEnrollments = true;
    }
  } catch (error) {
    console.error("Could not restore the enrollment cache:", error);
  }

  window.bindPageRefreshButton?.("refreshEnrollmentBtn", async () => {
    window.PageDataCache?.remove(enrollmentCacheKey);
    await loadStudentEnrollments({ silent: true, skipCache: true });
  });
  if (enrollmentSchoolId) subscribeToEnrollmentChanges(enrollmentSchoolId);
  await loadStudentEnrollments({ silent: hasCachedEnrollments, skipCache: true });
}

document.addEventListener("DOMContentLoaded", () => {
  void initializeEnrollmentPage();
});
