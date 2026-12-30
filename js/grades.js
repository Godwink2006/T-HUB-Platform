let activeAcademicYearId = null;
let activeTermId = null;
let activeAssessment = null;
let currentGradeSession = null;
let currentEditGradeId = null;
let gradesListRequestId = 0;
let gradeSearchDebounceTimer = null;
let gradebookRequestId = 0;
let lastRenderedGradebookKey = null;
let lastRequestedGradebookKey = null;
const gradebookCache = new Map();
const gradebookPendingKeys = new Map();
let selectedGradebookStudentId = "";
let currentGradebookSummary = null;
const GRADES_PAGE_SIZE = 30;
let gradesListOffset = 0;
let gradesListHasMore = false;
let gradesPageLoading = false;
let gradesReloadRequested = false;
const selectedGradeDraftIds = new Set();
let gradesViewerRole = "";
let currentRenderedGradeSessions = [];

function invalidateGradebookCache() {
  gradebookCache.clear();
  gradebookPendingKeys.clear();
  lastRenderedGradebookKey = null;
  lastRequestedGradebookKey = null;
  gradebookRequestId += 1;
}

document.addEventListener("DOMContentLoaded", async () => {
  initGradeModalEventListeners();
  initGradeFormListeners();

  await loadAcademicContext();
  await populateClassOptions();
});

function openModal(modalEl) {
  if (!modalEl) return;
  modalEl.style.display = "flex";
  if (typeof lockBodyScroll === "function") lockBodyScroll();
}

function closeModal(modalEl) {
  if (!modalEl) return;
  modalEl.style.display = "none";
  if (typeof unLockBodyScroll === "function") unLockBodyScroll();
}

let isGradeModalListenersInitialized = false;

function initGradeModalEventListeners() {
  if (isGradeModalListenersInitialized) return;
  isGradeModalListenersInitialized = true;

  const gradeModal = document.getElementById("gradeModal");
  const enterGradeModal = document.getElementById("enterGradeModal");
  const viewGradeModal = document.getElementById("viewGradeModal");
  const editGradeModal = document.getElementById("editGradeModal");

  document.getElementById("addGrade")?.addEventListener("click", async () => {
    resetGradeModal();
    if (typeof openModal === "function") openModal(gradeModal);

    await populateClassOptions();
    await loadAssessmentCategories();
  });

  document
    .getElementById("closeGradeModal")
    .addEventListener("click", () => closeModal(gradeModal));
  document
    .getElementById("cancelGradeModal")
    .addEventListener("click", () => closeModal(gradeModal));

  document
    .getElementById("loadEnterGrade")
    ?.addEventListener("click", handleLoadStudents);

  document
    .getElementById("closeEnterGradeModal")
    ?.addEventListener("click", () => closeModal(enterGradeModal));
  document
    .getElementById("cancelEnterGradeModal")
    ?.addEventListener("click", () => closeModal(enterGradeModal));

  document
    .getElementById("closeViewGradeModal")
    ?.addEventListener("click", () => closeModal(viewGradeModal));
  document
    .getElementById("closeViewBtn")
    ?.addEventListener("click", () => closeModal(viewGradeModal));

  document
    .getElementById("closeEditGradeModal")
    ?.addEventListener("click", () => closeModal(editGradeModal));
  document
    .getElementById("cancelEditGradeModal")
    ?.addEventListener("click", () => closeModal(editGradeModal));

  document.addEventListener("click", (e) => {
    const viewBtn = e.target.closest(".view");
    const editBtn = e.target.closest(".edit");

    if (viewBtn) {
      const gradeId =
        viewBtn.dataset.gradeId || viewBtn.closest("tr")?.dataset.gradeId;

      if (gradeId) {
        if (typeof handleViewGrades === "function") {
          handleViewGrades(gradeId);
        }
        if (typeof openModal === "function") openModal(viewGradeModal);
      }
    }

    if (editBtn) {
      const gradeId =
        editBtn.dataset.gradeId || editBtn.closest("tr")?.dataset.gradeId;

      if (gradeId) {
        if (typeof handleEditGrades === "function") {
          handleEditGrades(gradeId);
        }
        if (typeof openModal === "function") openModal(editGradeModal);
      }
    }
  });

  window.addEventListener("click", (e) => {
    if (e.target === gradeModal) closeModal(gradeModal);
    if (e.target === enterGradeModal) closeModal(enterGradeModal);
    if (e.target === viewGradeModal) closeModal(viewGradeModal);
    if (e.target === editGradeModal) closeModal(editGradeModal);
  });

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    [editGradeModal, enterGradeModal, viewGradeModal, gradeModal].forEach(
      (modalEl) => {
        if (modalEl && modalEl.style.display === "flex") {
          closeModal(modalEl);
        }
      },
    );
  });
}

function resetGradeModal() {
  const form =
    document.getElementById("gradeForm") ||
    document.getElementById("gradeSetupForm");
  if (form) form.reset();

  const classSelect =
    document.getElementById("gradesClassSelect") ||
    document.getElementById("gradeClassSelect");
  if (classSelect) {
    classSelect.value = "";
  }

  const subjectSelect = document.getElementById("gradeSubjectSelect");
  if (subjectSelect) {
    subjectSelect.innerHTML = `<option value="">Select Subject</option>`;
    subjectSelect.disabled = true;
  }

  const categorySelect = document.getElementById(
    "gradeAssessmentCategorySelect",
  );
  if (categorySelect) {
    categorySelect.value = "";
  }
}

function initGradeFormListeners() {
  const classSelect =
    document.getElementById("gradesClassSelect") ||
    document.getElementById("gradeClassSelect");

  if (classSelect && !classSelect.dataset.listenerBound) {
    classSelect.addEventListener("change", (e) => {
      handleClassSelectChange(e.target.value);
    });
    classSelect.dataset.listenerBound = "true";
  }
}

async function populateClassOptions() {
  const classSelect = document.getElementById("gradesClassSelect");
  if (!classSelect) return;

  const selectedValue = classSelect.value;

  try {
    const client = window.supabaseClient || supabaseClient;
    const {
      data: { user },
    } = await client.auth.getUser();
    if (!user) return;

    const { data: profile } = await client
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .maybeSingle();

    const role = profile?.role;
    let classesList = [];

    if (role === "admin") {
      const { data: allClasses, error } = await client
        .from("classes")
        .select("id, name")
        .ilike("status", "active")
        .order("name", { ascending: true });
      if (error) throw error;
      classesList = allClasses || [];
    } else {
      let query = client
        .from("teacher_assignments")
        .select("class_id, classes(id, name, status)")
        .eq("teacher_id", user.id)
        .ilike("status", "active");

      const activeYearId = window.activeAcademicYearId || activeAcademicYearId;
      if (activeYearId) {
        query = query.eq("academic_year_id", activeYearId);
      }

      const { data: assignments, error } = await query;
      if (error) throw error;

      classesList = [
        ...new Map(
          (assignments || [])
            .filter(
              (a) =>
                a.classes &&
                (!a.classes.status ||
                  a.classes.status.toLowerCase() === "active"),
            )
            .map((a) => [a.classes.id, a.classes]),
        ).values(),
      ];

      classesList.sort((a, b) => a.name.localeCompare(b.name));
    }

    if (classesList.length === 0) {
      classSelect.innerHTML = `<option value="">${role === "teacher" ? "No active class assignments" : "No classes available"}</option>`;
      classSelect.disabled = true;
    } else {
      classSelect.disabled = false;
      classSelect.innerHTML = `<option value="">Select Class</option>`;

      classesList.forEach((cls) => {
        const opt = document.createElement("option");
        opt.value = cls.id;
        opt.textContent = cls.name;
        classSelect.appendChild(opt);
      });
    }

    if (selectedValue) {
      classSelect.value = selectedValue;
    }

    if (
      !classSelect.dataset.listenersBound &&
      typeof initGradeFormListeners === "function"
    ) {
      initGradeFormListeners();
      classSelect.dataset.listenersBound = "true";
    }
  } catch (err) {
    console.error("Error populating class options:", err);
    classSelect.innerHTML = `<option value="">Error loading classes</option>`;
  }
}

async function handleClassSelectChange(classId) {
  const subjectSelect = document.getElementById("gradeSubjectSelect");
  if (!subjectSelect) return;

  subjectSelect.innerHTML = `<option value="">Select Subject</option>`;
  subjectSelect.disabled = true;

  if (!classId) return;

  try {
    const client = window.supabaseClient || supabaseClient;
    const {
      data: { user },
    } = await client.auth.getUser();

    if (!user) return;

    const { data: profile } = await client
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .maybeSingle();

    const role = profile?.role;
    const subjectMap = new Map();

    if (role === "admin") {
      let assignedQuery = client
        .from("teacher_assignments")
        .select("subject_id, subjects(id, name, status)")
        .eq("class_id", classId)
        .ilike("status", "active");

      const activeYearId = window.activeAcademicYearId || activeAcademicYearId;
      if (activeYearId) {
        assignedQuery = assignedQuery.eq("academic_year_id", activeYearId);
      }

      const { data: assignedData, error: assignedErr } = await assignedQuery;
      if (assignedErr) console.error("Admin subject query error:", assignedErr);

      (assignedData || []).forEach((item) => {
        if (
          item.subjects?.id &&
          (!item.subjects.status ||
            item.subjects.status.toLowerCase() === "active")
        ) {
          subjectMap.set(item.subjects.id, item.subjects.name);
        }
      });

      if (subjectMap.size === 0) {
        const { data: allSubjects } = await client
          .from("subjects")
          .select("id, name")
          .ilike("status", "active")
          .order("name", { ascending: true });

        (allSubjects || []).forEach((s) => subjectMap.set(s.id, s.name));
      }
    } else {
      let teacherQuery = client
        .from("teacher_assignments")
        .select("subject_id, subjects(id, name, status)")
        .eq("class_id", classId)
        .eq("teacher_id", user.id)
        .ilike("status", "active");

      const activeYearId = window.activeAcademicYearId || activeAcademicYearId;
      if (activeYearId) {
        teacherQuery = teacherQuery.eq("academic_year_id", activeYearId);
      }

      const { data: teacherData, error: teacherErr } = await teacherQuery;
      if (teacherErr) console.error("Teacher subject query error:", teacherErr);

      (teacherData || []).forEach((item) => {
        if (
          item.subjects?.id &&
          (!item.subjects.status ||
            item.subjects.status.toLowerCase() === "active")
        ) {
          subjectMap.set(item.subjects.id, item.subjects.name);
        }
      });
    }

    if (subjectMap.size === 0) {
      subjectSelect.innerHTML = `<option value="">No subjects assigned</option>`;
      return;
    }

    const sortedSubjects = Array.from(subjectMap.entries()).sort((a, b) =>
      a[1].localeCompare(b[1]),
    );

    sortedSubjects.forEach(([subjectId, subjectName]) => {
      const opt = document.createElement("option");
      opt.value = subjectId;
      opt.textContent = subjectName;
      subjectSelect.appendChild(opt);
    });

    subjectSelect.disabled = false;
  } catch (err) {
    console.error("Error in handleClassSelectChange:", err);
    subjectSelect.innerHTML = `<option value="">Error loading subjects</option>`;
  }
}

let activeAssessmentCategories = [];

async function loadAssessmentCategories() {
  const assessmentSelect = document.getElementById(
    "gradeAssessmentCategorySelect",
  );
  if (!assessmentSelect) return;

  assessmentSelect.innerHTML = `<option value="">Select Category</option>`;

  try {
    const client = window.supabaseClient || supabaseClient;

    const { data: categories, error } = await client
      .from("assessment_categories")
      .select("id, name, marks")
      .ilike("status", "active")
      .order("name", { ascending: true });

    if (error) {
      console.error("Error fetching assessment categories:", error);
      assessmentSelect.innerHTML = `<option value="">Error loading categories</option>`;
      return;
    }

    if (!categories || categories.length === 0) {
      assessmentSelect.innerHTML = `<option value="">No categories found</option>`;
      return;
    }

    activeAssessmentCategories = categories;
    window.activeAssessmentCategories = categories;
    window.activeCategories = categories;

    assessmentSelect.innerHTML = `<option value="">Select Category</option>`;

    categories.forEach((cat) => {
      const opt = document.createElement("option");
      opt.value = cat.id;

      if (cat.marks != null) {
        opt.dataset.marks = cat.marks;
      }

      const marksLabel = cat.marks ? ` (${cat.marks} Marks)` : "";
      opt.textContent = `${cat.name}${marksLabel}`;
      assessmentSelect.appendChild(opt);
    });
  } catch (err) {
    console.error("Error in loadAssessmentCategories:", err);
    assessmentSelect.innerHTML = `<option value="">Error loading categories</option>`;
  }
}

function populateAssessmentDropdown(assessments) {
  const select = document.getElementById("enterGradeModalCategoryPeriod");
  if (!select) return;

  if (!Array.isArray(assessments)) return;

  assessments.forEach((item) => {
    const opt = document.createElement("option");
    opt.value = item.id;
    opt.textContent = `${item.name} (${item.maximum_marks ?? 0} marks)`;

    if (item.maximum_marks != null) {
      opt.dataset.marks = item.maximum_marks;
    }

    select.appendChild(opt);
  });
}

async function loadAcademicContext() {
  try {
    const client = window.supabaseClient || supabaseClient;

    const [yearRes, termRes, assessmentRes] = await Promise.all([
      client
        .from("academic_years")
        .select("id, year_label")
        .ilike("status", "Active")
        .maybeSingle(),

      client
        .from("terms")
        .select("id, name")
        .ilike("status", "Active")
        .maybeSingle(),

      client
        .from("assessments")
        .select("id, name, maximum_marks")
        .ilike("status", "Active")
        .order("name", { ascending: true }),
    ]);

    if (yearRes.data) {
      window.activeAcademicYearId = yearRes.data.id;
      window.activeAcademicYearLabel = yearRes.data.year_label;
    }

    if (termRes.data) {
      window.activeTermId = termRes.data.id;
      window.activeTermLabel = termRes.data.name;
    }

    if (assessmentRes.data) {
      window.activeAssessment = assessmentRes.data;
    }
  } catch (err) {
    console.error("Error loading academic context for grades:", err);
    if (typeof showToast === "function") {
      showToast("Failed to load active academic context.", "error");
    }
  }
}

async function handleLoadStudents(e) {
  if (e) e.preventDefault();
  setGradeModalFeedback("gradeSetupFeedback");

  const loadBtn = document.getElementById("loadEnterGrade");
  const originalBtnText = loadBtn
    ? loadBtn.textContent.trim()
    : "Load Students";

  const classSelect =
    document.getElementById("gradesClassSelect") ||
    document.getElementById("gradeClassSelect");
  const subjectSelect = document.getElementById("gradeSubjectSelect");
  const categorySelect = document.getElementById(
    "gradeAssessmentCategorySelect",
  );

  if (!classSelect || !classSelect.value || classSelect.value.trim() === "") {
    const message = "Select a class before loading students.";
    setGradeModalFeedback("gradeSetupFeedback", message);
    showToast(message, "error");
    return;
  }

  if (
    !subjectSelect ||
    !subjectSelect.value ||
    subjectSelect.value.trim() === ""
  ) {
    const message = "Select a subject for this class before loading students.";
    setGradeModalFeedback("gradeSetupFeedback", message);
    showToast(message, "error");
    return;
  }

  if (
    !categorySelect ||
    !categorySelect.value ||
    categorySelect.value.trim() === ""
  ) {
    const message = "Select an assessment category before loading students.";
    setGradeModalFeedback("gradeSetupFeedback", message);
    showToast(message, "error");
    return;
  }

  if (loadBtn) {
    loadBtn.disabled = true;
    loadBtn.textContent = "Loading Students...";
  }

  try {
    const classId = classSelect.value;
    const className = classSelect.options[classSelect.selectedIndex].text;

    const subjectId = subjectSelect.value;
    const subjectName = subjectSelect.options[subjectSelect.selectedIndex].text;

    const categoryId = categorySelect.value;
    const categoryName =
      categorySelect.options[categorySelect.selectedIndex].text;

    const assessmentsList = window.activeAssessment || activeAssessment || [];
    const selectedAssessment =
      Array.isArray(assessmentsList) && assessmentsList.length > 0
        ? assessmentsList[0]
        : null;

    const assessmentId = selectedAssessment ? selectedAssessment.id : null;
    const assessmentName = selectedAssessment ? selectedAssessment.name : "";

    if (!assessmentId) {
      const message = "No active assessment period is available for this term. Create or activate an assessment period before entering grades.";
      setGradeModalFeedback("gradeSetupFeedback", message);
      showToast(message, "error");
      return;
    }

    const categoriesList =
      window.activeCategories || window.activeAssessmentCategories || [];

    const selectedCategory = categoriesList.find((c) => c.id === categoryId);

    const selectedCategoryOption =
      categorySelect.options[categorySelect.selectedIndex];

    let gradeCreatorMarkup;
    try {
      const client = window.supabaseClient || supabaseClient;
      gradeCreatorMarkup = await getCurrentGradeActorMarkup(client);
    } catch (err) {
      console.error("Error loading grade creator identity:", err);
      const message = `Unable to load your profile details: ${err?.message || "Check your connection and sign-in, then try again."}`;
      setGradeModalFeedback("gradeSetupFeedback", message);
      showToast(message, "error");
      return;
    }

    const periodMax =
      selectedAssessment && selectedAssessment.maximum_marks != null
        ? Number(selectedAssessment.maximum_marks)
        : Infinity;

    const categoryMax =
      selectedCategory && selectedCategory.marks != null
        ? Number(selectedCategory.marks)
        : selectedCategoryOption && selectedCategoryOption.dataset.marks
          ? Number(selectedCategoryOption.dataset.marks)
          : Infinity;

    const effectiveMaxMarks = Math.min(periodMax, categoryMax);
    const finalMaxMarks = isFinite(effectiveMaxMarks)
      ? effectiveMaxMarks
      : null;

    currentGradeSession = {
      classId,
      className,
      subjectId,
      subjectName,
      assessmentId,
      assessmentName,
      categoryId,
      categoryName,
      maxMarks: finalMaxMarks,
      academicYearId:
        window.activeAcademicYearId || activeAcademicYearId || null,
      termId: window.activeTermId || activeTermId || null,
    };

    const elYear = document.getElementById("enterGradeModalYear");
    const elTerm = document.getElementById("enterGradeModalTerm");
    const elClass = document.getElementById("enterGradeModalClass");
    const elSubject = document.getElementById("enterGradeModalSubject");
    const elCategory = document.getElementById("enterGradeModalCategory");
    const elPeriod = document.getElementById("enterGradeModalAssessmentPeriod");
    const elDate = document.getElementById("enterGradeModalDate");
    const elCreator = document.getElementById("enterGradeModalCreator");

    if (elClass) elClass.textContent = className;
    if (elSubject) elSubject.textContent = subjectName;
    if (elCategory) {
      elCategory.textContent = `${categoryName} (Max Allowed: ${finalMaxMarks ?? "-"} marks)`;
    }

    if (elPeriod) {
      const periodMarks =
        selectedAssessment?.maximum_marks != null
          ? ` (${selectedAssessment.maximum_marks} marks)`
          : "";
      elPeriod.textContent = assessmentName
        ? `${assessmentName}${periodMarks}`
        : "-";
    }
    if (elDate) {
      elDate.textContent = new Date().toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
    }
    if (elCreator) elCreator.innerHTML = gradeCreatorMarkup;

    if (elYear)
      elYear.textContent = window.activeAcademicYearLabel || "Active Year";
    if (elTerm) elTerm.textContent = window.activeTermLabel || "Active Term";

    const setupModal = document.getElementById("gradeModal");
    const enterGradeModal = document.getElementById("enterGradeModal");

    if (setupModal) closeModal(setupModal);
    setGradeModalFeedback("enterGradeFeedback");
    if (enterGradeModal) openModal(enterGradeModal);

    await loadStudentRosterForGrades(classId, finalMaxMarks);
  } catch (err) {
    console.error("Error loading students:", err);
    const message = `Could not prepare the grade roster: ${err?.message || err?.details || "Unknown database or network error."}`;
    setGradeModalFeedback("gradeSetupFeedback", message);
    showToast(message, "error");
  } finally {
    if (loadBtn) {
      loadBtn.disabled = false;
      loadBtn.textContent = originalBtnText;
    }
  }
}

async function handleSaveGrades(e) {
  if (e) e.preventDefault();
  setGradeModalFeedback("enterGradeFeedback");

  const saveBtn = document.getElementById("saveGradesBtn");

  if (!currentGradeSession) {
    const message = "No active grade session is available. Close this dialog and load the class roster again.";
    setGradeModalFeedback("enterGradeFeedback", message);
    showToast(message, "error");
    return;
  }

  if (!currentGradeSession.assessmentId) {
    const message = "The active assessment period is missing. Refresh the page or choose an available period, then try again.";
    setGradeModalFeedback("enterGradeFeedback", message);
    showToast(message, "error");
    return;
  }

  const statusSelect =
    document.getElementById("gradeStatusSelect") ||
    document.getElementById("enterGradeModalStatus");
  const selectedStatus = statusSelect
    ? statusSelect.value.toLowerCase()
    : "drafted";

  const scoreInputs = document.querySelectorAll(".student-score-input");
  const recordsPayload = [];
  const validationErrors = [];

  scoreInputs.forEach((input) => {
    const studentId = input.dataset.studentId;
    const rawVal = input.value.trim();

    if (rawVal !== "") {
      const score = Number(rawVal);
      const studentName =
        input.closest("tr")?.querySelector(".app-person-meta > span")?.textContent?.trim() || "Student";

      if (!Number.isFinite(score)) {
        validationErrors.push(`${studentName}: enter a valid numeric score.`);
        input.classList.add("is-invalid");
      } else if (score < 0) {
        validationErrors.push(`${studentName}: score cannot be below 0.`);
        input.classList.add("is-invalid");
      } else if (
        currentGradeSession.maxMarks !== null &&
        score > currentGradeSession.maxMarks
      ) {
        validationErrors.push(`${studentName}: score cannot exceed ${currentGradeSession.maxMarks} marks.`);
        input.classList.add("is-invalid");
      } else {
        input.classList.remove("is-invalid");
      }

      recordsPayload.push({
        student_id: studentId,
        score: score,
      });
    }
  });

  if (validationErrors.length) {
    const message = `Fix these score errors before saving:\n${validationErrors.slice(0, 5).join("\n")}${validationErrors.length > 5 ? `\n…and ${validationErrors.length - 5} more.` : ""}`;
    setGradeModalFeedback("enterGradeFeedback", message);
    showToast(message, "error");
    return;
  }

  if (recordsPayload.length === 0) {
    const message = "Enter a score for at least one student before saving.";
    setGradeModalFeedback("enterGradeFeedback", message, "info");
    showToast(message, "info");
    return;
  }

  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = "Saving...";
  }

  try {
    const client = window.supabaseClient || supabaseClient;

    const targetAssessmentId = currentGradeSession.assessmentId || null;

    const { data: gradeId, error } = await client.rpc("save_grade_session", {
      p_class_id: currentGradeSession.classId,
      p_subject_id: currentGradeSession.subjectId,
      p_assessment_id: targetAssessmentId,
      p_category_id: currentGradeSession.categoryId,
      p_academic_year_id: currentGradeSession.academicYearId || null,
      p_term_id: currentGradeSession.termId || null,
      p_status: selectedStatus,
      p_records: recordsPayload,
      p_is_edit: false,
    });

    if (error) throw error;

    showToast("Grades saved successfully!", "success");
    invalidateGradebookCache();

    const enterGradeModal = document.getElementById("enterGradeModal");
    if (enterGradeModal && typeof closeModal === "function") {
      closeModal(enterGradeModal);
    }

    if (typeof loadGradesList === "function") {
      loadGradesList();
    }

  } catch (err) {
    console.error("Error saving grade session:", err);

    if (/historical/i.test(String(err?.message || ""))) {
      const message = err.message;
      setGradeModalFeedback("enterGradeFeedback", message);
      showToast(message, "error");
    } else if (err.code === "23505" || err.message?.includes("already exists")) {
      const message = "A grade session already exists for this subject, category, and assessment period. Open the existing record to edit it.";
      setGradeModalFeedback("enterGradeFeedback", `${message}\nDatabase detail: ${err?.details || err?.message || "Duplicate grade session."}`);
      showToast(message, "error");
    } else {
      const message = `Could not save grades: ${err?.message || err?.details || "Unknown database or network error."}${err?.code ? ` (code ${err.code})` : ""}`;
      setGradeModalFeedback("enterGradeFeedback", message);
      showToast(message, "error");
    }
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = "Save Grades";
    }
  }
}

document.addEventListener("DOMContentLoaded", () => {
  const saveBtn = document.getElementById("saveGradesBtn");
  if (saveBtn) {
    saveBtn.addEventListener("click", handleSaveGrades);
  }
});

async function loadStudentRosterForGrades(classId, maxMarks = null) {
  const tbody = document.getElementById("gradeRosterTableBody");
  if (!tbody) return;

  tbody.innerHTML = `<tr><td colspan="2" style="text-align:center; padding: 16px; color: #6b7280;">Loading student roster...</td></tr>`;

  try {
    const client = window.supabaseClient || supabaseClient;
    const cleanClassId = classId ? classId.trim() : "";

    const { data: activeStudents, error: studentErr } = await client.rpc(
      "get_active_class_students",
      { p_class_id: cleanClassId },
    );

    if (studentErr) {
      console.error("Error fetching active students:", studentErr);
      setGradeModalFeedback("enterGradeFeedback", `Could not load students for this class: ${studentErr.message || studentErr.details || "Database request failed."}`);
      tbody.innerHTML = `<tr><td colspan="2" style="text-align:center; padding: 16px; color: #dc2626;">Error loading students: ${escapeHTML(studentErr.message)}</td></tr>`;
      return;
    }

    if (!activeStudents || activeStudents.length === 0) {
      setGradeModalFeedback("enterGradeFeedback", "No active students were found for this class. Check the class enrollment before entering grades.");
      tbody.innerHTML = `<tr><td colspan="2" style="text-align:center; padding: 16px; color: #dc2626;">No active students found for this class in database.</td></tr>`;
      return;
    }

    const numericMax =
      maxMarks !== null && maxMarks !== undefined && !isNaN(maxMarks)
        ? Number(maxMarks)
        : null;

    const maxAttr = numericMax !== null ? `max="${numericMax}"` : "";
    const placeholderText =
      numericMax !== null ? `0 - ${numericMax}` : "Enter grade";

    const activeStudentIds = activeStudents.map((student) => student.id);
    const { data: studentProfiles, error: profilesError } = await client
      .from("profiles")
      .select("id, photo_url")
      .in("id", activeStudentIds);
    if (profilesError) {
      console.error(
        "Could not load grade roster profile photos:",
        profilesError,
      );
    }
    const photoByStudentId = new Map(
      (studentProfiles || []).map((profile) => [profile.id, profile.photo_url]),
    );

    tbody.innerHTML = "";
    activeStudents.forEach((student) => {
      const studentCode = student.student_id || "N/A";
      const displayName = student.full_name || "Unknown Student";
      const photoUrl = escapeHTML(
        photoByStudentId.get(student.id) || window.DEFAULT_PROFILE_AVATAR || "",
      );

      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td style="padding: 12px; font-weight: 500; color: #111827;">
          <span class="app-person-cell">
            <img class="app-person-avatar" src="${photoUrl}" alt="" loading="lazy" />
            <span class="app-person-meta">
              <span>${escapeHTML(displayName)}</span>
              <small class="app-person-id">Student ID: ${escapeHTML(studentCode)}</small>
            </span>
          </span>
        </td>
        <td class="form-group" style="padding: 12px;">
          <input
            type="number"
            class="student-score-input"
            data-student-id="${escapeHTML(student.id)}"
            placeholder="${placeholderText}"
            value="0"
            min="0"
            ${maxAttr}
            step="0.01"
            style="width: 100%;"
          />
        </td>
      `;
      tbody.appendChild(tr);
    });
  } catch (err) {
    console.error("Roster exception for grades:", err);
    setGradeModalFeedback("enterGradeFeedback", `Could not load the student roster: ${err?.message || err?.details || "Unknown database or network error."}`);
    tbody.innerHTML = `<tr><td colspan="2" style="text-align:center; padding: 16px; color: #dc2626;">Failed to load roster.</td></tr>`;
  }
}

function getGradeLocalDate(timestamp) {
  if (!timestamp) return "";
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "";
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function escapeGradeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

async function getGradeCreatorProfiles(client, userIds) {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return new Map();

  const { data, error } = await client
    .from("profiles")
    .select(
      "id, full_name, photo_url, role, teachers(staff_id), students(student_id)",
    )
    .in("id", ids);

  if (error) throw error;
  return new Map((data || []).map((profile) => [profile.id, profile]));
}

async function getCurrentGradeActorMarkup(client) {
  const {
    data: { user },
    error,
  } = await client.auth.getUser();
  if (error) throw error;
  if (!user) throw new Error("No authenticated user found.");

  const profiles = await getGradeCreatorProfiles(client, [user.id]);
  return renderGradeCreator(profiles.get(user.id));
}

function renderGradeCreator(profile) {
  if (!profile) {
    return `<span class="grade-creator-cell"><span class="grade-creator-meta"><span class="grade-creator-name">Unknown</span><small>No ID found</small></span></span>`;
  }

  const teacherId = profile.teachers?.staff_id;
  const studentId = profile.students?.student_id;
  const label = teacherId
    ? `Staff ID: ${teacherId}`
    : studentId
      ? `Student ID: ${studentId}`
      : "No ID found";
  const photo = profile.photo_url || window.DEFAULT_PROFILE_AVATAR || "";

  return `<span class="grade-creator-cell"><img class="app-person-avatar" src="${escapeGradeHtml(photo)}" alt="" loading="lazy" /><span class="grade-creator-meta"><span class="grade-creator-name">${escapeGradeHtml(profile.full_name || "Unknown")}</span><small>${escapeGradeHtml(label)}</small></span></span>`;
}

function summarizeGradeSessionRows(list = []) {
  let total = 0;
  let submitted = 0;
  let drafted = 0;
  let totalStudents = 0;

  for (const item of list) {
    total += 1;
    const rawStatus = String(item?.status || "draft").toLowerCase();
    if (rawStatus.includes("draft")) {
      drafted += 1;
    } else {
      submitted += 1;
    }
    if (Number.isFinite(item?._studentCount)) {
      totalStudents += item._studentCount;
    }
  }

  return {
    total,
    submitted,
    drafted,
    totalStudents,
  };
}

function updateGradesScopeChip() {
  const chip = document.getElementById("gradesScopeChip");
  if (!chip) return;
  const yearSelect = document.getElementById("gradeToolbarYearSelect");
  const yearLabel = yearSelect?.selectedOptions?.[0]?.textContent?.trim() || "";
  const roleLabel = gradesViewerRole
    ? gradesViewerRole.charAt(0).toUpperCase() + gradesViewerRole.slice(1)
    : "";
  const parts = [];
  if (yearLabel && yearLabel !== "No Academic Years") parts.push(yearLabel);
  if (roleLabel) parts.push(`${roleLabel} Scope`);
  chip.textContent = parts.join(" · ");
  chip.hidden = parts.length === 0;
}

function syncGradeClearFiltersButton() {
  const clearBtn = document.getElementById("clearGradeFiltersBtn");
  if (!clearBtn) return;
  const searchVal = (document.getElementById("gradeSearchInput")?.value || "").trim();
  const classSelect = document.getElementById("gradeToolbarClassSelect");
  const yearSelect = document.getElementById("gradeToolbarYearSelect");
  const hasClassFilter = Boolean(
    classSelect &&
      (classSelect.options?.[0]?.value === ""
        ? classSelect.value
        : classSelect.selectedIndex > 0),
  );
  const hasYearFilter = Boolean(yearSelect && yearSelect.selectedIndex > 0);
  const hasActiveOther = [
    "gradeToolbarSubjectSelect",
    "gradeToolbarTermSelect",
    "gradeToolbarAssessmentSelect",
    "gradeToolbarCategorySelect",
    "gradeToolbarStartDate",
    "gradeToolbarStatusSelect",
  ].some((id) => Boolean(document.getElementById(id)?.value));

  clearBtn.hidden = !(
    searchVal ||
    hasClassFilter ||
    hasYearFilter ||
    hasActiveOther
  );
}

function updateGradesSummaryKpis(list = [], pendingCounts = false) {
  const summary = summarizeGradeSessionRows(list);
  const totalEl = document.getElementById("gradesKpiTotal");
  const totalSubEl = document.getElementById("gradesKpiTotalSub");
  const submittedEl = document.getElementById("gradesKpiSubmitted");
  const draftsEl = document.getElementById("gradesKpiDrafts");
  const studentsEl = document.getElementById("gradesKpiStudents");
  const footerSummaryEl = document.getElementById("gradesTableSummary");

  if (totalEl) totalEl.textContent = String(summary.total);
  if (totalSubEl) {
    totalSubEl.textContent = gradesListHasMore
      ? "In current view · more available"
      : "In current view";
  }
  if (submittedEl) submittedEl.textContent = String(summary.submitted);
  if (draftsEl) draftsEl.textContent = String(summary.drafted);
  if (studentsEl) {
    const hasAnyCount = list.some((item) => Number.isFinite(item?._studentCount));
    studentsEl.textContent =
      list.length > 0 && pendingCounts && !hasAnyCount
        ? "…"
        : String(summary.totalStudents);
  }
  if (footerSummaryEl) {
    const noun = summary.total === 1 ? "session" : "sessions";
    footerSummaryEl.textContent = gradesListHasMore
      ? `Showing ${summary.total} grade ${noun} (more pages available)`
      : `Showing ${summary.total} grade ${noun}`;
  }
}

async function loadGradesList(appendPage = false) {
  const append = appendPage === true;
  if (!append) selectedGradeDraftIds.clear();
  const tbody = document.getElementById("gradesTableBody");
  if (!tbody) return;
  const nextButton = document.getElementById("nextGradesPage");
  if (gradesPageLoading) {
    if (!append) gradesReloadRequested = true;
    return;
  }
  gradesPageLoading = true;
  if (!append) {
    gradesListOffset = 0;
    gradesListHasMore = false;
  }

  loadGradebook();

  const requestId = ++gradesListRequestId;
  const loadingIndicator = document.getElementById("gradesTableLoading");
  const setLoadingMessage = (message) => {
    if (!loadingIndicator) return;
    loadingIndicator.querySelector("span:last-child").textContent = message;
  };
  if (!append) {
    setLoadingMessage("Loading grade records…");
    if (loadingIndicator) loadingIndicator.hidden = false;
    tbody.setAttribute("aria-busy", "true");
  }
  if (nextButton) nextButton.disabled = true;

  const searchQuery = (document.getElementById("gradeSearchInput")?.value || "")
    .toLowerCase()
    .trim();
  const selectedClass = document.getElementById(
    "gradeToolbarClassSelect",
  )?.value;
  const selectedSubject = document.getElementById(
    "gradeToolbarSubjectSelect",
  )?.value;
  const selectedYear = document.getElementById("gradeToolbarYearSelect")?.value;
  const selectedTerm = document.getElementById("gradeToolbarTermSelect")?.value;
  const selectedAssessment = document.getElementById("gradeToolbarAssessmentSelect")?.value;
  const selectedAssessmentIds = parseAssessmentPeriodIds(selectedAssessment);
  const selectedCategory = document.getElementById(
    "gradeToolbarCategorySelect",
  )?.value;
  const selectedStatus = document.getElementById(
    "gradeToolbarStatusSelect",
  )?.value;
  const startDate = document.getElementById("gradeToolbarStartDate")?.value;

  try {
    const client = window.supabaseClient || supabaseClient;
    const authContext = await window.getAuthContext();
    gradesViewerRole = String(authContext?.profile?.role || "").toLowerCase();
    updateGradesScopeChip();
    syncGradeClearFiltersButton();
    const schoolId = authContext?.profile?.school_id;
    if (!schoolId) throw new Error("Your account is not linked to a school.");

    let query = client
      .from("grades")
      .select(
        `
        id,
        status,
        created_at,
        created_by,
        class_id,
        subject_id,
        category_id,
        academic_year_id,
        term_id,
        assessment_id,
        assessment_categories ( name ),
        classes ( name ),
        subjects ( name )
      `,
      )
      .eq("school_id", schoolId)
      .order("created_at", { ascending: false });

    if (selectedClass) {
      query = query.eq("class_id", selectedClass);
    }
    if (selectedSubject) {
      query = query.eq("subject_id", selectedSubject);
    }
    if (selectedYear) {
      query = query.eq("academic_year_id", selectedYear);
    }
    if (selectedTerm) {
      query = query.eq("term_id", selectedTerm);
    }
    if (selectedAssessmentIds.length) {
      query = query.in("assessment_id", selectedAssessmentIds);
    }
    if (selectedCategory) {
      query = query.eq("category_id", selectedCategory);
    }

    const start = append ? gradesListOffset : 0;
    const { data: receivedGrades, error } = await query.range(
      start,
      start + GRADES_PAGE_SIZE,
    );

    if (error) throw error;
    if (requestId !== gradesListRequestId) return;

    const grades = receivedGrades || [];
    const pageGrades = grades.slice(0, GRADES_PAGE_SIZE);
    gradesListHasMore = grades.length > GRADES_PAGE_SIZE;
    gradesListOffset = start + pageGrades.length;

    if (pageGrades.length === 0) {
      if (append && tbody.querySelector("tr[data-grade-id]")) {
        if (nextButton) nextButton.hidden = true;
        return;
      }
      currentRenderedGradeSessions = [];
      updateGradesSummaryKpis(currentRenderedGradeSessions, false);
      tbody.innerHTML = `
        <tr>
          <td colspan="8" style="text-align: center; color: #888; padding: 20px;">
            ${gradesListHasMore ? "No records on this page. Select Next to check older records." : "No grade records found."}
          </td>
        </tr>`;
      if (nextButton) nextButton.hidden = !gradesListHasMore;
      return;
    }

    const filteredGrades = pageGrades.filter((item) => {
      const normalizedStatus = (item.status || "drafted").toLowerCase();
      const itemStatus = normalizedStatus.includes("draft")
        ? "drafted"
        : "submitted";
      const itemDate = getGradeLocalDate(item.created_at);
      if (selectedStatus && itemStatus !== selectedStatus) return false;
      if (startDate && itemDate !== startDate) return false;
      if (!searchQuery) return true;

      const categoryName = (
        item.assessment_categories?.name || ""
      ).toLowerCase();
      const className = (item.classes?.name || "").toLowerCase();
      const subjectName = (item.subjects?.name || "").toLowerCase();
      const statusText = (item.status || "").toLowerCase();

      return (
        categoryName.includes(searchQuery) ||
        className.includes(searchQuery) ||
        subjectName.includes(searchQuery) ||
        statusText.includes(searchQuery)
      );
    });

    if (filteredGrades.length === 0) {
      if (!append || !tbody.querySelector("tr[data-grade-id]")) {
        currentRenderedGradeSessions = [];
        updateGradesSummaryKpis(currentRenderedGradeSessions, false);
        tbody.innerHTML = `
        <tr>
          <td colspan="8" style="text-align: center; color: #888; padding: 20px;">
            ${gradesListHasMore ? "No matching records on this page. Select Next to check older records." : "No grade records found matching filters."}
          </td>
        </tr>`;
      }
      if (nextButton) nextButton.hidden = !gradesListHasMore;
      return;
    }

    const gradeIds = filteredGrades
      .map((item) => item.id || item.grade_id)
      .filter(Boolean);
    const countsMap = new Map();
    const gradeRowsHtml = filteredGrades
      .map((item) => {
        const gradeId = item.id || item.grade_id;
        const rawStatus = (item.status || "draft").toLowerCase();
        const isDraft = rawStatus.includes("draft");
        const formattedDate = item.created_at
          ? new Date(item.created_at).toLocaleDateString("en-GB", {
              day: "2-digit",
              month: "short",
            })
          : "N/A";
        const categoryName = item.assessment_categories?.name || "N/A";
        const className = item.classes?.name || "N/A";
        const subjectName = item.subjects?.name || "N/A";
        const displayStatus = isDraft ? "Drafted" : "Submitted";
        const actionButtonHTML = isDraft
          ? `<button class="grades-actions-btn edit" title="Edit Grades" data-action="edit" data-grade-id="${escapeGradeHtml(gradeId)}">
               <i class="fa-solid fa-pen"></i>
             </button>`
          : `<button class="grades-actions-btn view" title="View Grades" data-action="view" data-grade-id="${escapeGradeHtml(gradeId)}">
               <i class="fa-solid fa-eye"></i>
             </button>`;

        return `
          <tr
            data-grade-id="${escapeGradeHtml(gradeId)}"
            data-class-id="${escapeGradeHtml(item.class_id || "")}"
            data-subject-id="${escapeGradeHtml(item.subject_id || "")}"
            data-category-id="${escapeGradeHtml(item.category_id || "")}"
          >
            <td class="bulk-select-cell">${isDraft ? `<input type="checkbox" class="grade-draft-select" data-grade-id="${escapeGradeHtml(gradeId)}" aria-label="Select drafted grades for ${escapeGradeHtml(categoryName)} in ${escapeGradeHtml(className)}" ${selectedGradeDraftIds.has(String(gradeId)) ? "checked" : ""}>` : ""}</td>
            <td>${escapeGradeHtml(categoryName)}</td>
            <td><span class="grades-class-pill">${escapeGradeHtml(className)}</span></td>
            <td>${escapeGradeHtml(subjectName)}</td>
            <td>${formattedDate}</td>
            <td class="grade-student-count">—</td>
            <td><span class="badge ${isDraft ? "badge-drafted" : "badge-submitted"}">${displayStatus}</span></td>
            <td>${actionButtonHTML}</td>
          </tr>
        `;
      })
      .join("");
    if (append) {
      tbody.querySelectorAll("tr:not([data-grade-id])").forEach((row) => row.remove());
      tbody.insertAdjacentHTML("beforeend", gradeRowsHtml);
      currentRenderedGradeSessions = [
        ...currentRenderedGradeSessions,
        ...filteredGrades.map((item) => ({ ...item, _studentCount: undefined })),
      ];
    } else {
      tbody.innerHTML = gradeRowsHtml;
      currentRenderedGradeSessions = filteredGrades.map((item) => ({
        ...item,
        _studentCount: undefined,
      }));
    }
    updateGradesSummaryKpis(currentRenderedGradeSessions, gradeIds.length > 0);
    syncGradeBulkToolbar();

    // The grade rows are useful before the separate student-count query finishes.
    // Let users work with the page while those counts fill in.
    tbody.removeAttribute("aria-busy");
    if (loadingIndicator) loadingIndicator.hidden = true;

    if (gradeIds.length > 0) {
      setLoadingMessage("Loading student totals…");
      const { data: countData } = await client
        .from("grade_records")
        .select("grade_id")
        .in("grade_id", gradeIds);
      if (requestId !== gradesListRequestId) return;
      (countData || []).forEach((r) => {
        countsMap.set(r.grade_id, (countsMap.get(r.grade_id) || 0) + 1);
      });
    }

    if (requestId !== gradesListRequestId) return;
    const pageGradeIdSet = new Set(gradeIds.map(String));
    currentRenderedGradeSessions.forEach((entry) => {
      const id = String(entry.id || entry.grade_id || "");
      if (pageGradeIdSet.has(id)) {
        entry._studentCount = countsMap.get(id) || 0;
      }
    });
    tbody.querySelectorAll("tr[data-grade-id]").forEach((row) => {
      if (!pageGradeIdSet.has(String(row.dataset.gradeId))) return;
      row.querySelector(".grade-student-count").textContent =
        countsMap.get(row.dataset.gradeId) || 0;
    });
    updateGradesSummaryKpis(currentRenderedGradeSessions, false);
    if (nextButton) nextButton.hidden = !gradesListHasMore;
  } catch (err) {
    if (requestId !== gradesListRequestId) return;
    console.error("Error loading grades list:", err);
    if (!tbody.querySelector("tr[data-grade-id]")) {
      tbody.innerHTML = `
        <tr>
          <td colspan="8" style="text-align: center; color: #b91c1c; padding: 20px;">
            Could not load grade records. Please try again.
          </td>
        </tr>`;
    }
    if (typeof showToast === "function") {
      showToast(`Failed to load grades: ${err.message}`, "error");
    }
  } finally {
    if (requestId === gradesListRequestId) {
      gradesPageLoading = false;
      if (nextButton) nextButton.disabled = false;
      tbody.removeAttribute("aria-busy");
      if (loadingIndicator) loadingIndicator.hidden = true;
      if (gradesReloadRequested) {
        gradesReloadRequested = false;
        void loadGradesList();
      }
    }
  }
}

function getGradebookSessionMax(session) {
  const categoryMarks = Number(session?.assessment_categories?.marks);
  const assessmentMarks = Number(session?.assessments?.maximum_marks);
  const hasCategory = Number.isFinite(categoryMarks) && categoryMarks > 0;
  const hasAssessment = Number.isFinite(assessmentMarks) && assessmentMarks > 0;
  if (hasCategory && hasAssessment) return Math.min(categoryMarks, assessmentMarks);
  if (hasCategory) return categoryMarks;
  if (hasAssessment) return assessmentMarks;
  return null;
}

function formatGradebookPoints(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return "0";
  const rounded = Math.round(numeric * 100) / 100;
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

function formatGradebookPercentage(earned, possible) {
  const earnedNum = Number(earned);
  const possibleNum = Number(possible);
  if (!Number.isFinite(earnedNum) || !Number.isFinite(possibleNum) || possibleNum <= 0) {
    return null;
  }
  const pct = (earnedNum / possibleNum) * 100;
  const normalized = Math.abs(pct) < 0.05 ? 0 : pct;
  return `${normalized.toFixed(1).replace(/\.0$/, "")}%`;
}

function summarizeGradebookSessions(sessions) {
  const list = Array.isArray(sessions) ? sessions : [];
  const totalPossible = list.reduce(
    (sum, session) => sum + (getGradebookSessionMax(session) || 0),
    0,
  );
  const students = new Map();

  list.forEach((session) => {
    const maximum = getGradebookSessionMax(session);
    (session.grade_records || []).forEach((record) => {
      if (!record?.student_id) return;
      const studentId = String(record.student_id);
      if (!students.has(studentId)) {
        students.set(studentId, {
          studentId,
          name: record.students?.profiles?.full_name || "Student",
          studentCode: record.students?.student_id || "",
          marks: new Map(),
          points: 0,
          percentagePoints: 0,
          possible: 0,
          gradedCount: 0,
        });
      }
      const student = students.get(studentId);
      student.marks.set(session.id, record.score);

      const hasScore =
        record.score !== null &&
        record.score !== undefined &&
        record.score !== "" &&
        Number.isFinite(Number(record.score));
      if (hasScore) {
        const score = Number(record.score);
        student.points += score;
        student.gradedCount += 1;
        if (maximum) {
          student.percentagePoints += score;
          student.possible += maximum;
        }
      }
    });
  });

  const sortedStudents = [...students.values()].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
  );
  return {
    sessions: list,
    totalPossible,
    students: sortedStudents,
  };
}

function renderGradebookStudentSummaryHtml(student, summary) {
  if (!student || !summary) return "";
  const totalPossible = summary.totalPossible || 0;
  const totalAssessments = summary.sessions?.length || 0;
  const pointsText = totalPossible
    ? `${formatGradebookPoints(student.points)} / ${formatGradebookPoints(totalPossible)}`
    : `${formatGradebookPoints(student.points)} pts`;
  const overallPct =
    formatGradebookPercentage(student.percentagePoints, totalPossible) || "—";
  const gradedPct =
    student.possible > 0 &&
    totalPossible > 0 &&
    Math.abs(student.possible - totalPossible) > 0.001
      ? formatGradebookPercentage(student.percentagePoints, student.possible)
      : null;

  return `
    <div class="gradebook-summary-identity">
      <strong>${escapeGradeHtml(student.name)}</strong>
      <small>${student.studentCode ? `Student ID: ${escapeGradeHtml(student.studentCode)}` : "Selected student"}</small>
    </div>
    <div class="gradebook-summary-metrics">
      <div class="gradebook-summary-metric">
        <span>Total Points</span>
        <strong>${escapeGradeHtml(pointsText)}</strong>
      </div>
      <div class="gradebook-summary-metric gradebook-summary-metric-pct">
        <span>Percentage</span>
        <strong>${escapeGradeHtml(overallPct)}</strong>
      </div>
      ${
        gradedPct
          ? `<div class="gradebook-summary-metric gradebook-summary-metric-pct">
               <span>Graded Avg (${escapeGradeHtml(formatGradebookPoints(student.percentagePoints))} / ${escapeGradeHtml(formatGradebookPoints(student.possible))})</span>
               <strong>${escapeGradeHtml(gradedPct)}</strong>
             </div>`
          : ""
      }
      <div class="gradebook-summary-metric">
        <span>Assessments</span>
        <strong>${student.gradedCount} / ${totalAssessments}</strong>
      </div>
      <button type="button" id="clearGradebookStudentBtn" class="gradebook-clear-btn">Clear</button>
    </div>
  `;
}

function resetGradebookStudentControls() {
  currentGradebookSummary = null;
  selectedGradebookStudentId = "";
  const select = document.getElementById("gradebookStudentSelect");
  if (select) {
    select.replaceChildren(new Option("All Students", ""));
    select.disabled = true;
  }
  const summaryEl = document.getElementById("gradebookStudentSummary");
  if (summaryEl) {
    summaryEl.innerHTML = "";
    summaryEl.hidden = true;
  }
}

function updateGradebookStudentSelection(studentId = "") {
  const select = document.getElementById("gradebookStudentSelect");
  const summaryEl = document.getElementById("gradebookStudentSummary");
  const body = document.getElementById("gradebookBody");

  const students = currentGradebookSummary?.students || [];
  const selectedStudent = studentId
    ? students.find((s) => String(s.studentId) === String(studentId)) || null
    : null;

  selectedGradebookStudentId = selectedStudent ? selectedStudent.studentId : "";

  if (select) {
    select.value = selectedGradebookStudentId;
  }

  if (body) {
    body.querySelectorAll("tr[data-student-id]").forEach((row) => {
      const isSelected =
        Boolean(selectedGradebookStudentId) &&
        row.dataset.studentId === selectedGradebookStudentId;
      row.classList.toggle("gradebook-row-selected", isSelected);
      row.setAttribute("aria-selected", isSelected ? "true" : "false");
    });
  }

  if (summaryEl) {
    if (selectedStudent) {
      summaryEl.innerHTML = renderGradebookStudentSummaryHtml(
        selectedStudent,
        currentGradebookSummary,
      );
      summaryEl.hidden = false;
    } else {
      summaryEl.innerHTML = "";
      summaryEl.hidden = true;
    }
  }
}

function initGradebookListeners() {
  const studentSelect = document.getElementById("gradebookStudentSelect");
  const body = document.getElementById("gradebookBody");
  const summaryEl = document.getElementById("gradebookStudentSummary");

  if (studentSelect && !studentSelect.dataset.listenerBound) {
    studentSelect.addEventListener("change", (e) => {
      updateGradebookStudentSelection(e.target.value);
    });
    studentSelect.dataset.listenerBound = "true";
  }

  if (body && !body.dataset.listenerBound) {
    body.addEventListener("click", (e) => {
      const row = e.target.closest("tr[data-student-id]");
      if (!row) return;
      const clickedId = row.dataset.studentId;
      const nextId = selectedGradebookStudentId === clickedId ? "" : clickedId;
      updateGradebookStudentSelection(nextId);
    });
    body.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const row = e.target.closest("tr[data-student-id]");
      if (!row) return;
      e.preventDefault();
      const clickedId = row.dataset.studentId;
      const nextId = selectedGradebookStudentId === clickedId ? "" : clickedId;
      updateGradebookStudentSelection(nextId);
    });
    body.dataset.listenerBound = "true";
  }

  if (summaryEl && !summaryEl.dataset.listenerBound) {
    summaryEl.addEventListener("click", (e) => {
      if (e.target.closest("#clearGradebookStudentBtn")) {
        updateGradebookStudentSelection("");
      }
    });
    summaryEl.dataset.listenerBound = "true";
  }
}

function renderGradebookView(sessions, termId) {
  const head = document.getElementById("gradebookHead");
  const body = document.getElementById("gradebookBody");
  const hint = document.getElementById("gradebookHint");
  const studentSelect = document.getElementById("gradebookStudentSelect");
  if (!head || !body || !hint) return;

  if (!sessions?.length) {
    resetGradebookStudentControls();
    head.innerHTML = "";
    body.innerHTML = `<tr><td>No assessment marks found for these filters.</td></tr>`;
    hint.textContent = termId
      ? "No marks found for this class, subject, year, and semester."
      : "No marks found for this class, subject, and academic year.";
    return;
  }

  const summary = summarizeGradebookSessions(sessions);
  currentGradebookSummary = summary;
  const { totalPossible, students } = summary;

  if (studentSelect) {
    studentSelect.replaceChildren(
      new Option("All Students", ""),
      ...students.map((student) => {
        const label = student.studentCode
          ? `${student.name} (${student.studentCode})`
          : student.name;
        return new Option(label, student.studentId);
      }),
    );
    studentSelect.disabled = students.length === 0;
  }

  const sessionLabel = (session) =>
    `${session.assessment_categories?.name || "Assessment"}${session.assessments?.name ? ` · ${session.assessments.name}` : ""}`;
  head.innerHTML = `<tr><th>Student</th>${sessions.map((s) => `<th>${escapeGradeHtml(sessionLabel(s))}${s.status === "drafted" ? " · Draft" : ""}</th>`).join("")}<th>Points</th><th>Percentage</th></tr>`;

  if (!students.length) {
    body.innerHTML = `<tr><td colspan="${sessions.length + 3}">No student scores recorded for these assessments yet.</td></tr>`;
    hint.textContent = `0 students · ${sessions.length} assessment ${sessions.length === 1 ? "record" : "records"}.`;
    updateGradebookStudentSelection("");
    return;
  }

  body.innerHTML = students
    .map((student) => {
      const name = escapeGradeHtml(student.name);
      const code = escapeGradeHtml(student.studentCode);
      const scoreCells = sessions
        .map((session) => {
          const score = student.marks.get(session.id);
          const maximum = getGradebookSessionMax(session);
          if (score === null || score === undefined || score === "") {
            return `<td>—</td>`;
          }
          return `<td>${escapeGradeHtml(score)}${maximum ? ` / ${escapeGradeHtml(maximum)}` : ""}</td>`;
        })
        .join("");
      const points = totalPossible
        ? `${formatGradebookPoints(student.points)} / ${formatGradebookPoints(totalPossible)}`
        : `${formatGradebookPoints(student.points)} pts`;
      const pctText =
        formatGradebookPercentage(student.percentagePoints, totalPossible) || "—";
      return `<tr data-student-id="${escapeGradeHtml(student.studentId)}" tabindex="0" aria-selected="false"><td><strong>${name}</strong>${code ? `<small>${code}</small>` : ""}</td>${scoreCells}<td><strong>${escapeGradeHtml(points)}</strong></td><td><strong class="gradebook-percentage">${escapeGradeHtml(pctText)}</strong></td></tr>`;
    })
    .join("");

  const totalEarned = students.reduce((sum, s) => sum + s.percentagePoints, 0);
  const classAvg =
    students.length && totalPossible > 0
      ? formatGradebookPercentage(totalEarned, students.length * totalPossible)
      : null;
  hint.textContent = `${students.length} ${students.length === 1 ? "student" : "students"} · ${sessions.length} assessment ${sessions.length === 1 ? "record" : "records"}${classAvg ? ` · Class average: ${classAvg}` : ""}. Click a student row or select one to view their percentage summary. Draft marks are labeled in the column headings.`;

  updateGradebookStudentSelection(selectedGradebookStudentId);
}

async function loadGradebook() {
  const head = document.getElementById("gradebookHead");
  const body = document.getElementById("gradebookBody");
  const hint = document.getElementById("gradebookHint");
  if (!head || !body || !hint) return;

  const classId = document.getElementById("gradeToolbarClassSelect")?.value;
  const subjectId = document.getElementById("gradeToolbarSubjectSelect")?.value;
  if (!classId || !subjectId) {
    lastRenderedGradebookKey = null;
    lastRequestedGradebookKey = null;
    resetGradebookStudentControls();
    head.innerHTML = "";
    body.innerHTML = `<tr><td>Choose a class and subject to view the gradebook.</td></tr>`;
    hint.textContent = "Choose a class and subject to compare student marks across assessments.";
    return;
  }

  const yearId = document.getElementById("gradeToolbarYearSelect")?.value;
  const termId = document.getElementById("gradeToolbarTermSelect")?.value;
  const assessmentId = document.getElementById("gradeToolbarAssessmentSelect")?.value;
  const assessmentIds = parseAssessmentPeriodIds(assessmentId);
  const queryKey = JSON.stringify([classId, subjectId, yearId, termId, assessmentIds]);
  if (queryKey === lastRenderedGradebookKey) return;
  if (gradebookCache.has(queryKey)) {
    const cached = gradebookCache.get(queryKey);
    lastRenderedGradebookKey = queryKey;
    lastRequestedGradebookKey = queryKey;
    renderGradebookView(cached.sessions, cached.termId);
    return;
  }
  if (queryKey === lastRequestedGradebookKey && gradebookPendingKeys.has(queryKey)) return;

  const requestId = ++gradebookRequestId;
  lastRequestedGradebookKey = queryKey;
  gradebookPendingKeys.set(queryKey, requestId);

  hint.textContent = "Loading student marks…";
  body.innerHTML = `<tr><td colspan="2" style="text-align:center; padding: 16px; color: #64748b;">Loading student marks…</td></tr>`;
  try {
    const client = window.supabaseClient || supabaseClient;
    const authContext = await window.getAuthContext();
    gradesViewerRole = String(authContext?.profile?.role || "").toLowerCase();
    updateGradesScopeChip();
    syncGradeClearFiltersButton();
    const schoolId = authContext?.profile?.school_id;
    if (!schoolId) throw new Error("Your account is not linked to a school.");
    let query = client.from("grades").select(`
      id, status, created_at, category_id, academic_year_id, term_id,
      assessment_categories(name, marks), assessments(name, maximum_marks),
      grade_records(student_id, score, students(student_id, profiles(full_name)))
    `).eq("school_id", schoolId)
      .eq("class_id", classId)
      .eq("subject_id", subjectId)
      .eq("grade_records.school_id", schoolId)
      .order("created_at", { ascending: true });
    if (yearId) query = query.eq("academic_year_id", yearId);
    if (termId) query = query.eq("term_id", termId);
    if (assessmentIds.length) query = query.in("assessment_id", assessmentIds);

    const { data: sessions, error } = await query;
    if (error) throw error;
    if (requestId !== gradebookRequestId) return;

    const sessionList = sessions || [];
    gradebookCache.set(queryKey, { sessions: sessionList, termId });
    lastRenderedGradebookKey = queryKey;
    renderGradebookView(sessionList, termId);
  } catch (error) {
    if (requestId !== gradebookRequestId) return;
    console.error("Error loading gradebook:", error);
    lastRenderedGradebookKey = null;
    lastRequestedGradebookKey = null;
    resetGradebookStudentControls();
    head.innerHTML = "";
    body.innerHTML = `<tr><td>Could not load the gradebook.</td></tr>`;
    hint.textContent = "There was a problem loading marks.";
  } finally {
    if (gradebookPendingKeys.get(queryKey) === requestId) {
      gradebookPendingKeys.delete(queryKey);
    }
  }
}

async function handleViewGrades(gradeId) {
  if (!gradeId || gradeId === "undefined") {
    console.error("handleViewGrades received invalid gradeId:", gradeId);
    if (typeof showToast === "function") showToast("Invalid Grade ID", "error");
    return;
  }

  const skeletonText = `<span class="skeleton-text">Loading...</span>`;

  document.getElementById("viewModalClass").innerHTML = skeletonText;
  document.getElementById("viewModalSubject").innerHTML = skeletonText;
  document.getElementById("viewModalAssessment").innerHTML = skeletonText;
  document.getElementById("viewModalAssessmentPeriod").innerHTML = skeletonText;
  document.getElementById("viewModalAcademicYear").innerHTML = skeletonText;
  document.getElementById("viewModalSemester").innerHTML = skeletonText;
  document.getElementById("viewModalDate").innerHTML = skeletonText;
  document.getElementById("viewModalCreator").innerHTML = skeletonText;

  const modal = document.getElementById("viewGradeModal");
  if (!modal) return;

  try {
    const client = window.supabaseClient || supabaseClient;

    const { data: grade, error } = await client
      .from("grades")
      .select(
        `
        id,
        status,
        created_at,
        created_by,
        assessment_categories ( name ),
        assessments ( name ),
        academic_years ( year_label ),
        terms ( name ),
        classes ( name ),
        subjects ( name ),
        grade_records (
          id,
          student_id,
          score,
          students (
            id, student_id,
            profiles ( full_name, photo_url )
          )
        )
      `,
      )
      .eq("id", gradeId)
      .single();

    if (error) throw error;
    const creatorProfiles = await getGradeCreatorProfiles(client, [
      grade.created_by,
    ]);

    const escapeHtml = (str) =>
      String(str ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

    document.getElementById("viewModalClass").textContent =
      grade.classes?.name || "-";
    document.getElementById("viewModalSubject").textContent =
      grade.subjects?.name || "-";
    document.getElementById("viewModalAssessment").textContent =
      grade.assessment_categories?.name || "-";
    document.getElementById("viewModalAssessmentPeriod").textContent =
      grade.assessments?.name || "-";
    document.getElementById("viewModalAcademicYear").textContent =
      grade.academic_years?.year_label || "-";
    document.getElementById("viewModalSemester").textContent =
      grade.terms?.name || "-";

    document.getElementById("viewModalDate").textContent = grade.created_at
      ? new Date(grade.created_at).toLocaleDateString("en-GB", {
          day: "2-digit",
          month: "short",
          year: "numeric",
        })
      : "-";
    document.getElementById("viewModalCreator").innerHTML = renderGradeCreator(
      creatorProfiles.get(grade.created_by),
    );

    const tbody = document.getElementById("viewGradeTableBody");
    const records = grade.grade_records || [];
    const identitySnapshots =
      await window.loadTransferredStudentIdentitySnapshots(
        records.map((record) => record.student_id),
      );

    if (records.length === 0) {
      tbody.innerHTML = `<tr><td colspan="2" style="text-align: center; color: #888;">No student marks recorded.</td></tr>`;
    } else {
      tbody.innerHTML = records
        .map((rec) => {
          const snapshot = identitySnapshots.get(rec.student_id);
          const idDisplay = escapeHtml(
            rec.students?.student_id || snapshot?.student_code_snapshot || "-",
          );
          const studentName = escapeHtml(
            rec.students?.profiles?.full_name ||
              snapshot?.student_name_snapshot ||
              "-",
          );
          const studentPhoto = escapeHtml(
            rec.students?.profiles?.photo_url ||
              snapshot?.student_photo_snapshot ||
              window.DEFAULT_PROFILE_AVATAR ||
              "",
          );
          const scoreDisplay = escapeHtml(rec.score ?? "-");

          return `
            <tr>
              <td>
                <span class="app-person-cell">
                  <img class="app-person-avatar" src="${studentPhoto}" alt="" loading="lazy" />
                  <span class="app-person-meta">
                    <span>${studentName}</span>
                    <small class="app-person-id">Student ID: ${idDisplay}</small>
                  </span>
                </span>
              </td>
              <td><p>${scoreDisplay}</p></td>
            </tr>`;
        })
        .join("");
    }

    openModal(modal);
  } catch (err) {
    console.error("Error opening view modal:", err);
    if (typeof showToast === "function")
      showToast("Failed to view grade details", "error");
  }
}

async function handleEditGrades(gradeId) {
  if (!gradeId || gradeId === "undefined") {
    console.error("handleEditGrades received invalid gradeId:", gradeId);
    if (typeof showToast === "function") showToast("Invalid Grade ID", "error");
    return;
  }

  const modal = document.getElementById("editGradeModal");
  if (!modal) return;

  setGradeEditFeedback();

  currentEditGradeId = gradeId;

  const escapeHtml = (str) =>
    String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");

  const skeletonText = `<span class="skeleton-text">Loading...</span>`;
  document.getElementById("editModalClass").innerHTML = skeletonText;
  document.getElementById("editModalSubject").innerHTML = skeletonText;
  document.getElementById("editModalAssessment").innerHTML = skeletonText;
  document.getElementById("editModalAssessmentPeriod").innerHTML = skeletonText;
  document.getElementById("editModalAcademicYear").innerHTML = skeletonText;
  document.getElementById("editModalSemester").innerHTML = skeletonText;
  document.getElementById("editModalDate").innerHTML = skeletonText;
  document.getElementById("editModalCreator").innerHTML = skeletonText;

  const elMaxMarks = document.getElementById("editModalMaxMarks");
  if (elMaxMarks) elMaxMarks.innerHTML = skeletonText;

  const tbody = document.getElementById("editGradeTableBody");
  tbody.innerHTML = `<tr><td colspan="2" style="text-align: center; color: #888;">Loading records...</td></tr>`;

  openModal(modal);

  try {
    const client = window.supabaseClient || supabaseClient;

    const { data: grade, error } = await client
      .from("grades")
      .select(
        `
        id,
        status,
        created_at,
        created_by,
        assessment_categories ( name, marks ),
        assessments ( name, maximum_marks ),
        academic_years ( year_label ),
        terms ( name ),
        classes ( name ),
        subjects ( name ),
        grade_records (
          id,
          student_id,
          score,
          students (
            id, student_id,
            profiles ( full_name, photo_url )
          )
        )
      `,
      )
      .eq("id", gradeId)
      .single();

    if (error) throw error;
    const creatorProfiles = await getGradeCreatorProfiles(client, [
      grade.created_by,
    ]);

    const categoryMax =
      grade.assessment_categories?.marks != null
        ? Number(grade.assessment_categories.marks)
        : null;

    const periodMax =
      grade.assessments?.maximum_marks != null
        ? Number(grade.assessments.maximum_marks)
        : null;

    const effectiveMax = Math.min(
      categoryMax ?? Infinity,
      periodMax ?? Infinity,
    );
    const finalMaxMarks = isFinite(effectiveMax) ? effectiveMax : null;

    const elCatMax = document.getElementById("editModalCategoryMax");
    if (elCatMax) {
      elCatMax.textContent =
        categoryMax !== null ? `(Category Max: ${categoryMax})` : "";
    }

    const elPerMax = document.getElementById("editModalPeriodMax");
    if (elPerMax) {
      elPerMax.textContent =
        periodMax !== null ? `(Period Max: ${periodMax})` : "";
    }

    const elMaxMarks = document.getElementById("editModalMaxMarks");
    if (elMaxMarks) {
      elMaxMarks.textContent =
        finalMaxMarks !== null ? `${finalMaxMarks} Marks` : "No Limit";
    }

    document.getElementById("editModalClass").textContent =
      grade.classes?.name || "-";
    document.getElementById("editModalSubject").textContent =
      grade.subjects?.name || "-";
    document.getElementById("editModalAssessment").textContent =
      grade.assessment_categories?.name || "-";
    document.getElementById("editModalAssessmentPeriod").textContent =
      grade.assessments?.name || "-";
    document.getElementById("editModalAcademicYear").textContent =
      grade.academic_years?.year_label || "-";
    document.getElementById("editModalSemester").textContent =
      grade.terms?.name || "-";
    document.getElementById("editModalDate").textContent = grade.created_at
      ? new Date(grade.created_at).toLocaleDateString("en-GB", {
          day: "2-digit",
          month: "short",
          year: "numeric",
        })
      : "-";
    document.getElementById("editModalCreator").innerHTML = renderGradeCreator(
      creatorProfiles.get(grade.created_by),
    );

    if (elMaxMarks) {
      elMaxMarks.textContent =
        finalMaxMarks !== null ? `${finalMaxMarks} Marks` : "No Limit";
    }

    const statusSelect = document.getElementById("editModalStatusSelect");
    if (statusSelect) {
      const initialStatus = (grade.status || "drafted")
        .toLowerCase()
        .includes("drafted")
        ? "drafted"
        : "submitted";

      statusSelect.value = initialStatus;
      statusSelect.dataset.initialValue = initialStatus;
    }

    const tbody = document.getElementById("editGradeTableBody");
    const records = grade.grade_records || [];
    const identitySnapshots =
      await window.loadTransferredStudentIdentitySnapshots(
        records.map((record) => record.student_id),
      );

    if (records.length === 0) {
      tbody.innerHTML = `<tr><td colspan="2" style="text-align: center; color: #888;">No student records found.</td></tr>`;
    } else {
      tbody.innerHTML = records
        .map((rec) => {
          const snapshot = identitySnapshots.get(rec.student_id);
          const studentName = escapeHtml(
            rec.students?.profiles?.full_name ||
              snapshot?.student_name_snapshot ||
              "-",
          );
          const studentId = escapeHtml(
            rec.students?.student_id || snapshot?.student_code_snapshot || "-",
          );
          const studentPhoto = escapeHtml(
            rec.students?.profiles?.photo_url ||
              snapshot?.student_photo_snapshot ||
              window.DEFAULT_PROFILE_AVATAR ||
              "",
          );
          const scoreVal = rec.score ?? "";

          return `
 <tr data-record-id="${rec.id}">
          <td>
            <span class="app-person-cell">
              <img class="app-person-avatar" src="${studentPhoto}" alt="" loading="lazy" />
              <span class="app-person-meta">
                <span>${studentName}</span>
                <small class="app-person-id">Student ID: ${studentId}</small>
              </span>
            </span>
          </td>
          <td class="form-group">
            <input
              type="number"
              class="edit-score-input"
              data-record-id="${rec.id}"
              data-student-id="${escapeHTML(rec.student_id)}"
              data-initial-value="${scoreVal}"
              value="${scoreVal}"
              placeholder="0 - ${finalMaxMarks ?? "Max"}"
              step="0.01"
              min="0"
              ${finalMaxMarks !== null ? `max="${finalMaxMarks}"` : ""}
            />
          </td>
         </tr>`;
        })
        .join("");
    }
  } catch (err) {
    console.error("Error opening edit modal:", err);
    const message = `Could not load this grade for editing: ${err?.message || err?.details || "Unknown database or network error."}`;
    setGradeEditFeedback(message);
    if (typeof showToast === "function") showToast(message, "error");
  }
}

function setGradeEditFeedback(message = "", type = "error") {
  setGradeModalFeedback("editGradeFeedback", message, type);
}

function setGradeModalFeedback(elementId, message = "", type = "error") {
  const panel = document.getElementById(elementId);
  if (!panel) return;
  panel.textContent = message;
  panel.classList.toggle("is-info", type === "info");
  panel.hidden = !message;
}

document.addEventListener("DOMContentLoaded", () => {
  const tbody = document.getElementById("gradesTableBody");
  if (!tbody) return;

  const selectAllControls = [
    document.getElementById("selectAllDraftGrades"),
    document.getElementById("selectAllDraftGradesHeader"),
  ].filter(Boolean);
  tbody.addEventListener("change", (event) => {
    const checkbox = event.target.closest(".grade-draft-select");
    if (!checkbox) return;
    const id = String(checkbox.dataset.gradeId || "");
    if (checkbox.checked) selectedGradeDraftIds.add(id);
    else selectedGradeDraftIds.delete(id);
    syncGradeBulkToolbar();
  });
  selectAllControls.forEach((control) => {
    control.addEventListener("change", () => {
      document.querySelectorAll(".grade-draft-select").forEach((checkbox) => {
        const id = String(checkbox.dataset.gradeId || "");
        checkbox.checked = control.checked;
        if (control.checked) selectedGradeDraftIds.add(id);
        else selectedGradeDraftIds.delete(id);
      });
      syncGradeBulkToolbar();
    });
  });
  document.getElementById("submitSelectedGrades")?.addEventListener("click", submitSelectedGradeDrafts);

  document
    .getElementById("nextGradesPage")
    ?.addEventListener("click", () => loadGradesList(true));

  tbody.addEventListener("click", async (e) => {
    const btn = e.target.closest(".grades-actions-btn");
    if (!btn || btn.disabled) return;

    const action = btn.getAttribute("data-action");

    const row = btn.closest("tr");
    const gradeId =
      btn.getAttribute("data-grade-id") || row?.getAttribute("data-grade-id");

    if (!gradeId || gradeId === "undefined") {
      console.error("Unable to locate valid gradeId on target:", btn);
      return;
    }

    try {
      btn.disabled = true;

      if (action === "view") {
        await handleViewGrades(gradeId);
      } else if (action === "edit") {
        await handleEditGrades(gradeId);
      }
    } catch (err) {
      console.error(`Error processing ${action} action:`, err);
    } finally {
      btn.disabled = false;
    }
  });
});

function syncGradeBulkToolbar() {
  const toolbar = document.getElementById("gradesBulkToolbar");
  const count = document.getElementById("gradesBulkSelectionCount");
  const controls = [
    document.getElementById("selectAllDraftGrades"),
    document.getElementById("selectAllDraftGradesHeader"),
  ];
  const checkboxes = [...document.querySelectorAll(".grade-draft-select")];
  const selectedVisible = checkboxes.filter((checkbox) => checkbox.checked).length;
  if (toolbar) toolbar.hidden = checkboxes.length === 0 && selectedGradeDraftIds.size === 0;
  if (count) count.textContent = `${selectedGradeDraftIds.size} selected`;
  controls.forEach((control) => {
    if (!control) return;
    control.checked = checkboxes.length > 0 && selectedVisible === checkboxes.length;
    control.indeterminate = selectedVisible > 0 && selectedVisible < checkboxes.length;
  });
}

async function submitSelectedGradeDrafts(event) {
  const ids = [...selectedGradeDraftIds];
  if (!ids.length) return;
  const button = event.currentTarget;
  const originalText = button.textContent;
  button.disabled = true;
  button.textContent = "Submitting…";
  try {
    const client = window.supabaseClient || supabaseClient;
    const authContext = await window.getAuthContext();
    gradesViewerRole = String(authContext?.profile?.role || "").toLowerCase();
    updateGradesScopeChip();
    syncGradeClearFiltersButton();
    const schoolId = authContext?.profile?.school_id;
    if (!schoolId) throw new Error("Your account is not linked to a school.");
    const { data, error } = await client.rpc("bulk_submit_grades", {
      p_grade_ids: ids,
    });
    if (error) throw error;
    const submittedCount = Number(data?.updated_count || 0);
    const notifiedCount = Number(data?.notified_student_count || 0);
    const parentCount = Number(data?.notified_parent_count || 0);
    showToast(`${submittedCount} grade ${submittedCount === 1 ? "draft" : "drafts"} submitted. Summary notices created for ${notifiedCount} students and ${parentCount} parents.`, "success");
    invalidateGradebookCache();
    await loadGradesList();
  } catch (error) {
    console.error("Bulk grade submission failed:", error);
    showToast(`Could not submit grade drafts: ${error.message || "Please try again."}`, "error");
  } finally {
    button.disabled = false;
    button.textContent = originalText;
    syncGradeBulkToolbar();
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  const loadingIndicator = document.getElementById("gradesTableLoading");
  if (loadingIndicator) {
    const label = loadingIndicator.querySelector("span:last-child");
    if (label) label.textContent = "Loading grade records…";
    loadingIndicator.hidden = false;
  }

  if (typeof initGradeModalEventListeners === "function") {
    initGradeModalEventListeners();
  }
  if (typeof initGradeFormListeners === "function") {
    initGradeFormListeners();
  }

  initToolbarListeners();
  initGradebookListeners();
  window.bindPageRefreshButton?.("refreshGradesBtn", async () => {
    invalidateGradebookCache();
    lastRenderedGradebookKey = null;
    await loadAcademicContext();
    await loadGradesList();
  });
  const contextPromise = loadAcademicContext();
  await populateToolbarDropdowns();
  updateGradesScopeChip();
  syncGradeClearFiltersButton();
  await Promise.all([
    loadGradesList(),
    contextPromise.then(() => populateClassOptions()),
  ]);
});

document
  .getElementById("editGradeForm")
  ?.addEventListener("submit", async (e) => {
    e.preventDefault();
    setGradeEditFeedback();
    if (!currentEditGradeId) return;

    const statusSelect = document.getElementById("editModalStatusSelect");
    const currentStatus = statusSelect
      ? statusSelect.value.toLowerCase()
      : "drafted";
    const initialStatus = statusSelect?.dataset.initialValue || "";

    let hasStatusChanged = currentStatus !== initialStatus;
    let hasScoresChanged = false;

    const inputs = document.querySelectorAll("#editGradeForm .edit-score-input");
    const validationErrors = [];
    inputs.forEach((input) => {
      const initialScore = input.dataset.initialValue ?? "";
      const currentScore = input.value.trim();

      if (currentScore !== "") {
        const score = Number(currentScore);
        const studentName =
          input.closest("tr")?.querySelector(".app-person-meta > span")?.textContent?.trim() || "Student";
        const maximum = input.max === "" ? null : Number(input.max);
        if (!Number.isFinite(score)) {
          validationErrors.push(`${studentName}: enter a valid numeric score.`);
        } else if (score < 0) {
          validationErrors.push(`${studentName}: score cannot be below 0.`);
        } else if (maximum !== null && score > maximum) {
          validationErrors.push(`${studentName}: score cannot exceed ${maximum} marks.`);
        }
      }

      if (initialScore !== currentScore) {
        hasScoresChanged = true;
      }
    });

    if (validationErrors.length) {
      const message = `Fix these score errors before updating:\n${validationErrors.slice(0, 5).join("\n")}${validationErrors.length > 5 ? `\n…and ${validationErrors.length - 5} more.` : ""}`;
      setGradeEditFeedback(message);
      return;
    }

    if (!hasStatusChanged && !hasScoresChanged) {
      setGradeEditFeedback("No changes detected. Update a score or workflow status before saving.", "info");
      if (typeof showToast === "function") {
        showToast("No changes detected.", "info");
      }
      return;
    }

    const submitBtn = e.target.querySelector('button[type="submit"]');
    const originalBtnText = submitBtn ? submitBtn.textContent : "Save";
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "Updating...";
    }

    try {
      const client = window.supabaseClient || supabaseClient;

      if (hasStatusChanged) {
        const { error: gradeErr } = await client
          .from("grades")
          .update({ status: currentStatus })
          .eq("id", currentEditGradeId);

        if (gradeErr) throw gradeErr;
      }

      const changedInputs = [];

      inputs.forEach((input) => {
        const recordId = input.dataset.recordId;
        const rawVal = input.value.trim();
        const initialScore = input.dataset.initialValue ?? "";

        let score = null;
        if (rawVal !== "") {
          const parsed = parseFloat(rawVal);
          if (isNaN(parsed))
            throw new Error(`Invalid score number for student record.`);
          score = parsed;
        }

        if (initialScore !== rawVal) {
          changedInputs.push({ recordId, score });
        }
      });

      // Update changed records sequentially to avoid parallel lock contention and statement timeouts
      for (const item of changedInputs) {
        const { error: recordErr } = await client
          .from("grade_records")
          .update({ score: item.score })
          .eq("id", item.recordId);

        if (recordErr) throw recordErr;
      }

      if (typeof showToast === "function") {
        showToast("Grades updated successfully!", "success");
      }

      invalidateGradebookCache();
      closeModal(document.getElementById("editGradeModal"));
      if (typeof loadGradesList === "function") loadGradesList();

    } catch (err) {
      console.error("Error saving updated grades:", err);
      const message = /historical/i.test(String(err?.message || ""))
        ? err.message
        : `Could not update grades: ${err?.message || err?.details || "Unknown database or network error."}${err?.code ? ` (code ${err.code})` : ""}`;
      setGradeEditFeedback(message);
      if (typeof showToast === "function") {
        showToast(message, "error");
      }
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = originalBtnText;
      }
    }
  });

async function populateToolbarDropdowns() {
  const classFilter = document.getElementById("gradeToolbarClassSelect");
  const subjectFilter = document.getElementById("gradeToolbarSubjectSelect");
  const categoryFilter = document.getElementById("gradeToolbarCategorySelect");
  const yearFilter = document.getElementById("gradeToolbarYearSelect");
  const termFilter = document.getElementById("gradeToolbarTermSelect");
  const assessmentFilter = document.getElementById("gradeToolbarAssessmentSelect");

  const client = window.supabaseClient || supabaseClient;

  try {
    const isGradeLookupActive = (status) =>
      String(status || "").trim().toLowerCase() === "active";

    const authPromise =
      typeof window.getAuthContext === "function"
        ? window.getAuthContext()
        : client.auth.getUser().then(async ({ data }) => {
            const authUser = data?.user || null;
            if (!authUser) return { user: null, profile: null };
            const { data: authProfile } = await client
              .from("profiles")
              .select("role")
              .eq("id", authUser.id)
              .maybeSingle();
            return { user: authUser, profile: authProfile || null };
          });

    const [yearsResult, termsResult, assessmentsResult, authContext] = await Promise.all([
      client
        .from("academic_years")
        .select("id, year_label, status")
        .order("year_label", { ascending: false }),
      client
        .from("terms")
        .select("id, name, academic_year_id, status, is_archived, start_date")
        .eq("is_archived", false)
        .order("start_date", { ascending: true }),
      client.from("assessments").select("id, name, academic_year_id").order("name"),
      authPromise,
    ]);
    if (yearsResult.error) throw yearsResult.error;
    if (termsResult.error) throw termsResult.error;
    if (assessmentsResult.error) throw assessmentsResult.error;

    const terms = termsResult.data || [];
    const assessments = assessmentsResult.data || [];
    const renderTerms = () => {
      if (!termFilter) return;
      const previousLabel =
        termFilter.selectedOptions?.[0]?.textContent?.trim().toLowerCase() || "";
      const selectedTerm = termFilter.value;
      const selectedYear = yearFilter?.value;

      const sortedTerms = [...terms].sort((a, b) => {
        const aYearMatch =
          selectedYear && String(a.academic_year_id) === String(selectedYear)
            ? 1
            : 0;
        const bYearMatch =
          selectedYear && String(b.academic_year_id) === String(selectedYear)
            ? 1
            : 0;
        if (bYearMatch !== aYearMatch) return bYearMatch - aYearMatch;

        const aActive = isGradeLookupActive(a.status) ? 1 : 0;
        const bActive = isGradeLookupActive(b.status) ? 1 : 0;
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
        const aActive = isGradeLookupActive(a.status) ? 1 : 0;
        const bActive = isGradeLookupActive(b.status) ? 1 : 0;
        if (bActive !== aActive) return bActive - aActive;

        return String(a.name || "").localeCompare(String(b.name || ""), undefined, {
          numeric: true,
          sensitivity: "base",
        });
      });

      if (!dedupedTerms.length) {
        termFilter.replaceChildren(new Option("All Semesters", ""));
        termFilter.disabled = true;
        return;
      }

      termFilter.replaceChildren(
        new Option("All Semesters", ""),
        ...dedupedTerms.map((term) => new Option(term.name, String(term.id))),
      );
      termFilter.disabled = false;

      if (selectedTerm === "") {
        termFilter.value = "";
      } else {
        const matchById = dedupedTerms.find(
          (term) => String(term.id) === String(selectedTerm),
        );
        const matchByName = previousLabel
          ? dedupedTerms.find(
              (term) =>
                String(term.name || "").trim().toLowerCase() === previousLabel,
            )
          : null;
        if (matchById) {
          termFilter.value = String(matchById.id);
        } else if (matchByName) {
          termFilter.value = String(matchByName.id);
        } else {
          termFilter.selectedIndex = 0;
        }
      }
    };
    const renderAssessments = () => {
      if (!assessmentFilter) return;
      const selectedYear = yearFilter?.value;
      const visible = selectedYear
        ? assessments.filter((a) => String(a.academic_year_id) === String(selectedYear))
        : assessments;
      setAssessmentPeriodOptions(
        assessmentFilter,
        visible,
        "All Assessment Periods",
      );
    };
    if (yearFilter && yearsResult.data) {
      const yearsSorted = [...yearsResult.data]
        .filter((yr) => String(yr.status || "").toLowerCase() !== "deleted")
        .sort((a, b) => {
          const activeDiff =
            (isGradeLookupActive(b.status) ? 1 : 0) -
            (isGradeLookupActive(a.status) ? 1 : 0);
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
        yearFilter.replaceChildren(
          ...years.map((year) => new Option(year.year_label, String(year.id))),
        );
        yearFilter.selectedIndex = 0;
      } else {
        yearFilter.replaceChildren(new Option("No Academic Years", ""));
      }
    }
    renderTerms();
    renderAssessments();
    if (yearFilter && !yearFilter.dataset.listenerBound) {
      yearFilter.addEventListener("change", () => {
        renderTerms();
        renderAssessments();
        loadGradesList();
      });
      yearFilter.dataset.listenerBound = "true";
    }
    if (termFilter && !termFilter.dataset.listenerBound) {
      termFilter.addEventListener("change", loadGradesList);
      termFilter.dataset.listenerBound = "true";
    }
    if (assessmentFilter && !assessmentFilter.dataset.listenerBound) {
      assessmentFilter.addEventListener("change", loadGradesList);
      assessmentFilter.dataset.listenerBound = "true";
    }

    const user = authContext?.user || null;
    const role = authContext?.profile?.role
      ? String(authContext.profile.role).toLowerCase()
      : "admin";

    const activeYearId =
      window.activeAcademicYearId ||
      activeAcademicYearId ||
      yearsResult.data?.find((yr) => isGradeLookupActive(yr.status))?.id ||
      null;

    if (role === "teacher" && user) {
      let query = client
        .from("teacher_assignments")
        .select(
          "class_id, classes(id, name, status), subject_id, subjects(id, name, status)",
        )
        .eq("teacher_id", user.id)
        .ilike("status", "active");

      if (activeYearId) {
        query = query.eq("academic_year_id", activeYearId);
      }

      const [{ data: assignments }, categoryRes] = await Promise.all([
        query,
        client
          .from("assessment_categories")
          .select("id, name")
          .ilike("status", "active")
          .order("name"),
      ]);

      const classMap = new Map();
      const subjectMap = new Map();

      (assignments || []).forEach((a) => {
        if (
          a.classes?.id &&
          (!a.classes.status || a.classes.status.toLowerCase() === "active")
        ) {
          classMap.set(a.classes.id, a.classes.name);
        }
        if (
          a.subjects?.id &&
          (!a.subjects.status || a.subjects.status.toLowerCase() === "active")
        ) {
          subjectMap.set(a.subjects.id, a.subjects.name);
        }
      });

      if (classFilter) {
        if (classMap.size === 0) {
          classFilter.innerHTML = `<option value="">No Active Classes</option>`;
          classFilter.disabled = true;
        } else {
          classFilter.disabled = false;
          classFilter.innerHTML = "";
          [...classMap.entries()]
            .sort((a, b) =>
              a[1].localeCompare(b[1], undefined, {
                numeric: true,
                sensitivity: "base",
              }),
            )
            .forEach(([id, name]) => {
              classFilter.appendChild(new Option(name, id));
            });
          classFilter.selectedIndex = 0;
        }
      }

      if (subjectFilter) {
        if (subjectMap.size === 0) {
          subjectFilter.innerHTML = `<option value="">No Active Subjects</option>`;
          subjectFilter.disabled = true;
        } else {
          subjectFilter.disabled = false;
          subjectFilter.innerHTML = `<option value="">All Subjects</option>`;
          [...subjectMap.entries()]
            .sort((a, b) => a[1].localeCompare(b[1]))
            .forEach(([id, name]) => {
              subjectFilter.appendChild(new Option(name, id));
            });
        }
      }

      if (categoryFilter && categoryRes.data) {
        categoryFilter.innerHTML = `<option value="">All Assessment Categories</option>`;
        categoryRes.data.forEach((cat) => {
          categoryFilter.appendChild(new Option(cat.name, cat.id));
        });
      }

      const addBtn = document.getElementById("addGrade");
      if (classMap.size === 0 && addBtn) {
        addBtn.disabled = true;
        addBtn.title = "No active class assignments";
      }
    } else {
      const [classRes, subjectRes, categoryRes] = await Promise.all([
        client
          .from("classes")
          .select("id, name")
          .ilike("status", "active")
          .order("name"),
        client
          .from("subjects")
          .select("id, name")
          .ilike("status", "active")
          .order("name"),
        client
          .from("assessment_categories")
          .select("id, name")
          .ilike("status", "active")
          .order("name"),
      ]);

      if (classFilter && classRes.data) {
        const uniqueClasses = new Map();
        [...classRes.data]
          .sort((a, b) =>
            String(a.name || "").localeCompare(String(b.name || ""), undefined, {
              numeric: true,
              sensitivity: "base",
            }),
          )
          .forEach((c) => {
            const key = String(c.name || "").trim().toLowerCase();
            if (key && !uniqueClasses.has(key)) uniqueClasses.set(key, c);
          });
        const classes = [...uniqueClasses.values()];
        if (classes.length) {
          classFilter.disabled = false;
          classFilter.replaceChildren(
            ...classes.map((c) => new Option(c.name, c.id)),
          );
          classFilter.selectedIndex = 0;
        } else {
          classFilter.disabled = true;
          classFilter.replaceChildren(new Option("No Active Classes", ""));
        }
      }

      if (subjectFilter && subjectRes.data) {
        subjectFilter.disabled = false;
        subjectFilter.innerHTML = `<option value="">All Subjects</option>`;
        subjectRes.data.forEach((s) => {
          subjectFilter.appendChild(new Option(s.name, s.id));
        });
      }

      if (categoryFilter && categoryRes.data) {
        categoryFilter.innerHTML = `<option value="">All Assessment Categories</option>`;
        categoryRes.data.forEach((cat) => {
          categoryFilter.appendChild(new Option(cat.name, cat.id));
        });
      }
    }
  } catch (err) {
    console.error("Error populating toolbar filters:", err);
  }
}

function handleToolbarFilter() {
  const searchQuery = (document.getElementById("gradeSearchInput")?.value || "")
    .toLowerCase()
    .trim();
  const selectedClass = document.getElementById(
    "gradeToolbarClassSelect",
  )?.value;
  const selectedSubject = document.getElementById(
    "gradeToolbarSubjectSelect",
  )?.value;
  const selectedCategory = document.getElementById(
    "gradeToolbarCategorySelect",
  )?.value;

  const rows = document.querySelectorAll("#gradesTableBody tr");

  rows.forEach((row) => {
    const textContent = row.textContent.toLowerCase();
    const rowClassId = row.dataset.classId;
    const rowSubjectId = row.dataset.subjectId;
    const rowCategoryId = row.dataset.categoryId;

    const matchesSearch = !searchQuery || textContent.includes(searchQuery);
    const matchesClass = !selectedClass || rowClassId === selectedClass;
    const matchesSubject = !selectedSubject || rowSubjectId === selectedSubject;
    const matchesCategory =
      !selectedCategory || rowCategoryId === selectedCategory;

    if (matchesSearch && matchesClass && matchesSubject && matchesCategory) {
      row.style.display = "";
    } else {
      row.style.display = "none";
    }
  });
}

function initToolbarListeners() {
  const searchInput = document.getElementById("gradeSearchInput");
  const classFilter = document.getElementById("gradeToolbarClassSelect");
  const subjectFilter = document.getElementById("gradeToolbarSubjectSelect");
  const yearFilter = document.getElementById("gradeToolbarYearSelect");
  const termFilter = document.getElementById("gradeToolbarTermSelect");
  const assessmentFilter = document.getElementById("gradeToolbarAssessmentSelect");
  const categoryFilter = document.getElementById("gradeToolbarCategorySelect");
  const statusFilter = document.getElementById("gradeToolbarStatusSelect");
  const startDateFilter = document.getElementById("gradeToolbarStartDate");
  const clearBtn = document.getElementById("clearGradeFiltersBtn");

  if (searchInput) {
    searchInput.addEventListener("input", () => {
      syncGradeClearFiltersButton();
      clearTimeout(gradeSearchDebounceTimer);
      gradeSearchDebounceTimer = setTimeout(loadGradesList, 250);
    });
  }
  if (classFilter) {
    classFilter.addEventListener("change", () => {
      syncGradeClearFiltersButton();
      loadGradesList();
    });
  }
  if (subjectFilter) {
    subjectFilter.addEventListener("change", () => {
      syncGradeClearFiltersButton();
      loadGradesList();
    });
  }
  if (categoryFilter) {
    categoryFilter.addEventListener("change", () => {
      syncGradeClearFiltersButton();
      loadGradesList();
    });
  }
  if (statusFilter) {
    statusFilter.addEventListener("change", () => {
      syncGradeClearFiltersButton();
      loadGradesList();
    });
  }
  if (startDateFilter) {
    startDateFilter.addEventListener("change", () => {
      syncGradeClearFiltersButton();
      loadGradesList();
    });
  }
  if (clearBtn && !clearBtn.dataset.bound) {
    clearBtn.dataset.bound = "true";
    clearBtn.addEventListener("click", () => {
      if (searchInput) searchInput.value = "";
      if (classFilter && classFilter.options.length > 0) {
        classFilter.selectedIndex = 0;
      }
      if (subjectFilter) subjectFilter.value = "";
      if (categoryFilter) categoryFilter.value = "";
      if (statusFilter) statusFilter.value = "";
      if (startDateFilter) startDateFilter.value = "";
      if (termFilter) termFilter.value = "";
      if (assessmentFilter) assessmentFilter.value = "";
      if (yearFilter && yearFilter.options.length > 0 && yearFilter.selectedIndex > 0) {
        yearFilter.selectedIndex = 0;
        yearFilter.dispatchEvent(new Event("change"));
        updateGradesScopeChip();
        syncGradeClearFiltersButton();
        return;
      }
      updateGradesScopeChip();
      syncGradeClearFiltersButton();
      loadGradesList();
    });
  }
  syncGradeClearFiltersButton();
}
