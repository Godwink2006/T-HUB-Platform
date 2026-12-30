const AUDIT_LOG_PAGE_SIZE = 25;

const auditLogState = {
  page: 0,
  pageSize: AUDIT_LOG_PAGE_SIZE,
  requestId: 0,
  schoolId: null,
  schoolName: "",
  totalCount: 0,
  rows: [],
  rowsById: new Map(),
  activeInspectorId: null,
  inspectorChangedOnly: false,
  debounceTimer: null,
  lookups: new Map(),
};

const AUDIT_HIDDEN_FIELDS = new Set([
  "id",
  "school_id",
  "created_at",
  "updated_at",
  "deleted_at",
  "actor_id",
  "user_id",
  "password",
  "password_hash",
  "access_token",
  "refresh_token",
  "reset_token",
]);

const AUDIT_FIELD_LABELS = {
  student_id: "Student",
  class_id: "Class",
  academic_year_id: "Academic year",
  term_id: "Term",
  period_id: "Period",
  subject_id: "Subject",
  teacher_id: "Teacher",
  profile_id: "Account",
  photo_url: "Profile photo",
  avatar_url: "Avatar",
  parent_id: "Parent",
  borrower_id: "Borrower",
  assessment_id: "Assessment",
  assessment_category_id: "Assessment category",
  department_id: "Department",
  book_id: "Book",
  fee_structure_item_id: "Fee item",
  fee_structure_id: "Fee structure",
  enrollment_status: "Enrollment status",
  total_paid: "Amount paid",
  total_fees: "Total fees",
  fee_breakdown: "Fee breakdown",
};

function summarizeAuditLogs(rows = [], totalCount = 0) {
  const list = Array.isArray(rows) ? rows : [];
  let createsCount = 0;
  let paymentsCount = 0;
  let updatesCount = 0;
  let movesCount = 0;
  let deletesCount = 0;
  const actorSet = new Set();
  const moduleSet = new Set();

  for (const row of list) {
    const action = String(row?.action || "").trim().toUpperCase();
    if (action === "INSERT") createsCount += 1;
    else if (action === "PAYMENT") paymentsCount += 1;
    else if (action === "UPDATE") updatesCount += 1;
    else if (action === "PROMOTE" || action === "TRANSFER") movesCount += 1;
    else if (action === "DELETE") deletesCount += 1;

    const actorKey =
      String(row?.actor_id || "").trim() ||
      String(row?.actor_display_name || "").trim().toLowerCase();
    if (actorKey) actorSet.add(actorKey);

    const modKey = String(row?.module || "").trim().toLowerCase();
    if (modKey) moduleSet.add(modKey);
  }

  return {
    totalCount: Math.max(0, Number(totalCount) || 0),
    pageRows: list.length,
    createsCount,
    paymentsCount,
    createsAndPayments: createsCount + paymentsCount,
    updatesCount,
    movesCount,
    updatesAndMoves: updatesCount + movesCount,
    deletesCount,
    actorsCount: actorSet.size,
    modulesCount: moduleSet.size,
  };
}

function getDatePresetRange(preset, referenceDate = new Date()) {
  const base =
    referenceDate != null &&
    typeof referenceDate.getTime === "function" &&
    !Number.isNaN(referenceDate.getTime())
      ? new Date(referenceDate.getTime())
      : new Date();
  const formatLocalDate = (dateObj) => {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, "0");
    const d = String(dateObj.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  };

  const normalized = String(preset || "").trim().toLowerCase();
  if (normalized === "today") {
    const todayStr = formatLocalDate(base);
    return { from: todayStr, to: todayStr };
  }
  if (normalized === "7d") {
    const endStr = formatLocalDate(base);
    const start = new Date(base.getTime());
    start.setDate(start.getDate() - 6);
    return { from: formatLocalDate(start), to: endStr };
  }
  if (normalized === "30d") {
    const endStr = formatLocalDate(base);
    const start = new Date(base.getTime());
    start.setDate(start.getDate() - 29);
    return { from: formatLocalDate(start), to: endStr };
  }
  return { from: "", to: "" };
}

function computeAuditFieldDiff(oldData, newData) {
  const oldFields = readableAuditFields(oldData);
  const newFields = readableAuditFields(newData);
  const oldMap = new Map(oldFields.map((item) => [item.key, item]));
  const newMap = new Map(newFields.map((item) => [item.key, item]));

  const keys = [];
  const seen = new Set();
  for (const field of newFields) {
    if (!seen.has(field.key)) {
      seen.add(field.key);
      keys.push(field.key);
    }
  }
  for (const field of oldFields) {
    if (!seen.has(field.key)) {
      seen.add(field.key);
      keys.push(field.key);
    }
  }

  let changedCount = 0;
  let addedCount = 0;
  let removedCount = 0;
  let unchangedCount = 0;
  const rows = [];

  for (const key of keys) {
    const oldEntry = oldMap.get(key);
    const newEntry = newMap.get(key);
    const label = newEntry?.label || oldEntry?.label || humanizeAuditField(key);
    const hasOld = Boolean(oldEntry);
    const hasNew = Boolean(newEntry);

    let state = "same";
    if (!hasOld && hasNew) {
      state = "added";
      addedCount += 1;
    } else if (hasOld && !hasNew) {
      state = "removed";
      removedCount += 1;
    } else if (String(oldEntry.value) !== String(newEntry.value)) {
      state = "changed";
      changedCount += 1;
    } else {
      unchangedCount += 1;
    }

    rows.push({
      key,
      label,
      beforeValue: hasOld ? oldEntry.value : null,
      afterValue: hasNew ? newEntry.value : null,
      state,
    });
  }

  const orderWeight = { changed: 0, added: 1, removed: 2, same: 3 };
  rows.sort((a, b) => orderWeight[a.state] - orderWeight[b.state]);

  return {
    rows,
    changedCount,
    addedCount,
    removedCount,
    unchangedCount,
    diffCount: changedCount + addedCount + removedCount,
  };
}

function sanitizeAuditCsvCell(value) {
  let str = String(value ?? "").replace(/\r?\n/g, " ");
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

function buildAuditCsvContent(rows = []) {
  const header = [
    "Date",
    "Actor",
    "Role",
    "Module",
    "Action",
    "Description",
    "Diff Summary",
  ];
  const lines = [header.map(sanitizeAuditCsvCell).join(",")];

  for (const row of Array.isArray(rows) ? rows : []) {
    const diff = computeAuditFieldDiff(row?.old_data, row?.new_data);
    const diffSummary = diff.rows
      .filter((entry) => entry.state !== "same")
      .map((entry) => {
        if (entry.state === "added") return `${entry.label}: +${entry.afterValue}`;
        if (entry.state === "removed") return `${entry.label}: -${entry.beforeValue}`;
        return `${entry.label}: ${entry.beforeValue} -> ${entry.afterValue}`;
      })
      .join(" | ");

    lines.push(
      [
        formatAuditDate(row?.created_at),
        row?.actor_display_name || "System process",
        row?.actor_role || "",
        auditModuleLabel(row?.module),
        auditActionLabel(String(row?.action || "").toUpperCase()),
        row?.description || "",
        diffSummary || "No field diff",
      ]
        .map(sanitizeAuditCsvCell)
        .join(","),
    );
  }

  return lines.join("\r\n");
}

function getActorInitials(name) {
  const cleaned = String(name || "System").trim();
  if (!cleaned) return "SY";
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

function formatRelativeAuditTime(value, referenceDate = new Date()) {
  if (!value) return "";
  const target = new Date(value);
  if (Number.isNaN(target.getTime())) return "";
  const diffMs = referenceDate.getTime() - target.getTime();
  if (diffMs < 60000) return "Just now";
  const mins = Math.floor(diffMs / 60000);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "Yesterday";
  if (days < 30) return `${days}d ago`;
  return "";
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", initializeAuditLogsPage);
}

async function initializeAuditLogsPage() {
  bindAuditLogFilters();
  renderAuditLogLoading();

  const authContext = await window.getAuthContext?.();
  const profile = authContext?.profile;

  if (!authContext?.user || !profile) {
    window.location.replace("/index.html?error=profile_unavailable");
    return;
  }

  if (window.isAccountExplicitlyInactive?.(profile.status)) {
    await window.forceLogout?.();
    return;
  }

  if (
    String(profile.role || "")
      .trim()
      .toLowerCase() !== "admin" ||
    !profile.school_id
  ) {
    window.location.replace("/html/dashboard.html?error=access_denied");
    return;
  }

  auditLogState.schoolId = profile.school_id;
  void loadAuditSchoolScopeName();
  await loadAuditLogs();
}

async function loadAuditSchoolScopeName() {
  const scopeEl = document.getElementById("auditScopeChip");
  const client = window.supabaseClient;
  const schoolId = auditLogState.schoolId;
  if (!scopeEl || !client || !schoolId) return;

  try {
    const { data, error } = await client
      .from("schools")
      .select("school_name")
      .eq("id", schoolId)
      .maybeSingle();
    if (error) throw error;
    if (data?.school_name) {
      auditLogState.schoolName = data.school_name;
      scopeEl.textContent = data.school_name;
    }
  } catch {
    // Keep default Admin Trail scope label if school name fetch is unavailable
  }
}

async function loadAuditDisplayLookups(rows) {
  const client = window.supabaseClient;
  const schoolId = auditLogState.schoolId;
  if (!client || !schoolId) return;

  // Lookup failures should not hide the audit log; unresolved foreign keys are
  // shown as "Linked record" instead of exposing UUIDs.
  const lookups = [
    ["class_id", "classes", "id, name"],
    ["academic_year_id", "academic_years", "id, year_label"],
    ["term_id", "terms", "id, name"],
    ["period_id", "periods", "id, name, start_time, end_time"],
    ["subject_id", "subjects", "id, name"],
    ["department_id", "departments", "id, name"],
    ["assessment_id", "assessments", "id, name"],
    ["assessment_category_id", "assessment_categories", "id, name"],
    ["book_id", "books", "id, title"],
    ["fee_structure_item_id", "fee_structure_items", "id, fee_name"],
  ];

  await Promise.all(
    lookups.map(async ([key, table, columns]) => {
      const ids = collectAuditReferenceIds(rows, key);
      if (!ids.length) return;
      try {
        const { data, error } = await client
          .from(table)
          .select(columns)
          .eq("school_id", schoolId)
          .in("id", ids);
        if (error) throw error;
        auditLogState.lookups.set(
          key,
          new Map((data || []).map((row) => [row.id, lookupLabel(table, row)])),
        );
      } catch (error) {
        console.warn(
          `Could not load ${table} audit display names:`,
          error.message,
        );
      }
    }),
  );

  const feeStructureIds = collectAuditReferenceIds(rows, "fee_structure_id");
  if (feeStructureIds.length) {
    try {
      const { data, error } = await client
        .from("fee_structures")
        .select("id, classes(name), terms(name), academic_years(year_label)")
        .eq("school_id", schoolId)
        .in("id", feeStructureIds);
      if (error) throw error;
      auditLogState.lookups.set(
        "fee_structure_id",
        new Map(
          (data || []).map((row) => [
            row.id,
            [row.classes?.name, row.academic_years?.year_label, row.terms?.name]
              .filter(Boolean)
              .join(" · ") || "Fee structure",
          ]),
        ),
      );
    } catch (error) {
      console.warn(
        "Could not load fee structure audit display names:",
        error.message,
      );
    }
  }

  const profileIds = [
    ...new Set([
      ...collectAuditReferenceIds(rows, "parent_id"),
      ...collectAuditReferenceIds(rows, "profile_id"),
      ...collectAuditReferenceIds(rows, "borrower_id"),
    ]),
  ];
  if (profileIds.length) {
    try {
      const { data, error } = await client
        .from("profiles")
        .select("id, full_name, email")
        .eq("school_id", schoolId)
        .in("id", profileIds);
      if (error) throw error;
      auditLogState.lookups.set(
        "profile_id",
        new Map(
          (data || []).map((row) => [
            row.id,
            row.full_name || row.email || "School user",
          ]),
        ),
      );
    } catch (error) {
      console.warn(
        "Could not load profile audit display names:",
        error.message,
      );
    }
  }

  const teacherIds = collectAuditReferenceIds(rows, "teacher_id");
  if (teacherIds.length) {
    try {
      const { data, error } = await client
        .from("teachers")
        .select("id, profiles(full_name)")
        .eq("school_id", schoolId)
        .in("id", teacherIds);
      if (error) throw error;
      auditLogState.lookups.set(
        "teacher_id",
        new Map(
          (data || []).map((row) => [
            row.id,
            row.profiles?.full_name || "Teacher",
          ]),
        ),
      );
    } catch (error) {
      console.warn(
        "Could not load teacher audit display names:",
        error.message,
      );
    }
  }

  const studentIds = collectAuditReferenceIds(rows, "student_id");
  if (studentIds.length) {
    try {
      const { data, error } = await client
        .from("students")
        .select("id, student_id, profiles(full_name)")
        .eq("school_id", schoolId)
        .in("id", studentIds);
      if (error) throw error;
      auditLogState.lookups.set(
        "student_id",
        new Map(
          (data || []).map((row) => [
            row.id,
            [
              row.profiles?.full_name,
              row.student_id ? `(${row.student_id})` : "",
            ]
              .filter(Boolean)
              .join(" ") || "Student",
          ]),
        ),
      );
    } catch (error) {
      console.warn(
        "Could not load student audit display names:",
        error.message,
      );
    }
  }
}

function collectAuditReferenceIds(rows, fieldName) {
  const values = new Set();
  const visit = (value) => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) return value.forEach(visit);
    for (const [key, nested] of Object.entries(value)) {
      if (key === fieldName && isUuid(nested)) values.add(String(nested));
      visit(nested);
    }
  };
  (rows || []).forEach((row) => {
    visit(row.old_data);
    visit(row.new_data);
  });
  return [...values];
}

function lookupLabel(table, row) {
  if (table === "academic_years") return row.year_label || "Academic year";
  if (table === "periods" && row.start_time && row.end_time) {
    return `${row.name} (${row.start_time}–${row.end_time})`;
  }
  return row.name || row.title || row.fee_name || "Record";
}

function syncQuickFilterChips() {
  const actionValue = document.getElementById("auditActionFilter")?.value || "";
  document.querySelectorAll("[data-action-chip]").forEach((btn) => {
    btn.classList.toggle(
      "is-active",
      (btn.dataset.actionChip || "") === actionValue,
    );
  });

  const fromVal = document.getElementById("auditDateFrom")?.value || "";
  const toVal = document.getElementById("auditDateTo")?.value || "";
  let matchedPreset = "";

  if (!fromVal && !toVal) {
    matchedPreset = "all";
  } else {
    for (const preset of ["today", "7d", "30d"]) {
      const range = getDatePresetRange(preset);
      if (range.from === fromVal && range.to === toVal) {
        matchedPreset = preset;
        break;
      }
    }
  }

  document.querySelectorAll("[data-date-preset]").forEach((btn) => {
    btn.classList.toggle(
      "is-active",
      (btn.dataset.datePreset || "") === matchedPreset,
    );
  });

  updateActiveFilterIndicators();
}

function updateActiveFilterIndicators() {
  const searchVal = document.getElementById("auditSearchInput")?.value.trim() || "";
  const userVal = document.getElementById("auditUserInput")?.value.trim() || "";
  const moduleVal = document.getElementById("auditModuleFilter")?.value || "";
  const actionVal = document.getElementById("auditActionFilter")?.value || "";
  const fromVal = document.getElementById("auditDateFrom")?.value || "";
  const toVal = document.getElementById("auditDateTo")?.value || "";

  let activeCount = 0;
  const labels = [];
  if (searchVal) {
    activeCount += 1;
    labels.push(`"${searchVal}"`);
  }
  if (userVal) {
    activeCount += 1;
    labels.push(`Actor: ${userVal}`);
  }
  if (moduleVal) {
    activeCount += 1;
    labels.push(auditModuleLabel(moduleVal));
  }
  if (actionVal) {
    activeCount += 1;
    labels.push(auditActionLabel(actionVal));
  }
  if (fromVal || toVal) {
    activeCount += 1;
    labels.push(`${fromVal || "..."} to ${toVal || "..."}`);
  }

  const badgeEl = document.getElementById("auditFilterBadge");
  if (badgeEl) {
    badgeEl.hidden = activeCount === 0;
    badgeEl.textContent = String(activeCount);
  }

  const pillEl = document.getElementById("auditActiveFilterPill");
  if (pillEl) {
    pillEl.textContent =
      labels.length > 0 ? labels.join(" · ") : "All recorded changes";
  }
}

function bindAuditLogFilters() {
  const searchInput = document.getElementById("auditSearchInput");
  const userInput = document.getElementById("auditUserInput");
  const moduleFilter = document.getElementById("auditModuleFilter");
  const actionFilter = document.getElementById("auditActionFilter");
  const dateFrom = document.getElementById("auditDateFrom");
  const dateTo = document.getElementById("auditDateTo");
  const pageSize = document.getElementById("auditPageSize");

  [searchInput, userInput].forEach((input) => {
    input?.addEventListener("input", () => {
      updateActiveFilterIndicators();
      window.clearTimeout(auditLogState.debounceTimer);
      auditLogState.debounceTimer = window.setTimeout(() => {
        auditLogState.page = 0;
        loadAuditLogs();
      }, 300);
    });
  });

  [moduleFilter, actionFilter, dateFrom, dateTo].forEach((filter) => {
    filter?.addEventListener("change", () => {
      syncQuickFilterChips();
      auditLogState.page = 0;
      loadAuditLogs();
    });
  });

  document.querySelectorAll("[data-action-chip]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (actionFilter) {
        actionFilter.value = btn.dataset.actionChip || "";
      }
      syncQuickFilterChips();
      auditLogState.page = 0;
      loadAuditLogs();
    });
  });

  document.querySelectorAll("[data-date-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const range = getDatePresetRange(btn.dataset.datePreset || "all");
      if (dateFrom) dateFrom.value = range.from;
      if (dateTo) dateTo.value = range.to;
      syncQuickFilterChips();
      auditLogState.page = 0;
      loadAuditLogs();
    });
  });

  pageSize?.addEventListener("change", () => {
    auditLogState.pageSize = Number(pageSize.value) || AUDIT_LOG_PAGE_SIZE;
    auditLogState.page = 0;
    loadAuditLogs();
  });

  document
    .getElementById("clearAuditFilters")
    ?.addEventListener("click", () => {
      if (searchInput) searchInput.value = "";
      if (userInput) userInput.value = "";
      if (moduleFilter) moduleFilter.value = "";
      if (actionFilter) actionFilter.value = "";
      if (dateFrom) dateFrom.value = "";
      if (dateTo) dateTo.value = "";
      syncQuickFilterChips();
      auditLogState.page = 0;
      loadAuditLogs();
    });

  document
    .getElementById("refreshAuditLogsBtn")
    ?.addEventListener("click", () => {
      loadAuditLogs();
    });

  document
    .getElementById("exportAuditCsvBtn")
    ?.addEventListener("click", exportVisibleAuditLogsCsv);

  document
    .getElementById("auditPreviousPage")
    ?.addEventListener("click", () => {
      if (auditLogState.page <= 0) return;
      auditLogState.page -= 1;
      loadAuditLogs();
    });

  document.getElementById("auditNextPage")?.addEventListener("click", () => {
    auditLogState.page += 1;
    loadAuditLogs();
  });

  document
    .getElementById("auditLogsTableBody")
    ?.addEventListener("click", (event) => {
      const inspectBtn = event.target.closest("[data-inspect-audit-id]");
      if (!inspectBtn) return;
      openAuditInspectorModal(inspectBtn.dataset.inspectAuditId);
    });

  const inspectorModal = document.getElementById("auditInspectorModal");
  inspectorModal?.addEventListener("click", (event) => {
    if (event.target === inspectorModal) closeAuditInspectorModal();
  });

  document
    .getElementById("closeAuditInspectorBtn")
    ?.addEventListener("click", closeAuditInspectorModal);

  document
    .getElementById("auditInspectorDismissBtn")
    ?.addEventListener("click", closeAuditInspectorModal);

  const changedOnlyBtn = document.getElementById("auditDiffChangedOnlyToggle");
  changedOnlyBtn?.addEventListener("click", () => {
    auditLogState.inspectorChangedOnly = !auditLogState.inspectorChangedOnly;
    changedOnlyBtn.setAttribute(
      "aria-pressed",
      auditLogState.inspectorChangedOnly ? "true" : "false",
    );
    renderAuditInspectorBody();
  });

  document.addEventListener("keydown", (event) => {
    if (
      event.key === "Escape" &&
      inspectorModal &&
      !inspectorModal.hidden
    ) {
      closeAuditInspectorModal();
    }
  });

  syncQuickFilterChips();
}

function setRefreshButtonBusy(isBusy) {
  const btn = document.getElementById("refreshAuditLogsBtn");
  if (!btn) return;
  btn.disabled = Boolean(isBusy);
  const icon = btn.querySelector("i");
  icon?.classList.toggle("fa-spin", Boolean(isBusy));
}

function updateAuditKpiCards(rows, totalCount) {
  const summary = summarizeAuditLogs(rows, totalCount);

  const totalChip = document.getElementById("auditCountChip");
  if (totalChip) {
    totalChip.hidden = false;
    totalChip.textContent = `${summary.totalCount.toLocaleString()} ${summary.totalCount === 1 ? "record" : "records"}`;
  }

  const totalEl = document.getElementById("auditKpiTotal");
  const totalSubEl = document.getElementById("auditKpiTotalSub");
  const createsEl = document.getElementById("auditKpiCreates");
  const createsSubEl = document.getElementById("auditKpiCreatesSub");
  const updatesEl = document.getElementById("auditKpiUpdates");
  const updatesSubEl = document.getElementById("auditKpiUpdatesSub");
  const deletesCard = document.getElementById("auditKpiDeletesCard");
  const deletesEl = document.getElementById("auditKpiDeletes");
  const deletesSubEl = document.getElementById("auditKpiDeletesSub");

  if (totalEl) totalEl.textContent = summary.totalCount.toLocaleString();
  if (totalSubEl) {
    const pageCount = Math.max(
      1,
      Math.ceil(summary.totalCount / auditLogState.pageSize),
    );
    totalSubEl.textContent = summary.pageRows
      ? `Showing ${summary.pageRows} on page ${auditLogState.page + 1} of ${pageCount}`
      : "No matching records";
  }

  if (createsEl) createsEl.textContent = String(summary.createsAndPayments);
  if (createsSubEl) {
    createsSubEl.textContent = `${summary.createsCount} creates · ${summary.paymentsCount} payments in page`;
  }

  if (updatesEl) updatesEl.textContent = String(summary.updatesAndMoves);
  if (updatesSubEl) {
    updatesSubEl.textContent = `${summary.updatesCount} updates · ${summary.movesCount} promotions/transfers`;
  }

  if (deletesCard) {
    deletesCard.classList.toggle("is-alert", summary.deletesCount > 0);
  }
  if (deletesEl) deletesEl.textContent = String(summary.deletesCount);
  if (deletesSubEl) {
    deletesSubEl.textContent = `${summary.actorsCount} unique ${summary.actorsCount === 1 ? "actor" : "actors"} · ${summary.modulesCount} ${summary.modulesCount === 1 ? "module" : "modules"}`;
  }

  const exportBtn = document.getElementById("exportAuditCsvBtn");
  if (exportBtn) {
    exportBtn.disabled = summary.pageRows === 0;
  }
}

async function hydrateAuditDisplayLookups(rows, requestId) {
  try {
    await loadAuditDisplayLookups(rows);
    if (requestId !== auditLogState.requestId) return;
    renderAuditLogRows(rows);
    if (auditLogState.activeInspectorId) {
      renderAuditInspectorBody();
    }
  } catch (error) {
    console.warn("Could not hydrate audit log lookups:", error?.message || error);
  }
}

async function loadAuditLogs() {
  if (!auditLogState.schoolId || !window.supabaseClient) return;

  const requestId = ++auditLogState.requestId;
  const fromValue = document.getElementById("auditDateFrom")?.value;
  const toValue = document.getElementById("auditDateTo")?.value;
  const searchValue = document.getElementById("auditSearchInput")?.value.trim();
  const userValue = document.getElementById("auditUserInput")?.value.trim();

  if (fromValue && toValue && fromValue > toValue) {
    renderAuditLogError("The start date must be on or before the end date.");
    updateAuditKpiCards([], 0);
    updateAuditPagination(0);
    return;
  }

  setRefreshButtonBusy(true);
  renderAuditLogLoading();

  try {
    let query = window.supabaseClient
      .from("audit_logs")
      .select(
        "id, school_id, actor_id, actor_display_name, actor_role, action, module, entity_table, entity_id, description, old_data, new_data, created_at",
        { count: "exact" },
      )
      .eq("school_id", auditLogState.schoolId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false });

    const moduleValue = document.getElementById("auditModuleFilter")?.value;
    const actionValue = document.getElementById("auditActionFilter")?.value;

    if (searchValue) query = query.ilike("description", `%${searchValue}%`);
    if (userValue) query = query.ilike("actor_display_name", `%${userValue}%`);
    // Older trigger-map drafts may have stored these labels in lowercase.
    if (moduleValue) query = query.ilike("module", moduleValue);
    if (actionValue) query = query.eq("action", actionValue);

    if (fromValue) {
      query = query.gte(
        "created_at",
        new Date(`${fromValue}T00:00:00`).toISOString(),
      );
    }

    if (toValue) {
      const endExclusive = new Date(`${toValue}T00:00:00`);
      endExclusive.setDate(endExclusive.getDate() + 1);
      query = query.lt("created_at", endExclusive.toISOString());
    }

    const start = auditLogState.page * auditLogState.pageSize;
    const end = start + auditLogState.pageSize - 1;
    const { data, error, count } = await query.range(start, end);

    if (requestId !== auditLogState.requestId) return;
    if (error) throw error;

    const totalCount = count || 0;
    const pageCount = Math.max(
      1,
      Math.ceil(totalCount / auditLogState.pageSize),
    );

    if (auditLogState.page >= pageCount) {
      auditLogState.page = pageCount - 1;
      return loadAuditLogs();
    }

    const rows = data || [];
    auditLogState.totalCount = totalCount;
    auditLogState.rows = rows;
    auditLogState.rowsById = new Map(rows.map((row) => [String(row.id), row]));

    renderAuditLogRows(rows);
    updateAuditKpiCards(rows, totalCount);
    updateAuditPagination(totalCount);

    void hydrateAuditDisplayLookups(rows, requestId);
  } catch (error) {
    if (requestId !== auditLogState.requestId) return;
    console.error("Could not load audit logs:", error);

    auditLogState.totalCount = 0;
    auditLogState.rows = [];
    auditLogState.rowsById.clear();

    const message =
      error?.code === "PGRST205" || error?.code === "42P01"
        ? "The audit log table is not available through the Data API. Apply the audit log SQL setup and confirm public.audit_logs is exposed to authenticated users."
        : error?.message || "Could not load audit logs. Please try again.";

    renderAuditLogError(message);
    updateAuditKpiCards([], 0);
    updateAuditPagination(0);
  } finally {
    if (requestId === auditLogState.requestId) {
      setRefreshButtonBusy(false);
    }
  }
}

function renderAuditLogLoading() {
  const tbody = document.getElementById("auditLogsTableBody");
  if (tbody) {
    tbody.innerHTML = `
      <tr>
        <td colspan="5" class="audit-table-message" role="status">
          <i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i>
          Loading audit logs...
        </td>
      </tr>
    `;
  }
}

function renderAuditLogRows(rows) {
  const tbody = document.getElementById("auditLogsTableBody");
  if (!tbody) return;

  const openDetailsIds = new Set(
    Array.from(tbody.querySelectorAll("details.audit-row-details[open]"))
      .map((el) => el.closest("tr")?.dataset.auditId)
      .filter(Boolean),
  );

  if (!rows.length) {
    tbody.innerHTML = `
      <tr>
        <td colspan="5" class="audit-table-message">No audit logs match these filters.</td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = rows
    .map((row) => {
      const rowId = String(row.id || "");
      const actorName = row.actor_display_name || "System process";
      const actorRole = row.actor_role || "";
      const initials = getActorInitials(actorName);
      const action = String(row.action || "").toUpperCase();
      const actionLabel = auditActionLabel(action);
      const relTime = formatRelativeAuditTime(row.created_at);
      const diff = computeAuditFieldDiff(row.old_data, row.new_data);
      const diffLabel =
        diff.diffCount > 0
          ? `${diff.diffCount} ${diff.diffCount === 1 ? "field change" : "field changes"}`
          : diff.rows.length > 0
            ? `${diff.rows.length} ${diff.rows.length === 1 ? "field" : "fields"}`
            : "";
      const details = renderAuditLogDetails(row, openDetailsIds.has(rowId));

      return `
        <tr data-audit-id="${escapeAuditHtml(rowId)}">
          <td class="audit-date-cell">
            <span class="audit-date-primary">${escapeAuditHtml(formatAuditDate(row.created_at))}</span>
            ${relTime ? `<small class="audit-date-rel">${escapeAuditHtml(relTime)}</small>` : ""}
          </td>
          <td>
            <div class="audit-actor-cell">
              <span class="audit-actor-avatar" aria-hidden="true">${escapeAuditHtml(initials)}</span>
              <div>
                <span class="audit-user-name">${escapeAuditHtml(actorName)}</span>
                ${actorRole ? `<small class="audit-user-role">${escapeAuditHtml(actorRole)}</small>` : ""}
              </div>
            </div>
          </td>
          <td><span class="audit-module-pill">${escapeAuditHtml(auditModuleLabel(row.module))}</span></td>
          <td><span class="audit-action-badge audit-action-${escapeAuditHtml(action.toLowerCase())}">${escapeAuditHtml(actionLabel)}</span></td>
          <td>
            <div class="audit-description">${escapeAuditHtml(row.description || "—")}</div>
            <div class="audit-row-actions">
              <button
                type="button"
                class="audit-inspect-btn"
                data-inspect-audit-id="${escapeAuditHtml(rowId)}"
              >
                <i class="fa-solid fa-code-compare" aria-hidden="true"></i>
                <span>Inspect Diff</span>
              </button>
              ${diffLabel ? `<span class="audit-row-diff-pill">${escapeAuditHtml(diffLabel)}</span>` : ""}
            </div>
            ${details}
          </td>
        </tr>
      `;
    })
    .join("");
}

function renderAuditLogDetails(row, isOpen = false) {
  const oldData = row.old_data || {};
  const newData = row.new_data || {};
  const oldFields = readableAuditFields(oldData);
  const newFields = readableAuditFields(newData);
  const entity = row.entity_table ? auditModuleLabel(row.module) : "";

  return `
    <details class="audit-row-details"${isOpen ? " open" : ""}>
      <summary>Quick snapshot</summary>
      ${entity ? `<p class="audit-entity">${escapeAuditHtml(entity)} record</p>` : ""}
      <div class="audit-change-grid">
        <section>
          <h3>Before</h3>
          ${renderReadableAuditFields(oldFields, "No previous details available.")}
        </section>
        <section>
          <h3>After</h3>
          ${renderReadableAuditFields(newFields, "No new details available.")}
        </section>
      </div>
    </details>
  `;
}

function openAuditInspectorModal(auditId) {
  const modal = document.getElementById("auditInspectorModal");
  if (!modal || !auditId) return;
  const row = auditLogState.rowsById.get(String(auditId));
  if (!row) return;

  auditLogState.activeInspectorId = String(auditId);
  auditLogState.inspectorChangedOnly = false;
  const changedOnlyBtn = document.getElementById("auditDiffChangedOnlyToggle");
  if (changedOnlyBtn) {
    changedOnlyBtn.setAttribute("aria-pressed", "false");
  }

  renderAuditInspectorBody();
  modal.hidden = false;
  modal.style.display = "flex";
  window.lockBodyScroll?.();
}

function closeAuditInspectorModal() {
  const modal = document.getElementById("auditInspectorModal");
  if (!modal) return;
  auditLogState.activeInspectorId = null;
  modal.style.display = "none";
  modal.hidden = true;
  window.unLockBodyScroll?.();
}

function renderAuditInspectorBody() {
  const row = auditLogState.rowsById.get(
    String(auditLogState.activeInspectorId || ""),
  );
  if (!row) return;

  const metaEl = document.getElementById("auditInspectorMeta");
  const summaryPill = document.getElementById("auditInspectorSummaryPill");
  const bodyEl = document.getElementById("auditInspectorBody");
  const subtitleEl = document.getElementById("auditInspectorSubtitle");

  const actorName = row.actor_display_name || "System process";
  const actorRole = row.actor_role || "staff";
  const action = String(row.action || "").toUpperCase();
  const actionLabel = auditActionLabel(action);
  const moduleLabel = auditModuleLabel(row.module);

  if (subtitleEl) {
    subtitleEl.textContent = `${formatAuditDate(row.created_at)} · ${moduleLabel}`;
  }

  if (metaEl) {
    metaEl.innerHTML = `
      <div class="audit-inspector-badges">
        <span class="audit-action-badge audit-action-${escapeAuditHtml(action.toLowerCase())}">${escapeAuditHtml(actionLabel)}</span>
        <span class="audit-module-pill">${escapeAuditHtml(moduleLabel)}</span>
        <span class="audit-shown-pill">${escapeAuditHtml(actorName)} (${escapeAuditHtml(actorRole)})</span>
      </div>
      <div class="audit-inspector-desc">${escapeAuditHtml(row.description || "No description recorded.")}</div>
    `;
  }

  const diff = computeAuditFieldDiff(row.old_data, row.new_data);
  if (summaryPill) {
    summaryPill.textContent = `${diff.diffCount} ${diff.diffCount === 1 ? "field difference" : "field differences"} · ${diff.rows.length} total`;
  }

  if (!bodyEl) return;

  const visibleRows = auditLogState.inspectorChangedOnly
    ? diff.rows.filter((item) => item.state !== "same")
    : diff.rows;

  if (!visibleRows.length) {
    bodyEl.innerHTML = `<p class="audit-empty-details">${
      auditLogState.inspectorChangedOnly
        ? "No modified fields between Before and After snapshots."
        : "No redacted snapshot fields recorded for this entry."
    }</p>`;
    return;
  }

  const stateLabels = {
    changed: "Changed",
    added: "Added",
    removed: "Removed",
    same: "Unchanged",
  };

  bodyEl.innerHTML = `
    <div class="audit-diff-table-wrap">
      <table class="audit-diff-table">
        <thead>
          <tr>
            <th>Field</th>
            <th>Status</th>
            <th>Before</th>
            <th>After</th>
          </tr>
        </thead>
        <tbody>
          ${visibleRows
            .map(
              (item) => `
            <tr class="audit-diff-row--${escapeAuditHtml(item.state)}">
              <td><strong>${escapeAuditHtml(item.label)}</strong></td>
              <td><span class="audit-diff-state audit-diff-state--${escapeAuditHtml(item.state)}">${escapeAuditHtml(stateLabels[item.state] || item.state)}</span></td>
              <td>${item.beforeValue !== null ? renderAuditFieldValue(item.key, item.beforeValue) : '<span class="audit-empty-details">—</span>'}</td>
              <td>${item.afterValue !== null ? renderAuditFieldValue(item.key, item.afterValue) : '<span class="audit-empty-details">—</span>'}</td>
            </tr>
          `,
            )
            .join("")}
        </tbody>
      </table>
    </div>
  `;
}

function exportVisibleAuditLogsCsv() {
  if (!auditLogState.rows.length) {
    window.showToast?.("No visible audit logs to export.", "info");
    return;
  }

  const csvContent = `\uFEFF${buildAuditCsvContent(auditLogState.rows)}`;
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const dateStamp = getDatePresetRange("today").from;
  link.href = url;
  link.download = `audit-logs-page-${auditLogState.page + 1}-${dateStamp}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  window.showToast?.(
    `Exported ${auditLogState.rows.length} audit log row(s) to CSV.`,
    "success",
  );
}

function readableAuditFields(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return [];
  return Object.entries(data)
    .filter(([key]) => !AUDIT_HIDDEN_FIELDS.has(key.toLowerCase()))
    .map(([key, value]) => ({
      key,
      label: AUDIT_FIELD_LABELS[key] || humanizeAuditField(key),
      value: formatAuditFieldValue(key, value),
    }))
    .filter((field) => field.value !== null);
}

function renderReadableAuditFields(fields, emptyMessage) {
  if (!fields.length) {
    return `<p class="audit-empty-details">${escapeAuditHtml(emptyMessage)}</p>`;
  }
  return `<dl class="audit-readable-fields">${fields
    .map(
      ({ key, label, value }) => `
    <div><dt>${escapeAuditHtml(label)}</dt><dd>${renderAuditFieldValue(key, value)}</dd></div>
  `,
    )
    .join("")}</dl>`;
}

function renderAuditFieldValue(key, value) {
  if (
    ["logo_url", "photo_url", "avatar_url"].includes(key) &&
    value &&
    value !== "Empty"
  ) {
    const url = getSafeAuditLogoUrl(value);
    if (url) {
      const safeUrl = escapeAuditHtml(url);
      const alt = key === "logo_url" ? "School logo" : "Profile photo";
      return `<span class="audit-image-preview-wrap"><img class="audit-image-preview" src="${safeUrl}" alt="${alt}" loading="lazy" data-hide-show-next="true"><span class="audit-image-fallback" hidden>Image preview unavailable</span></span>`;
    }
    const label = key === "logo_url" ? "logo" : "profile photo";
    return `<span>${escapeAuditHtml(value === "Empty" ? `No ${label}` : `${label} URL recorded`)}</span>`;
  }
  return escapeAuditHtml(value);
}

function getSafeAuditLogoUrl(value) {
  try {
    const url = new URL(value);
    const supabaseUrl = window.supabaseClient?.supabaseUrl;
    const trustedOrigin = supabaseUrl ? new URL(supabaseUrl).origin : "";
    if (
      url.protocol !== "https:" ||
      !trustedOrigin ||
      url.origin !== trustedOrigin ||
      !url.pathname.startsWith("/storage/v1/object/public/avatars/")
    ) {
      return null;
    }
    return url.href;
  } catch {
    return null;
  }
}

function humanizeAuditField(key) {
  return String(key)
    .replace(/_id$/i, "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function formatAuditFieldValue(key, value) {
  if (value === null || value === undefined || value === "") return "Empty";
  if (Array.isArray(value)) {
    return (
      value
        .map((item) => formatAuditFieldValue(key, item))
        .filter(Boolean)
        .join(", ") || "None"
    );
  }
  if (typeof value === "object") {
    const summary = Object.entries(value)
      .filter(
        ([nestedKey]) => !AUDIT_HIDDEN_FIELDS.has(nestedKey.toLowerCase()),
      )
      .map(
        ([nestedKey, nestedValue]) =>
          `${humanizeAuditField(nestedKey)}: ${formatAuditFieldValue(nestedKey, nestedValue)}`,
      )
      .filter(Boolean);
    return summary.join(" · ") || "Details recorded";
  }

  const raw = String(value);
  const foreignKey = key.endsWith("_id") ? key : null;
  if (foreignKey) {
    const lookupKey = ["parent_id", "borrower_id"].includes(foreignKey)
      ? "profile_id"
      : foreignKey;
    const found = auditLogState.lookups.get(lookupKey)?.get(raw);
    if (found) return found;
    if (isUuid(raw)) return "Linked record";
  }
  if (isUuid(raw)) return null;
  if (
    /^(created_at|updated_at|date|due_date|payment_date|borrowed_at|returned_at)$/i.test(
      key,
    )
  ) {
    const date = new Date(raw);
    if (!Number.isNaN(date.getTime())) {
      return date.toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: raw.includes(":") ? "short" : undefined,
      });
    }
  }
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (/status$/i.test(key)) {
    return raw
      .replace(/[_-]/g, " ")
      .replace(/\b\w/g, (letter) => letter.toUpperCase());
  }
  return raw;
}

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    String(value),
  );
}

function renderAuditLogError(message) {
  const tbody = document.getElementById("auditLogsTableBody");
  if (!tbody) return;
  tbody.innerHTML = `<tr><td colspan="5" class="audit-table-message audit-table-error">${escapeAuditHtml(message)}</td></tr>`;
}

function updateAuditPagination(totalCount) {
  const summary = document.getElementById("auditPageSummary");
  const previousButton = document.getElementById("auditPreviousPage");
  const nextButton = document.getElementById("auditNextPage");
  const firstRow = totalCount
    ? auditLogState.page * auditLogState.pageSize + 1
    : 0;
  const lastRow = Math.min(
    (auditLogState.page + 1) * auditLogState.pageSize,
    totalCount,
  );
  const pageCount = Math.max(1, Math.ceil(totalCount / auditLogState.pageSize));

  if (summary) {
    summary.textContent = totalCount
      ? `${firstRow}–${lastRow} of ${totalCount.toLocaleString()} records · Page ${auditLogState.page + 1} of ${pageCount}`
      : "0 records";
  }
  if (previousButton) previousButton.disabled = auditLogState.page <= 0;
  if (nextButton) nextButton.disabled = auditLogState.page + 1 >= pageCount;
}

function auditActionLabel(action) {
  return (
    {
      INSERT: "Create",
      UPDATE: "Update",
      DELETE: "Delete",
      PROMOTE: "Promote",
      TRANSFER: "Transfer",
      PAYMENT: "Payment",
      LOGIN: "Login",
      LOGOUT: "Logout",
    }[action] ||
    action ||
    "—"
  );
}

function auditModuleLabel(module) {
  const canonicalLabels = {
    accounts: "Accounts",
    "school settings": "Schools",
    academics: "Academics",
    announcements: "Announcements",
    assessments: "Assessments",
    students: "Students",
    enrollment: "Enrollment",
    grades: "Grades",
    attendance: "Attendance",
    finance: "Finance",
    library: "Library",
    notifications: "Notifications",
    parents: "Parents",
    staff: "Staff",
    transfers: "Transfers",
    timetable: "Timetable",
    billing: "Billing",
    reports: "Reports",
  };
  const value = String(module || "").trim();
  return canonicalLabels[value.toLowerCase()] || value || "—";
}

function formatAuditDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function escapeAuditHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
