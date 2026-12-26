document.addEventListener("DOMContentLoaded", async () => {
  const auth = await ReportsCommon.initAuth();
  if (!auth) return;

  const client = window.supabaseClient || supabaseClient;
  const schoolId = auth.profile?.school_id;
  const yearSelect = document.getElementById("reportYear");
  const termSelect = document.getElementById("reportTerm");
  const assessmentSelect = document.getElementById("reportAssessment");
  const classSelect = document.getElementById("reportClass");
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
  const PAGE_SIZE = 40;

  let years = [];
  let terms = [];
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
    if (event.key === "Escape" && !modal.hidden && !confirmSendDialog?.open)
      closeReport();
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
        .select("id,student_id,profiles(full_name)")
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
      };
    });
  }

  function filterRoster() {
    const search = searchInput.value.trim().toLocaleLowerCase();
    rosterStudents = search
      ? allRosterStudents.filter((student) =>
          `${student.student_name_snapshot || ""} ${student.student_code_snapshot || ""}`
            .toLocaleLowerCase()
            .includes(search),
        )
      : [...allRosterStudents];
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
    renderRoster();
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
        return `<tr>
        <td class="select-col">
          <input type="checkbox" data-select-student="${escapeHTML(student.student_id)}" aria-label="Select ${escapeHTML(name)}" ${checked} ${disabled} />
        </td>
        <td><span class="student-name">${escapeHTML(name)}</span></td>
        <td>${escapeHTML(code)}</td>
        <td>${escapeHTML(student.classes?.name || "—")}</td>
        <td><span class="status-pill">${escapeHTML(status)}</span></td>
        <td><span class="status-pill ${sentClass}">${escapeHTML(sentLabel)}</span></td>
        <td><button class="row-button" type="button" data-report-student="${escapeHTML(student.student_id)}"><i class="fa-solid fa-eye"></i> Preview</button> <button class="row-button" type="button" data-report-student="${escapeHTML(student.student_id)}" data-print="true"><i class="fa-solid fa-print"></i> ${actionLabel}</button> <button class="row-button" type="button" data-report-history="${escapeHTML(student.student_id)}"><i class="fa-solid fa-clock-rotate-left"></i> Sent reports</button></td>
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
    const [schoolData, gradesResult, attendanceResult, identityResult] =
      await Promise.all([
        preloadedSchool
          ? Promise.resolve(preloadedSchool)
          : loadSchoolProfile(),
        loadStudentGrades(filters),
        loadStudentAttendance(filters),
        loadStudentIdentity(student),
      ]);
    if (gradesResult.error) throw gradesResult.error;
    if (attendanceResult.error) throw attendanceResult.error;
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

  async function loadStudentAttendance({ yearId, termId, classId, studentId }) {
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
    const matchingSessions = new Map();
    const idBatchSize = 100;
    for (let offset = 0; offset < sessionIds.length; offset += idBatchSize) {
      let query = client
        .from("attendance")
        .select("id,date,period_id")
        .in("id", sessionIds.slice(offset, offset + idBatchSize))
        .eq("school_id", schoolId)
        .eq("academic_year_id", yearId)
        .ilike("status", "submitted")
        .order("date", { ascending: true });
      if (classId) query = query.eq("class_id", classId);
      if (termId) query = query.eq("term_id", termId);
      const { data, error } = await query;
      if (error) return { data: null, error };
      (data || []).forEach((session) =>
        matchingSessions.set(session.id, session.date),
      );
    }

    return {
      data: marks
        .filter((mark) => matchingSessions.has(mark.attendance_id))
        .map((mark) => ({
          date: matchingSessions.get(mark.attendance_id),
          status: mark.status,
        })),
      error: null,
    };
  }

  function renderReport(
    student,
    school,
    gradeRows,
    attendanceRows,
    yearLabel,
    termLabel,
    assessmentLabel,
    reportTitle,
  ) {
    const assessments = new Map();
    const subjects = new Map();
    const getTermLabel = (termId) =>
      terms.find((term) => term.id === termId)?.name || "Unassigned term";
    for (const row of gradeRows) {
      const grade = row.grades || {};
      const subjectName = grade.subjects?.name || "Subject";
      const assessment = grade.assessments || {};
      const assessmentName = assessment.name || "Assessment";
      const termKey = termSelect.value
        ? grade.term_id || "no-term"
        : getTermLabel(grade.term_id).toLowerCase();
      const assessmentId = `${termKey}:${assessmentName.trim().toLowerCase()}`;
      const category = grade.assessment_categories || {};
      if (!assessments.has(assessmentId))
        assessments.set(assessmentId, {
          id: assessmentId,
          assessmentId: grade.assessment_id || null,
          termId: grade.term_id,
          termLabel: getTermLabel(grade.term_id),
          name: assessmentName,
          max: Number(assessment.maximum_marks) || 0,
        });
      const subjectKey = grade.subject_id || subjectName;
      if (!subjects.has(subjectKey))
        subjects.set(subjectKey, { name: subjectName, assessments: new Map() });
      const subjectAssessments = subjects.get(subjectKey).assessments;
      if (!subjectAssessments.has(assessmentId))
        subjectAssessments.set(assessmentId, {
          score: 0,
          categoryMax: 0,
          remarks: [],
        });
      const cell = subjectAssessments.get(assessmentId);
      if (
        row.score !== null &&
        row.score !== undefined &&
        Number.isFinite(Number(row.score))
      )
        cell.score += Number(row.score);
      if (Number(category.marks) > 0)
        cell.categoryMax += Number(category.marks);
      if (row.remarks?.trim()) cell.remarks.push(row.remarks.trim());
    }

    const periodNumber = (name) => {
      const match = String(name).match(
        /(?:^|\D)(\d+)(?:st|nd|rd|th)?\s*period/i,
      );
      return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
    };
    const termOrder = (termId) => {
      const term = terms.find((item) => item.id === termId);
      const ordinal = String(term?.name || "").match(
        /(?:^|\D)(\d+)(?:st|nd|rd|th)\s*(?:semester|term)/i,
      );
      if (ordinal) return Number(ordinal[1]);
      return term?.start_date
        ? new Date(`${term.start_date}T00:00:00`).getTime()
        : Number.MAX_SAFE_INTEGER;
    };
    const assessmentList = [...assessments.values()].sort(
      (a, b) =>
        termOrder(a.termId) - termOrder(b.termId) ||
        periodNumber(a.name) - periodNumber(b.name) ||
        a.name.localeCompare(b.name, undefined, { numeric: true }),
    );
    const assessmentGroups = [];
    for (const assessment of assessmentList) {
      const groupKey = termSelect.value
        ? assessment.termId || "no-term"
        : assessment.termLabel.toLowerCase();
      let group = assessmentGroups.find((item) => item.key === groupKey);
      if (!group) {
        group = {
          key: groupKey,
          label: termSelect.value ? "Assessment periods" : assessment.termLabel,
          count: 0,
        };
        assessmentGroups.push(group);
      }
      group.count += 1;
    }
    const resultCells = [];
    let overallAverage = null;
    if (assessmentList.length && subjects.size) {
      const allAssessmentPercentages = [];
      for (const [
        subjectId,
        { name: subjectName, assessments: marksByAssessment },
      ] of subjects) {
        for (const assessment of assessmentList) {
          const value = marksByAssessment.get(assessment.id);
          if (!value) continue;
          const max = assessment.max || value.categoryMax;
          const pct = max > 0 ? (value.score / max) * 100 : null;
          if (Number.isFinite(pct)) {
            allAssessmentPercentages.push(pct);
          }
          resultCells.push({
            subject_id: subjectId,
            subject_name: subjectName,
            column_key: assessment.id,
            assessment_id: assessment.assessmentId,
            assessment_name: assessment.name,
            term_id: assessment.termId || null,
            score: value.score,
            maximum_marks: max || null,
            percentage: Number.isFinite(pct) ? pct : null,
            remarks: [...value.remarks],
          });
        }
      }
      overallAverage = allAssessmentPercentages.length
        ? allAssessmentPercentages.reduce((sum, value) => sum + value, 0) /
          allAssessmentPercentages.length
        : null;
    }

    const attendanceStatuses = attendanceRows.map((record) =>
      String(record.status || "unmarked")
        .trim()
        .toLowerCase(),
    );
    const presentCount = attendanceStatuses.filter(
      (status) => status === "present",
    ).length;
    const absentCount = attendanceStatuses.filter(
      (status) => status === "absent",
    ).length;

    const address = [school.address, school.city, school.country]
      .filter(Boolean)
      .join(", ");
    const className = student.classes?.name || "—";
    return {
      data: {
        format_version: 1,
        school: {
          name: school.school_name || "School",
          motto: school.school_motto || null,
          logo_url: school.logo_url || null,
          address,
        },
        student: {
          name: student.student_name_snapshot || "Student",
          code: student.student_code_snapshot || null,
          class_name: className,
          enrollment_status: student.enrollment_status || "Enrolled",
        },
        period: {
          year_label: yearLabel,
          term_label: termLabel,
          assessment_label: assessmentLabel,
        },
        title: reportTitle,
        columns: assessmentList.map((assessment) => ({
          key: assessment.id,
          name: assessment.name,
        })),
        column_groups: assessmentGroups.map(({ label, count }) => ({
          label,
          count,
        })),
        subjects: [...subjects.entries()].map(([id, subject]) => ({
          id,
          name: subject.name,
        })),
        grades: resultCells,
        overall_average: overallAverage,
        attendance: {
          present: presentCount,
          absent: absentCount,
          total_marks: attendanceRows.length,
        },
      },
    };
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
    document.body.classList.remove("report-modal-open");
    activeStudent = null;
  }

  function escapeHTML(value) {
    return ReportsCommon.escapeHTML(value ?? "");
  }
});
