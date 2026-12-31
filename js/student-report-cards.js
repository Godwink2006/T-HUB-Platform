function getSafeReportCardPhotoUrl(url) {
  if (typeof url !== "string") return "";
  const trimmed = url.trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? trimmed : "";
  } catch {
    return "";
  }
}

function getReportCardStudentInitials(name = "") {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "ST";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function filterReportCardRosterRows(students = [], filters = {}, getSentEntry = null) {
  const normalized = typeof filters === "string" ? { query: filters } : filters || {};
  const search = String(normalized.query || "").trim().toLowerCase();
  const sentFilter = String(normalized.sentFilter || "").trim().toLowerCase();

  return (Array.isArray(students) ? students : []).filter((student) => {
    if (sentFilter === "sent" || sentFilter === "unsent") {
      const hasSent = Boolean(typeof getSentEntry === "function" ? getSentEntry(student) : null);
      if (sentFilter === "sent" && !hasSent) return false;
      if (sentFilter === "unsent" && hasSent) return false;
    }

    if (!search) return true;
    const hay = `${student?.student_name_snapshot || ""} ${student?.student_code_snapshot || ""} ${student?.classes?.name || ""}`.toLowerCase();
    return hay.includes(search);
  });
}

function summarizeReportCardRoster(
  students = [],
  getSentEntry = null,
  selectedCount = 0,
  reportTitle = "Report Card",
) {
  const rows = Array.isArray(students) ? students : [];
  const total = rows.length;
  let sent = 0;

  rows.forEach((student) => {
    if (typeof getSentEntry === "function" && getSentEntry(student)) {
      sent += 1;
    }
  });

  const unsent = Math.max(0, total - sent);
  const sentRate = total > 0 ? Math.round((sent / total) * 100) : 0;

  return {
    total,
    sent,
    unsent,
    sentRate,
    selected: Number(selectedCount) || 0,
    reportTitle,
  };
}

document.addEventListener("DOMContentLoaded", async () => {
  const auth = await ReportsCommon.initAuth();
  if (!auth) return;

  const client = window.supabaseClient || supabaseClient;
  const schoolId = auth.profile?.school_id;
  const yearSelect = document.getElementById("reportYear");
  const termSelect = document.getElementById("reportTerm");
  const assessmentSelect = document.getElementById("reportAssessment");
  const classSelect = document.getElementById("reportClass");
  const sentFilterSelect = document.getElementById("reportSentFilter");
  const clearFiltersButton = document.getElementById("clearReportCardFiltersBtn");
  const scopeChip = document.getElementById("reportCardsScopeChip");
  const kpiTotalEl = document.getElementById("rcKpiTotal");
  const kpiSelectedSubEl = document.getElementById("rcKpiSelectedSub");
  const kpiModeEl = document.getElementById("rcKpiMode");
  const kpiModeSubEl = document.getElementById("rcKpiModeSub");
  const kpiSentEl = document.getElementById("rcKpiSent");
  const kpiSentSubEl = document.getElementById("rcKpiSentSub");
  const kpiUnsentEl = document.getElementById("rcKpiUnsent");
  const kpiPendingSubEl = document.getElementById("rcKpiPendingSub");
  const rosterFooterSummary = document.getElementById("rcRosterFooterSummary");
  const searchInput = document.getElementById("studentSearch");
  const rowsBody = document.getElementById("studentRows");
  const summary = document.getElementById("rosterSummary");
  const previousButton = document.getElementById("previousPage");
  const nextButton = document.getElementById("nextPage");
  const pageLabel = document.getElementById("pageLabel");
  const modal = document.getElementById("reportModal");
  const reportContent = document.getElementById("reportContent");
  const sendButton = document.getElementById("sendReport");
  const sendMessage = document.getElementById("reportSendMessage");
  const historyPicker = document.getElementById("reportHistoryPicker");
  const historySelect = document.getElementById("reportHistorySelect");
  const selectAllCheckbox = document.getElementById("selectAllStudents");
  const sendSelectedButton = document.getElementById("sendSelectedReports");
  const bulkSendMessage = document.getElementById("bulkSendMessage");
  const confirmSendDialog = document.getElementById("confirmSendDialog");
  const confirmSendTitle = document.getElementById("confirmSendTitle");
  const confirmSendMessage = document.getElementById("confirmSendMessage");
  const openHistoricalButton = document.getElementById("openHistoricalRecords");
  const historicalModal = document.getElementById("historicalModal");
  const closeHistoricalButton = document.getElementById("closeHistoricalModal");
  const saveHistoricalButton = document.getElementById("saveHistoricalBatch");
  const histActiveYearBadge = document.getElementById("histActiveYearBadge");
  const histTermSelect = document.getElementById("histTerm");
  const histAssessmentSelect = document.getElementById("histAssessment");
  const histClassSelect = document.getElementById("histClass");
  const histStudentSearch = document.getElementById("histStudentSearch");
  const histDefaultMaxLabel = document.getElementById("histDefaultMaxLabel");
  const histSelectAssignedButton = document.getElementById(
    "histSelectAssignedSubjects",
  );
  const histSelectAllButton = document.getElementById("histSelectAllSubjects");
  const histClearSubjectsButton = document.getElementById("histClearSubjects");
  const histSubjectChecklist = document.getElementById("histSubjectChecklist");
  const histFeedback = document.getElementById("histFeedback");
  const histTableHead = document.getElementById("histTableHead");
  const histTableBody = document.getElementById("histTableBody");
  const PAGE_SIZE = 40;

  let years = [];
  let terms = [];
  let allClasses = [];
  let currentPage = 0;
  let requestVersion = 0;
  let statusRequestVersion = 0;
  let activeStudent = null;
  let rosterStudents = [];
  let allRosterStudents = [];
  let assessmentRequestVersion = 0;
  let reportPreviewVersion = 0;
  let activeReportSnapshot = null;
  let cachedSchoolProfile = null;
  let sentStatusByScope = new Map();
  let selectedStudentIds = new Set();
  let isBulkSending = false;
  let reportCardsChannel = null;
  let reportCardsRefreshTimer = null;

  if (!schoolId) {
    showRosterMessage("Your user profile is not linked to a school.", true);
    return;
  }

  setupConfirmSendDialog();
  setupHistoricalRecordsModal();
  await loadFilters();
  subscribeToPublishedReports();
  window.addEventListener("pagehide", cleanupPublishedReportsSubscription);
  window.addEventListener(
    "thub:page-dispose",
    cleanupPublishedReportsSubscription,
  );

  [yearSelect, termSelect, classSelect].forEach((select) =>
    select.addEventListener("change", () => {
      currentPage = 0;
      selectedStudentIds.clear();
      hideBulkSendMessage();
      updateTerms();
      loadRoster();
      loadAssessments();
    }),
  );

  sentFilterSelect?.addEventListener("change", () => {
    currentPage = 0;
    filterRoster();
  });

  clearFiltersButton?.addEventListener("click", () => {
    currentPage = 0;
    selectedStudentIds.clear();
    hideBulkSendMessage();
    termSelect.value = "";
    assessmentSelect.value = "";
    classSelect.value = "";
    searchInput.value = "";
    if (sentFilterSelect) sentFilterSelect.value = "";
    updateTerms();
    loadRoster();
    loadAssessments();
  });

  if (typeof window.bindPageRefreshButton === "function") {
    window.bindPageRefreshButton("refreshReportCardsBtn", async () => {
      cachedSchoolProfile = null;
      await loadRoster();
    });
  }

  let searchTimer;
  searchInput.addEventListener("input", () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => {
      currentPage = 0;
      filterRoster();
    }, 250);
  });

  document.getElementById("refreshRoster").addEventListener("click", () => {
    cachedSchoolProfile = null;
    loadRoster();
  });

  previousButton.addEventListener("click", () => {
    if (currentPage > 0) {
      currentPage -= 1;
      renderRoster();
      updatePager(rosterStudents.length);
    }
  });
  nextButton.addEventListener("click", () => {
    currentPage += 1;
    renderRoster();
    updatePager(rosterStudents.length);
  });

  selectAllCheckbox?.addEventListener("change", () => {
    if (isBulkSending) return;
    const pageStudents = getPageStudents();
    if (selectAllCheckbox.checked) {
      pageStudents.forEach((student) =>
        selectedStudentIds.add(student.student_id),
      );
    } else {
      pageStudents.forEach((student) =>
        selectedStudentIds.delete(student.student_id),
      );
    }
    renderRoster();
  });

  rowsBody.addEventListener("change", (event) => {
    const checkbox = event.target.closest("[data-select-student]");
    if (!checkbox || isBulkSending) return;
    const studentId = checkbox.dataset.selectStudent;
    if (!studentId) return;
    if (checkbox.checked) {
      selectedStudentIds.add(studentId);
    } else {
      selectedStudentIds.delete(studentId);
    }
    updateSelectionControls();
  });

  rowsBody.addEventListener("click", (event) => {
    const historyButton = event.target.closest("[data-report-history]");
    if (historyButton) {
      const student = rosterStudents.find(
        (item) => item.student_id === historyButton.dataset.reportHistory,
      );
      if (student) openReportHistory(student);
      return;
    }
    const button = event.target.closest("[data-report-student]");
    if (!button) return;
    const student = rosterStudents.find(
      (item) => item.student_id === button.dataset.reportStudent,
    );
    if (student) openReport(student, button.dataset.print === "true");
  });

  document.getElementById("closeReport").addEventListener("click", closeReport);
  modal.addEventListener("click", (event) => {
    if (event.target.hasAttribute("data-close-report")) closeReport();
  });

  const printButton = document.getElementById("printReport");
  printButton.addEventListener("click", () => {
    if (activeReportSnapshot) window.print();
  });

  sendButton.addEventListener("click", async () => {
    const snapshot = activeReportSnapshot;
    const student = activeStudent;
    if (!snapshot || !student || sendButton.disabled) return;
    const reportLabel =
      snapshot.report_type === "grade_sheet" ? "grade sheet" : "report card";
    const confirmed = await confirmReportSend(
      `Send ${reportLabel}?`,
      `Send this ${reportLabel} for ${student.student_name_snapshot || "this student"}? If anything changed since the last version, the student and their linked parents will be notified.`,
    );
    if (!confirmed) return;

    sendButton.disabled = true;
    setStatusMessage(sendMessage, "Sending report…");
    try {
      const result = await publishSnapshot(snapshot);
      if (activeReportSnapshot !== snapshot) return;
      recordSentStatus(student.student_id, snapshot, result);
      renderRoster();
      if (result.already_sent) {
        setStatusMessage(
          sendMessage,
          `This ${reportLabel} already matches sent Version ${result.version}. No duplicate notification was sent.`,
          "success",
        );
      } else {
        setStatusMessage(
          sendMessage,
          `${snapshot.report_type === "grade_sheet" ? "Grade sheet" : "Report card"} sent (Version ${result.version}). Student and linked parents were notified.`,
          "success",
        );
      }
    } catch (error) {
      if (activeReportSnapshot !== snapshot) return;
      setStatusMessage(sendMessage, getPublishErrorMessage(error), "error");
      console.error("Could not publish report:", error);
      sendButton.disabled = false;
    }
  });

  sendSelectedButton?.addEventListener("click", async () => {
    if (isBulkSending || selectedStudentIds.size === 0) return;
    const selectedStudents = allRosterStudents.filter((student) =>
      selectedStudentIds.has(student.student_id),
    );
    if (!selectedStudents.length) {
      selectedStudentIds.clear();
      updateSelectionControls();
      return;
    }

    const reportLabel = getReportTitle().toLowerCase();
    const count = selectedStudents.length;
    const confirmed = await confirmReportSend(
      `Send ${count} ${reportLabel}${count === 1 ? "" : "s"}?`,
      `Prepare and send ${reportLabel}${count === 1 ? "" : "s"} for ${count} selected student${count === 1 ? "" : "s"}. New versions will notify each student and their linked parents.`,
    );
    if (!confirmed) return;

    await runBulkSend(selectedStudents);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || confirmSendDialog?.open) return;
    if (historicalModal && !historicalModal.hidden) {
      closeHistoricalModal();
      return;
    }
    if (!modal.hidden) closeReport();
  });

  function setupConfirmSendDialog() {
    if (!confirmSendDialog) return;
    confirmSendDialog.addEventListener("click", (event) => {
      if (event.target === confirmSendDialog) confirmSendDialog.close("cancel");
    });
  }

  function confirmReportSend(title, message) {
    if (
      !confirmSendDialog ||
      typeof confirmSendDialog.showModal !== "function"
    ) {
      return Promise.resolve(false);
    }
    if (confirmSendTitle) confirmSendTitle.textContent = title;
    if (confirmSendMessage) confirmSendMessage.textContent = message;
    return new Promise((resolve) => {
      confirmSendDialog.addEventListener(
        "close",
        () => resolve(confirmSendDialog.returnValue === "confirm"),
        { once: true },
      );
      confirmSendDialog.showModal();
    });
  }

  function setStatusMessage(element, text, tone = "info") {
    if (!element) return;
    element.hidden = false;
    element.textContent = text;
    element.classList.toggle("is-error", tone === "error");
    element.classList.toggle("is-success", tone === "success");
  }

  function hideBulkSendMessage() {
    if (!bulkSendMessage) return;
    bulkSendMessage.hidden = true;
    bulkSendMessage.textContent = "";
    bulkSendMessage.classList.remove("is-error", "is-success");
  }

  function getPublishErrorMessage(error) {
    const code = String(error?.code || "").toUpperCase();
    const message = String(error?.message || "");
    if (code === "PGRST202") {
      return "Report publishing is not configured yet. Apply the student report cards migration first.";
    }
    if (code === "42501" || /inactive|reactivated/i.test(message)) {
      return (
        message || "Your account or school cannot send report cards right now."
      );
    }
    if (code === "22023") {
      return (
        message || "This report snapshot is incomplete and could not be sent."
      );
    }
    return "Could not confirm publication. Check Sent reports before trying again.";
  }

  function parsePublishResult(data, fallbackSnapshot) {
    if (data && typeof data === "object" && !Array.isArray(data)) {
      return {
        id: data.id || null,
        version: Number(data.version) || 1,
        already_sent: Boolean(data.already_sent),
        report_type: data.report_type || fallbackSnapshot.report_type,
        sent_at: data.sent_at || new Date().toISOString(),
      };
    }
    if (typeof data === "string" && data) {
      return {
        id: data,
        version: null,
        already_sent: false,
        report_type: fallbackSnapshot.report_type,
        sent_at: new Date().toISOString(),
      };
    }
    return null;
  }

  async function publishSnapshot(snapshot) {
    const { data, error } = await client.rpc("publish_student_report_card", {
      p_report: snapshot,
    });
    if (error) throw error;
    const parsed = parsePublishResult(data, snapshot);
    if (!parsed?.id) {
      throw new Error("The report service did not confirm publication.");
    }
    return parsed;
  }

  function computeReportScopeKey(
    reportType,
    classId,
    termId,
    assessmentSelection,
  ) {
    const assessmentIds = [
      ...new Set(parseAssessmentPeriodIds(assessmentSelection)),
    ]
      .map((id) => String(id).trim().toLowerCase())
      .filter(Boolean)
      .sort();
    return [
      reportType,
      classId || "",
      termId || "all-terms",
      assessmentIds.join(","),
    ].join("|");
  }

  function getSentStatusMapKey(studentId, scopeKey) {
    return `${studentId}|${scopeKey}`;
  }

  function getStudentSentEntry(student) {
    const reportType = assessmentSelect.value ? "grade_sheet" : "report_card";
    const scopeKey = computeReportScopeKey(
      reportType,
      student.class_id,
      termSelect.value || null,
      assessmentSelect.value || null,
    );
    return (
      sentStatusByScope.get(
        getSentStatusMapKey(student.student_id, scopeKey),
      ) || null
    );
  }

  function recordSentStatus(studentId, snapshot, result) {
    const scopeKey = computeReportScopeKey(
      snapshot.report_type,
      snapshot.class_id,
      snapshot.term_id || null,
      snapshot.assessment_selection || null,
    );
    const mapKey = getSentStatusMapKey(studentId, scopeKey);
    const existing = sentStatusByScope.get(mapKey);
    const version = result.version ?? (existing ? existing.version : 1);
    if (!existing || version >= existing.version) {
      sentStatusByScope.set(mapKey, {
        id: result.id || existing?.id || null,
        version,
        sent_at: result.sent_at || new Date().toISOString(),
      });
    }
  }

  async function runBulkSend(selectedStudents) {
    isBulkSending = true;
    sendSelectedButton.disabled = true;
    const total = selectedStudents.length;
    let processed = 0;
    let newlySent = 0;
    let alreadySent = 0;
    let failed = 0;
    let fatalError = null;
    const failedIds = new Set();

    setStatusMessage(
      bulkSendMessage,
      `Preparing and sending reports (0 / ${total})…`,
    );

    try {
      const schoolData = await loadSchoolProfile();
      const queue = [...selectedStudents];
      const concurrency = Math.min(3, queue.length);

      const worker = async () => {
        while (queue.length > 0 && !fatalError) {
          const student = queue.shift();
          if (!student) break;
          try {
            const { snapshot } = await prepareStudentReport(
              student,
              schoolData,
            );
            const result = await publishSnapshot(snapshot);
            recordSentStatus(student.student_id, snapshot, result);
            if (result.already_sent) {
              alreadySent += 1;
            } else {
              newlySent += 1;
            }
          } catch (error) {
            console.error(
              `Failed to send report for ${student.student_id}:`,
              error,
            );
            if (
              String(error?.code || "").toUpperCase() === "PGRST202" ||
              String(error?.code || "") === "42501"
            ) {
              fatalError = error;
              failedIds.add(student.student_id);
              break;
            }
            failed += 1;
            failedIds.add(student.student_id);
          } finally {
            processed += 1;
            if (!fatalError) {
              setStatusMessage(
                bulkSendMessage,
                `Sending reports (${processed} / ${total})…`,
              );
            }
          }
        }
      };

      await Promise.all(Array.from({ length: concurrency }, () => worker()));

      if (fatalError) {
        setStatusMessage(
          bulkSendMessage,
          getPublishErrorMessage(fatalError),
          "error",
        );
        return;
      }

      selectedStudentIds = failedIds;
      renderRoster();

      const parts = [];
      if (newlySent > 0)
        parts.push(`Sent ${newlySent} report${newlySent === 1 ? "" : "s"}`);
      if (alreadySent > 0) parts.push(`${alreadySent} already up to date`);
      if (failed > 0) parts.push(`${failed} failed`);
      const summaryText = parts.length
        ? `${parts.join(" · ")}.`
        : "No reports were sent.";
      setStatusMessage(
        bulkSendMessage,
        summaryText,
        failed > 0 ? "error" : "success",
      );
    } catch (error) {
      console.error("Bulk report sending failed:", error);
      setStatusMessage(bulkSendMessage, getPublishErrorMessage(error), "error");
    } finally {
      isBulkSending = false;
      updateSelectionControls();
    }
  }

  async function loadFilters() {
    const [yearResult, termResult, classResult] = await Promise.all([
      client
        .from("academic_years")
        .select("id,year_label,status")
        .eq("school_id", schoolId)
        .order("year_label", { ascending: false }),
      client
        .from("terms")
        .select(
          "id,name,academic_year_id,status,is_archived,start_date,end_date",
        )
        .eq("school_id", schoolId)
        .order("start_date", { ascending: true }),
      client
        .from("classes")
        .select("id,name,status,is_archived")
        .eq("school_id", schoolId)
        .order("name"),
    ]);
    const failure = yearResult.error || termResult.error || classResult.error;
    if (failure) {
      showRosterMessage(
        failure.message || "Could not load report filters.",
        true,
      );
      return;
    }

    years = (yearResult.data || []).filter(
      (year) => year.status?.toLowerCase() !== "deleted",
    );
    terms = (termResult.data || []).filter((term) => !term.is_archived);
    const classes = (classResult.data || []).filter(
      (item) => !item.is_archived,
    );
    allClasses = classes;
    ReportsCommon.populateSelect(yearSelect, years, {
      placeholder: "Choose academic year",
      labelKey: "year_label",
    });
    ReportsCommon.populateSelect(classSelect, classes, {
      placeholder: "All classes",
    });

    const activeYear = years.find(
      (year) =>
        String(year.status || "")
          .trim()
          .toLowerCase() === "active",
    );
    if (activeYear) yearSelect.value = activeYear.id;
    updateTerms();
    await Promise.all([loadRoster(), loadAssessments()]);
  }

  function updateTerms() {
    const selectedYear = yearSelect.value;
    const yearTerms = terms.filter(
      (term) => !selectedYear || term.academic_year_id === selectedYear,
    );
    const previous = termSelect.value;
    ReportsCommon.populateSelect(termSelect, yearTerms, {
      placeholder: "All semesters",
    });
    if (yearTerms.some((term) => term.id === previous))
      termSelect.value = previous;
  }

  async function loadRoster() {
    const version = ++requestVersion;
    const yearId = yearSelect.value;
    if (!yearId) {
      rosterStudents = [];
      allRosterStudents = [];
      sentStatusByScope.clear();
      selectedStudentIds.clear();
      showRosterMessage("Choose an academic year to load enrolled students.");
      summary.textContent = "Choose a school year to load enrolled students.";
      updatePager(0);
      updateSelectionControls();
      return;
    }

    showRosterMessage("Loading enrolled students…");
    let query = client
      .from("student_enrollments")
      .select(
        "id,student_id,school_id,class_id,academic_year_id,term_id,enrollment_status,student_name_snapshot,student_code_snapshot,student_photo_snapshot,created_at,classes(name)",
      )
      .eq("school_id", schoolId)
      .eq("academic_year_id", yearId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: true });

    if (classSelect.value) query = query.eq("class_id", classSelect.value);
    if (termSelect.value) query = query.eq("term_id", termSelect.value);

    const enrollmentRows = [];
    const batchSize = 500;
    for (let offset = 0; ; offset += batchSize) {
      const { data, error } = await query.range(offset, offset + batchSize - 1);
      if (version !== requestVersion) return;
      if (error) {
        rosterStudents = [];
        allRosterStudents = [];
        showRosterMessage(
          error.message || "Could not load student enrollments.",
          true,
        );
        summary.textContent = "Student list could not be loaded.";
        updatePager(0);
        updateSelectionControls();
        return;
      }
      enrollmentRows.push(...(data || []));
      if (!data || data.length < batchSize) break;
    }

    const unique = new Map();
    for (const enrollment of enrollmentRows) {
      if (!unique.has(enrollment.student_id))
        unique.set(enrollment.student_id, enrollment);
    }

    // Include students with saved historical records for this term even if live onboarding began in a later term.
    if (termSelect.value) {
      let histQuery = client
        .from("historical_academic_summaries")
        .select("student_id,class_id,classes(name)")
        .eq("school_id", schoolId)
        .eq("academic_year_id", yearId)
        .eq("term_id", termSelect.value);
      if (classSelect.value) histQuery = histQuery.eq("class_id", classSelect.value);
      const { data: histRows, error: histError } = await histQuery.range(0, 999);
      if (version !== requestVersion) return;
      if (histError) {
        console.warn(
          "Could not check historical academic summaries for roster:",
          histError.message,
        );
      } else if (histRows?.length) {
        const missingByStudent = new Map();
        for (const histRow of histRows) {
          if (
            histRow.student_id &&
            !unique.has(histRow.student_id) &&
            !missingByStudent.has(histRow.student_id)
          ) {
            missingByStudent.set(histRow.student_id, histRow);
          }
        }
        const missingIds = [...missingByStudent.keys()];
        for (let offset = 0; offset < missingIds.length; offset += 100) {
          let fallbackQuery = client
            .from("student_enrollments")
            .select(
              "id,student_id,school_id,class_id,academic_year_id,term_id,enrollment_status,student_name_snapshot,student_code_snapshot,student_photo_snapshot,created_at,classes(name)",
            )
            .eq("school_id", schoolId)
            .eq("academic_year_id", yearId)
            .in("student_id", missingIds.slice(offset, offset + 100))
            .order("created_at", { ascending: false });
          if (classSelect.value) {
            fallbackQuery = fallbackQuery.eq("class_id", classSelect.value);
          }
          const { data: yearEnrollments, error: yearEnrollErr } =
            await fallbackQuery;
          if (version !== requestVersion) return;
          if (!yearEnrollErr) {
            for (const enrollment of yearEnrollments || []) {
              if (!unique.has(enrollment.student_id)) {
                unique.set(enrollment.student_id, enrollment);
              }
            }
          }
        }
        for (const [studentId, histRow] of missingByStudent) {
          if (!unique.has(studentId)) {
            unique.set(studentId, {
              id: null,
              student_id: studentId,
              school_id: schoolId,
              class_id: histRow.class_id,
              academic_year_id: yearId,
              term_id: termSelect.value,
              enrollment_status: "Enrolled",
              classes: histRow.classes || null,
            });
          }
        }
      }
    }

    allRosterStudents = await resolveRosterIdentity([...unique.values()]);
    if (version !== requestVersion) return;
    allRosterStudents.sort((a, b) =>
      String(a.student_name_snapshot || "").localeCompare(
        String(b.student_name_snapshot || ""),
      ),
    );
    await loadSentReportStatuses(yearId);
    if (version !== requestVersion) return;
    filterRoster();
  }

  async function loadSentReportStatuses(yearId = yearSelect.value) {
    const version = ++statusRequestVersion;
    if (!yearId) {
      sentStatusByScope.clear();
      return;
    }
    const nextMap = new Map();
    const batchSize = 500;
    for (let offset = 0; ; offset += batchSize) {
      const { data, error } = await client
        .from("student_report_cards")
        .select("id,student_id,scope_key,version,sent_at")
        .eq("school_id", schoolId)
        .eq("academic_year_id", yearId)
        .order("version", { ascending: false })
        .range(offset, offset + batchSize - 1);
      if (version !== statusRequestVersion) return;
      if (error) {
        // Leave table functional when report publishing migration has not yet run.
        console.warn("Could not load sent report statuses:", error.message);
        return;
      }
      for (const row of data || []) {
        const key = getSentStatusMapKey(row.student_id, row.scope_key);
        const current = nextMap.get(key);
        if (!current || row.version > current.version) {
          nextMap.set(key, {
            id: row.id,
            version: row.version,
            sent_at: row.sent_at,
          });
        }
      }
      if (!data || data.length < batchSize) break;
    }
    sentStatusByScope = nextMap;
  }

  function cleanupPublishedReportsSubscription() {
    window.clearTimeout(reportCardsRefreshTimer);
    if (!reportCardsChannel) return;
    const channelToRemove = reportCardsChannel;
    reportCardsChannel = null;
    if (typeof client?.removeChannel === "function") {
      void client.removeChannel(channelToRemove);
    }
  }

  function subscribeToPublishedReports() {
    if (!client || typeof client.channel !== "function" || reportCardsChannel)
      return;
    reportCardsChannel = client
      .channel(`student-report-cards:${schoolId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "student_report_cards",
          filter: `school_id=eq.${schoolId}`,
        },
        (payload) => {
          const record = payload?.new;
          if (!record?.student_id || !record?.scope_key) return;
          if (yearSelect.value && record.academic_year_id !== yearSelect.value)
            return;
          const mapKey = getSentStatusMapKey(
            record.student_id,
            record.scope_key,
          );
          const current = sentStatusByScope.get(mapKey);
          if (!current || Number(record.version) >= current.version) {
            sentStatusByScope.set(mapKey, {
              id: record.id,
              version: Number(record.version) || 1,
              sent_at: record.sent_at,
            });
            window.clearTimeout(reportCardsRefreshTimer);
            reportCardsRefreshTimer = window.setTimeout(
              () => renderRoster(),
              120,
            );
          }
        },
      )
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          console.warn(
            `Student report cards realtime subscription status: ${status}`,
          );
        }
      });
  }

  async function resolveRosterIdentity(students) {
    const resolved = new Map();
    const ids = students.map((student) => student.student_id).filter(Boolean);
    for (let offset = 0; offset < ids.length; offset += 100) {
      const { data, error } = await client
        .from("students")
        .select("id,student_id,profiles(full_name,photo_url)")
        .eq("school_id", schoolId)
        .in("id", ids.slice(offset, offset + 100));
      if (error) {
        console.warn(
          "Could not resolve report roster student names/IDs:",
          error.message,
        );
        continue;
      }
      (data || []).forEach((record) => resolved.set(record.id, record));
    }
    return students.map((student) => {
      const record = resolved.get(student.student_id);
      return {
        ...student,
        student_name_snapshot:
          student.student_name_snapshot ||
          record?.profiles?.full_name ||
          "Student",
        student_code_snapshot:
          student.student_code_snapshot || record?.student_id || "—",
        student_photo_snapshot:
          student.student_photo_snapshot ||
          record?.profiles?.photo_url ||
          null,
      };
    });
  }

  function syncRosterAnalytics() {
    const reportTitle = getReportTitle();
    const yearLabel =
      years.find((year) => year.id === yearSelect.value)?.year_label ||
      "Academic Year";
    if (scopeChip) {
      scopeChip.textContent = `${yearLabel} · ${reportTitle}`;
    }

    if (clearFiltersButton) {
      const hasFilters = Boolean(
        termSelect.value ||
          assessmentSelect.value ||
          classSelect.value ||
          searchInput.value.trim() ||
          sentFilterSelect?.value,
      );
      clearFiltersButton.hidden = !hasFilters;
    }

    const metrics = summarizeReportCardRoster(
      rosterStudents,
      getStudentSentEntry,
      selectedStudentIds.size,
      reportTitle,
    );

    if (kpiTotalEl) {
      kpiTotalEl.textContent = ReportsCommon.formatNumber(metrics.total);
    }
    if (kpiSelectedSubEl) {
      kpiSelectedSubEl.textContent = `${ReportsCommon.formatNumber(metrics.selected)} selected for bulk send`;
    }
    if (kpiModeEl) {
      kpiModeEl.textContent = metrics.reportTitle;
    }
    if (kpiModeSubEl) {
      kpiModeSubEl.textContent = assessmentSelect.value
        ? assessmentSelect.options[assessmentSelect.selectedIndex]?.text ||
          "Single assessment grade sheet"
        : "Full term/year report card";
    }
    if (kpiSentEl) {
      kpiSentEl.textContent = ReportsCommon.formatNumber(metrics.sent);
    }
    if (kpiSentSubEl) {
      kpiSentSubEl.textContent = `${metrics.sentRate}% published in current scope`;
    }
    if (kpiUnsentEl) {
      kpiUnsentEl.textContent = ReportsCommon.formatNumber(metrics.unsent);
    }
    if (kpiPendingSubEl) {
      kpiPendingSubEl.textContent = `${ReportsCommon.formatNumber(metrics.unsent)} awaiting publication`;
    }
    if (rosterFooterSummary) {
      rosterFooterSummary.textContent = `Showing ${ReportsCommon.formatNumber(metrics.total)} ${metrics.total === 1 ? "student" : "students"} · ${ReportsCommon.formatNumber(metrics.sent)} sent · ${ReportsCommon.formatNumber(metrics.unsent)} pending publication`;
    }
  }

  function filterRoster() {
    rosterStudents = filterReportCardRosterRows(
      allRosterStudents,
      {
        query: searchInput.value,
        sentFilter: sentFilterSelect?.value || "",
      },
      getStudentSentEntry,
    );
    renderRoster();
    updatePager(rosterStudents.length);
    const yearLabel =
      years.find((year) => year.id === yearSelect.value)?.year_label ||
      "selected year";
    summary.textContent = `${rosterStudents.length} student${rosterStudents.length === 1 ? "" : "s"} · ${yearLabel}${termSelect.value ? ` · ${terms.find((term) => term.id === termSelect.value)?.name || "selected term"}` : " · all terms"}`;
  }

  async function loadAssessments() {
    const version = ++assessmentRequestVersion;
    const yearId = yearSelect.value;
    if (!yearId) {
      ReportsCommon.populateSelect(assessmentSelect, [], {
        placeholder: "All assessments",
      });
      return;
    }
    const { data, error } = await client
      .from("assessments")
      .select("id,name,start_date,end_date")
      .eq("school_id", schoolId)
      .or(`academic_year_id.eq.${yearId},academic_year_id.is.null`)
      .order("start_date", { ascending: true })
      .order("name", { ascending: true });
    if (version !== assessmentRequestVersion) return;
    if (error) {
      console.warn("Could not load assessment filters:", error.message);
      ReportsCommon.populateSelect(assessmentSelect, [], {
        placeholder: "All assessments",
      });
      return;
    }
    const assessments = data || [];
    setAssessmentPeriodOptions(
      assessmentSelect,
      assessments,
      "All assessments",
    );
  }

  assessmentSelect.addEventListener("change", () => {
    selectedStudentIds.clear();
    hideBulkSendMessage();
    filterRoster();
  });

  function getReportTitle() {
    return assessmentSelect.value ? "Grade Sheet" : "Report Card";
  }

  function getPageStudents() {
    return rosterStudents.slice(
      currentPage * PAGE_SIZE,
      (currentPage + 1) * PAGE_SIZE,
    );
  }

  function updateSelectionControls() {
    const pageStudents = getPageStudents();
    if (selectAllCheckbox) {
      const checkedCount = pageStudents.filter((student) =>
        selectedStudentIds.has(student.student_id),
      ).length;
      selectAllCheckbox.disabled = pageStudents.length === 0 || isBulkSending;
      selectAllCheckbox.checked =
        pageStudents.length > 0 && checkedCount === pageStudents.length;
      selectAllCheckbox.indeterminate =
        checkedCount > 0 && checkedCount < pageStudents.length;
    }
    if (sendSelectedButton) {
      const count = selectedStudentIds.size;
      sendSelectedButton.disabled = isBulkSending || count === 0;
      sendSelectedButton.innerHTML = `<i class="fa-solid fa-paper-plane" aria-hidden="true"></i> Send selected (${count})`;
    }
    syncRosterAnalytics();
  }

  function renderRoster() {
    if (!rosterStudents.length) {
      showRosterMessage("No students found for these filters.");
      updateSelectionControls();
      return;
    }
    const pageStudents = getPageStudents();
    const reportTitle = getReportTitle();
    const actionLabel =
      reportTitle === "Grade Sheet" ? "Print grade sheet" : "Print report card";
    rowsBody.innerHTML = pageStudents
      .map((student) => {
        const name = student.student_name_snapshot || "Student";
        const code = student.student_code_snapshot || "—";
        const status = student.enrollment_status || "enrolled";
        const sentEntry = getStudentSentEntry(student);
        const sentLabel = sentEntry
          ? `Sent v${sentEntry.version} · ${new Date(sentEntry.sent_at).toLocaleDateString("en-GB")}`
          : "Not sent";
        const sentClass = sentEntry ? "is-sent" : "is-unsent";
        const checked = selectedStudentIds.has(student.student_id)
          ? "checked"
          : "";
        const disabled = isBulkSending ? "disabled" : "";
        const safePhotoUrl = getSafeReportCardPhotoUrl(
          student.student_photo_snapshot,
        );
        const avatarHtml = safePhotoUrl
          ? `<img class="rc-avatar" src="${escapeHTML(safePhotoUrl)}" alt="" />`
          : `<span class="rc-avatar-fallback" aria-hidden="true">${escapeHTML(getReportCardStudentInitials(name))}</span>`;
        return `<tr>
        <td class="select-col">
          <input type="checkbox" data-select-student="${escapeHTML(student.student_id)}" aria-label="Select ${escapeHTML(name)}" ${checked} ${disabled} />
        </td>
        <td>
          <div class="rc-person-cell">
            ${avatarHtml}
            <span class="student-name">${escapeHTML(name)}</span>
          </div>
        </td>
        <td><span class="rc-id-pill">${escapeHTML(code)}</span></td>
        <td><span class="rc-class-pill">${escapeHTML(student.classes?.name || "—")}</span></td>
        <td><span class="status-pill">${escapeHTML(status)}</span></td>
        <td><span class="status-pill ${sentClass}">${escapeHTML(sentLabel)}</span></td>
        <td>
          <div class="rc-row-actions">
            <button class="row-button" type="button" data-report-student="${escapeHTML(student.student_id)}"><i class="fa-solid fa-eye"></i> Preview</button>
            <button class="row-button" type="button" data-report-student="${escapeHTML(student.student_id)}" data-print="true"><i class="fa-solid fa-print"></i> ${actionLabel}</button>
            <button class="row-button" type="button" data-report-history="${escapeHTML(student.student_id)}"><i class="fa-solid fa-clock-rotate-left"></i> Sent reports</button>
          </div>
        </td>
      </tr>`;
      })
      .join("");
    updateSelectionControls();
  }

  async function openReportHistory(student) {
    const version = ++reportPreviewVersion;
    activeStudent = student;
    activeReportSnapshot = null;
    modal.hidden = false;
    document.body.classList.add("report-modal-open");
    printButton.disabled = true;
    sendButton.disabled = true;
    sendButton.hidden = true;
    sendMessage.hidden = true;
    historyPicker.hidden = true;
    document.getElementById("dialogTitle").textContent =
      student.student_name_snapshot || "Student reports";
    document.getElementById("dialogSubtitle").textContent = "Sent reports";
    reportContent.innerHTML =
      '<p class="table-message">Loading sent reports…</p>';
    try {
      const { data, error } = await client
        .from("student_report_cards")
        .select("id,report_type,report_data,version,sent_at")
        .eq("school_id", schoolId)
        .eq("student_id", student.student_id)
        .eq("academic_year_id", yearSelect.value)
        .order("sent_at", { ascending: false });
      if (version !== reportPreviewVersion) return;
      if (error) throw error;
      if (!data?.length) {
        reportContent.innerHTML =
          '<p class="table-message">No reports have been sent for this academic year.</p>';
        return;
      }
      historySelect.replaceChildren();
      for (const report of data) {
        const period = report.report_data?.period || {};
        const label = [
          report.report_type === "grade_sheet" ? "Grade Sheet" : "Report Card",
          period.term_label,
          period.assessment_label,
          `Version ${report.version}`,
          new Date(report.sent_at).toLocaleDateString("en-GB"),
        ]
          .filter(Boolean)
          .join(" · ");
        historySelect.add(new Option(label, report.id));
      }
      const showSelection = () => {
        const report = data.find((item) => item.id === historySelect.value);
        if (!report?.report_data) return;
        activeReportSnapshot = report;
        reportContent.replaceChildren(
          window.StudentReportSnapshot.render(report.report_data),
        );
        printButton.disabled = false;
      };
      historySelect.onchange = showSelection;
      historyPicker.hidden = false;
      showSelection();
    } catch (error) {
      if (version !== reportPreviewVersion) return;
      console.error("Could not load sent reports:", error);
      reportContent.innerHTML =
        '<p class="table-message error-message">Sent reports are unavailable. Please try again after publishing is configured.</p>';
    }
  }

  async function loadSchoolProfile() {
    if (cachedSchoolProfile) return cachedSchoolProfile;
    const { data, error } = await client
      .from("schools")
      .select("school_name,school_motto,logo_url,address,city,country")
      .eq("id", schoolId)
      .maybeSingle();
    if (error) throw error;
    cachedSchoolProfile = data || {};
    return cachedSchoolProfile;
  }

  async function prepareStudentReport(student, preloadedSchool = null) {
    const yearId = yearSelect.value;
    const reportTitle = getReportTitle();
    const filters = {
      yearId,
      termId: termSelect.value,
      assessmentId: assessmentSelect.value,
      classId: student.class_id,
      studentId: student.student_id,
    };
    const [
      schoolData,
      gradesResult,
      attendanceResult,
      historicalResult,
      identityResult,
    ] = await Promise.all([
      preloadedSchool
        ? Promise.resolve(preloadedSchool)
        : loadSchoolProfile(),
      loadStudentGrades(filters),
      loadStudentAttendance(filters),
      loadStudentHistoricalRecords(filters),
      loadStudentIdentity(student),
    ]);
    if (gradesResult.error) throw gradesResult.error;
    if (attendanceResult.error) throw attendanceResult.error;
    if (historicalResult.error) throw historicalResult.error;
    if (identityResult.error) throw identityResult.error;

    const yearLabel =
      years.find((year) => year.id === yearId)?.year_label || "Academic year";
    const termLabel = termSelect.value
      ? terms.find((term) => term.id === termSelect.value)?.name
      : "Full academic year";
    const assessmentLabel = assessmentSelect.value
      ? assessmentSelect.options[assessmentSelect.selectedIndex]?.text
      : null;
    const identity = { ...student, ...(identityResult.data || {}) };
    const report = renderReport(
      identity,
      schoolData || {},
      gradesResult.data || [],
      attendanceResult.data || [],
      historicalResult.summaries || [],
      historicalResult.results || [],
      yearLabel,
      termLabel,
      assessmentLabel,
      reportTitle,
    );
    const snapshot = {
      school_id: schoolId,
      student_id: student.student_id,
      class_id: student.class_id,
      academic_year_id: yearId,
      term_id: filters.termId || null,
      assessment_selection: filters.assessmentId || null,
      report_type:
        reportTitle === "Grade Sheet" ? "grade_sheet" : "report_card",
      enrollment_status: student.enrollment_status || "Enrolled",
      generated_at: new Date().toISOString(),
      report_data: report.data,
    };
    return {
      snapshot,
      reportData: report.data,
      identity,
      yearLabel,
      termLabel,
      assessmentLabel,
      reportTitle,
    };
  }

  async function openReport(student, printAfterLoad) {
    const previewVersion = ++reportPreviewVersion;
    activeReportSnapshot = null;
    printButton.disabled = true;
    sendButton.hidden = false;
    sendButton.disabled = true;
    sendMessage.hidden = true;
    sendMessage.textContent = "";
    sendMessage.classList.remove("is-error", "is-success");
    historyPicker.hidden = true;
    activeStudent = student;
    const reportTitle = getReportTitle();
    modal.hidden = false;
    document.body.classList.add("report-modal-open");
    document.getElementById("dialogTitle").textContent =
      student.student_name_snapshot || `Student ${reportTitle}`;
    document.getElementById("dialogSubtitle").textContent =
      "Loading submitted grade and attendance records…";
    reportContent.innerHTML = `<p class="table-message"><i class="fa-solid fa-spinner fa-spin"></i> Preparing ${reportTitle.toLowerCase()}…</p>`;
    try {
      const prepared = await prepareStudentReport(student);
      if (
        previewVersion !== reportPreviewVersion ||
        activeStudent?.student_id !== student.student_id
      )
        return;
      activeReportSnapshot = prepared.snapshot;
      reportContent.replaceChildren(
        window.StudentReportSnapshot.render(prepared.reportData),
      );
      printButton.disabled = false;
      sendButton.disabled = false;

      const sentEntry = getStudentSentEntry(student);
      if (sentEntry) {
        setStatusMessage(
          sendMessage,
          `Latest sent: Version ${sentEntry.version} (${new Date(sentEntry.sent_at).toLocaleDateString("en-GB")}). Sending again creates Version ${sentEntry.version + 1} only if grades, attendance, or status changed.`,
        );
      }

      document.getElementById("dialogTitle").textContent =
        prepared.identity.student_name_snapshot ||
        student.student_name_snapshot ||
        `Student ${reportTitle}`;
      document.getElementById("dialogSubtitle").textContent =
        `${prepared.reportTitle} · ${student.classes?.name || "Class not recorded"} · ${prepared.yearLabel}${prepared.termLabel ? ` · ${prepared.termLabel}` : ""}${prepared.assessmentLabel ? ` · ${prepared.assessmentLabel}` : ""}`;
      if (printAfterLoad) window.setTimeout(() => window.print(), 100);
    } catch (error) {
      if (previewVersion !== reportPreviewVersion) return;
      activeReportSnapshot = null;
      printButton.disabled = true;
      sendButton.disabled = true;
      console.error(
        `Could not prepare student ${reportTitle.toLowerCase()}:`,
        error,
      );
      reportContent.innerHTML = `<p class="table-message error-message">Could not load this ${reportTitle.toLowerCase()}: ${escapeHTML(error.message || "Please try again.")}</p>`;
      document.getElementById("dialogSubtitle").textContent =
        `${reportTitle} unavailable`;
    }
  }

  async function loadStudentGrades({
    yearId,
    termId,
    assessmentId,
    classId,
    studentId,
  }) {
    let query = client
      .from("grade_records")
      .select(
        `id,student_id,score,remarks,grades!inner(id,status,class_id,subject_id,assessment_id,category_id,academic_year_id,term_id,date_recorded,subjects(name),assessments(name,maximum_marks),assessment_categories(name,marks))`,
      )
      .eq("student_id", studentId)
      .eq("school_id", schoolId)
      .eq("grades.school_id", schoolId)
      .eq("grades.academic_year_id", yearId)
      .ilike("grades.status", "submitted")
      .order("date_recorded", { referencedTable: "grades", ascending: true });
    if (classId) query = query.eq("grades.class_id", classId);
    if (termId) query = query.eq("grades.term_id", termId);
    const assessmentIds = parseAssessmentPeriodIds(assessmentId);
    if (assessmentIds.length)
      query = query.in("grades.assessment_id", assessmentIds);
    return query;
  }

  async function loadStudentIdentity(student) {
    if (student.student_name_snapshot && student.student_code_snapshot) {
      return { data: null, error: null };
    }
    return client
      .from("students")
      .select("id,student_id,profiles(full_name,photo_url)")
      .eq("id", student.student_id)
      .eq("school_id", schoolId)
      .maybeSingle()
      .then(({ data, error }) => ({
        data: data
          ? {
              student_name_snapshot:
                student.student_name_snapshot ||
                data.profiles?.full_name ||
                "Student",
              student_code_snapshot:
                student.student_code_snapshot || data.student_id || "—",
              student_photo_snapshot:
                student.student_photo_snapshot ||
                data.profiles?.photo_url ||
                null,
            }
          : null,
        error,
      }));
  }

  async function loadStudentAttendance({
    yearId,
    termId,
    assessmentId,
    classId,
    studentId,
  }) {
    const marks = [];
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await client
        .from("attendance_records")
        .select("id,attendance_id,status")
        .eq("student_id", studentId)
        .eq("school_id", schoolId)
        .order("id", { ascending: true })
        .range(offset, offset + 499);
      if (error) return { data: null, error };
      marks.push(...(data || []));
      if (!data || data.length < 500) break;
    }
    if (!marks.length) return { data: [], error: null };

    const sessionIds = [
      ...new Set(marks.map((mark) => mark.attendance_id).filter(Boolean)),
    ];
    const assessmentIds = parseAssessmentPeriodIds(assessmentId);
    const matchingSessions = new Map();
    const idBatchSize = 100;
    for (let offset = 0; offset < sessionIds.length; offset += idBatchSize) {
      let query = client
        .from("attendance")
        .select("id,date,period_id,term_id,assessment_id,assessments(name)")
        .in("id", sessionIds.slice(offset, offset + idBatchSize))
        .eq("school_id", schoolId)
        .eq("academic_year_id", yearId)
        .ilike("status", "submitted")
        .order("date", { ascending: true });
      if (classId) query = query.eq("class_id", classId);
      if (termId) query = query.eq("term_id", termId);
      if (assessmentIds.length)
        query = query.in("assessment_id", assessmentIds);
      const { data, error } = await query;
      if (error) return { data: null, error };
      (data || []).forEach((session) =>
        matchingSessions.set(session.id, session),
      );
    }

    return {
      data: marks
        .filter((mark) => matchingSessions.has(mark.attendance_id))
        .map((mark) => {
          const session = matchingSessions.get(mark.attendance_id);
          return {
            date: session.date,
            status: mark.status,
            term_id: session.term_id || null,
            assessment_id: session.assessment_id || null,
            assessment_name: session.assessments?.name || null,
          };
        }),
      error: null,
    };
  }

  async function loadStudentHistoricalRecords({
    yearId,
    termId,
    assessmentId,
    classId,
    studentId,
  }) {
    let summaryQuery = client
      .from("historical_academic_summaries")
      .select(
        "id,term_id,assessment_id,present_count,absent_count,notes,assessments(id,name,maximum_marks)",
      )
      .eq("school_id", schoolId)
      .eq("academic_year_id", yearId)
      .eq("student_id", studentId);
    if (classId) summaryQuery = summaryQuery.eq("class_id", classId);
    if (termId) summaryQuery = summaryQuery.eq("term_id", termId);
    const assessmentIds = parseAssessmentPeriodIds(assessmentId);
    if (assessmentIds.length) {
      summaryQuery = summaryQuery.in("assessment_id", assessmentIds);
    }

    const { data: summaries, error: summaryError } = await summaryQuery;
    if (summaryError) {
      console.warn(
        "Could not load historical academic summaries:",
        summaryError.message,
      );
      return { summaries: [], results: [], error: null };
    }
    if (!summaries?.length) {
      return { summaries: [], results: [], error: null };
    }

    const summaryIds = summaries.map((row) => row.id).filter(Boolean);
    const results = [];
    for (let offset = 0; offset < summaryIds.length; offset += 100) {
      const { data: subjectRows, error: subjectError } = await client
        .from("historical_subject_results")
        .select(
          "id,summary_id,term_id,assessment_id,subject_id,score,maximum_marks,remarks,subjects(id,name),assessments(id,name,maximum_marks)",
        )
        .eq("school_id", schoolId)
        .eq("academic_year_id", yearId)
        .eq("student_id", studentId)
        .in("summary_id", summaryIds.slice(offset, offset + 100));
      if (subjectError) {
        return { summaries: null, results: null, error: subjectError };
      }
      results.push(...(subjectRows || []));
    }
    return { summaries, results, error: null };
  }

  function renderReport(
    student,
    school,
    gradeRows,
    attendanceRows,
    historicalSummaries,
    historicalResults,
    yearLabel,
    termLabel,
    assessmentLabel,
    reportTitle,
  ) {
    return window.StudentReportCalculator.buildReportData({
      student,
      school,
      gradeRows,
      attendanceRows,
      historicalSummaries,
      historicalResults,
      terms,
      selectedTermId: termSelect.value,
      selectedAssessmentId: assessmentSelect.value,
      yearLabel,
      termLabel,
      assessmentLabel,
      reportTitle,
    });
  }

  function updatePager(total) {
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    pageLabel.textContent = `Page ${Math.min(currentPage + 1, pages)} of ${pages}`;
    previousButton.disabled = currentPage === 0;
    nextButton.disabled = currentPage + 1 >= pages;
  }

  function showRosterMessage(message, isError = false) {
    rowsBody.innerHTML = `<tr><td colspan="7" class="table-message${isError ? " error-message" : ""}">${escapeHTML(message)}</td></tr>`;
  }

  function closeReport() {
    reportPreviewVersion += 1;
    activeReportSnapshot = null;
    sendButton.hidden = false;
    sendButton.disabled = true;
    sendMessage.hidden = true;
    historyPicker.hidden = true;
    historySelect.onchange = null;
    modal.hidden = true;
    if (!historicalModal || historicalModal.hidden) {
      document.body.classList.remove("report-modal-open");
    }
    activeStudent = null;
  }

  function setupHistoricalRecordsModal() {
    if (!openHistoricalButton || !historicalModal) return;

    const histState = {
      loadVersion: 0,
      activeYear: null,
      assessments: [],
      subjects: [],
      assignedSubjectIds: new Set(),
      selectedSubjectIds: new Set(),
      students: [],
      drafts: new Map(),
      lockedAttendance: new Set(),
      lockedSubjectCells: new Set(),
      needsRosterRefresh: false,
      isSaving: false,
    };

    const getPeriodOrder = (name) => {
      const match = String(name || "").match(
        /(?:^|\D)(\d+)(?:st|nd|rd|th)?\s*period/i,
      );
      return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
    };

    const hideFeedback = () => {
      if (!histFeedback) return;
      histFeedback.hidden = true;
      histFeedback.textContent = "";
      histFeedback.classList.remove("is-error", "is-success");
    };

    const getSelectedAssessment = () =>
      histState.assessments.find(
        (item) => item.id === histAssessmentSelect.value,
      ) || null;

    const getDefaultMaxMarks = () => {
      const raw = Number(getSelectedAssessment()?.maximum_marks);
      return Number.isFinite(raw) && raw > 0 ? raw : 100;
    };

    const updateDefaultMaxLabel = () => {
      const selected = getSelectedAssessment();
      if (!histDefaultMaxLabel) return;
      if (!selected) {
        histDefaultMaxLabel.textContent =
          "Default maximum marks follow the selected assessment period.";
        return;
      }
      const statusText = selected.status || "Inactive";
      histDefaultMaxLabel.textContent = `Period: ${selected.name} (${statusText}) · Default max marks: ${getDefaultMaxMarks()}`;
    };

    const getSelectedSubjects = () =>
      histState.subjects.filter((subject) =>
        histState.selectedSubjectIds.has(subject.id),
      );

    const histSubjectSearch = document.getElementById("histSubjectSearch");
    const histSubjectCount = document.getElementById("histSubjectCount");
    const histGridCount = document.getElementById("histGridCount");
    const updateSubjectFilter = () => {
      if (histSubjectCount) {
        histSubjectCount.textContent = `${histState.selectedSubjectIds.size} of ${histState.subjects.length} selected`;
      }
      const search = (histSubjectSearch?.value || "").trim().toLocaleLowerCase();
      histSubjectChecklist?.querySelectorAll(".historical-subject-chip").forEach((chip) => {
        chip.hidden = !chip.textContent.toLocaleLowerCase().includes(search);
      });
    };
    histSubjectSearch?.addEventListener("input", updateSubjectFilter);

    const ensureStudentDraft = (studentId) => {
      if (!histState.drafts.has(studentId)) {
        histState.drafts.set(studentId, {
          summaryId: null,
          present: "",
          absent: "",
          notes: "",
          subjects: new Map(),
        });
      }
      return histState.drafts.get(studentId);
    };

    const renderSubjectChecklist = () => {
      if (!histSubjectChecklist) return;
      if (!histState.subjects.length) {
        histSubjectChecklist.innerHTML =
          '<span class="historical-student-meta">No active subjects found for this school.</span>';
        updateSubjectFilter();
        return;
      }
      histSubjectChecklist.innerHTML = histState.subjects
        .map((subject) => {
          const checked = histState.selectedSubjectIds.has(subject.id);
          return `<label class="historical-subject-chip${checked ? " is-selected" : ""}">
            <input type="checkbox" data-hist-subject="${escapeHTML(subject.id)}" ${checked ? "checked" : ""} />
            <span>${escapeHTML(subject.name)}</span>
          </label>`;
        })
        .join("");
      updateSubjectFilter();
    };

    const computeAttendanceRateText = (presentRaw, absentRaw) => {
      const pStr = String(presentRaw ?? "").trim();
      const aStr = String(absentRaw ?? "").trim();
      if (!pStr && !aStr) return "—";
      const p = pStr === "" ? 0 : Number(pStr);
      const a = aStr === "" ? 0 : Number(aStr);
      if (
        !Number.isInteger(p) ||
        !Number.isInteger(a) ||
        p < 0 ||
        a < 0 ||
        p + a === 0
      ) {
        return "—";
      }
      return `${((p / (p + a)) * 100).toFixed(1)}%`;
    };

    const computeStudentAverageText = (draft, selectedSubjects) => {
      if (!draft) return "—";
      const percentages = [];
      for (const subject of selectedSubjects) {
        const entry = draft.subjects.get(subject.id);
        if (!entry) continue;
        const scoreStr = String(entry.score ?? "").trim();
        const maxStr = String(entry.max ?? "").trim();
        if (!scoreStr) continue;
        const score = Number(scoreStr);
        const max = Number(maxStr || getDefaultMaxMarks());
        if (
          Number.isFinite(score) &&
          Number.isFinite(max) &&
          max > 0 &&
          score >= 0 &&
          score <= max
        ) {
          percentages.push((score / max) * 100);
        }
      }
      if (!percentages.length) return "—";
      const avg =
        percentages.reduce((sum, value) => sum + value, 0) / percentages.length;
      return `${avg.toFixed(1)}%`;
    };

    const validateCellInputs = (rowEl, studentId) => {
      const draft = histState.drafts.get(studentId);
      const attendanceLocked = histState.lockedAttendance.has(studentId);
      if (!attendanceLocked) {
        const presentInput = rowEl.querySelector('[data-hist-field="present"]');
        const absentInput = rowEl.querySelector('[data-hist-field="absent"]');
        [
          [presentInput, draft?.present],
          [absentInput, draft?.absent],
        ].forEach(([input, raw]) => {
          if (!input) return;
          const str = String(raw ?? "").trim();
          const valid =
            str === "" ||
            (/^\d+$/.test(str) && Number.isSafeInteger(Number(str)));
          input.classList.toggle("is-invalid", !valid);
        });
      }

      rowEl.querySelectorAll("[data-hist-score]").forEach((scoreInput) => {
        const subjectId = scoreInput.dataset.histScore;
        const maxInput = rowEl.querySelector(
          `[data-hist-max="${CSS.escape(subjectId)}"]`,
        );
        const entry = draft?.subjects.get(subjectId);
        const sStr = String(entry?.score ?? "").trim();
        const mStr = String(entry?.max ?? "").trim();
        if (!sStr) {
          scoreInput.classList.remove("is-invalid");
          maxInput?.classList.remove("is-invalid");
          return;
        }
        const sNum = Number(sStr);
        const mNum = Number(mStr || getDefaultMaxMarks());
        const maxOk = Number.isFinite(mNum) && mNum > 0;
        const scoreOk =
          maxOk && Number.isFinite(sNum) && sNum >= 0 && sNum <= mNum;
        scoreInput.classList.toggle("is-invalid", !scoreOk);
        maxInput?.classList.toggle("is-invalid", !maxOk);
      });
    };

    const renderEntryTable = () => {
      const selectedSubjects = getSelectedSubjects();
      const totalCols = 6 + selectedSubjects.length;

      if (histTableHead) {
        histTableHead.innerHTML = `<tr>
          <th>Student</th>
          <th>Present</th>
          <th>Absent</th>
          <th>Att. Rate</th>
          ${selectedSubjects.map((s) => `<th>${escapeHTML(s.name)}</th>`).join("")}
          <th>Avg</th>
          <th>Action</th>
        </tr>`;
      }

      if (
        !histState.activeYear ||
        !histTermSelect.value ||
        !histAssessmentSelect.value ||
        !histClassSelect.value
      ) {
        histTableBody.innerHTML = `<tr><td class="table-message" colspan="${totalCols}">Select a semester, assessment period, and class to enter historical records.</td></tr>`;
        saveHistoricalButton.disabled = true;
        return;
      }

      const search = histStudentSearch.value.trim().toLocaleLowerCase();
      const visibleStudents = search
        ? histState.students.filter((student) =>
            `${student.student_name_snapshot || ""} ${student.student_code_snapshot || ""}`
              .toLocaleLowerCase()
              .includes(search),
          )
        : histState.students;

      if (histGridCount) {
        histGridCount.textContent = `${visibleStudents.length} of ${histState.students.length} students · Scroll horizontally to view subjects`;
      }
      if (!visibleStudents.length) {
        histTableBody.innerHTML = `<tr><td class="table-message" colspan="${totalCols}">${histState.students.length ? "No matching students found." : "No enrolled students found for this class in the active academic year."}</td></tr>`;
        saveHistoricalButton.disabled = true;
        return;
      }

      const defaultMax = getDefaultMaxMarks();
      histTableBody.innerHTML = visibleStudents
        .map((student) => {
          const studentId = student.student_id;
          const draft = histState.drafts.get(studentId) || {
            summaryId: null,
            present: "",
            absent: "",
            subjects: new Map(),
          };
          const attLocked = histState.lockedAttendance.has(studentId);
          const rateText = attLocked
            ? "Live"
            : computeAttendanceRateText(draft.present, draft.absent);
          const avgText = computeStudentAverageText(draft, selectedSubjects);

          const lockBrand = escapeHTML(
            (typeof window.getPlatformBrandName === "function" &&
              window.getPlatformBrandName({ short: true })) ||
              "T-HUB",
          );
          const attendanceCells = attLocked
            ? `<td colspan="2" class="historical-score-cell"><span class="historical-lock-badge" title="Submitted live attendance exists in ${lockBrand}"><i class="fa-solid fa-lock" aria-hidden="true"></i> Live ${lockBrand}</span></td>`
            : `<td><input class="historical-num-input" type="number" min="0" step="1" data-hist-student="${escapeHTML(studentId)}" data-hist-field="present" value="${escapeHTML(draft.present)}" placeholder="0" aria-label="Present days for ${escapeHTML(student.student_name_snapshot)}" /></td>
               <td><input class="historical-num-input" type="number" min="0" step="1" data-hist-student="${escapeHTML(studentId)}" data-hist-field="absent" value="${escapeHTML(draft.absent)}" placeholder="0" aria-label="Absent days for ${escapeHTML(student.student_name_snapshot)}" /></td>`;

          const subjectCells = selectedSubjects
            .map((subject) => {
              if (
                histState.lockedSubjectCells.has(`${studentId}|${subject.id}`)
              ) {
                return `<td class="historical-score-cell"><span class="historical-lock-badge" title="Submitted live grades exist in ${lockBrand}"><i class="fa-solid fa-lock" aria-hidden="true"></i> Live ${lockBrand}</span></td>`;
              }
              const entry = draft.subjects.get(subject.id);
              const scoreVal = entry?.score ?? "";
              const maxVal = entry?.max ?? String(defaultMax);
              return `<td class="historical-score-cell">
                <div class="historical-score-pair">
                  <input class="historical-num-input" type="number" min="0" step="0.01" data-hist-student="${escapeHTML(studentId)}" data-hist-score="${escapeHTML(subject.id)}" value="${escapeHTML(scoreVal)}" placeholder="Score" aria-label="${escapeHTML(subject.name)} score for ${escapeHTML(student.student_name_snapshot)}" />
                  <span class="historical-score-sep">/</span>
                  <input class="historical-max-input" type="number" min="1" step="0.01" data-hist-student="${escapeHTML(studentId)}" data-hist-max="${escapeHTML(subject.id)}" value="${escapeHTML(maxVal)}" aria-label="${escapeHTML(subject.name)} max marks for ${escapeHTML(student.student_name_snapshot)}" />
                </div>
              </td>`;
            })
            .join("");

          const clearDisabled = draft.summaryId ? "" : "disabled";
          return `<tr data-hist-row="${escapeHTML(studentId)}">
            <td>
              <div class="historical-student-name">${escapeHTML(student.student_name_snapshot || "Student")}</div>
              <div class="historical-student-meta">${escapeHTML(student.student_code_snapshot || "—")}</div>
            </td>
            ${attendanceCells}
            <td class="historical-calc-cell" data-hist-rate>${escapeHTML(rateText)}</td>
            ${subjectCells}
            <td class="historical-calc-cell" data-hist-avg>${escapeHTML(avgText)}</td>
            <td>
              <button class="row-button historical-clear-btn" type="button" data-hist-clear="${escapeHTML(studentId)}" ${clearDisabled}>
                Clear
              </button>
            </td>
          </tr>`;
        })
        .join("");

      histTableBody.querySelectorAll("[data-hist-row]").forEach((rowEl) => {
        validateCellInputs(rowEl, rowEl.dataset.histRow);
      });
      saveHistoricalButton.disabled = histState.isSaving;
    };

    const loadHistoricalReferenceData = async () => {
      const activeYear = years.find(
        (year) =>
          String(year.status || "")
            .trim()
            .toLowerCase() === "active",
      );
      histState.activeYear = activeYear || null;

      if (!activeYear) {
        histActiveYearBadge.textContent = "No active academic year";
        histActiveYearBadge.classList.add("is-missing");
        ReportsCommon.populateSelect(histTermSelect, [], {
          placeholder: "No semesters",
        });
        ReportsCommon.populateSelect(histAssessmentSelect, [], {
          placeholder: "No periods",
        });
        setStatusMessage(
          histFeedback,
          "Activate an academic year before entering historical grades or attendance.",
          "error",
        );
        return false;
      }

      histActiveYearBadge.textContent = `${activeYear.year_label} (Active)`;
      histActiveYearBadge.classList.remove("is-missing");

      const yearTerms = terms.filter(
        (term) => term.academic_year_id === activeYear.id,
      );
      const prevTerm = histTermSelect.value;
      ReportsCommon.populateSelect(histTermSelect, yearTerms, {
        placeholder: "Choose semester",
      });
      if (yearTerms.some((term) => term.id === prevTerm)) {
        histTermSelect.value = prevTerm;
      } else if (
        termSelect.value &&
        yearTerms.some((term) => term.id === termSelect.value)
      ) {
        histTermSelect.value = termSelect.value;
      } else if (yearTerms.length) {
        histTermSelect.value = yearTerms[0].id;
      }

      const prevClass = histClassSelect.value;
      ReportsCommon.populateSelect(histClassSelect, allClasses, {
        placeholder: "Choose class",
      });
      if (allClasses.some((cls) => cls.id === prevClass)) {
        histClassSelect.value = prevClass;
      } else if (
        classSelect.value &&
        allClasses.some((cls) => cls.id === classSelect.value)
      ) {
        histClassSelect.value = classSelect.value;
      }

      const [assessmentResult, subjectResult] = await Promise.all([
        client
          .from("assessments")
          .select("id,name,maximum_marks,status,start_date,end_date")
          .eq("school_id", schoolId)
          .or(
            `academic_year_id.eq.${activeYear.id},academic_year_id.is.null`,
          )
          .order("start_date", { ascending: true })
          .order("name", { ascending: true }),
        client
          .from("subjects")
          .select("id,name,status")
          .eq("school_id", schoolId)
          .order("name", { ascending: true }),
      ]);

      if (assessmentResult.error) {
        setStatusMessage(
          histFeedback,
          assessmentResult.error.message || "Could not load assessment periods.",
          "error",
        );
        return false;
      }
      if (subjectResult.error) {
        setStatusMessage(
          histFeedback,
          subjectResult.error.message || "Could not load school subjects.",
          "error",
        );
        return false;
      }

      histState.assessments = (assessmentResult.data || [])
        .filter(
          (item) =>
            String(item.status || "")
              .trim()
              .toLowerCase() !== "deleted",
        )
        .sort(
          (a, b) =>
            getPeriodOrder(a.name) - getPeriodOrder(b.name) ||
            String(a.name || "").localeCompare(String(b.name || ""), undefined, {
              numeric: true,
            }),
        );

      histState.subjects = (subjectResult.data || []).filter(
        (subject) =>
          !subject.status ||
          String(subject.status).trim().toLowerCase() === "active",
      );

      const prevAssessment = histAssessmentSelect.value;
      histAssessmentSelect.replaceChildren(new Option("Choose period", ""));
      for (const assessment of histState.assessments) {
        const statusLabel = assessment.status || "Inactive";
        const maxLabel = Number(assessment.maximum_marks) || 100;
        histAssessmentSelect.add(
          new Option(
            `${assessment.name} (${statusLabel} · Max ${maxLabel})`,
            assessment.id,
          ),
        );
      }

      const mainAssessmentIds = parseAssessmentPeriodIds(assessmentSelect.value);
      if (histState.assessments.some((a) => a.id === prevAssessment)) {
        histAssessmentSelect.value = prevAssessment;
      } else if (
        mainAssessmentIds.length === 1 &&
        histState.assessments.some((a) => a.id === mainAssessmentIds[0])
      ) {
        histAssessmentSelect.value = mainAssessmentIds[0];
      }

      updateDefaultMaxLabel();
      renderSubjectChecklist();
      return true;
    };

    const loadHistoricalEntryGrid = async () => {
      const version = ++histState.loadVersion;
      hideFeedback();
      updateDefaultMaxLabel();
      histState.students = [];
      histState.drafts.clear();
      histState.lockedAttendance.clear();
      histState.lockedSubjectCells.clear();
      histState.assignedSubjectIds.clear();

      if (
        !histState.activeYear ||
        !histTermSelect.value ||
        !histAssessmentSelect.value ||
        !histClassSelect.value
      ) {
        renderEntryTable();
        return;
      }

      const yearId = histState.activeYear.id;
      const termId = histTermSelect.value;
      const assessmentId = histAssessmentSelect.value;
      const classId = histClassSelect.value;
      const selectedAssessment = getSelectedAssessment();
      const selectedAssessmentName = String(selectedAssessment?.name || "")
        .trim()
        .toLowerCase();
      const sameNameAssessmentIds = histState.assessments
        .filter(
          (item) =>
            String(item.name || "")
              .trim()
              .toLowerCase() === selectedAssessmentName,
        )
        .map((item) => item.id);
      const lockAssessmentIds = sameNameAssessmentIds.length
        ? sameNameAssessmentIds
        : [assessmentId];

      histTableBody.innerHTML =
        '<tr><td class="table-message" colspan="6">Loading class students and saved historical records…</td></tr>';
      saveHistoricalButton.disabled = true;

      const [
        enrollmentResult,
        assignmentResult,
        summaryResult,
        liveAttSessionsResult,
        liveGradesResult,
      ] = await Promise.all([
        client
          .from("student_enrollments")
          .select(
            "id,student_id,class_id,enrollment_status,student_name_snapshot,student_code_snapshot,created_at",
          )
          .eq("school_id", schoolId)
          .eq("academic_year_id", yearId)
          .eq("class_id", classId)
          .order("created_at", { ascending: false }),
        client
          .from("teacher_assignments")
          .select("subject_id")
          .eq("school_id", schoolId)
          .eq("academic_year_id", yearId)
          .eq("class_id", classId)
          .ilike("status", "active"),
        client
          .from("historical_academic_summaries")
          .select("id,student_id,present_count,absent_count,notes")
          .eq("school_id", schoolId)
          .eq("academic_year_id", yearId)
          .eq("term_id", termId)
          .eq("assessment_id", assessmentId)
          .eq("class_id", classId),
        client
          .from("attendance")
          .select("id,assessment_id")
          .eq("school_id", schoolId)
          .eq("academic_year_id", yearId)
          .eq("term_id", termId)
          .in("assessment_id", lockAssessmentIds)
          .ilike("status", "submitted"),
        client
          .from("grades")
          .select("id,subject_id,assessment_id")
          .eq("school_id", schoolId)
          .eq("academic_year_id", yearId)
          .eq("term_id", termId)
          .in("assessment_id", lockAssessmentIds)
          .ilike("status", "submitted"),
      ]);

      if (version !== histState.loadVersion) return;

      const queryFailure =
        enrollmentResult.error ||
        assignmentResult.error ||
        summaryResult.error ||
        liveAttSessionsResult.error ||
        liveGradesResult.error;
      if (queryFailure) {
        setStatusMessage(
          histFeedback,
          queryFailure.message || "Could not load historical entry grid.",
          "error",
        );
        histTableBody.innerHTML =
          '<tr><td class="table-message error-message" colspan="6">Could not load records for this selection.</td></tr>';
        return;
      }

      const uniqueStudents = new Map();
      for (const enrollment of enrollmentResult.data || []) {
        if (enrollment.student_id && !uniqueStudents.has(enrollment.student_id)) {
          uniqueStudents.set(enrollment.student_id, enrollment);
        }
      }
      for (const summaryRow of summaryResult.data || []) {
        if (
          summaryRow.student_id &&
          !uniqueStudents.has(summaryRow.student_id)
        ) {
          uniqueStudents.set(summaryRow.student_id, {
            student_id: summaryRow.student_id,
            class_id: classId,
          });
        }
      }

      const resolvedStudents = await resolveRosterIdentity([
        ...uniqueStudents.values(),
      ]);
      if (version !== histState.loadVersion) return;
      resolvedStudents.sort((a, b) =>
        String(a.student_name_snapshot || "").localeCompare(
          String(b.student_name_snapshot || ""),
        ),
      );
      histState.students = resolvedStudents;

      const studentIds = resolvedStudents
        .map((student) => student.student_id)
        .filter(Boolean);
      const summaryIds = (summaryResult.data || [])
        .map((row) => row.id)
        .filter(Boolean);
      const liveAttSessionIds = (liveAttSessionsResult.data || [])
        .map((row) => row.id)
        .filter(Boolean);
      const liveGradeSessions = liveGradesResult.data || [];
      const liveGradeIds = liveGradeSessions
        .map((row) => row.id)
        .filter(Boolean);

      const subjectByGradeId = new Map(
        liveGradeSessions.map((row) => [row.id, row.subject_id]),
      );

      const [histSubjectsResult, liveAttRecordsResult, liveGradeRecordsResult] =
        await Promise.all([
          summaryIds.length
            ? client
                .from("historical_subject_results")
                .select("summary_id,student_id,subject_id,score,maximum_marks,remarks")
                .eq("school_id", schoolId)
                .in("summary_id", summaryIds)
            : Promise.resolve({ data: [], error: null }),
          liveAttSessionIds.length && studentIds.length
            ? client
                .from("attendance_records")
                .select("student_id")
                .eq("school_id", schoolId)
                .in("attendance_id", liveAttSessionIds)
                .in("student_id", studentIds)
            : Promise.resolve({ data: [], error: null }),
          liveGradeIds.length && studentIds.length
            ? client
                .from("grade_records")
                .select("student_id,grade_id")
                .eq("school_id", schoolId)
                .in("grade_id", liveGradeIds)
                .in("student_id", studentIds)
            : Promise.resolve({ data: [], error: null }),
        ]);

      if (version !== histState.loadVersion) return;

      const secondFailure =
        histSubjectsResult.error ||
        liveAttRecordsResult.error ||
        liveGradeRecordsResult.error;
      if (secondFailure) {
        setStatusMessage(
          histFeedback,
          secondFailure.message || "Could not load historical subject rows.",
          "error",
        );
        return;
      }

      for (const row of liveAttRecordsResult.data || []) {
        if (row.student_id) histState.lockedAttendance.add(row.student_id);
      }
      for (const row of liveGradeRecordsResult.data || []) {
        const subjectId = subjectByGradeId.get(row.grade_id);
        if (row.student_id && subjectId) {
          histState.lockedSubjectCells.add(`${row.student_id}|${subjectId}`);
        }
      }

      for (const summaryRow of summaryResult.data || []) {
        const draft = ensureStudentDraft(summaryRow.student_id);
        draft.summaryId = summaryRow.id;
        draft.present =
          summaryRow.present_count > 0 ? String(summaryRow.present_count) : "";
        draft.absent =
          summaryRow.absent_count > 0 ? String(summaryRow.absent_count) : "";
        draft.notes = summaryRow.notes || "";
      }

      const savedSubjectIds = new Set();
      for (const subRow of histSubjectsResult.data || []) {
        const draft = ensureStudentDraft(subRow.student_id);
        draft.subjects.set(subRow.subject_id, {
          score: String(subRow.score),
          max: String(subRow.maximum_marks),
          remarks: subRow.remarks || "",
        });
        savedSubjectIds.add(subRow.subject_id);
      }

      for (const item of assignmentResult.data || []) {
        if (item.subject_id) histState.assignedSubjectIds.add(item.subject_id);
      }

      const activeSubjectIdSet = new Set(histState.subjects.map((s) => s.id));
      const initialSelected = new Set();
      for (const id of histState.assignedSubjectIds) {
        if (activeSubjectIdSet.has(id)) initialSelected.add(id);
      }
      for (const id of savedSubjectIds) {
        if (activeSubjectIdSet.has(id)) initialSelected.add(id);
      }
      if (!initialSelected.size && histState.subjects.length) {
        histState.subjects
          .slice(0, 8)
          .forEach((subject) => initialSelected.add(subject.id));
      }
      histState.selectedSubjectIds = initialSelected;

      renderSubjectChecklist();
      renderEntryTable();
    };

    const handleGridInput = (event) => {
      const target = event.target;
      const studentId = target.dataset.histStudent;
      if (!studentId) return;

      const rowEl = target.closest("[data-hist-row]");
      const draft = ensureStudentDraft(studentId);
      hideFeedback();

      if (target.dataset.histField === "present") {
        draft.present = target.value;
      } else if (target.dataset.histField === "absent") {
        draft.absent = target.value;
      } else if (target.dataset.histScore) {
        const subjectId = target.dataset.histScore;
        const current = draft.subjects.get(subjectId) || {
          score: "",
          max: String(getDefaultMaxMarks()),
          remarks: "",
        };
        current.score = target.value;
        if (!String(current.max || "").trim()) {
          current.max = String(getDefaultMaxMarks());
        }
        draft.subjects.set(subjectId, current);
      } else if (target.dataset.histMax) {
        const subjectId = target.dataset.histMax;
        const current = draft.subjects.get(subjectId) || {
          score: "",
          max: String(getDefaultMaxMarks()),
          remarks: "",
        };
        current.max = target.value;
        draft.subjects.set(subjectId, current);
      }

      if (rowEl) {
        const rateEl = rowEl.querySelector("[data-hist-rate]");
        if (rateEl && !histState.lockedAttendance.has(studentId)) {
          rateEl.textContent = computeAttendanceRateText(
            draft.present,
            draft.absent,
          );
        }
        const avgEl = rowEl.querySelector("[data-hist-avg]");
        if (avgEl) {
          avgEl.textContent = computeStudentAverageText(
            draft,
            getSelectedSubjects(),
          );
        }
        validateCellInputs(rowEl, studentId);
      }
    };

    const saveHistoricalBatch = async () => {
      if (histState.isSaving) return;
      hideFeedback();

      if (
        !histState.activeYear ||
        !histTermSelect.value ||
        !histAssessmentSelect.value ||
        !histClassSelect.value
      ) {
        setStatusMessage(
          histFeedback,
          "Select a semester, assessment period, and class first.",
          "error",
        );
        return;
      }

      const defaultMax = getDefaultMaxMarks();
      const entries = [];

      for (const student of histState.students) {
        const studentId = student.student_id;
        const studentName = student.student_name_snapshot || "Student";
        const draft = histState.drafts.get(studentId);
        if (!draft) continue;

        const attLocked = histState.lockedAttendance.has(studentId);
        let presentCount = 0;
        let absentCount = 0;
        if (!attLocked) {
          const pStr = String(draft.present ?? "").trim();
          const aStr = String(draft.absent ?? "").trim();
          if (pStr && !/^\d+$/.test(pStr)) {
            setStatusMessage(
              histFeedback,
              `Present days for ${studentName} must be a whole number 0 or higher.`,
              "error",
            );
            return;
          }
          if (aStr && !/^\d+$/.test(aStr)) {
            setStatusMessage(
              histFeedback,
              `Absent days for ${studentName} must be a whole number 0 or higher.`,
              "error",
            );
            return;
          }
          presentCount = pStr ? Number(pStr) : 0;
          absentCount = aStr ? Number(aStr) : 0;
        }

        const subjectEntries = [];
        for (const [subjectId, subEntry] of draft.subjects.entries()) {
          if (histState.lockedSubjectCells.has(`${studentId}|${subjectId}`)) {
            continue;
          }
          const scoreStr = String(subEntry.score ?? "").trim();
          if (!scoreStr) continue;
          const score = Number(scoreStr);
          const max = Number(String(subEntry.max ?? "").trim() || defaultMax);
          if (!Number.isFinite(max) || max <= 0) {
            const subName =
              histState.subjects.find((s) => s.id === subjectId)?.name ||
              "a subject";
            setStatusMessage(
              histFeedback,
              `Maximum marks for ${studentName} in ${subName} must be greater than 0.`,
              "error",
            );
            return;
          }
          if (!Number.isFinite(score) || score < 0 || score > max) {
            const subName =
              histState.subjects.find((s) => s.id === subjectId)?.name ||
              "a subject";
            setStatusMessage(
              histFeedback,
              `Score for ${studentName} in ${subName} must be between 0 and ${max}.`,
              "error",
            );
            return;
          }
          subjectEntries.push({
            subject_id: subjectId,
            score,
            maximum_marks: max,
            remarks: subEntry.remarks || null,
          });
        }

        const hasData =
          presentCount > 0 || absentCount > 0 || subjectEntries.length > 0;
        if (!hasData && !draft.summaryId) continue;

        entries.push({
          student_id: studentId,
          present_count: presentCount,
          absent_count: absentCount,
          notes: draft.notes || null,
          subjects: subjectEntries,
        });
      }

      if (!entries.length) {
        setStatusMessage(
          histFeedback,
          "Enter at least one student score or attendance total before saving.",
          "error",
        );
        return;
      }

      histState.isSaving = true;
      saveHistoricalButton.disabled = true;
      setStatusMessage(histFeedback, "Saving historical records…");

      try {
        let totalSavedSummaries = 0;
        let totalDeletedSummaries = 0;
        let totalSavedSubjects = 0;

        for (let offset = 0; offset < entries.length; offset += 100) {
          const { data, error } = await client.rpc(
            "save_historical_academic_batch",
            {
              p_batch: {
                school_id: schoolId,
                class_id: histClassSelect.value,
                academic_year_id: histState.activeYear.id,
                term_id: histTermSelect.value,
                assessment_id: histAssessmentSelect.value,
                entries: entries.slice(offset, offset + 100),
              },
            },
          );
          if (error) throw error;
          totalSavedSummaries += Number(data?.saved_summaries || 0);
          totalDeletedSummaries += Number(data?.deleted_summaries || 0);
          totalSavedSubjects += Number(data?.saved_subjects || 0);
        }

        histState.needsRosterRefresh = true;
        await loadHistoricalEntryGrid();
        const parts = [];
        if (totalSavedSummaries > 0) {
          parts.push(
            `Saved ${totalSavedSummaries} student record${totalSavedSummaries === 1 ? "" : "s"} (${totalSavedSubjects} subject score${totalSavedSubjects === 1 ? "" : "s"})`,
          );
        }
        if (totalDeletedSummaries > 0) {
          parts.push(
            `Cleared ${totalDeletedSummaries} empty summary${totalDeletedSummaries === 1 ? "" : "ies"}`,
          );
        }
        setStatusMessage(
          histFeedback,
          `${parts.join(" · ") || "Historical records updated"}. No notifications were sent.`,
          "success",
        );
      } catch (error) {
        console.error("Could not save historical academic batch:", error);
        setStatusMessage(
          histFeedback,
          error?.message || "Could not save historical records.",
          "error",
        );
      } finally {
        histState.isSaving = false;
        saveHistoricalButton.disabled = histState.students.length === 0;
      }
    };

    const clearStudentSummary = async (studentId) => {
      const draft = histState.drafts.get(studentId);
      if (!draft?.summaryId || histState.isSaving) return;
      const student = histState.students.find((s) => s.student_id === studentId);
      const confirmed = await confirmReportSend(
        "Clear historical record?",
        `Remove all saved historical scores and attendance for ${student?.student_name_snapshot || "this student"} in ${getSelectedAssessment()?.name || "this assessment period"}?`,
      );
      if (!confirmed) return;

      hideFeedback();
      try {
        const { error } = await client.rpc("delete_historical_academic_summary", {
          p_summary_id: draft.summaryId,
        });
        if (error) throw error;
        histState.needsRosterRefresh = true;
        await loadHistoricalEntryGrid();
        setStatusMessage(
          histFeedback,
          `Removed historical record for ${student?.student_name_snapshot || "student"}.`,
          "success",
        );
      } catch (error) {
        console.error("Could not clear historical summary:", error);
        setStatusMessage(
          histFeedback,
          error?.message || "Could not remove historical record.",
          "error",
        );
      }
    };

    openHistoricalButton.addEventListener("click", async () => {
      hideFeedback();
      historicalModal.hidden = false;
      document.body.classList.add("report-modal-open");
      const loaded = await loadHistoricalReferenceData();
      if (loaded) await loadHistoricalEntryGrid();
    });

    closeHistoricalButton?.addEventListener("click", closeHistoricalModal);
    historicalModal.addEventListener("click", (event) => {
      if (event.target.hasAttribute("data-close-historical")) {
        closeHistoricalModal();
      }
    });

    [histTermSelect, histAssessmentSelect, histClassSelect].forEach((select) =>
      select?.addEventListener("change", () => {
        loadHistoricalEntryGrid();
      }),
    );

    histStudentSearch?.addEventListener("input", () => {
      renderEntryTable();
    });

    histSubjectChecklist?.addEventListener("change", (event) => {
      const box = event.target.closest("[data-hist-subject]");
      if (!box) return;
      const subjectId = box.dataset.histSubject;
      if (box.checked) {
        histState.selectedSubjectIds.add(subjectId);
      } else {
        histState.selectedSubjectIds.delete(subjectId);
      }
      box
        .closest(".historical-subject-chip")
        ?.classList.toggle("is-selected", box.checked);
      updateSubjectFilter();
      renderEntryTable();
    });

    histSelectAssignedButton?.addEventListener("click", () => {
      if (histState.assignedSubjectIds.size) {
        histState.selectedSubjectIds = new Set(histState.assignedSubjectIds);
      } else {
        histState.selectedSubjectIds = new Set(
          histState.subjects.slice(0, 8).map((s) => s.id),
        );
      }
      renderSubjectChecklist();
      renderEntryTable();
    });

    histSelectAllButton?.addEventListener("click", () => {
      histState.selectedSubjectIds = new Set(
        histState.subjects.map((subject) => subject.id),
      );
      renderSubjectChecklist();
      renderEntryTable();
    });

    histClearSubjectsButton?.addEventListener("click", () => {
      histState.selectedSubjectIds.clear();
      renderSubjectChecklist();
      renderEntryTable();
    });

    histTableBody?.addEventListener("input", handleGridInput);
    histTableBody?.addEventListener("click", (event) => {
      const clearBtn = event.target.closest("[data-hist-clear]");
      if (!clearBtn) return;
      clearStudentSummary(clearBtn.dataset.histClear);
    });

    saveHistoricalButton?.addEventListener("click", saveHistoricalBatch);

    function closeHistoricalModal() {
      histState.loadVersion += 1;
      historicalModal.hidden = true;
      if (!modal || modal.hidden) {
        document.body.classList.remove("report-modal-open");
      }
      if (histState.needsRosterRefresh) {
        histState.needsRosterRefresh = false;
        loadRoster();
      }
    }
  }

  function escapeHTML(value) {
    return ReportsCommon.escapeHTML(value ?? "");
  }
});
