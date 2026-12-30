const addRecordPayment = document.getElementById("addRecordPayment");
const addRecordPaymentModal = document.getElementById("addRecordPaymentModal");
const closeAddRecordPaymentModal = document.getElementById(
  "closeAddRecordPaymentModal",
);

const cancelAddRecordPaymentModal = document.getElementById(
  "cancelAddRecordPaymentModal",
);

let financeFeeRows = [];
let activePaymentCurrencyCode = null;
const FINANCE_PAGE_SIZE = 30;
let financeOffset = 0;
let financeHasMore = false;
let financeIsLoading = false;
let financeReloadRequested = false;
let financeCacheKey = null;
let financeUserId = null;
let financeSchoolId = null;
let financeRealtimeChannel = null;
let financeRealtimeTimer = null;
let feeReminderOfflineParentsById = new Map();

function financeErrorMessage(error, action = "load") {
  const code = String(error?.code || "").toUpperCase();
  const status = Number(error?.status || error?.statusCode || 0);
  const raw = String(error?.message || error?.details || "").toLowerCase();

  if (code === "PGRST116")
    return "This fee record could not be found. Refresh the page and try again.";
  if (code === "23505")
    return "This payment may already have been recorded. Refresh the payment history before trying again.";
  if (code === "23514" || code === "22P02")
    return "Check the payment amounts and fee allocations, then try again.";
  if (
    /school.{0,30}(inactive|not active)|inactive.{0,30}school|school is not active/.test(
      raw,
    )
  ) {
    return "This school is inactive, so payments cannot be changed right now.";
  }
  if (
    code === "42501" ||
    status === 401 ||
    status === 403 ||
    /permission denied|row-level security|rls|not authorized|unauthorized/.test(
      raw,
    )
  ) {
    return "You don’t have permission to do this. If you think you should, contact your school administrator.";
  }
  if (/jwt|token.{0,20}(expired|invalid)|session.{0,20}expired/.test(raw)) {
    return "Your session has expired. Sign in again, then retry.";
  }
  if (
    /insufficient|exceed.{0,20}(balance|remaining)|greater than.{0,20}(balance|remaining)/.test(
      raw,
    )
  ) {
    return "The payment amount is greater than the remaining balance. Check the amounts and try again.";
  }
  if (
    /network|fetch failed|failed to fetch|timeout|timed out|connection/.test(
      raw,
    )
  ) {
    return "The server could not be reached. Check your connection and try again.";
  }

  if (action === "save")
    return "The payment could not be saved. Check the amounts and try again.";
  if (action === "details")
    return "Payment details could not be loaded. Please try again.";
  if (action === "allocations")
    return "Fee items could not be loaded. Please try again.";
  return "Payment records could not be loaded. Please try again.";
}

function showFinanceLoadError(tbody, colspan, error, action, retry) {
  const row = document.createElement("tr");
  const cell = document.createElement("td");
  cell.colSpan = colspan;
  cell.className = "payments-empty-state is-error";
  const message = document.createElement("p");
  message.textContent = financeErrorMessage(error, action);
  cell.appendChild(message);
  if (retry) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "finance-error-retry";
    button.textContent = "Try again";
    button.addEventListener("click", retry, { once: true });
    cell.appendChild(button);
  }
  row.appendChild(cell);
  tbody.replaceChildren(row);
}

function setFinanceModalVisibility(modal, isVisible) {
  if (!modal) return;

  modal.style.display = isVisible ? "flex" : "none";

  const hasOpenFinanceModal = [
    "addRecordPaymentModal",
    "viewPaymentModal",
    "feeReminderModal",
  ].some((modalId) => {
    const financeModal = document.getElementById(modalId);
    return financeModal?.style.display === "flex";
  });

  if (hasOpenFinanceModal) {
    lockBodyScroll();
  } else {
    unLockBodyScroll();
  }
}

const recordPaymentBtn = document.getElementById("addRecordPayment");
const recordModal = document.getElementById("addRecordPaymentModal");

if (recordPaymentBtn) {
  recordPaymentBtn.addEventListener("click", () => {
    const activeFeeId = recordPaymentBtn.getAttribute("data-fee-id");
    if (!activeFeeId) {
      showToast("Please select a student fee record first.", "info");
      return;
    }

    setFinanceModalVisibility(recordModal, true);

    loadFeeItemAllocations(activeFeeId);
  });
}

cancelAddRecordPaymentModal.addEventListener("click", () => {
  setFinanceModalVisibility(addRecordPaymentModal, false);
});

closeAddRecordPaymentModal.addEventListener("click", () => {
  setFinanceModalVisibility(addRecordPaymentModal, false);
});

window.addEventListener("click", (e) => {
  if (e.target === addRecordPaymentModal) {
    setFinanceModalVisibility(addRecordPaymentModal, false);
  }
});

const viewPaymentModal = document.getElementById("viewPaymentModal");
const viewButtons = document.querySelectorAll(".view");
const closeViewPaymentModal = document.getElementById("closeViewPaymentModal");
const closeViewBtn = document.getElementById("closeViewBtn");

viewButtons.forEach((button) => {
  button.addEventListener("click", () => {
    setFinanceModalVisibility(viewPaymentModal, true);
  });
});

closeViewPaymentModal.addEventListener("click", () => {
  setFinanceModalVisibility(viewPaymentModal, false);
});

closeViewBtn.addEventListener("click", () => {
  setFinanceModalVisibility(viewPaymentModal, false);
});

window.addEventListener("click", (e) => {
  if (e.target === viewPaymentModal) {
    setFinanceModalVisibility(viewPaymentModal, false);
  }
});

window.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  const openModal = [
    addRecordPaymentModal,
    viewPaymentModal,
  ].find((modal) => modal?.style.display === "flex");
  if (openModal) {
    setFinanceModalVisibility(openModal, false);
  }
});

async function loadStudentFees(options = {}) {
  const tbody = document.getElementById("student-fees-tbody");
  if (!tbody) return;
  const append = options.append === true;
  const silent = options.silent === true;
  const nextButton = document.getElementById("nextFinancePage");

  if (financeIsLoading) {
    if (!append) financeReloadRequested = options;
    return;
  }
  if (append && !financeHasMore) return;
  financeIsLoading = true;

  if (!append) {
    financeOffset = 0;
    if (!silent) {
      financeHasMore = false;
      financeFeeRows = [];
    }
    if (nextButton) {
      nextButton.hidden = true;
      nextButton.disabled = false;
      nextButton.textContent = "Next";
    }
    if (!silent) tbody.innerHTML =
      '<tr><td colspan="7" style="text-align: center; color: grey;"><i class="fas fa-spinner fa-spin" style="color: grey"></i>  Loading fees...</td></tr>';
  } else if (nextButton) {
    nextButton.disabled = true;
    nextButton.textContent = "Loading...";
  }

  try {
    const authContext = await window.getAuthContext();
    const schoolId = authContext?.profile?.school_id;
    financeUserId = authContext?.user?.id || financeUserId;
    financeSchoolId = schoolId || financeSchoolId;
    if (!schoolId) throw new Error("Your account is not linked to a school.");

    const selectedYearId =
      document.getElementById("financeYearFilter")?.value || "";
    const selectedTermId =
      document.getElementById("financeTermFilter")?.value || "";
    const selectedClassId =
      document.getElementById("financeClassFilter")?.value || "";
    const selectedStatus =
      document.getElementById("financeStatusFilter")?.value || "";
    financeCacheKey = getFinanceCacheKey(financeUserId, schoolId, {
      selectedYearId,
      selectedTermId,
      selectedClassId,
      selectedStatus,
    });

    let feeQuery = supabaseClient
      .from("student_fees")
      .select(
        `
        id,
        currency_code,
        total_fees,
        total_paid,
        balance,
        status,
        student_id,
        class_id,
        academic_year_id,
        term_id,
        classes:class_id (id, name),
        academic_years:academic_year_id (year_label),
        terms:term_id (name)
      `,
      )
      .eq("school_id", schoolId);

    if (selectedYearId && selectedYearId !== "all") {
      feeQuery = feeQuery.eq("academic_year_id", selectedYearId);
    }
    if (selectedTermId && selectedTermId !== "all") {
      feeQuery = feeQuery.eq("term_id", selectedTermId);
    }
    if (selectedClassId && selectedClassId !== "all") {
      feeQuery = feeQuery.eq("class_id", selectedClassId);
    }
    if (selectedStatus && selectedStatus !== "all") {
      feeQuery = feeQuery.ilike("status", selectedStatus);
    }

    const { data: page, error: feeError } = await feeQuery
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(financeOffset, financeOffset + FINANCE_PAGE_SIZE);

    if (feeError) throw feeError;

    const fees = page || [];
    const visibleFees = fees.slice(0, FINANCE_PAGE_SIZE);
    financeHasMore = fees.length > FINANCE_PAGE_SIZE;
    if (!append && visibleFees.length === 0) {
      financeFeeRows = [];
      financeOffset = 0;
      financeHasMore = false;
      window.PageDataCache?.set(financeCacheKey, { rows: [], hasMore: false });
      updateFinanceScopeChip();
      syncFinanceClearFiltersButton();
      updateFinanceSummaryKpis([]);
      tbody.innerHTML =
        '<tr><td colspan="7" class="payments-empty-state">No fee records match the selected filters.</td></tr>';
      return;
    }

    const studentIds = [
      ...new Set(visibleFees.map((fee) => fee.student_id).filter(Boolean)),
    ];
    const { data: studentRecords, error: studentError } = studentIds.length
      ? await supabaseClient
          .from("students")
          .select("id, student_id, profiles(full_name, photo_url)")
          .in("id", studentIds)
      : { data: [], error: null };
    if (studentError) throw studentError;

    const { data: enrollmentSnapshots, error: enrollmentSnapshotError } =
      studentIds.length && schoolId
        ? await supabaseClient
            .from("student_enrollments")
            .select(
              "student_id, student_name_snapshot, student_code_snapshot, student_photo_snapshot",
            )
            .eq("school_id", schoolId)
            .in("student_id", studentIds)
            .not("student_name_snapshot", "is", null)
        : { data: [], error: null };
    if (enrollmentSnapshotError) throw enrollmentSnapshotError;

    const studentMap = Object.fromEntries(
      (studentRecords || []).map((student) => [student.id, student]),
    );
    const enrollmentIdentityMap = Object.fromEntries(
      (enrollmentSnapshots || []).map((enrollment) => [
        enrollment.student_id,
        enrollment,
      ]),
    );

    const currentFeeRows = mapCurrentFinanceFeeRecords(
      visibleFees,
      studentMap,
      enrollmentIdentityMap,
    );
    financeFeeRows = append
      ? financeFeeRows.concat(currentFeeRows)
      : currentFeeRows;
    financeOffset += visibleFees.length;

    renderFinanceFeeRows();
    if (!append) {
      window.PageDataCache?.set(financeCacheKey, {
        rows: currentFeeRows,
        hasMore: financeHasMore,
      });
    }
  } catch (err) {
    console.error("Error loading student fees:", err);
    if (silent) financeOffset = financeFeeRows.length;
    if (!append && !silent) {
      showFinanceLoadError(tbody, 7, err, "load", () => loadStudentFees());
    } else if (typeof showToast === "function") {
      showToast(financeErrorMessage(err, "load"), "error");
    }
  } finally {
    financeIsLoading = false;
    if (nextButton) {
      nextButton.hidden = !financeHasMore;
      nextButton.disabled = false;
      nextButton.textContent = "Next";
    }
    if (financeReloadRequested) {
      const reloadOptions = financeReloadRequested;
      financeReloadRequested = false;
      queueMicrotask(() => { void loadStudentFees(reloadOptions); });
    }
  }
}

function getFinanceCacheKey(userId, schoolId, filters = {}) {
  if (!userId || !schoolId) return null;
  return [
    "finance-fees",
    userId,
    schoolId,
    filters.selectedYearId || "all-years",
    filters.selectedTermId || "all-terms",
    filters.selectedClassId || "all-classes",
    filters.selectedStatus || "all-statuses",
  ].join(":");
}

function restoreFinanceFeeCache(cacheKey) {
  const cached = window.PageDataCache?.get(cacheKey);
  if (!Array.isArray(cached?.rows)) return false;
  financeFeeRows = cached.rows;
  financeOffset = cached.rows.length;
  financeHasMore = cached.hasMore === true;
  renderFinanceFeeRows();
  const nextButton = document.getElementById("nextFinancePage");
  if (nextButton) nextButton.hidden = !financeHasMore;
  return true;
}

function subscribeToFinanceChanges(schoolId) {
  const client = window.supabaseClient || supabaseClient;
  if (!client || !schoolId || typeof client.channel !== "function" || financeRealtimeChannel) return;
  const refresh = () => {
    clearTimeout(financeRealtimeTimer);
    financeRealtimeTimer = setTimeout(async () => {
      window.PageDataCache?.remove(financeCacheKey);
      await window.invalidateSupabaseReadCache?.();
      await loadStudentFees({ silent: true, skipCache: true });
    }, 150);
  };
  financeRealtimeChannel = client.channel(`finance-records:${schoolId}`)
    .on("postgres_changes", {
      event: "*", schema: "public", table: "student_fees", filter: `school_id=eq.${schoolId}`,
    }, refresh)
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
    clearTimeout(financeRealtimeTimer);
    if (!financeRealtimeChannel) return;
    void client.removeChannel(financeRealtimeChannel);
    financeRealtimeChannel = null;
  };
  window.addEventListener("pagehide", cleanup, { once: true });
  window.addEventListener("thub:page-dispose", cleanup, { once: true });
}

function mapCurrentFinanceFeeRecords(fees, studentMap, enrollmentIdentityMap) {
  return (fees || []).map((fee) => ({
    fee,
    studentName:
      studentMap[fee.student_id]?.profiles?.full_name ||
      enrollmentIdentityMap[fee.student_id]?.student_name_snapshot ||
      "Unknown Student",
    studentCode:
      studentMap[fee.student_id]?.student_id ||
      enrollmentIdentityMap[fee.student_id]?.student_code_snapshot ||
      "",
    studentPhoto:
      studentMap[fee.student_id]?.profiles?.photo_url ||
      enrollmentIdentityMap[fee.student_id]?.student_photo_snapshot ||
      "",
    className: fee.classes?.name || "Unassigned",
    classId: fee.class_id || fee.classes?.id || "",
    yearLabel: fee.academic_years?.year_label || "Unassigned",
    yearId: fee.academic_year_id || "",
    termName: fee.terms?.name || "Unassigned",
    termId: fee.term_id || "",
  }));
}

function populateFinanceFilterOptions(
  selectId,
  rows,
  valueKey,
  labelKey,
  placeholder,
) {
  const select = document.getElementById(selectId);
  if (!select) return;
  const selectedValue = select.value || "all";
  const values = new Map();
  rows.forEach((row) => {
    if (row[valueKey])
      values.set(String(row[valueKey]), String(row[labelKey] || "Unassigned"));
  });
  select.replaceChildren(new Option(placeholder, "all"));
  [...values.entries()]
    .sort((a, b) =>
      a[1].localeCompare(b[1], undefined, {
        numeric: true,
        sensitivity: "base",
      }),
    )
    .forEach(([value, label]) => select.add(new Option(label, value)));
  if ([...values.keys()].includes(selectedValue)) select.value = selectedValue;
}

function matchesFinanceFeeFilters(row, filters) {
  const query = String(filters.search || "")
    .trim()
    .toLocaleLowerCase();
  const searchableText =
    `${row.studentName || ""} ${row.studentCode || ""}`.toLocaleLowerCase();
  return (
    (!query || searchableText.includes(query)) &&
    (filters.term === "all" || String(row.termId) === String(filters.term)) &&
    (filters.classId === "all" ||
      String(row.classId) === String(filters.classId)) &&
    (filters.year === "all" || String(row.yearId) === String(filters.year)) &&
    (filters.status === "all" ||
      String(row.fee?.status || "Unpaid").toLowerCase() ===
        String(filters.status).toLowerCase())
  );
}

function summarizeFinanceFeeRows(rows = []) {
  let total = 0;
  let paidCount = 0;
  let partialCount = 0;
  let unpaidCount = 0;
  let totalBilled = 0;
  let totalCollected = 0;
  let totalBalance = 0;
  const currencies = new Set();

  for (const row of rows) {
    total += 1;
    const fee = row?.fee || {};
    const status = String(fee.status || "Unpaid")
      .trim()
      .toLowerCase();
    if (status === "paid") {
      paidCount += 1;
    } else if (status === "partial") {
      partialCount += 1;
    } else {
      unpaidCount += 1;
    }

    totalBilled += Number(fee.total_fees) || 0;
    totalCollected += Number(fee.total_paid) || 0;
    totalBalance += Number(fee.balance) || 0;
    const code = String(fee.currency_code || "")
      .trim()
      .toUpperCase();
    if (code) currencies.add(code);
  }

  return {
    total,
    paidCount,
    partialCount,
    unpaidCount,
    totalBilled,
    totalCollected,
    totalBalance,
    currencyCode: currencies.size === 1 ? [...currencies][0] : null,
    hasMixedCurrencies: currencies.size > 1,
  };
}

function formatFinanceSummaryMoney(amount, currencyCode) {
  if (typeof window?.formatSchoolMoney === "function") {
    return window.formatSchoolMoney(amount, currencyCode);
  }
  const num = Number(amount || 0).toFixed(2);
  return currencyCode ? `${currencyCode} ${num}` : num;
}

function updateFinanceScopeChip() {
  const chip = document.getElementById("financeScopeChip");
  if (!chip) return;
  const yearLabel =
    document
      .getElementById("financeYearFilter")
      ?.selectedOptions?.[0]?.textContent?.trim() || "";
  const termLabel =
    document
      .getElementById("financeTermFilter")
      ?.selectedOptions?.[0]?.textContent?.trim() || "";
  const parts = [];
  if (yearLabel && yearLabel !== "No academic years") parts.push(yearLabel);
  if (termLabel && termLabel !== "No semesters") parts.push(termLabel);
  chip.textContent = parts.join(" · ");
  chip.hidden = parts.length === 0;
}

function syncFinanceClearFiltersButton() {
  const clearBtn = document.getElementById("clearFinanceFiltersBtn");
  if (!clearBtn) return;
  const searchVal = (
    document.getElementById("financeStudentSearch")?.value || ""
  ).trim();
  const statusVal =
    document.getElementById("financeStatusFilter")?.value || "all";
  const hasNonDefaultSelect = [
    "financeYearFilter",
    "financeTermFilter",
    "financeClassFilter",
  ].some((id) => {
    const el = document.getElementById(id);
    return el && el.selectedIndex > 0;
  });
  clearBtn.hidden = !(searchVal || statusVal !== "all" || hasNonDefaultSelect);
}

function updateFinanceSummaryKpis(matches = []) {
  const summary = summarizeFinanceFeeRows(matches);
  const billedEl = document.getElementById("finKpiBilled");
  const paidEl = document.getElementById("finKpiPaid");
  const paidSubEl = document.getElementById("finKpiPaidSub");
  const balanceEl = document.getElementById("finKpiBalance");
  const recordsEl = document.getElementById("finKpiRecords");
  const breakdownEl = document.getElementById("finKpiStatusBreakdown");
  const footerSummaryEl = document.getElementById("financeTableSummary");

  if (summary.hasMixedCurrencies) {
    if (billedEl) billedEl.textContent = "Mixed";
    if (paidEl) paidEl.textContent = `${summary.paidCount} paid`;
    if (paidSubEl) paidSubEl.textContent = "Multiple currencies in view";
    if (balanceEl) {
      balanceEl.textContent = `${summary.partialCount + summary.unpaidCount} due`;
    }
  } else {
    if (billedEl) {
      billedEl.textContent = formatFinanceSummaryMoney(
        summary.totalBilled,
        summary.currencyCode,
      );
    }
    if (paidEl) {
      paidEl.textContent = formatFinanceSummaryMoney(
        summary.totalCollected,
        summary.currencyCode,
      );
    }
    if (paidSubEl) {
      if (summary.totalBilled > 0) {
        const pct = Math.round(
          (summary.totalCollected / summary.totalBilled) * 100,
        );
        paidSubEl.textContent = `${pct}% of billed in view`;
      } else {
        paidSubEl.textContent = "Payments received";
      }
    }
    if (balanceEl) {
      balanceEl.textContent = formatFinanceSummaryMoney(
        summary.totalBalance,
        summary.currencyCode,
      );
    }
  }

  if (recordsEl) recordsEl.textContent = String(summary.total);
  if (breakdownEl) {
    breakdownEl.textContent = `${summary.paidCount} Paid · ${summary.partialCount} Partial · ${summary.unpaidCount} Unpaid`;
  }
  if (footerSummaryEl) {
    const noun = summary.total === 1 ? "record" : "records";
    footerSummaryEl.textContent =
      financeFeeRows.length > summary.total
        ? `Showing ${summary.total} matching ${noun} (${financeFeeRows.length} loaded)`
        : financeHasMore
          ? `Showing ${summary.total} payment ${noun} (more available)`
          : `Showing ${summary.total} payment ${noun}`;
  }
}

function renderFinanceFeeRows() {
  const tbody = document.getElementById("student-fees-tbody");
  if (!tbody) return;
  const filters = {
    search: document.getElementById("financeStudentSearch")?.value || "",
    term: document.getElementById("financeTermFilter")?.value || "all",
    classId: document.getElementById("financeClassFilter")?.value || "all",
    year: document.getElementById("financeYearFilter")?.value || "all",
    status: document.getElementById("financeStatusFilter")?.value || "all",
  };
  const matches = financeFeeRows.filter((row) =>
    matchesFinanceFeeFilters(row, filters),
  );
  updateFinanceScopeChip();
  syncFinanceClearFiltersButton();
  updateFinanceSummaryKpis(matches);
  if (!matches.length) {
    const hasRecords = financeFeeRows.length > 0;
    tbody.innerHTML = `<tr><td colspan="7" class="payments-empty-state">${hasRecords ? "No payment records match these filters." : "No fee records found."}</td></tr>`;
    return;
  }

  tbody.replaceChildren(
    ...matches.map(
      ({ fee, studentName, studentCode, studentPhoto, className }) => {
        const row = document.createElement("tr");
        const studentCell = document.createElement("td");
        const studentIdentity = document.createElement("div");
        studentIdentity.className = "finance-student-identity";
        const photo = document.createElement("img");
        photo.className = "finance-student-avatar";
        photo.alt = "";
        photo.loading = "lazy";
        photo.src = studentPhoto || window.DEFAULT_PROFILE_AVATAR || "";
        photo.addEventListener(
          "error",
          () => {
            if (
              window.DEFAULT_PROFILE_AVATAR &&
              photo.src !== window.DEFAULT_PROFILE_AVATAR
            ) {
              photo.src = window.DEFAULT_PROFILE_AVATAR;
            }
          },
          { once: true },
        );
        studentIdentity.appendChild(photo);
        const studentDetails = document.createElement("span");
        studentDetails.className = "finance-student-details";
        studentDetails.appendChild(document.createTextNode(studentName));
        if (studentCode) {
          const studentId = document.createElement("span");
          studentId.className = "finance-student-id";
          studentId.textContent = ` · ${studentCode}`;
          studentDetails.appendChild(studentId);
        }
        studentIdentity.appendChild(studentDetails);
        studentCell.appendChild(studentIdentity);
        row.appendChild(studentCell);
        const cells = [
          className,
          window.formatSchoolMoney(fee.total_fees, fee.currency_code),
          window.formatSchoolMoney(fee.total_paid, fee.currency_code),
          window.formatSchoolMoney(fee.balance, fee.currency_code),
        ];
        cells.forEach((value, idx) => {
          const cell = document.createElement("td");
          if (idx === 0) {
            const pill = document.createElement("span");
            pill.className = "finance-class-pill";
            pill.textContent = value;
            cell.appendChild(pill);
          } else {
            cell.textContent = value;
            if (idx === 2) cell.className = "finance-money--paid";
            if (idx === 3 && Number(fee.balance) > 0) {
              cell.className = "finance-money--balance";
            }
          }
          row.appendChild(cell);
        });
        const statusCell = document.createElement("td");
        const status = document.createElement("span");
        const normalizedStatus = String(fee.status || "Unpaid").toLowerCase();
        status.className =
          normalizedStatus === "paid"
            ? "payments-status-active"
            : normalizedStatus === "partial"
              ? "payments-status-partial"
              : "payments-status-inactive";
        status.textContent = fee.status || "Unpaid";
        statusCell.appendChild(status);
        row.appendChild(statusCell);
        const actionCell = document.createElement("td");
        const viewButton = document.createElement("button");
        viewButton.type = "button";
        viewButton.className = "payments-actions-btn view";
        viewButton.setAttribute(
          "aria-label",
          `View payment details for ${studentName}`,
        );
        viewButton.innerHTML =
          '<i class="fa-solid fa-eye" aria-hidden="true"></i>';
        viewButton.addEventListener("click", () => viewFeeDetails(fee.id));
        actionCell.appendChild(viewButton);
        if (Number(fee.balance) > 0 && fee.student_id) {
          const reminderButton = document.createElement("button");
          reminderButton.type = "button";
          reminderButton.className = "payments-actions-btn fee-reminder-action";
          reminderButton.setAttribute(
            "aria-label",
            `Send private fee reminder for ${studentName}`,
          );
          reminderButton.title = "Send private fee reminder";
          reminderButton.innerHTML =
            '<i class="fa-solid fa-bell" aria-hidden="true"></i>';
          reminderButton.addEventListener("click", () => {
            void openFeeReminderModal({
              fee,
              studentName,
              studentCode,
            });
          });
          actionCell.appendChild(reminderButton);
        }
        row.appendChild(actionCell);
        return row;
      },
    ),
  );
}

function showFinanceFunctionError(error, data, fallback) {
  if (data?.message) return data.message;
  let message = error?.message || fallback;
  return Promise.resolve(error?.context?.json?.())
    .then((body) => body?.message || message)
    .catch(() => message);
}

async function openFeeReminderModal(row) {
  const modal = document.getElementById("feeReminderModal");
  const select = document.getElementById("feeReminderParentSelect");
  const studentLabel = document.getElementById("feeReminderStudent");
  const balanceLabel = document.getElementById("feeReminderBalance");
  const sendButton = document.getElementById("sendFeeReminderBtn");
  if (!modal || !select || !sendButton) return;

  modal.dataset.feeId = row.fee.id;
  modal.dataset.studentId = row.fee.student_id;
  modal.dataset.studentName = row.studentName;
  modal.dataset.studentCode = row.studentCode || "";
  modal.dataset.balance = String(row.fee.balance);
  modal.dataset.currencyCode = row.fee.currency_code || "";
  studentLabel.textContent = row.studentCode
    ? `${row.studentName} · ${row.studentCode}`
    : row.studentName;
  balanceLabel.textContent = window.formatSchoolMoney(
    row.fee.balance,
    row.fee.currency_code,
  );
  select.replaceChildren(new Option("Loading parent contacts…", ""));
  select.disabled = true;
  sendButton.disabled = true;
  const offlineMessageGroup = document.getElementById("offlineFeeReminderMessageGroup");
  if (offlineMessageGroup) offlineMessageGroup.hidden = true;
  setFinanceModalVisibility(modal, true);

  try {
    const { data, error } = await supabaseClient.functions.invoke(
      "send-fee-reminder",
      { body: { action: "list_recipients", student_id: row.fee.student_id } },
    );
    if (error || !data?.success) {
      throw new Error(await showFinanceFunctionError(
        error,
        data,
        "Linked parents could not be loaded.",
      ));
    }
    const parents = Array.isArray(data.parents) ? data.parents : [];
    const offlineParents = Array.isArray(data.offline_parents)
      ? data.offline_parents
      : [];
    feeReminderOfflineParentsById = new Map(
      offlineParents.map((contact) => [String(contact.id), contact]),
    );
    if (!parents.length && !offlineParents.length) {
      select.replaceChildren(new Option("No parent contacts are linked", ""));
      return;
    }

    select.replaceChildren(new Option("Select a parent", ""));
    if (parents.length) {
      const portalGroup = document.createElement("optgroup");
      portalGroup.label = "Parent portal accounts";
      parents.forEach((parent) => {
        const label = [
          parent.full_name || "Parent",
          parent.relationship,
          parent.email,
        ].filter(Boolean).join(" · ");
        portalGroup.appendChild(new Option(label, `portal:${parent.id}`));
      });
      select.appendChild(portalGroup);
    }
    if (offlineParents.length) {
      const offlineGroup = document.createElement("optgroup");
      offlineGroup.label = "Offline parent contacts · print";
      offlineParents.forEach((contact) => {
        const label = [
          contact.full_name || "Parent",
          contact.relationship,
          contact.phone,
        ].filter(Boolean).join(" · ");
        offlineGroup.appendChild(new Option(label, `offline:${contact.id}`));
      });
      select.appendChild(offlineGroup);
    }
    select.disabled = false;
    updateFeeReminderAction();
  } catch (error) {
    console.error("Could not load fee reminder recipients:", error);
    select.replaceChildren(new Option("Could not load parent contacts", ""));
    showToast(error.message || "Linked parents could not be loaded.", "error");
  }
}

function updateFeeReminderAction() {
  const select = document.getElementById("feeReminderParentSelect");
  const sendButton = document.getElementById("sendFeeReminderBtn");
  const actionLabel = document.getElementById("feeReminderActionLabel");
  const modalTitle = document.getElementById("feeReminderTitle");
  const messageGroup = document.getElementById("offlineFeeReminderMessageGroup");
  const messageInput = document.getElementById("offlineFeeReminderMessage");
  const privacyNote = document.getElementById("feeReminderPrivacyNote");
  const value = select?.value || "";
  const isOffline = value.startsWith("offline:");
  const isPortalParent = value.startsWith("portal:");

  if (messageGroup) messageGroup.hidden = !isOffline;
  if (modalTitle) modalTitle.textContent = isOffline
    ? "Print fee reminder"
    : "Send private fee reminder";
  if (actionLabel) actionLabel.textContent = isOffline ? "Print reminder" : "Send reminder";
  if (privacyNote) {
    privacyNote.textContent = isOffline
      ? "This reminder will be prepared as a printable letter for the selected offline parent."
      : "This reminder will be visible only to the selected parent.";
  }
  if (sendButton) sendButton.disabled = !isOffline && !isPortalParent;
  const icon = sendButton?.querySelector("i");
  if (icon) icon.className = isOffline ? "fa-solid fa-print" : "fa-solid fa-paper-plane";

  if (isOffline && messageInput) {
    const modal = document.getElementById("feeReminderModal");
    const contact = feeReminderOfflineParentsById.get(value.slice("offline:".length));
    const studentName = modal?.dataset.studentName || "the student";
    const balance = window.formatSchoolMoney(
      modal?.dataset.balance || 0,
      modal?.dataset.currencyCode || "",
    );
    messageInput.value = `Our records show an outstanding balance of ${balance} for ${studentName}. Please contact the school finance office to discuss payment. If you have already paid, please disregard this reminder.`;
    messageInput.setAttribute(
      "aria-label",
      `Printed reminder message for ${contact?.full_name || "offline parent"}`,
    );
  }
}

async function sendPrivateFeeReminder() {
  const modal = document.getElementById("feeReminderModal");
  const select = document.getElementById("feeReminderParentSelect");
  const sendButton = document.getElementById("sendFeeReminderBtn");
  const selectedRecipient = select?.value || "";
  if (!modal || !sendButton || !selectedRecipient) {
    showToast("Select a parent first.", "info");
    return;
  }

  if (selectedRecipient.startsWith("offline:")) {
    const contact = feeReminderOfflineParentsById.get(
      selectedRecipient.slice("offline:".length),
    );
    if (!contact) {
      showToast("That offline parent contact is no longer available. Refresh and try again.", "error");
      return;
    }
    printOfflineFeeReminder({
      contact,
      studentName: modal.dataset.studentName || "Student",
      studentCode: modal.dataset.studentCode || "",
      balance: modal.dataset.balance || "0",
      currencyCode: modal.dataset.currencyCode || "",
      message: document.getElementById("offlineFeeReminderMessage")?.value.trim() || "",
    });
    return;
  }
  const parentUserId = selectedRecipient.startsWith("portal:")
    ? selectedRecipient.slice("portal:".length)
    : "";
  if (!parentUserId) {
    showToast("Select a valid parent first.", "error");
    return;
  }

  sendButton.disabled = true;
  const actionLabel = document.getElementById("feeReminderActionLabel");
  const originalLabel = actionLabel?.textContent || "Send reminder";
  if (actionLabel) actionLabel.textContent = "Sending…";
  try {
    const { data, error } = await supabaseClient.functions.invoke(
      "send-fee-reminder",
      {
        body: {
          action: "send",
          fee_id: modal.dataset.feeId,
          parent_user_id: parentUserId,
        },
      },
    );
    if (error || !data?.success) {
      throw new Error(await showFinanceFunctionError(
        error,
        data,
        "The fee reminder could not be sent.",
      ));
    }
    const parentName = select.selectedOptions?.[0]?.textContent?.split(" · ")[0] || "parent";
    setFinanceModalVisibility(modal, false);
    showToast(`Private fee reminder sent to ${parentName}.`, "success");
  } catch (error) {
    console.error("Could not send private fee reminder:", error);
    showToast(error.message || "The fee reminder could not be sent.", "error");
  } finally {
    sendButton.disabled = false;
    if (actionLabel) actionLabel.textContent = originalLabel;
  }
}

function bindFinancePrintWindow(printWindow, autoPrintDelayMs = 250) {
  const doc = printWindow.document;
  doc
    .querySelector(".toolbar .close")
    ?.addEventListener("click", () => printWindow.close());
  doc
    .querySelector(".toolbar [data-action='print']")
    ?.addEventListener("click", () => {
      printWindow.focus();
      printWindow.print();
    });
  doc.querySelector(".brand img")?.addEventListener("error", (event) => {
    event.currentTarget.style.display = "none";
  });
  window.setTimeout(() => {
    if (!printWindow.closed) {
      printWindow.focus();
      printWindow.print();
    }
  }, autoPrintDelayMs);
}

function printOfflineFeeReminder({
  contact,
  studentName,
  studentCode,
  balance,
  currencyCode,
  message,
}) {
  const printWindow = window.open("", "_blank", "width=880,height=960");
  if (!printWindow) {
    showToast("Allow pop-ups to print the fee reminder.", "error");
    return;
  }
  printWindow.opener = null;

  const schoolName =
    document.querySelector(".sidebar-school-name")?.textContent?.trim() ||
    "School Finance Office";
  const logoUrl = document.getElementById("appHeaderLogo")?.src || "";
  const createdAt = new Date().toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
  const amount = window.formatSchoolMoney(balance, currencyCode);
  const safeMessage = message ||
    `Our records show an outstanding balance of ${amount} for ${studentName}. Please contact the school finance office to discuss payment. If you have already paid, please disregard this reminder.`;

  printWindow.document.open();
  printWindow.document.write(`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Fee reminder for ${escapeHTML(studentName)}</title>
        <style>
          * { box-sizing: border-box; }
          body { margin: 0; padding: 36px; background: #eef2f8; color: #162033; font: 14px/1.55 Arial, sans-serif; }
          .toolbar { display: flex; justify-content: flex-end; gap: 10px; max-width: 780px; margin: 0 auto 16px; }
          .toolbar button { border: 0; padding: 10px 16px; background: #2458d3; color: #fff; font-weight: 700; cursor: pointer; }
          .toolbar .close { background: #1f2937; }
          .letter { max-width: 780px; min-height: 850px; margin: auto; padding: 44px 48px; background: #fff; border: 1px solid #dce4ef; box-shadow: 0 18px 48px #14213d18; }
          .brand { display: flex; align-items: center; gap: 14px; padding-bottom: 24px; border-bottom: 1px solid #e7edf5; }
          .brand img { width: 58px; height: 58px; object-fit: contain; }
          .brand-name { margin: 0; font-size: 19px; font-weight: 800; }
          .brand-caption { margin: 3px 0 0; color: #718096; font-size: 12px; }
          .letter-heading { padding: 30px 0 22px; }
          .letter-heading h1 { margin: 0; font-size: 24px; letter-spacing: .05em; }
          .letter-heading p { margin: 6px 0 0; color: #718096; }
          .date { margin: 0 0 24px; color: #64748b; text-align: right; }
          .recipient { margin-bottom: 24px; }
          .recipient strong, .recipient span { display: block; }
          .recipient span { color: #64748b; }
          .amount { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin: 22px 0 26px; padding: 19px 22px; background: #122747; color: #fff; }
          .amount span { color: #c8d7f2; font-size: 11px; letter-spacing: .08em; text-transform: uppercase; }
          .amount strong { font-size: 23px; }
          .message { min-height: 150px; white-space: pre-wrap; }
          .signoff { margin-top: 34px; }
          .signature { width: 260px; margin-top: 56px; padding-top: 8px; border-top: 1px solid #9aa7b8; color: #64748b; }
          .footer { margin-top: 45px; padding-top: 16px; border-top: 1px solid #e7edf5; color: #8793a5; font-size: 10px; text-align: center; }
          @media print { @page { size: A4; margin: 12mm; } body { padding: 0; background: #fff; } .toolbar { display: none; } .letter { max-width: none; min-height: 0; padding: 18px 22px; border: 0; box-shadow: none; } .amount { print-color-adjust: exact; -webkit-print-color-adjust: exact; } }
          @media screen and (max-width: 600px) { body { padding: 12px; } .letter { min-height: 0; padding: 24px 20px; } }
        </style>
      </head>
      <body>
        <div class="toolbar"><button type="button" class="close">Close</button><button type="button" data-action="print">Print reminder</button></div>
        <main class="letter">
          <header class="brand">
            ${logoUrl ? `<img src="${escapeHTML(logoUrl)}" alt="School logo" />` : ""}
            <div><p class="brand-name">${escapeHTML(schoolName)}</p><p class="brand-caption">School Finance Office</p></div>
          </header>
          <p class="date">${escapeHTML(createdAt)}</p>
          <section class="letter-heading"><h1>FEE REMINDER</h1><p>Private notice about an outstanding student fee balance.</p></section>
          <section class="recipient"><strong>${escapeHTML(contact.full_name || "Parent / Guardian")}</strong><span>${escapeHTML(contact.relationship || "Parent / Guardian")}</span><span>${escapeHTML(contact.phone || "")}</span></section>
          <section class="recipient"><span>Student</span><strong>${escapeHTML(studentName)}${studentCode ? ` · ${escapeHTML(studentCode)}` : ""}</strong></section>
          <section class="amount"><span>Outstanding balance</span><strong>${escapeHTML(amount)}</strong></section>
          <section class="message">${escapeHTML(safeMessage)}</section>
          <section class="signoff">Sincerely,<p><strong>${escapeHTML(schoolName)} Finance Office</strong></p><div class="signature">Authorized signature</div></section>
          <footer class="footer">If payment has already been made, please contact the school finance office and disregard this reminder.</footer>
        </main>
      </body>
    </html>`);
  printWindow.document.close();
  bindFinancePrintWindow(printWindow, 250);
}

async function refreshFinanceFeeRow(feeId) {
  const index = financeFeeRows.findIndex(
    (row) => String(row.fee?.id) === String(feeId),
  );
  if (index < 0) return false;

  try {
    const { data: fee, error } = await supabaseClient
      .from("student_fees")
      .select(
        `
        id,
        currency_code,
        total_fees,
        total_paid,
        balance,
        status,
        student_id,
        class_id,
        academic_year_id,
        term_id,
        classes:class_id (id, name),
        academic_years:academic_year_id (year_label),
        terms:term_id (name)
      `,
      )
      .eq("id", feeId)
      .maybeSingle();

    if (error) throw error;
    if (!fee) return false;

    const cachedRow = financeFeeRows[index];
    const studentMap = fee.student_id
      ? {
          [fee.student_id]: {
            student_id: cachedRow.studentCode,
            profiles: {
              full_name: cachedRow.studentName,
              photo_url: cachedRow.studentPhoto,
            },
          },
        }
      : {};
    const enrollmentIdentityMap = fee.student_id
      ? {
          [fee.student_id]: {
            student_name_snapshot: cachedRow.studentName,
            student_code_snapshot: cachedRow.studentCode,
            student_photo_snapshot: cachedRow.studentPhoto,
          },
        }
      : {};

    const [updatedRow] = mapCurrentFinanceFeeRecords(
      [fee],
      studentMap,
      enrollmentIdentityMap,
    );
    financeFeeRows[index] = updatedRow;
    renderFinanceFeeRows();
    return true;
  } catch (error) {
    console.error("Could not refresh the updated finance fee row:", error);
    showToast(
      "Payment was saved, but the fee row could not be refreshed. The rest of the table was left as it is.",
      "error",
    );
    return false;
  }
}

let financeAllTerms = [];

function isFinanceRecordActive(status) {
  return String(status || "").trim().toLowerCase() === "active";
}

function populateFinanceTermFilterForYear(yearId) {
  const termSelect = document.getElementById("financeTermFilter");
  if (!termSelect) return;

  const previousLabel =
    termSelect.selectedOptions?.[0]?.textContent?.trim().toLowerCase() || "";
  const previousValue = termSelect.value;

  const sortedTerms = [...financeAllTerms].sort((a, b) => {
    const aYearMatch = yearId && String(a.academic_year_id) === String(yearId) ? 1 : 0;
    const bYearMatch = yearId && String(b.academic_year_id) === String(yearId) ? 1 : 0;
    if (bYearMatch !== aYearMatch) return bYearMatch - aYearMatch;

    const aActive = isFinanceRecordActive(a.status) ? 1 : 0;
    const bActive = isFinanceRecordActive(b.status) ? 1 : 0;
    if (bActive !== aActive) return bActive - aActive;

    return String(a.name || "").localeCompare(String(b.name || ""), undefined, {
      numeric: true,
      sensitivity: "base",
    });
  });

  const uniqueByName = new Map();
  sortedTerms.forEach((term) => {
    const key = String(term.name || "").trim().toLowerCase();
    if (key && !uniqueByName.has(key)) {
      uniqueByName.set(key, term);
    }
  });

  const dedupedTerms = [...uniqueByName.values()].sort((a, b) => {
    const aActive = isFinanceRecordActive(a.status) ? 1 : 0;
    const bActive = isFinanceRecordActive(b.status) ? 1 : 0;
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

async function loadFinanceFilterLookups() {
  const yearSelect = document.getElementById("financeYearFilter");
  const classSelect = document.getElementById("financeClassFilter");
  if (!yearSelect || !classSelect) return;

  const authContext = await window.getAuthContext();
  const schoolId = authContext?.profile?.school_id;
  if (!schoolId) return;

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
        (isFinanceRecordActive(b.status) ? 1 : 0) -
        (isFinanceRecordActive(a.status) ? 1 : 0);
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

  financeAllTerms = termsRes.data || [];
  populateFinanceTermFilterForYear(yearSelect.value);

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

async function initializeFinanceFilters() {
  initializeFeeReminderDialog();
  document
    .getElementById("financeStudentSearch")
    ?.addEventListener("input", renderFinanceFeeRows);

  document
    .getElementById("financeYearFilter")
    ?.addEventListener("change", () => {
      populateFinanceTermFilterForYear(
        document.getElementById("financeYearFilter")?.value || "",
      );
      loadStudentFees();
    });

  ["financeTermFilter", "financeClassFilter", "financeStatusFilter"].forEach(
    (id) =>
      document
        .getElementById(id)
        ?.addEventListener("change", () => {
          updateFinanceScopeChip();
          syncFinanceClearFiltersButton();
          loadStudentFees();
        }),
  );

  document
    .getElementById("clearFinanceFiltersBtn")
    ?.addEventListener("click", () => {
      const searchInput = document.getElementById("financeStudentSearch");
      if (searchInput) searchInput.value = "";
      const statusSelect = document.getElementById("financeStatusFilter");
      if (statusSelect) statusSelect.value = "all";
      const yearSelect = document.getElementById("financeYearFilter");
      if (yearSelect && yearSelect.options.length > 0) {
        yearSelect.selectedIndex = 0;
        populateFinanceTermFilterForYear(yearSelect.value || "");
      }
      ["financeTermFilter", "financeClassFilter"].forEach((id) => {
        const el = document.getElementById(id);
        if (el && el.options.length > 0) el.selectedIndex = 0;
      });
      updateFinanceScopeChip();
      syncFinanceClearFiltersButton();
      loadStudentFees();
    });

  document
    .getElementById("fillAllRemainingBtn")
    ?.addEventListener("click", () => {
      document.querySelectorAll(".item-payment-input").forEach((input) => {
        if (input.disabled) return;
        const max = Number(input.getAttribute("data-max"));
        if (Number.isFinite(max) && max > 0) {
          input.value = max.toFixed(2);
        }
      });
      updateAllocationTotal();
    });

  document
    .getElementById("clearAllAllocationsBtn")
    ?.addEventListener("click", () => {
      document.querySelectorAll(".item-payment-input").forEach((input) => {
        if (!input.disabled) input.value = "";
      });
      updateAllocationTotal();
    });

  document
    .getElementById("nextFinancePage")
    ?.addEventListener("click", () => loadStudentFees({ append: true }));

  try {
    await loadFinanceFilterLookups();
    updateFinanceScopeChip();
    syncFinanceClearFiltersButton();
  } catch (err) {
    console.error("Error loading finance filters:", err);
  }
  try {
    const authContext = await window.getAuthContext?.();
    financeUserId = authContext?.user?.id || null;
    financeSchoolId = authContext?.profile?.school_id || null;
    financeCacheKey = getFinanceCacheKey(financeUserId, financeSchoolId, {
      selectedYearId: document.getElementById("financeYearFilter")?.value || "",
      selectedTermId: document.getElementById("financeTermFilter")?.value || "",
      selectedClassId: document.getElementById("financeClassFilter")?.value || "",
      selectedStatus: document.getElementById("financeStatusFilter")?.value || "",
    });
    const hasCachedFees = restoreFinanceFeeCache(financeCacheKey);
    window.bindPageRefreshButton?.("refreshFinanceBtn", async () => {
      window.PageDataCache?.remove(financeCacheKey);
      await loadStudentFees({ silent: true, skipCache: true });
    });
    if (financeSchoolId) subscribeToFinanceChanges(financeSchoolId);
    await loadStudentFees({ silent: hasCachedFees, skipCache: true });
  } catch (error) {
    console.error("Could not initialize finance cache and realtime:", error);
    await loadStudentFees();
  }
}

function initializeFeeReminderDialog() {
  const modal = document.getElementById("feeReminderModal");
  document
    .getElementById("feeReminderParentSelect")
    ?.addEventListener("change", updateFeeReminderAction);
  const close = () => {
    setFinanceModalVisibility(modal, false);
  };
  document.getElementById("closeFeeReminderModal")?.addEventListener("click", close);
  document.getElementById("cancelFeeReminderBtn")?.addEventListener("click", close);
  document.getElementById("sendFeeReminderBtn")?.addEventListener(
    "click",
    () => void sendPrivateFeeReminder(),
  );
  window.addEventListener("click", (event) => {
    if (event.target === modal) close();
  });
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && modal?.style.display === "flex") close();
  });
}

document.addEventListener("DOMContentLoaded", initializeFinanceFilters);

let feeDetailsRequestId = 0;

async function viewFeeDetails(feeId) {
  if (!feeId || feeId === "undefined") {
    console.error("Invalid feeId passed to viewFeeDetails!");
    showToast("Error: Invalid fee record ID.", "error");
    return;
  }
  const modal = document.getElementById("viewPaymentModal");
  if (!modal) return;

  const requestId = ++feeDetailsRequestId;
  const recordPaymentButton = document.getElementById("addRecordPayment");
  document.getElementById("modal-student-name").textContent =
    "Loading student…";
  document.getElementById("modal-student-id").textContent = "";
  document.getElementById("modal-academic-year").textContent = "Loading…";
  document.getElementById("modal-term").textContent = "Loading…";
  document.getElementById("modal-class").textContent = "Loading…";
  const studentPhoto = document.getElementById("modal-student-photo");
  if (studentPhoto) {
    studentPhoto.src = window.DEFAULT_PROFILE_AVATAR || "";
  }
  document.getElementById("modal-fee-summary-tbody").innerHTML =
    '<tr><td colspan="2">Loading fee details…</td></tr>';
  document.getElementById("modal-payment-history-tbody").innerHTML =
    '<tr><td colspan="4">Loading payment history…</td></tr>';
  if (recordPaymentButton) {
    recordPaymentButton.removeAttribute("data-fee-id");
    recordPaymentButton.removeAttribute("data-student-id");
    recordPaymentButton.disabled = true;
  }

  setFinanceModalVisibility(modal, true);

  try {
    const { data: fee, error: feeError } = await supabaseClient
      .from("student_fees")
      .select(
        `
        id,
        currency_code,
        total_fees,
        total_paid,
        balance,
        status,
        student_id,
        classes:class_id (name),
        academic_years:academic_year_id (year_label),
        terms:term_id (name)
      `,
      )
      .eq("id", feeId)
      .single();

    if (feeError) throw feeError;

    let studentRecord = null;
    let enrollmentIdentity = null;
    const cachedFeeRow = financeFeeRows.find((row) => row.fee?.id === feeId);
    if (fee.student_id) {
      const { data, error: studentError } = await supabaseClient
        .from("students")
        .select("student_id, profiles(full_name, photo_url)")
        .eq("id", fee.student_id)
        .maybeSingle();
      if (studentError) throw studentError;
      studentRecord = data;

      const authContext = await window.getAuthContext();
      const schoolId = authContext?.profile?.school_id;
      if (schoolId) {
        const { data: snapshot, error: snapshotError } = await supabaseClient
          .from("student_enrollments")
          .select(
            "student_name_snapshot, student_code_snapshot, student_photo_snapshot",
          )
          .eq("school_id", schoolId)
          .eq("student_id", fee.student_id)
          .not("student_name_snapshot", "is", null)
          .limit(1)
          .maybeSingle();
        if (snapshotError) throw snapshotError;
        enrollmentIdentity = snapshot;
      }
    }
    const studentIdentity = resolveFinanceStudentIdentity(
      studentRecord,
      enrollmentIdentity,
      cachedFeeRow,
    );

    const { data: transactions, error: txError } = await supabaseClient
      .from("payment_transactions")
      .select(
        `
        id,
        created_at,
        payment_date,
        is_historical,
        amount,
        payment_method,
        reference_number,
        notes,
        payment_allocations (
          amount,
          item_name
        )
      `,
      )
      .eq("student_fee_id", feeId)
      .order("created_at", { descending: true });

    if (txError) throw txError;

    if (requestId !== feeDetailsRequestId) return;

    if (recordPaymentButton) {
      recordPaymentButton.setAttribute("data-fee-id", feeId);
      recordPaymentButton.setAttribute("data-student-id", fee.student_id);
      recordPaymentButton.disabled = false;
    }

    document.getElementById("modal-student-name").textContent =
      studentIdentity.name;
    document.getElementById("modal-student-id").textContent =
      studentIdentity.code ? `Student ID: ${studentIdentity.code}` : "";
    const studentPhoto = document.getElementById("modal-student-photo");
    if (studentPhoto) {
      studentPhoto.src =
        studentIdentity.photo || window.DEFAULT_PROFILE_AVATAR || "";
      studentPhoto.addEventListener(
        "error",
        () => {
          if (
            window.DEFAULT_PROFILE_AVATAR &&
            studentPhoto.src !== window.DEFAULT_PROFILE_AVATAR
          ) {
            studentPhoto.src = window.DEFAULT_PROFILE_AVATAR;
          }
        },
        { once: true },
      );
    }
    document.getElementById("modal-academic-year").textContent =
      fee.academic_years?.year_label || "N/A";
    document.getElementById("modal-term").textContent =
      fee.terms?.name || "N/A";
    document.getElementById("modal-class").textContent =
      fee.classes?.name || "N/A";

    const feeSummaryTbody = document.getElementById("modal-fee-summary-tbody");
    if (feeSummaryTbody) {
      feeSummaryTbody.innerHTML = `
        <tr>
          <td>Total Fees</td>
          <td>${window.formatSchoolMoney(fee.total_fees, fee.currency_code)}</td>
        </tr>
        <tr>
          <td>Total Paid</td>
          <td>${window.formatSchoolMoney(fee.total_paid, fee.currency_code)}</td>
        </tr>
        <tr>
          <td>Outstanding Balance</td>
          <td>${window.formatSchoolMoney(fee.balance, fee.currency_code)}</td>
        </tr>
        <tr>
          <td>Status</td>
          <td>${escapeHTML(fee.status || "Unpaid")}</td>
        </tr>
      `;
    }

    const historyTbody = document.getElementById("modal-payment-history-tbody");
    if (historyTbody) {
      if (!transactions || transactions.length === 0) {
        historyTbody.innerHTML =
          '<tr><td colspan="4" style="text-align: center;">No payment history recorded yet.</td></tr>';
      } else {
        historyTbody.innerHTML = "";
        transactions.sort((a, b) => financePaymentDate(b) - financePaymentDate(a));
        transactions.forEach((tx) => {
          const formattedDate = financePaymentDate(tx)?.toLocaleDateString(
            "en-GB",
            {
              day: "2-digit",
              month: "short",
              year: "numeric",
            },
          ) || "Date unavailable";

          let allocationsHtml =
            '<ul style="margin: 4px 0 0 15px; padding: 0; font-size: 0.8em; color: #555;">';
          if (tx.payment_allocations && tx.payment_allocations.length > 0) {
            tx.payment_allocations.forEach((alloc) => {
              const itemName =
                alloc.item_name ||
                alloc.fee_structure_items?.fee_name ||
                "General Fee";
              allocationsHtml += `<li><strong>${escapeHTML(itemName)}:</strong> ${window.formatSchoolMoney(alloc.amount, fee.currency_code)}</li>`;
            });
          } else {
            allocationsHtml += `<li><em>No specific item breakdown</em></li>`;
          }
          allocationsHtml += "</ul>";

          const row = document.createElement("tr");
          row.innerHTML = `
            <td>${formattedDate}${tx.is_historical ? '<br><small>Previously paid</small>' : ""}</td>
            <td>
              <div><strong>${window.formatSchoolMoney(tx.amount, fee.currency_code)}</strong></div>
              ${allocationsHtml}
            </td>
            <td>${escapeHTML(tx.payment_method || "Cash")}</td>
          `;
          const receiptCell = document.createElement("td");
          const printButton = document.createElement("button");
          printButton.type = "button";
          printButton.className = "finance-receipt-button";
          printButton.innerHTML =
            '<i class="fa-solid fa-print" aria-hidden="true"></i><span>Print</span>';
          printButton.setAttribute(
            "aria-label",
            `Print receipt for payment ${tx.id || "record"}`,
          );
          printButton.addEventListener("click", () =>
            printPaymentReceipt({
              fee,
              transaction: tx,
              student: studentIdentity,
            }),
          );
          receiptCell.appendChild(printButton);
          row.appendChild(receiptCell);
          historyTbody.appendChild(row);
        });
      }
    }
  } catch (err) {
    if (requestId !== feeDetailsRequestId) return;
    console.error("Error loading fee details:", err);
    document.getElementById("modal-student-name").textContent =
      "Details unavailable";
    document.getElementById("modal-academic-year").textContent = "—";
    document.getElementById("modal-term").textContent = "—";
    document.getElementById("modal-class").textContent = "—";
    const message = financeErrorMessage(err, "details");
    document.getElementById("modal-fee-summary-tbody").innerHTML =
      `<tr><td colspan="2" class="payments-empty-state is-error">${escapeHTML(message)}</td></tr>`;
    document.getElementById("modal-payment-history-tbody").innerHTML =
      `<tr><td colspan="4" class="payments-empty-state is-error">${escapeHTML(message)}</td></tr>`;
    const detailsCell = document.querySelector("#modal-fee-summary-tbody td");
    if (detailsCell) {
      const retryButton = document.createElement("button");
      retryButton.type = "button";
      retryButton.className = "finance-error-retry";
      retryButton.textContent = "Try again";
      retryButton.addEventListener("click", () => viewFeeDetails(feeId), {
        once: true,
      });
      detailsCell.appendChild(document.createElement("br"));
      detailsCell.appendChild(retryButton);
    }
    showToast(message, "error");
  }
}

function resolveFinanceStudentIdentity(
  studentRecord,
  enrollmentIdentity,
  cachedFeeRow,
) {
  return {
    name:
      studentRecord?.profiles?.full_name ||
      enrollmentIdentity?.student_name_snapshot ||
      cachedFeeRow?.studentName ||
      "Unknown Student",
    code:
      studentRecord?.student_id ||
      enrollmentIdentity?.student_code_snapshot ||
      cachedFeeRow?.studentCode ||
      "",
    photo:
      studentRecord?.profiles?.photo_url ||
      enrollmentIdentity?.student_photo_snapshot ||
      cachedFeeRow?.studentPhoto ||
      "",
  };
}

function printPaymentReceipt({ fee, transaction, student }) {
  const printWindow = window.open("", "_blank", "width=880,height=960");
  if (!printWindow) {
    showToast("Allow pop-ups to print the payment receipt.", "error");
    return;
  }

  printWindow.opener = null;
  const schoolName =
    document.querySelector(".sidebar-school-name")?.textContent?.trim() ||
    "School Finance Office";
  const logoUrl = document.getElementById("appHeaderLogo")?.src || "";
  const receiptRef =
    transaction.id || transaction.reference_number || "Unavailable";
  const effectiveDate = financePaymentDate(transaction);
  const receiptDate = effectiveDate
    ? effectiveDate.toLocaleString("en-GB", {
        day: "2-digit",
        month: "long",
        year: "numeric",
        ...(transaction.payment_date ? {} : { hour: "2-digit", minute: "2-digit" }),
      })
    : "Date unavailable";
  const money = (amount) =>
    escapeHTML(window.formatSchoolMoney(amount, fee.currency_code));
  const allocations = (transaction.payment_allocations || []).length
    ? transaction.payment_allocations
        .map((allocation) => {
          const itemName =
            allocation.item_name ||
            allocation.fee_structure_items?.fee_name ||
            "General Fee";
          return `<tr><td>${escapeHTML(itemName)}</td><td>${money(allocation.amount)}</td></tr>`;
        })
        .join("")
    : `<tr><td>General payment</td><td>${money(transaction.amount)}</td></tr>`;

  printWindow.document.open();
  printWindow.document.write(`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Payment receipt ${escapeHTML(String(receiptRef))}</title>
        <style>
          * { box-sizing: border-box; }
          body { margin: 0; padding: 36px; background: #eef2f8; color: #162033; font: 14px/1.5 Arial, sans-serif; }
          .toolbar { display: flex; justify-content: flex-end; gap: 10px; max-width: 780px; margin: 0 auto 16px; }
          .toolbar button { border: 0; padding: 10px 16px; background: #2458d3; color: white; font-weight: 700; cursor: pointer; }
          .toolbar .close { background: #1f2937;
  border: 0.5px solid rgb(219, 215, 215);
  color: #f9fafb; }
          .receipt { max-width: 780px; margin: auto; padding: 44px 48px; background: white; border: 0.5px solid #dce4ef; box-shadow: 0 18px 48px #14213d18; }
          .brand { display: flex; align-items: center; gap: 14px; padding-bottom: 24px; border-bottom: 0.5px solid #e7edf5; }
          .brand img { width: 58px; height: 58px; object-fit: contain; }
          .brand-name { margin: 0; font-size: 19px; font-weight: 800; letter-spacing: .01em; }
          .brand-caption { margin: 3px 0 0; color: #718096; font-size: 12px; }
          .receipt-heading { display: flex; justify-content: space-between; align-items: flex-start; gap: 18px; padding: 28px 0 22px; }
          .receipt-heading h1 { margin: 0; font-size: 25px; letter-spacing: .06em; }
          .receipt-heading p { margin: 5px 0 0; color: #718096; }
          .receipt-ref { max-width: 270px; text-align: right; overflow-wrap: anywhere; color: #64748b; font: 11px/1.5 monospace; }
          .amount-card { display: flex; justify-content: space-between; align-items: center; margin: 2px 0 24px; padding: 20px 22px; background: #122747; color: white; }
          .amount-card span { display: block; color: #c8d7f2; font-size: 12px; }
          .amount-card strong { display: block; margin-top: 3px; font-size: 27px; }
          .paid-pill { padding: 7px 12px; border: 0.5px solid #5bd49a77; background: #0c835535; color: #a8f0c9 !important; font-size: 11px !important; font-weight: 800; letter-spacing: .08em; }
          .details { display: grid; grid-template-columns: 1fr 1fr; gap: 15px 24px; margin-bottom: 26px; }
          .detail label { display: block; margin-bottom: 3px; color: #8793a5; font-size: 10px; font-weight: 800; letter-spacing: .09em; text-transform: uppercase; }
          .detail strong { color: #1d2c43; font-size: 13px; }
          table { width: 100%; border-collapse: collapse; }
          th { padding: 11px 12px; background: #f3f6fb; color: #718096; font-size: 10px; letter-spacing: .07em; text-align: left; text-transform: uppercase; }
          td { padding: 12px; border-bottom: 0.5px solid #e9eef5; }
          th:last-child, td:last-child { text-align: right; white-space: nowrap; }
          .account-summary { display: flex; justify-content: flex-end; margin-top: 18px; }
          .summary-box { width: min(300px, 100%); }
          .summary-row { display: flex; justify-content: space-between; gap: 16px; padding: 6px 0; color: #64748b; }
          .summary-row strong { color: #172033; }
          .summary-row.balance { margin-top: 5px; padding-top: 12px; border-top: 0.5px solid #dce4ef; font-size: 15px; color: #172033; }
          .note { margin-top: 21px; padding: 12px 14px; background: #f7f9fc; color: #64748b; font-size: 12px; }
          .signatures { display: grid; grid-template-columns: 1fr 1fr; gap: 56px; margin-top: 52px; }
          .signature { padding-top: 8px; border-top: 0.5px solid #9aa7b8; color: #718096; font-size: 11px; }
          .footer { margin-top: 30px; padding-top: 16px; border-top: 0.5px solid #e7edf5; color: #8793a5; font-size: 10px; text-align: center; }
          @media print {
            @page { size: A4; margin: 12mm; }
            body { padding: 0; background: white; }
            .toolbar { display: none; }
            .receipt { max-width: none; padding: 20px 24px; border: 0; border-radius: 0; box-shadow: none; }
            .amount-card, .paid-pill, th { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
          }
          @media screen and (max-width: 600px) {
            body { padding: 12px; }
            .receipt { padding: 24px 20px; }
            .receipt-heading { flex-direction: column; }
            .receipt-ref { text-align: left; }
            .details { gap: 13px; }
          }
        </style>
      </head>
      <body>
        <div class="toolbar"><button type="button" class="close">Close</button><button type="button" data-action="print">Print receipt</button></div>
        <main class="receipt">
          <header class="brand">
            ${logoUrl ? `<img src="${escapeHTML(logoUrl)}" alt="School logo" />` : ""}
            <div><p class="brand-name">${escapeHTML(schoolName)}</p><p class="brand-caption">Official payment receipt</p></div>
          </header>
          <section class="receipt-heading">
            <div><h1>PAYMENT RECEIPT</h1><p>Thank you. This receipt confirms the payment recorded below.</p></div>
            <div class="receipt-ref">Transaction ID<br /><strong>${escapeHTML(String(receiptRef))}</strong></div>
          </section>
          <section class="amount-card"><div><span>PAYMENT RECEIVED</span><strong>${money(transaction.amount)}</strong></div><span class="paid-pill">RECEIVED</span></section>
          <section class="details">
            <div class="detail"><label>Student</label><strong>${escapeHTML(student.name || "Unknown Student")}</strong></div>
            <div class="detail"><label>Student ID</label><strong>${escapeHTML(student.code || "—")}</strong></div>
            <div class="detail"><label>Class</label><strong>${escapeHTML(fee.classes?.name || "—")}</strong></div>
            <div class="detail"><label>Academic year / Semester</label><strong>${escapeHTML(fee.academic_years?.year_label || "—")} · ${escapeHTML(fee.terms?.name || "—")}</strong></div>
            <div class="detail"><label>Date and time</label><strong>${escapeHTML(receiptDate)}</strong></div>
            <div class="detail"><label>Payment method</label><strong>${escapeHTML(transaction.payment_method || "Cash")}</strong></div>
            ${transaction.reference_number ? `<div class="detail"><label>Payment reference</label><strong>${escapeHTML(transaction.reference_number)}</strong></div>` : ""}
          </section>
          <table><thead><tr><th>Fee item</th><th>Amount received</th></tr></thead><tbody>${allocations}</tbody></table>
          <section class="account-summary"><div class="summary-box">
            <div class="summary-row"><span>Total fees</span><strong>${money(fee.total_fees)}</strong></div>
            <div class="summary-row"><span>Total paid to date</span><strong>${money(fee.total_paid)}</strong></div>
            <div class="summary-row balance"><span>Current balance</span><strong>${money(fee.balance)}</strong></div>
          </div></section>
          ${transaction.notes ? `<p class="note"><strong>Note:</strong> ${escapeHTML(transaction.notes)}</p>` : ""}
          <section class="signatures"><div class="signature">Received by</div><div class="signature">Parent / student signature</div></section>
          <footer class="footer">This receipt was generated electronically. Current account balance is shown as of the print date.</footer>
        </main>
      </body>
    </html>`);
  printWindow.document.close();
  bindFinancePrintWindow(printWindow, 300);
}

document.addEventListener("DOMContentLoaded", () => {
  const modal = document.getElementById("viewPaymentModal");
  const closeBtn = document.getElementById("closeViewPaymentModal");
  const closeViewBtn = document.getElementById("closeViewBtn");

  const closeModal = () => {
    setFinanceModalVisibility(modal, false);
  };

  if (closeBtn) closeBtn.addEventListener("click", closeModal);
  if (closeViewBtn) closeViewBtn.addEventListener("click", closeModal);

  window.addEventListener("click", (event) => {
    if (event.target === modal) {
      closeModal();
    }
  });
});

let activeFeeIdForPayment = null;

function financeLocalDate() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function financePaymentDate(transaction) {
  if (transaction.payment_date) {
    return new Date(`${transaction.payment_date}T12:00:00`);
  }
  return transaction.created_at ? new Date(transaction.created_at) : null;
}

const historicalPaymentCheck = document.getElementById("historicalPaymentCheck");
const historicalPaymentDate = document.getElementById("historicalPaymentDate");
const historicalPaymentDateGroup = document.getElementById("historicalPaymentDateGroup");
function updateHistoricalPaymentFields() {
  if (!historicalPaymentCheck || !historicalPaymentDate || !historicalPaymentDateGroup) return;
  const enabled = historicalPaymentCheck.checked;
  historicalPaymentDateGroup.hidden = !enabled;
  historicalPaymentDate.required = enabled;
  historicalPaymentDate.max = financeLocalDate();
  if (!enabled) historicalPaymentDate.value = "";
}
historicalPaymentCheck?.addEventListener("change", updateHistoricalPaymentFields);
document.getElementById("recordPaymentForm")?.addEventListener("reset", () => {
  window.setTimeout(updateHistoricalPaymentFields, 0);
});
updateHistoricalPaymentFields();

const savePaymentBtn = document.getElementById("savePaymentBtn");
if (savePaymentBtn) {
  savePaymentBtn.addEventListener("click", async () => {
    if (savePaymentBtn.disabled) return;

    const recordPaymentBtn = document.getElementById("addRecordPayment");
    const activeFeeId = recordPaymentBtn
      ? recordPaymentBtn.getAttribute("data-fee-id")
      : null;
    const activeStudentId = recordPaymentBtn
      ? recordPaymentBtn.getAttribute("data-student-id")
      : null;

    if (!activeFeeId) {
      showToast(
        "Error: Missing fee reference. Please reopen the payment details.",
        "error",
      );
      return;
    }

    const paymentMethod = document.getElementById(
      "payment-method-select",
    ).value;
    const referenceNumber = document.getElementById(
      "payment-reference-input",
    ).value;
    const notes = document.getElementById("payment-notes-input")?.value || null;
    const isHistorical = Boolean(historicalPaymentCheck?.checked);
    const paymentDate = historicalPaymentDate?.value;
    if (isHistorical && (!paymentDate || paymentDate > financeLocalDate())) {
      showToast("Enter a valid original payment date, no later than today.", "info");
      historicalPaymentDate?.focus();
      return;
    }

    let totalPayment = 0;
    const allocations = [];

    document.querySelectorAll(".item-payment-input").forEach((input) => {
      const val = parseFloat(input.value) || 0;
      if (val > 0) {
        totalPayment += val;
        allocations.push({
          fee_item_id: input.getAttribute("data-item-id"),
          amount: val,
        });
      }
    });

    if (totalPayment <= 0) {
      showToast("Please enter an amount for at least one fee item.", "info");
      return;
    }
    savePaymentBtn.disabled = true;
    const originalButtonText = savePaymentBtn.textContent;
    savePaymentBtn.textContent = "Saving...";

    try {
      const paymentArgs = {
          p_student_fee_id: activeFeeId,
          p_student_id: activeStudentId || null,
          p_amount: totalPayment,
          p_payment_method: paymentMethod,
          p_reference_number: referenceNumber || null,
          p_notes: notes,
          p_allocations: allocations,
      };
      if (isHistorical) paymentArgs.p_payment_date = paymentDate;
      const { error } = await supabaseClient.rpc(
        isHistorical ? "record_historical_payment" : "record_itemized_payment",
        paymentArgs,
      );

      if (error) throw error;

      showToast("Itemized payment saved successfully!", "success");

      const recordModal = document.getElementById("addRecordPaymentModal");
      setFinanceModalVisibility(recordModal, false);
      document.getElementById("recordPaymentForm")?.reset();

      if (typeof viewFeeDetails === "function") viewFeeDetails(activeFeeId);
      await refreshFinanceFeeRow(activeFeeId);
    } catch (err) {
      console.error("Error saving itemized payment:", err);
      showToast(financeErrorMessage(err, "save"), "error");
    } finally {
      savePaymentBtn.disabled = false;
      savePaymentBtn.textContent = originalButtonText;
    }
  });
}
async function loadFeeItemAllocations(feeId) {
  const container = document.getElementById("item-allocations-container");
  if (!container) return;
  container.innerHTML = "Loading items...";

  try {
    const { data: feeRecord, error: feeErr } = await supabaseClient
      .from("student_fees")
      .select("fee_breakdown, currency_code")
      .eq("id", feeId)
      .single();

    if (feeErr) throw feeErr;

    const { data: transactions, error: transactionsError } =
      await supabaseClient
        .from("payment_transactions")
        .select("payment_allocations(amount, fee_item_id)")
        .eq("student_fee_id", feeId);

    if (transactionsError) throw transactionsError;

    activePaymentCurrencyCode = feeRecord?.currency_code || null;

    if (
      !feeRecord ||
      !feeRecord.fee_breakdown ||
      feeRecord.fee_breakdown.length === 0
    ) {
      container.innerHTML =
        '<p style="color: gray;">No fee items found for this record.</p>';
      return;
    }

    const items = feeRecord.fee_breakdown;
    const paidByItemId = new Map();
    (transactions || []).forEach((transaction) => {
      (transaction.payment_allocations || []).forEach((allocation) => {
        const itemId = allocation.fee_item_id;
        if (!itemId) return;
        paidByItemId.set(
          String(itemId),
          (paidByItemId.get(String(itemId)) || 0) +
            (Number(allocation.amount) || 0),
        );
      });
    });

    container.innerHTML = "";
    items.forEach((item) => {
      const itemRow = document.createElement("div");
      itemRow.className = "allocation-row";
      itemRow.style.cssText =
        "display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;";

      const itemName = item.name || item.fee_name || "Fee Item";
      const itemId = String(item.id || "");
      const itemAmount = Math.max(0, Number(item.amount) || 0);
      const amountPaid = Math.min(itemAmount, paidByItemId.get(itemId) || 0);
      const amountRemaining = Math.max(0, itemAmount - amountPaid);
      const hasItemId = Boolean(itemId);

      itemRow.innerHTML = `
        <div class="item-info">
          <strong>${escapeHTML(itemName)}</strong><br>
          <small>Fee: ${window.formatSchoolMoney(itemAmount, activePaymentCurrencyCode)}</small><br>
          <small>Paid: ${window.formatSchoolMoney(amountPaid, activePaymentCurrencyCode)}</small><br>
          <small>Remaining: ${window.formatSchoolMoney(amountRemaining, activePaymentCurrencyCode)}</small>
        </div>
        <input
          type="number"
          class="item-payment-input"
          data-item-id="${escapeHTML(itemId)}"
          data-max="${amountRemaining}"
          placeholder="${amountRemaining.toFixed(2)}"
          min="0"
          max="${amountRemaining}"
          style="width: 120px; padding: 6px;"
          ${!hasItemId || amountRemaining <= 0 ? "disabled" : ""}
          aria-label="Payment amount for ${escapeHTML(itemName)}; remaining ${window.formatSchoolMoney(amountRemaining, activePaymentCurrencyCode)}"
        />
      `;
      container.appendChild(itemRow);
    });

    document.querySelectorAll(".item-payment-input").forEach((input) => {
      input.addEventListener("input", updateAllocationTotal);
    });
  } catch (err) {
    console.error("Error loading fee items:", err);
    container.replaceChildren();
    const message = document.createElement("p");
    message.className = "payments-empty-state is-error";
    message.textContent = financeErrorMessage(err, "allocations");
    const retryButton = document.createElement("button");
    retryButton.type = "button";
    retryButton.className = "finance-error-retry";
    retryButton.textContent = "Try again";
    retryButton.addEventListener("click", () => loadFeeItemAllocations(feeId), {
      once: true,
    });
    container.append(message, retryButton);
  }
}

function updateAllocationTotal() {
  let total = 0;
  document.querySelectorAll(".item-payment-input").forEach((input) => {
    const val = parseFloat(input.value) || 0;
    const max = parseFloat(input.getAttribute("data-max"));

    if (val > max) {
      showToast(
        `Amount cannot exceed the item maximum of ${window.formatSchoolMoney(max, activePaymentCurrencyCode)}`,
        "info",
      );
      input.value = max;
      total += max;
    } else {
      total += val;
    }
  });

  document.getElementById("calculated-total-payment").textContent =
    window.formatSchoolMoney(total, activePaymentCurrencyCode);
}

function updateResponseTypeTotal() {
  let total = 0;
  document.querySelectorAll(".item-payment-input").forEach((input) => {
    const val = parseFloat(input.value) || 0;
    const max = parseFloat(input.getAttribute("data-max"));

    if (val > max) {
      alert(
        `Payment for this item cannot exceed the remaining balance of ${max}`,
      );
      input.value = max;
      total += max;
    } else {
      total += val;
    }
  });

  document.getElementById("calculated-total-payment").textContent =
    window.formatSchoolMoney(total, activePaymentCurrencyCode);
}


