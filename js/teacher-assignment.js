const formatDate = (dateString) => {
  if (!dateString) return "-";
  const date = new Date(dateString);
  if (isNaN(date.getTime())) return "-";
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
};

function teacherAssignmentErrorMessage(error, action = "load") {
  const code = String(error?.code || "").toUpperCase();
  const status = Number(error?.status || error?.statusCode || 0);
  const details = `${error?.message || ""} ${error?.details || ""} ${error?.hint || ""}`.toLowerCase();

  if (
    status === 401 ||
    code === "PGRST301" ||
    /invalid jwt|session.*expired|refresh token/.test(details)
  ) {
    return "Your session has expired. Sign in again, then retry.";
  }
  if (/school.{0,30}inactive|inactive.{0,30}school|school is not active/.test(details)) {
    return "This school is inactive. You can view existing teacher assignments, but changes are unavailable until the school is reactivated.";
  }
  if (
    code === "42501" ||
    status === 403 ||
    /row-level security|permission denied|insufficient privilege|not authorized|unauthorized|access denied|not allowed/.test(details)
  ) {
    return action === "load"
      ? "You do not have permission to view teacher assignments. Contact your school administrator."
      : `Teacher assignments could not be ${action === "update" ? "updated" : action === "copy" ? "copied" : "saved"}. The school may be inactive, or your account may not have permission. Contact your school administrator.`;
  }
  if (/failed to fetch|fetch failed|network|connection|timeout|timed out/.test(details)) {
    return "Teacher assignments could not be reached. Check your internet connection and try again.";
  }
  if (code === "23505" || /duplicate key|already exists|unique constraint/.test(details)) {
    if (/class already has an active class teacher|another active class teacher/.test(details)) {
      return "This class already has a different class teacher for the active academic year.";
    }
    if (details.includes("idx_unique_class_teacher_per_class")) {
      return "This class already has a class teacher for the selected academic year.";
    }
    return "A matching teacher assignment already exists. Review the teacher, subject, class, and academic year.";
  }
  if (code === "23503" || /foreign key|violates.*constraint/.test(details)) {
    return "One of the selected teachers, subjects, classes, or academic years is no longer available. Refresh the page and try again.";
  }
  if (code === "PGRST116") {
    if (action === "view") {
      return "This teacher assignment could not be found. Refresh the list and try again.";
    }
    if (action === "update") {
      return "This assignment could not be updated. It may no longer exist, or your school or account may not allow the change. Refresh the list and contact your school administrator if the problem continues.";
    }
    return "The requested teacher assignment is no longer available. Refresh the page and try again.";
  }
  if (code === "23514" || code === "22P02" || code === "22023") {
    return "Some assignment information is invalid. Review your selections and try again.";
  }

  return action === "load"
    ? "Teacher assignments could not be loaded. Please try again."
    : `The teacher assignment could not be ${action === "update" ? "updated" : "saved"}. Please try again.`;
}

function showTeacherAssignmentError(error, action = "load") {
  console.error(`Teacher assignments ${action} error:`, error);
  const message = teacherAssignmentErrorMessage(error, action);
  if (typeof showToast === "function") showToast(message, "error");
  return message;
}

function isAssignmentLookupActive(status) {
  return String(status || "").trim().toLowerCase() === "active";
}

async function loadAssignmentFilterLookups() {
  const subjectSelect = document.getElementById("filterSubject");
  const classSelect = document.getElementById("filterClass");
  const yearSelect = document.getElementById("filterAcademicYear");
  if (!subjectSelect || !classSelect || !yearSelect) return;

  if (!window.supabaseClient) return;
  const schoolId = await getCurrentUserSchoolId();

  let yearsQuery = window.supabaseClient
    .from("academic_years")
    .select("id, year_label, status")
    .order("year_label", { ascending: false });
  let classesQuery = window.supabaseClient
    .from("classes")
    .select("id, name, status, is_archived")
    .eq("is_archived", false)
    .order("name", { ascending: true });
  let subjectsQuery = window.supabaseClient
    .from("subjects")
    .select("id, name, status, is_archived")
    .eq("is_archived", false)
    .order("name", { ascending: true });

  if (schoolId) {
    yearsQuery = yearsQuery.eq("school_id", schoolId);
    classesQuery = classesQuery.eq("school_id", schoolId);
    subjectsQuery = subjectsQuery.eq("school_id", schoolId);
  }

  const [yearsRes, classesRes, subjectsRes] = await Promise.all([
    yearsQuery,
    classesQuery,
    subjectsQuery,
  ]);
  if (yearsRes.error) throw yearsRes.error;
  if (classesRes.error) throw classesRes.error;
  if (subjectsRes.error) throw subjectsRes.error;

  const yearsSorted = (yearsRes.data || [])
    .filter((yr) => String(yr.status || "").toLowerCase() !== "deleted")
    .sort((a, b) => {
      const activeDiff =
        (isAssignmentLookupActive(b.status) ? 1 : 0) -
        (isAssignmentLookupActive(a.status) ? 1 : 0);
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

  const subjectsSorted = (subjectsRes.data || []).sort((a, b) =>
    String(a.name || "").localeCompare(String(b.name || ""), undefined, {
      numeric: true,
      sensitivity: "base",
    }),
  );
  const uniqueSubjects = new Map();
  subjectsSorted.forEach((sub) => {
    const key = String(sub.name || "").trim().toLowerCase();
    if (key && !uniqueSubjects.has(key)) uniqueSubjects.set(key, sub);
  });
  const subjects = [...uniqueSubjects.values()];
  subjectSelect.replaceChildren(
    new Option("All Subjects", ""),
    ...subjects.map((sub) => new Option(sub.name || "Subject", String(sub.id))),
  );
}

function summarizeTeacherAssignments(rows = []) {
  let total = 0;
  let active = 0;
  let classTeachers = 0;
  const subjects = new Set();
  const classes = new Set();

  for (const row of rows) {
    total += 1;
    const status = String(row?.status || "inactive")
      .trim()
      .toLowerCase();
    if (status === "active") active += 1;
    if (row?.is_class_teacher === true) classTeachers += 1;
    if (row?.subjects?.id) subjects.add(String(row.subjects.id));
    else if (row?.subject_id) subjects.add(String(row.subject_id));
    if (row?.classes?.id) classes.add(String(row.classes.id));
    else if (row?.class_id) classes.add(String(row.class_id));
  }

  return {
    total,
    active,
    inactive: Math.max(0, total - active),
    classTeachers,
    subjectCount: subjects.size,
    classCount: classes.size,
  };
}

function updateAssignmentScopeChip() {
  if (typeof document === "undefined") return;
  const chip = document.getElementById("assignScopeChip");
  if (!chip) return;

  const yearLabel =
    document
      .getElementById("filterAcademicYear")
      ?.selectedOptions?.[0]?.textContent?.trim() || "";
  const classLabel =
    document
      .getElementById("filterClass")
      ?.selectedOptions?.[0]?.textContent?.trim() || "";

  const parts = [yearLabel, classLabel].filter(
    (part) =>
      part &&
      !/^(?:all\s|no\s)/i.test(part),
  );
  chip.textContent = parts.join(" · ");
  chip.hidden = parts.length === 0;
}

function updateAssignmentSummaryKpis(filteredRows = []) {
  if (typeof document === "undefined") return;
  const totalLoaded = Array.isArray(globalAssignmentsData)
    ? globalAssignmentsData.length
    : 0;
  const summary = summarizeTeacherAssignments(filteredRows);

  const totalEl = document.getElementById("assignKpiTotal");
  const totalSubEl = document.getElementById("assignKpiTotalSub");
  if (totalEl) totalEl.textContent = summary.total.toLocaleString();
  if (totalSubEl) {
    totalSubEl.textContent =
      summary.total === totalLoaded
        ? `${totalLoaded.toLocaleString()} loaded in view`
        : `filtered from ${totalLoaded.toLocaleString()} loaded`;
  }

  const activeEl = document.getElementById("assignKpiActive");
  const activeSubEl = document.getElementById("assignKpiActiveSub");
  if (activeEl) activeEl.textContent = summary.active.toLocaleString();
  if (activeSubEl) {
    activeSubEl.textContent = `${summary.inactive.toLocaleString()} inactive`;
  }

  const ctEl = document.getElementById("assignKpiClassTeachers");
  if (ctEl) ctEl.textContent = summary.classTeachers.toLocaleString();

  const subjectsEl = document.getElementById("assignKpiSubjects");
  const subjectsSubEl = document.getElementById("assignKpiSubjectsSub");
  if (subjectsEl) subjectsEl.textContent = summary.subjectCount.toLocaleString();
  if (subjectsSubEl) {
    subjectsSubEl.textContent = `across ${summary.classCount.toLocaleString()} ${summary.classCount === 1 ? "class" : "classes"}`;
  }

  const summaryEl = document.getElementById("assignmentsTableSummary");
  if (summaryEl) {
    summaryEl.textContent =
      summary.total === totalLoaded
        ? `Showing ${summary.total.toLocaleString()} loaded assignment${summary.total === 1 ? "" : "s"}`
        : `Showing ${summary.total.toLocaleString()} of ${totalLoaded.toLocaleString()} loaded assignments`;
  }

  const clearBtn = document.getElementById("clearAssignmentFiltersBtn");
  if (clearBtn) {
    const searchVal = document.getElementById("assignSearchInput")?.value.trim() || "";
    const subjectVal = document.getElementById("filterSubject")?.value || "";
    const statusVal = document.getElementById("filterStatus")?.value || "";
    clearBtn.hidden = !searchVal && !subjectVal && !statusVal;
  }

  updateAssignmentScopeChip();
}

document.addEventListener("DOMContentLoaded", async () => {
  try {
    await loadAssignmentFilterLookups();
  } catch (err) {
    console.error("Error loading assignment filter lookups:", err);
  }
  await loadAssignmentsTable();
});

function openModal(modal) {
  if (!modal) return;
  modal.style.display = "flex";
  document.body.style.overflow = "hidden";
}

function closeModal(modal) {
  if (!modal) return;

  modal.style.display = "none";
  document.body.style.overflow = "";

  const form = modal.querySelector("form");
  if (form) form.reset();

  const hiddenIdInput = modal.querySelector("#editAssignmentId");
  if (hiddenIdInput) hiddenIdInput.value = "";

  originalEditData = null;
}

function populateSelect(
  selectId,
  items,
  valueKey,
  textKey,
  defaultText,
  secondTextKey = null,
) {
  const select = document.getElementById(selectId);
  if (!select) return;

  select.innerHTML = `<option value="">${defaultText}</option>`;
  if (items && items.length > 0) {
    items.forEach((item) => {
      const option = document.createElement("option");
      option.value = item[valueKey];

      if (secondTextKey && item[secondTextKey]) {
        option.textContent = `${item[textKey]} (${item[secondTextKey]})`;
      } else {
        option.textContent = item[textKey];
      }

      select.appendChild(option);
    });
  }
}

let assignmentDropdownsLoaded = false;

let cachedUserSchoolId = null;
let dropdownsLoadingPromise = null;

async function getCurrentUserSchoolId() {
  if (cachedUserSchoolId) return cachedUserSchoolId;
  if (!window.supabaseClient) return null;

  const {
    data: { user },
  } = await window.supabaseClient.auth.getUser();
  if (!user) return null;

  const { data: profile, error } = await window.supabaseClient
    .from("profiles")
    .select("school_id")
    .eq("id", user.id)
    .maybeSingle();

  if (!error && profile?.school_id) {
    cachedUserSchoolId = profile.school_id;
    return cachedUserSchoolId;
  }
  return null;
}

async function fetchActiveAssignmentLookups(schoolId = null) {
  if (!window.supabaseClient) {
    throw new Error("Supabase client is unavailable");
  }
  const activeSchoolId = schoolId || (await getCurrentUserSchoolId());

  let teachersQuery = window.supabaseClient
    .from("teachers")
    .select(
      `
      id,
      staff_id,
      is_archived,
      profiles!inner ( id, full_name, role, status, is_archived )
    `,
    )
    .eq("profiles.role", "teacher")
    .eq("profiles.status", "active")
    .eq("profiles.is_archived", false)
    .eq("is_archived", false);

  let subjectsQuery = window.supabaseClient
    .from("subjects")
    .select("id, name")
    .in("status", ["active", "Active"])
    .eq("is_archived", false);

  let classesQuery = window.supabaseClient
    .from("classes")
    .select("id, name")
    .in("status", ["active", "Active"])
    .eq("is_archived", false);

  let yearsQuery = window.supabaseClient
    .from("academic_years")
    .select("id, year_label")
    .in("status", ["active", "Active"]);

  if (activeSchoolId) {
    teachersQuery = teachersQuery.eq("school_id", activeSchoolId);
    subjectsQuery = subjectsQuery.eq("school_id", activeSchoolId);
    classesQuery = classesQuery.eq("school_id", activeSchoolId);
    yearsQuery = yearsQuery.eq("school_id", activeSchoolId);
  }

  const [teachersRes, subjectsRes, classesRes, yearsRes] = await Promise.all([
    teachersQuery,
    subjectsQuery,
    classesQuery,
    yearsQuery,
  ]);

  const failedResult = [teachersRes, subjectsRes, classesRes, yearsRes].find(
    (result) => result.error,
  );
  if (failedResult) throw failedResult.error;

  const naturalCompare = (a, b) =>
    String(a || "").localeCompare(String(b || ""), undefined, {
      numeric: true,
      sensitivity: "base",
    });

  const teachers = (teachersRes.data || [])
    .map((t) => ({
      id: t.profiles?.id || t.id,
      full_name: t.profiles?.full_name || "Unknown",
      staff_id: t.staff_id || "",
    }))
    .sort((a, b) => naturalCompare(a.full_name, b.full_name));

  const subjects = [...(subjectsRes.data || [])].sort((a, b) =>
    naturalCompare(a.name, b.name),
  );
  const classes = [...(classesRes.data || [])].sort((a, b) =>
    naturalCompare(a.name, b.name),
  );
  const years = [...(yearsRes.data || [])].sort((a, b) =>
    naturalCompare(b.year_label, a.year_label),
  );

  return {
    schoolId: activeSchoolId,
    teachers,
    subjects,
    classes,
    years,
  };
}

async function loadFormDropdowns() {
  if (dropdownsLoadingPromise) return dropdownsLoadingPromise;

  dropdownsLoadingPromise = (async () => {
    try {
      const {
        teachers: formattedTeachers,
        subjects,
        classes,
        years,
      } = await fetchActiveAssignmentLookups();

      populateSelect(
        "assignTeacherId",
        formattedTeachers,
        "id",
        "full_name",
        "Select Teacher",
        "staff_id",
      );
      populateSelect(
        "assignSubjectId",
        subjects,
        "id",
        "name",
        "Select Subject",
      );
      populateSelect(
        "assignClassId",
        classes,
        "id",
        "name",
        "Select Class",
      );
      populateSelect(
        "assignAcademicYearId",
        years,
        "id",
        "year_label",
        "Select Academic Year",
      );
      assignmentDropdownsLoaded = true;
    } catch (err) {
      assignmentDropdownsLoaded = false;
      [
        ["assignTeacherId", "Select Teacher"],
        ["assignSubjectId", "Select Subject"],
        ["assignClassId", "Select Class"],
        ["assignAcademicYearId", "Select Academic Year"],
      ].forEach(([id, label]) => populateSelect(id, [], "id", "name", label));
      showTeacherAssignmentError(err, "load");
    } finally {
      dropdownsLoadingPromise = null;
    }
  })();

  return dropdownsLoadingPromise;
}

async function handleCreateAssignment(e) {
  e.preventDefault();

  setAssignmentCreateFeedback();

  const form = e.target;
  const saveBtn = form.querySelector("button[type='submit']");

  if (!window.supabaseClient) {
    setAssignmentCreateFeedback(
      showTeacherAssignmentError(new Error("Supabase client is unavailable"), "create"),
    );
    return;
  }

  const teacherId = document.getElementById("assignTeacherId").value;
  const subjectId = document.getElementById("assignSubjectId").value;
  const classId = document.getElementById("assignClassId").value;
  const academicYearId = document.getElementById("assignAcademicYearId").value;
  const isClassTeacher =
    document.getElementById("assignIsClassTeacher").value === "true";
  const status = document.getElementById("assignStatus").value;
  const description = document.getElementById("assignDescription").value.trim();

  if (!teacherId || !subjectId || !classId || !academicYearId) {
    const missing = [
      !teacherId && "Teacher",
      !subjectId && "Subject",
      !classId && "Class",
      !academicYearId && "Academic Year",
    ].filter(Boolean);
    const message = `Choose the required ${missing.join(", ")} ${missing.length === 1 ? "value" : "values"} before saving.`;
    setAssignmentCreateFeedback(message);
    showToast(message, "error");
    return;
  }

  try {
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = "Saving...";
    }

    const {
      data: { user },
      error: authError,
    } = await window.supabaseClient.auth.getUser();
    if (authError) throw authError;
    if (!user) {
      const message = "Your session has expired. Sign in again, then retry.";
      setAssignmentCreateFeedback(message);
      showToast(message, "error");
      return;
    }

    const { data: profile, error: profileError } = await window.supabaseClient
      .from("profiles")
      .select("school_id")
      .eq("id", user.id)
      .maybeSingle();
    if (profileError) throw profileError;
    if (!profile?.school_id) {
      const message = "Your school profile could not be found. Contact your school administrator.";
      setAssignmentCreateFeedback(message);
      showToast(message, "error");
      return;
    }

    const payload = {
      school_id: profile.school_id,
      teacher_id: teacherId,
      subject_id: subjectId,
      class_id: classId,
      academic_year_id: academicYearId,
      is_class_teacher: isClassTeacher,
      status: status ? status.toLowerCase() : "active",
      description: description || null,
    };

    const isValid = await validateTeacherAssignment(payload);
    if (!isValid) return;

    const { data: newAssignment, error } = await window.supabaseClient
      .from("teacher_assignments")
      .insert([payload])
      .select(
        `
        id,
        school_id,
        teacher_id,
        subject_id,
        class_id,
        academic_year_id,
        is_class_teacher,
        status,
        created_at,
        updated_at,
        description,
        profiles!teacher_id (
          id,
          full_name,
          photo_url,
          teachers ( staff_id )
        ),
        subjects ( id, name ),
        classes ( id, name ),
        academic_years ( id, year_label )
      `,
      )
      .single();

    if (error) {
      if (error.code === "23505") {
        const constraintName = error.details || error.message || "";

        if (constraintName.includes("idx_unique_class_teacher_per_class")) {
          const message = "This class already has a class teacher for the selected academic year. Review that assignment or choose a different class/year.";
          setAssignmentCreateFeedback(message);
          showToast(message, "error");
          return;
        }
      }
      throw error;
    }

    form.reset();
    addAssignmentToCurrentList(newAssignment);
    showToast("Teacher assignment added successfully!", "success");
  } catch (err) {
    setAssignmentCreateFeedback(showTeacherAssignmentError(err, "create"));
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = "Save";
    }
  }
}

async function validateTeacherAssignment({
  school_id,
  class_id,
  academic_year_id,
  subject_id,
  currentAssignmentId = null,
}) {
  const client = window.supabaseClient;
  if (!client) {
    setAssignmentCreateFeedback(
      showTeacherAssignmentError(new Error("Supabase client is unavailable"), "create"),
    );
    return false;
  }

  let query = client
    .from("teacher_assignments")
    .select("id, profiles(full_name)")
    .eq("school_id", school_id)
    .eq("class_id", class_id)
    .eq("academic_year_id", academic_year_id)
    .eq("subject_id", subject_id)
    .eq("status", "active");

  if (currentAssignmentId) query = query.neq("id", currentAssignmentId);

  const { data: existing, error } = await query;

  if (error) {
    setAssignmentCreateFeedback(showTeacherAssignmentError(error, "create"));
    return false;
  }

  if (existing && existing.length > 0) {
    const assignedTeacher =
      existing[0].profiles?.full_name || "Another teacher";
    const message = `${assignedTeacher} is already assigned to teach this subject for the selected class and academic year. Choose another teacher or review the existing assignment.`;
    setAssignmentCreateFeedback(message);
    showToast(message, "error");
    return false;
  }

  return true;
}

let originalEditData = null;

function setAssignmentEditFeedback(message = "", type = "error") {
  const panel = document.getElementById("editAssignmentFeedback");
  if (!panel) return;
  panel.textContent = message;
  panel.classList.toggle("is-info", type === "info");
  panel.hidden = !message;
}

function setAssignmentCreateFeedback(message = "", type = "error") {
  const panel = document.getElementById("assignFeedback");
  if (!panel) return;
  panel.textContent = message;
  panel.classList.toggle("is-info", type === "info");
  panel.hidden = !message;
}

async function openEditModal(assignmentId) {
  const editModal = document.getElementById("editAssignModal");
  if (!editModal || !assignmentId) {
    showToast("This teacher assignment could not be identified. Refresh the list and try again.", "error");
    return;
  }

  setAssignmentEditFeedback();
  ["editAssignmentTeacher", "editAssignmentSubject", "editAssignmentClass", "editAssignmentYear"]
    .forEach((id) => {
      const element = document.getElementById(id);
      if (element) element.textContent = "Loading...";
    });
  editModal.style.display = "flex";
  document.body.style.overflow = "hidden";

  try {
    if (!window.supabaseClient) throw new Error("Supabase client is unavailable");
    const { data: assign, error } = await window.supabaseClient
      .from("teacher_assignments")
      .select(`
        id, is_class_teacher, status, description,
        profiles!teacher_id ( full_name, teachers ( staff_id ) ),
        subjects ( name ), classes ( name ), academic_years ( year_label )
      `)
      .eq("id", assignmentId)
      .maybeSingle();

    if (error) throw error;
    if (!assign) {
      const message = teacherAssignmentErrorMessage({ code: "PGRST116" }, "view");
      setAssignmentEditFeedback(message);
      showToast(message, "error");
      return;
    }

    const staffId = assign.profiles?.teachers?.staff_id;
    document.getElementById("editAssignmentTeacher").textContent = staffId
      ? `${assign.profiles?.full_name || "N/A"} · Staff ID: ${staffId}`
      : assign.profiles?.full_name || "N/A";
    document.getElementById("editAssignmentSubject").textContent = assign.subjects?.name || "N/A";
    document.getElementById("editAssignmentClass").textContent = assign.classes?.name || "N/A";
    document.getElementById("editAssignmentYear").textContent = assign.academic_years?.year_label || "N/A";

    originalEditData = {
      is_class_teacher: assign.is_class_teacher,
      status: assign.status,
      description: assign.description || "",
    };

    const idInput = document.getElementById("editAssignmentId");
    if (!idInput) {
      const hiddenInput = document.createElement("input");
      hiddenInput.type = "hidden";
      hiddenInput.id = "editAssignmentId";
      document.querySelector("#editAssignModal form").appendChild(hiddenInput);
      hiddenInput.value = assign.id;
    } else {
      idInput.value = assign.id;
    }

    const classTeacherSelect =
      document.querySelector(
        "#editAssignModal select[name='is_class_teacher']",
      ) || document.getElementById("editIsClassTeacher");
    const statusSelect =
      document.querySelector("#editAssignModal select[name='status']") ||
      document.getElementById("editStatus");
    const descriptionTextarea =
      document.querySelector("#editAssignModal textarea") ||
      document.getElementById("editDescription");

    if (classTeacherSelect)
      classTeacherSelect.value = assign.is_class_teacher ? "true" : "false";
    if (statusSelect) statusSelect.value = assign.status;
    if (descriptionTextarea)
      descriptionTextarea.value = assign.description || "";

  } catch (err) {
    setAssignmentEditFeedback(showTeacherAssignmentError(err, "view"));
  }
}

async function handleUpdateAssignment(e) {
  e.preventDefault();

  const form = e.target;
  const updateBtn = form.querySelector("button[type='submit']");
  const assignmentId = document.getElementById("editAssignmentId")?.value;
  setAssignmentEditFeedback();

  if (!assignmentId || !originalEditData) {
    const message = "Assignment details are missing. Close this form, refresh the list, and try again.";
    setAssignmentEditFeedback(message);
    showToast(message, "error");
    return;
  }

  const classTeacherSelect =
    form.querySelector("select[name='is_class_teacher']") ||
    document.getElementById("editIsClassTeacher");
  const statusSelect =
    form.querySelector("select[name='status']") ||
    document.getElementById("editStatus");
  const descriptionTextarea =
    form.querySelector("textarea") ||
    document.getElementById("editDescription");

  const currentIsClassTeacher = classTeacherSelect
    ? classTeacherSelect.value === "true"
    : false;
  const currentStatus = statusSelect ? statusSelect.value : "active";
  const currentDescription = descriptionTextarea
    ? descriptionTextarea.value.trim()
    : "";

  if (!classTeacherSelect || !statusSelect || !descriptionTextarea) {
    const message = "The assignment form could not be read. Close it and try again.";
    setAssignmentEditFeedback(message);
    showToast(message, "error");
    return;
  }

  if (!['true', 'false'].includes(classTeacherSelect.value) || !['active', 'inactive'].includes(currentStatus)) {
    const message = "Choose a valid Class Teacher value and assignment status before updating.";
    setAssignmentEditFeedback(message);
    showToast(message, "error");
    return;
  }

  const hasChanges =
    currentIsClassTeacher !== originalEditData.is_class_teacher ||
    currentStatus !== originalEditData.status ||
    currentDescription !== originalEditData.description;

  if (!hasChanges) {
    setAssignmentEditFeedback("No changes detected. Change the class teacher setting, status, or description before updating.", "info");
    showToast("No changes detected.", "info");
    return;
  }

  const payload = {
    is_class_teacher: currentIsClassTeacher,
    status: currentStatus,
    description: currentDescription || null,
    updated_at: new Date().toISOString(),
  };

  try {
    if (updateBtn) {
      updateBtn.disabled = true;
      updateBtn.textContent = "Updating...";
    }

    const { data: updatedAssignment, error } = await window.supabaseClient
      .from("teacher_assignments")
      .update(payload)
      .eq("id", assignmentId)
      .select("id")
      .maybeSingle();
    if (error) throw error;
    if (!updatedAssignment) {
      throw { code: "PGRST116", message: "No assignment row was updated" };
    }

    updateAssignmentInCurrentList(assignmentId, payload);
    closeModal(document.getElementById("editAssignModal"));
    showToast("Teacher assignment updated successfully!", "success");
  } catch (err) {
    setAssignmentEditFeedback(showTeacherAssignmentError(err, "update"));
  } finally {
    if (updateBtn) {
      updateBtn.disabled = false;
      updateBtn.textContent = "Update";
    }
  }
}

document.addEventListener("DOMContentLoaded", () => {
  const tableBody = document.getElementById("assignmentsTableBody");
  if (tableBody) {
    tableBody.addEventListener("click", (e) => {
      const editBtn = e.target.closest(".assigns-actions-btn.edit");
      const copyBtn = e.target.closest(".assigns-actions-btn.copy");
      if (editBtn) {
        const id = editBtn.getAttribute("data-id");
        openEditModal(id);
      } else if (copyBtn) {
        e.preventDefault();
        e.stopPropagation();
        const id = copyBtn.getAttribute("data-id");
        if (id) copyTeacherAssignmentToActiveYear(id, copyBtn);
      }
    });
  }

  const editForm = document.querySelector("#editAssignModal form");
  if (editForm) {
    editForm.addEventListener("submit", handleUpdateAssignment);
  }

  const closeEditBtn = document.getElementById("closeEditAssignModal");
  const cancelEditBtn = document.getElementById("cancelEditAssignModal");
  const editModal = document.getElementById("editAssignModal");

  const hideModal = () => closeModal(editModal);

  if (closeEditBtn) closeEditBtn.addEventListener("click", hideModal);
  if (cancelEditBtn) cancelEditBtn.addEventListener("click", hideModal);

  window.addEventListener("click", (e) => {
    if (e.target === editModal) hideModal();
  });
});

document.addEventListener("DOMContentLoaded", () => {
  const assignModal = document.getElementById("assignModal");
  const openBtn = document.getElementById("addAssign");
  const closeBtn = document.getElementById("closeAssignModal");
  const cancelBtn = document.getElementById("cancelAssignModal");
  const form = document.getElementById("assignForm");

  if (openBtn) {
    openBtn.addEventListener("click", () => {
      setAssignmentCreateFeedback();
      openModal(assignModal);
      if (!assignmentDropdownsLoaded) loadFormDropdowns();
    });
  }

  if (closeBtn) {
    closeBtn.addEventListener("click", () => closeModal(assignModal));
  }

  if (cancelBtn) {
    cancelBtn.addEventListener("click", () => closeModal(assignModal));
  }

  window.addEventListener("click", (e) => {
    if (e.target === assignModal) {
      closeModal(assignModal);
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (assignModal?.style.display === "flex") closeModal(assignModal);
    const editModalEl = document.getElementById("editAssignModal");
    if (editModalEl?.style.display === "flex") closeModal(editModalEl);
  });

  if (form) {
    form.addEventListener("submit", handleCreateAssignment);
  }
});

let globalAssignmentsData = [];
const ASSIGNMENTS_PAGE_SIZE = 30;
let assignmentsOffset = 0;
let assignmentsHasMore = false;
let assignmentsLoading = false;

function addAssignmentToCurrentList(assignment) {
  if (!assignment?.id) return;

  globalAssignmentsData = [
    assignment,
    ...globalAssignmentsData.filter((item) => item.id !== assignment.id),
  ];
  assignmentsOffset += 1;
  populateFilterDropdowns(globalAssignmentsData);
  filterAssignments();

  const nextButton = document.getElementById("nextAssignmentsPage");
  if (nextButton) {
    nextButton.hidden = !assignmentsHasMore;
    nextButton.disabled = false;
    nextButton.textContent = "Load more assignments";
  }
}

function updateAssignmentInCurrentList(assignmentId, changes) {
  const assignment = globalAssignmentsData.find(
    (item) => item.id === assignmentId,
  );
  if (!assignment) return;

  Object.assign(assignment, changes);
  filterAssignments();
}

async function loadAssignmentsTable(options = {}) {
  const tableBody = document.getElementById("assignmentsTableBody");
  if (!tableBody) return;
  const append = options.append === true;
  const nextButton = document.getElementById("nextAssignmentsPage");

  if (assignmentsLoading || (append && !assignmentsHasMore)) return;
  assignmentsLoading = true;

  if (!append) {
    assignmentsOffset = 0;
    assignmentsHasMore = false;
    globalAssignmentsData = [];
    if (nextButton) {
      nextButton.hidden = true;
      nextButton.disabled = false;
      nextButton.textContent = "Load more assignments";
    }
    tableBody.innerHTML = `
      <tr>
        <td colspan="10" style="text-align: center; padding: 2rem; color: #64748b;">
          <i class="fa-solid fa-spinner fa-spin" style="margin-right: 0.5rem;"></i>
          Loading teacher assignments...
        </td>
      </tr>
    `;
  } else if (nextButton) {
    nextButton.disabled = true;
    nextButton.textContent = "Loading...";
  }

  try {
    if (!window.supabaseClient) throw new Error("Supabase client is unavailable");
    const schoolId = await getCurrentUserSchoolId();
    let query = window.supabaseClient
      .from("teacher_assignments")
      .select(
        `
        id,
        school_id,
        teacher_id,
        subject_id,
        class_id,
        academic_year_id,
        is_class_teacher,
        status,
        created_at,
        updated_at,
        description,
        profiles!teacher_id (
          id,
          full_name,
          photo_url,
          teachers ( staff_id )
        ),
        subjects ( id, name ),
        classes ( id, name ),
        academic_years ( id, year_label )
      `,
      );

    const selectedSubjectId =
      document.getElementById("filterSubject")?.value || "";
    const selectedClassId =
      document.getElementById("filterClass")?.value || "";
    const selectedYearId =
      document.getElementById("filterAcademicYear")?.value || "";
    const selectedStatus =
      document.getElementById("filterStatus")?.value || "";

    if (schoolId) {
      query = query.eq("school_id", schoolId);
    }
    if (selectedSubjectId) {
      query = query.eq("subject_id", selectedSubjectId);
    }
    if (selectedClassId) {
      query = query.eq("class_id", selectedClassId);
    }
    if (selectedYearId) {
      query = query.eq("academic_year_id", selectedYearId);
    }
    if (selectedStatus) {
      query = query.ilike("status", selectedStatus);
    }

    const { data: assignments, error } = await query
      .order("created_at", { ascending: false })
      // Fetch one look-ahead row so Next is shown only when another page exists.
      .range(assignmentsOffset, assignmentsOffset + ASSIGNMENTS_PAGE_SIZE);

    if (error) throw error;

    const page = assignments || [];
    const visiblePage = page.slice(0, ASSIGNMENTS_PAGE_SIZE);
    assignmentsHasMore = page.length > ASSIGNMENTS_PAGE_SIZE;
    assignmentsOffset += visiblePage.length;
    globalAssignmentsData = append
      ? globalAssignmentsData.concat(visiblePage)
      : visiblePage;

    filterAssignments();
  } catch (err) {
    const message = teacherAssignmentErrorMessage(err, "load");
    console.error("Error fetching teacher assignments:", err);
    if (!append) {
      updateAssignmentSummaryKpis([]);
      tableBody.replaceChildren();
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = 10;
      cell.style.cssText = "text-align:center; padding:20px; color:#b91c1c;";
      const text = document.createElement("p");
      text.textContent = message;
      text.style.margin = "0 0 12px";
      const retryButton = document.createElement("button");
      retryButton.type = "button";
      retryButton.textContent = "Try again";
      retryButton.className = "save-btn";
      retryButton.addEventListener("click", () => loadAssignmentsTable());
      cell.append(text, retryButton);
      row.appendChild(cell);
      tableBody.appendChild(row);
    } else {
      showTeacherAssignmentError(err, "load");
    }
  } finally {
    assignmentsLoading = false;
    if (nextButton) {
      nextButton.hidden = !assignmentsHasMore;
      nextButton.disabled = false;
      nextButton.textContent = "Load more assignments";
    }
  }
}

function populateFilterDropdowns(assignments) {
  const subjectSelect = document.getElementById("filterSubject");
  const classSelect = document.getElementById("filterClass");
  const yearSelect = document.getElementById("filterAcademicYear");
  const selectedSubject = subjectSelect?.value || "";
  const selectedClass = classSelect?.value || "";
  const selectedYear = yearSelect?.value || "";

  const subjectsMap = new Map();
  const classesMap = new Map();
  const yearsMap = new Map();

  assignments.forEach((item) => {
    if (item.subjects?.id && item.subjects?.name) {
      subjectsMap.set(item.subjects.id, item.subjects.name);
    }
    if (item.classes?.id && item.classes?.name) {
      classesMap.set(item.classes.id, item.classes.name);
    }
    if (item.academic_years?.id && item.academic_years?.year_label) {
      yearsMap.set(item.academic_years.id, item.academic_years.year_label);
    }
  });

  const buildOptions = (selectElem, map, defaultText) => {
    if (!selectElem) return;
    selectElem.innerHTML = `<option value="">${defaultText}</option>`;
    map.forEach((name, id) => {
      const opt = document.createElement("option");
      opt.value = id;
      opt.textContent = name;
      selectElem.appendChild(opt);
    });
  };

  buildOptions(subjectSelect, subjectsMap, "All Subjects");
  buildOptions(classSelect, classesMap, "All Classes");
  buildOptions(yearSelect, yearsMap, "All Academic Years");
  if (subjectSelect && subjectsMap.has(selectedSubject)) {
    subjectSelect.value = selectedSubject;
  }
  if (classSelect && classesMap.has(selectedClass)) {
    classSelect.value = selectedClass;
  }
  if (yearSelect && yearsMap.has(selectedYear)) {
    yearSelect.value = selectedYear;
  }
}

function renderAssignmentsTable(assignments) {
  const tableBody = document.getElementById("assignmentsTableBody");
  if (!tableBody) return;

  tableBody.innerHTML = "";

  if (!assignments || assignments.length === 0) {
    tableBody.innerHTML = `
      <tr>
        <td colspan="10" style="text-align: center; padding: 20px;">No matching assignments found.</td>
      </tr>`;
    return;
  }

  const fragment = document.createDocumentFragment();
  assignments.forEach((assign) => {
    const tr = document.createElement("tr");

    const teacherName = assign.profiles?.full_name || "N/A";
    const teacherStaffId = assign.profiles?.teachers?.staff_id || "No ID found";
    const teacherPhoto = escapeHTML(
      assign.profiles?.photo_url || window.DEFAULT_PROFILE_AVATAR || "",
    );
    const subjectName = assign.subjects?.name || "N/A";
    const className = assign.classes?.name || "N/A";
    const academicYear = assign.academic_years?.year_label || "N/A";
    const isClassTeacherText = assign.is_class_teacher ? "Yes" : "No";

    const statusClass =
      assign.status === "active"
        ? "assigns-status-active"
        : "assigns-status-inactive";
    const statusText = assign.status
      ? assign.status.charAt(0).toUpperCase() + assign.status.slice(1)
      : "Inactive";

    const roleBadgeClass = assign.is_class_teacher
      ? "assign-role-pill assign-role-pill--yes"
      : "assign-role-pill assign-role-pill--no";

    tr.innerHTML = `
      <td>
        <span class="app-person-cell teacher-assignment-identity">
          <img class="app-person-avatar teacher-assignment-avatar" src="${teacherPhoto}" alt="" loading="lazy" />
          <span class="app-person-meta">
            <span>${escapeHTML(teacherName)}</span>
            <small class="app-person-id">Staff ID: ${escapeHTML(teacherStaffId)}</small>
          </span>
        </span>
      </td>
      <td>${escapeHTML(subjectName || "-")}</td>
      <td><span class="assign-class-pill">${escapeHTML(className || "-")}</span></td>
      <td>${escapeHTML(academicYear || "-")}</td>
      <td><span class="${roleBadgeClass}">${isClassTeacherText}</span></td>
      <td class="assign-desc-cell">${escapeHTML(assign.description || "-")}</td>
      <td>${formatDate(assign.created_at)}</td>
      <td>${formatDate(assign.updated_at)}</td>
      <td>
        <span class="${statusClass}">${escapeHTML(statusText)}</span>
      </td>
      <td>
        <button type="button" class="assigns-actions-btn edit" data-id="${escapeHTML(assign.id)}" aria-label="Edit ${escapeHTML(teacherName)} assignment" title="Edit assignment">
          <i class="fa-solid fa-pen" aria-hidden="true"></i>
        </button>
        <button type="button" class="assigns-actions-btn copy" data-id="${escapeHTML(assign.id)}" title="Copy to active academic year" aria-label="Copy assignment to active academic year">
          <i class="fa-solid fa-copy" aria-hidden="true"></i>
        </button>
      </td>
    `;

    const teacherAvatar = tr.querySelector(".teacher-assignment-avatar");
    teacherAvatar?.addEventListener(
      "error",
      () => {
        const fallback = window.DEFAULT_PROFILE_AVATAR || "";
        if (fallback && teacherAvatar.src !== fallback) {
          teacherAvatar.src = fallback;
        }
      },
      { once: true },
    );
    fragment.appendChild(tr);
  });
  tableBody.appendChild(fragment);
}

async function copyTeacherAssignmentToActiveYear(assignmentId, button) {
  if (!window.supabaseClient) {
    showTeacherAssignmentError(new Error("Supabase client is unavailable"), "copy");
    return;
  }

  const originalTitle = button?.title || "Copy to active academic year";
  if (button) {
    button.disabled = true;
    button.title = "Copying assignment...";
  }

  try {
    const { data, error } = await window.supabaseClient.rpc(
      "copy_teacher_assignment_to_active_year",
      { p_assignment_id: assignmentId },
    );
    if (error) throw error;

    const result = Array.isArray(data) ? data[0] : data;
    if (!result?.assignment_id) {
      throw new Error("The copy completed without returning an assignment.");
    }

    const replacedCount = Number(result.replaced_assignments || 0);
    const replacedMessage = replacedCount
      ? ` Replaced ${replacedCount} active duplicate${replacedCount === 1 ? "" : "s"} for this teacher, subject, and class.`
      : "";
    showToast(
      `Teacher assignment copied to the active academic year.${replacedMessage}`,
      "success",
    );
    await loadAssignmentsTable();
  } catch (err) {
    showTeacherAssignmentError(err, "copy");
  } finally {
    if (button) {
      button.disabled = false;
      button.title = originalTitle;
    }
  }
}

function filterAssignments() {
  const searchTerm =
    document.getElementById("assignSearchInput")?.value.toLowerCase().trim() ||
    "";
  const subjectId = document.getElementById("filterSubject")?.value || "";
  const classId = document.getElementById("filterClass")?.value || "";
  const yearId = document.getElementById("filterAcademicYear")?.value || "";
  const status = document.getElementById("filterStatus")?.value || "";

  const filtered = globalAssignmentsData.filter((item) => {
    const matchesSearch =
      !searchTerm ||
      (item.profiles?.full_name || "").toLowerCase().includes(searchTerm) ||
      (item.profiles?.teachers?.staff_id || "").toLowerCase().includes(searchTerm) ||
      (item.subjects?.name || "").toLowerCase().includes(searchTerm) ||
      (item.classes?.name || "").toLowerCase().includes(searchTerm) ||
      (item.description || "").toLowerCase().includes(searchTerm);

    const matchesSubject = !subjectId || item.subjects?.id === subjectId;
    const matchesClass = !classId || item.classes?.id === classId;
    const matchesYear = !yearId || item.academic_years?.id === yearId;
    const matchesStatus =
      !status || (item.status || "").toLowerCase() === status.toLowerCase();

    return (
      matchesSearch &&
      matchesSubject &&
      matchesClass &&
      matchesYear &&
      matchesStatus
    );
  });

  if (typeof updateAssignmentSummaryKpis === "function") {
    updateAssignmentSummaryKpis(filtered);
  }
  renderAssignmentsTable(filtered);
}

document.addEventListener("DOMContentLoaded", () => {
  const searchInput = document.getElementById("assignSearchInput");
  const filterSubject = document.getElementById("filterSubject");
  const filterClass = document.getElementById("filterClass");
  const filterYear = document.getElementById("filterAcademicYear");
  const filterStatus = document.getElementById("filterStatus");
  const clearFiltersBtn = document.getElementById("clearAssignmentFiltersBtn");
  const nextButton = document.getElementById("nextAssignmentsPage");

  if (searchInput) searchInput.addEventListener("input", filterAssignments);
  if (filterSubject)
    filterSubject.addEventListener("change", () => loadAssignmentsTable());
  if (filterClass)
    filterClass.addEventListener("change", () => loadAssignmentsTable());
  if (filterYear)
    filterYear.addEventListener("change", () => loadAssignmentsTable());
  if (filterStatus)
    filterStatus.addEventListener("change", () => loadAssignmentsTable());
  if (clearFiltersBtn) {
    clearFiltersBtn.addEventListener("click", () => {
      if (searchInput) searchInput.value = "";
      if (filterSubject) filterSubject.value = "";
      if (filterStatus) filterStatus.value = "";
      loadAssignmentsTable();
    });
  }
  if (nextButton) {
    nextButton.addEventListener("click", () => loadAssignmentsTable({ append: true }));
  }

  window.bindPageRefreshButton?.("refreshAssignmentsBtn", async () => {
    await loadAssignmentFilterLookups();
    await loadAssignmentsTable();
  });

  initAssignmentBulkImport();
});

function normalizeAssignmentImportKey(value) {
  return String(value ?? "").trim().toLowerCase();
}

function parseAssignmentCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  const source = String(text || "").replace(/^\uFEFF/, "");

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"' && cell.length === 0) {
      quoted = true;
    } else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      row.push(cell);
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
      cell = "";
      if (char === "\r" && source[index + 1] === "\n") index += 1;
    } else {
      cell += char;
    }
  }

  if (quoted) throw new Error("The CSV has an unclosed quoted value.");
  row.push(cell);
  if (row.some((value) => value.trim())) rows.push(row);
  return rows;
}

function normalizeAssignmentClassTeacherCell(rawValue) {
  const cleaned = String(rawValue ?? "").trim().toLowerCase();
  if (cleaned === "" || cleaned === "no" || cleaned === "false" || cleaned === "0" || cleaned === "n") {
    return { valid: true, value: "false" };
  }
  if (cleaned === "yes" || cleaned === "true" || cleaned === "1" || cleaned === "y") {
    return { valid: true, value: "true" };
  }
  return { valid: false, value: String(rawValue ?? "").trim() };
}

function normalizeAssignmentStatusCell(rawValue) {
  const cleaned = String(rawValue ?? "").trim().toLowerCase();
  if (cleaned === "" || cleaned === "active") {
    return { valid: true, value: "active" };
  }
  if (cleaned === "inactive") {
    return { valid: true, value: "inactive" };
  }
  return { valid: false, value: String(rawValue ?? "").trim() };
}

function buildAssignmentLookupMaps(lookups = {}) {
  const teachersById = new Map();
  const teachersByStaffId = new Map();
  const teachersByName = new Map();
  const subjectsById = new Map();
  const subjectsByName = new Map();
  const classesById = new Map();
  const classesByName = new Map();
  const yearsById = new Map();
  const yearsByLabel = new Map();

  const pushUnique = (map, rawKey, item) => {
    const key = normalizeAssignmentImportKey(rawKey);
    if (!key) return;
    map.set(key, [...(map.get(key) || []), item]);
  };

  (lookups.teachers || []).forEach((teacher) => {
    if (!teacher?.id) return;
    teachersById.set(String(teacher.id), teacher);
    pushUnique(teachersByStaffId, teacher.staff_id, teacher);
    pushUnique(teachersByName, teacher.full_name, teacher);
  });

  (lookups.subjects || []).forEach((subject) => {
    if (!subject?.id) return;
    subjectsById.set(String(subject.id), subject);
    pushUnique(subjectsByName, subject.name, subject);
  });

  (lookups.classes || []).forEach((cls) => {
    if (!cls?.id) return;
    classesById.set(String(cls.id), cls);
    pushUnique(classesByName, cls.name, cls);
  });

  (lookups.years || []).forEach((year) => {
    if (!year?.id) return;
    yearsById.set(String(year.id), year);
    pushUnique(yearsByLabel, year.year_label, year);
  });

  return {
    teachersById,
    teachersByStaffId,
    teachersByName,
    subjectsById,
    subjectsByName,
    classesById,
    classesByName,
    yearsById,
    yearsByLabel,
  };
}

function resolveTeacherCellMatch(staffIdRaw, teacherRaw, maps) {
  const staffId = String(staffIdRaw || "").trim();
  const teacherText = String(teacherRaw || "").trim();

  if (staffId) {
    const byStaff = maps.teachersByStaffId.get(normalizeAssignmentImportKey(staffId)) || [];
    if (byStaff.length === 1) {
      return { matchedId: String(byStaff[0].id), label: `${byStaff[0].full_name} (${byStaff[0].staff_id || staffId})` };
    }
  }

  if (teacherText) {
    const parenMatch = teacherText.match(/\(([^()]+)\)\s*$/);
    if (parenMatch) {
      const parenCode = parenMatch[1].trim();
      const byParenCode = maps.teachersByStaffId.get(normalizeAssignmentImportKey(parenCode)) || [];
      if (byParenCode.length === 1) {
        return { matchedId: String(byParenCode[0].id), label: teacherText };
      }
    }

    const byName = maps.teachersByName.get(normalizeAssignmentImportKey(teacherText)) || [];
    if (byName.length === 1) {
      return { matchedId: String(byName[0].id), label: teacherText };
    }

    const asStaff = maps.teachersByStaffId.get(normalizeAssignmentImportKey(teacherText)) || [];
    if (asStaff.length === 1) {
      return { matchedId: String(asStaff[0].id), label: teacherText };
    }
  }

  return {
    matchedId: "",
    label: [teacherText, staffId].filter(Boolean).join(" / "),
  };
}

function resolveSingleNamedLookup(rawValue, map) {
  const label = String(rawValue || "").trim();
  if (!label) return { matchedId: "", label: "" };
  const matches = map.get(normalizeAssignmentImportKey(label)) || [];
  return {
    matchedId: matches.length === 1 ? String(matches[0].id) : "",
    label,
  };
}

function buildAssignmentImportRowsFromCsv(headers, dataRows, lookups = {}) {
  const aliases = new Map([
    ["staff_id", "staff_id"],
    ["teacher_staff_id", "staff_id"],
    ["teacher_id", "staff_id"],
    ["teacher", "teacher"],
    ["teacher_name", "teacher"],
    ["full_name", "teacher"],
    ["subject", "subject"],
    ["subject_name", "subject"],
    ["class", "class"],
    ["class_name", "class"],
    ["academic_year", "academic_year"],
    ["year", "academic_year"],
    ["year_label", "academic_year"],
    ["class_teacher", "class_teacher"],
    ["is_class_teacher", "class_teacher"],
    ["status", "status"],
    ["description", "description"],
    ["notes", "description"],
  ]);

  const normalizedHeaders = (headers || []).map((h) => {
    const cleaned = String(h || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
    return aliases.get(cleaned) || cleaned;
  });

  const columnIndex = new Map();
  normalizedHeaders.forEach((name, idx) => {
    if (!columnIndex.has(name)) columnIndex.set(name, idx);
  });

  const missing = ["subject", "class", "academic_year"].filter((col) => !columnIndex.has(col));
  if (!columnIndex.has("staff_id") && !columnIndex.has("teacher")) {
    missing.unshift("staff_id or teacher");
  }
  if (missing.length) {
    throw new Error(`Missing CSV columns: ${missing.join(", ")}.`);
  }

  const maps = buildAssignmentLookupMaps(lookups);
  const rows = (dataRows || []).map((values) => {
    const read = (col) => {
      if (!columnIndex.has(col)) return "";
      return String(values[columnIndex.get(col)] ?? "").trim();
    };

    const staffIdRaw = read("staff_id");
    const teacherRaw = read("teacher");
    const subjectRaw = read("subject");
    const classRaw = read("class");
    const yearRaw = read("academic_year");
    const classTeacherCell = normalizeAssignmentClassTeacherCell(read("class_teacher"));
    const statusCell = normalizeAssignmentStatusCell(read("status"));
    const description = read("description");

    const teacherMatch = resolveTeacherCellMatch(staffIdRaw, teacherRaw, maps);
    const subjectMatch = resolveSingleNamedLookup(subjectRaw, maps.subjectsByName);
    const classMatch = resolveSingleNamedLookup(classRaw, maps.classesByName);
    const yearMatch = resolveSingleNamedLookup(yearRaw, maps.yearsByLabel);

    return {
      teacherId: teacherMatch.matchedId,
      teacherUnmatchedLabel: teacherMatch.matchedId ? "" : teacherMatch.label,
      subjectId: subjectMatch.matchedId,
      subjectUnmatchedLabel: subjectMatch.matchedId ? "" : subjectMatch.label,
      classId: classMatch.matchedId,
      classUnmatchedLabel: classMatch.matchedId ? "" : classMatch.label,
      academicYearId: yearMatch.matchedId,
      academicYearUnmatchedLabel: yearMatch.matchedId ? "" : yearMatch.label,
      classTeacherValue: classTeacherCell.valid ? classTeacherCell.value : "__invalid__",
      classTeacherInvalidLabel: classTeacherCell.valid ? "" : classTeacherCell.value,
      statusValue: statusCell.valid ? statusCell.value : "__invalid__",
      statusInvalidLabel: statusCell.valid ? "" : statusCell.value,
      description,
    };
  });

  if (!rows.length) {
    throw new Error("No teacher assignment rows were found in the CSV.");
  }
  return rows;
}

function buildAssignmentTemplateData(options = {}) {
  const { teachers = [], subjects = [], classes = [], years = [] } = options;
  const headers = [
    "staff_id",
    "teacher",
    "subject",
    "class",
    "academic_year",
    "class_teacher",
    "status",
    "description",
  ];

  const validYears = (years || []).filter((y) => String(y?.year_label || "").trim());
  const yearLabel = validYears[0]?.year_label ? String(validYears[0].year_label).trim() : "2026/2027";

  const templateClasses = (classes || [])
    .map((c) => String(c?.name || "").trim())
    .filter(Boolean);
  const templateSubjects = (subjects || [])
    .map((s) => String(s?.name || "").trim())
    .filter(Boolean);
  const templateTeachers = (teachers || []).filter(
    (t) => String(t?.full_name || "").trim() || String(t?.staff_id || "").trim(),
  );

  const chosenClasses = templateClasses.length ? templateClasses : ["ABC", "Grade 1"];
  const chosenSubjects = templateSubjects.length ? templateSubjects : ["Mathematics", "English Language"];
  const chosenTeachers = templateTeachers.length
    ? templateTeachers
    : [{ staff_id: "TCH-2601", full_name: "Esther Benson" }];

  const lines = [headers];
  chosenClasses.forEach((className, index) => {
    const teacher = chosenTeachers[index % chosenTeachers.length];
    const subjectName = chosenSubjects[index % chosenSubjects.length];
    lines.push([
      teacher.staff_id || "",
      teacher.full_name || "",
      subjectName,
      className,
      yearLabel,
      "Yes",
      "Active",
      "",
    ]);
  });

  const slug = yearLabel.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "");
  return {
    lines,
    yearLabel,
    rowCount: chosenClasses.length,
    filename: slug
      ? `teacher-assignments-template-${slug}.csv`
      : "teacher-assignments-import-template.csv",
  };
}

function validateAndResolveAssignmentImportRows(rows, lookups = {}) {
  const issues = [];
  if (!Array.isArray(rows) || rows.length === 0) {
    issues.push({
      rowIndex: -1,
      field: "",
      message: "Keep at least one teacher assignment row to import.",
    });
    return { valid: false, issues, toCreate: [], skippedCount: 0 };
  }

  const maps = buildAssignmentLookupMaps(lookups);
  const previewClassSubjectOwner = new Map();
  const previewClassTeacherOwner = new Map();
  const dbActiveByClassSubjectYear = new Map();
  const dbActiveClassTeacher = new Map();

  (lookups.existingAssignments || []).forEach((item) => {
    if (String(item?.status || "").trim().toLowerCase() !== "active") return;
    const cId = String(item.class_id || "");
    const sId = String(item.subject_id || "");
    const yId = String(item.academic_year_id || "");
    const tId = String(item.teacher_id || "");
    if (!cId || !yId || !tId) return;
    const teacherName =
      item.profiles?.full_name ||
      maps.teachersById.get(tId)?.full_name ||
      "another teacher";

    if (sId) {
      dbActiveByClassSubjectYear.set(`${cId}:${sId}:${yId}`, {
        teacherId: tId,
        teacherName,
      });
    }
    if (item.is_class_teacher) {
      dbActiveClassTeacher.set(`${cId}:${yId}`, {
        teacherId: tId,
        teacherName,
      });
    }
  });

  const resolvedRows = [];

  rows.forEach((row, rowIndex) => {
    const label = `Row ${rowIndex + 1}`;
    const teacherId = String(row?.teacherId || "").trim();
    const subjectId = String(row?.subjectId || "").trim();
    const classId = String(row?.classId || "").trim();
    const academicYearId = String(row?.academicYearId || "").trim();
    const classTeacherRaw = String(row?.classTeacherValue || "").trim().toLowerCase();
    const statusRaw = String(row?.statusValue || "").trim().toLowerCase();

    const teacherObj = teacherId ? maps.teachersById.get(teacherId) : null;
    const subjectObj = subjectId ? maps.subjectsById.get(subjectId) : null;
    const classObj = classId ? maps.classesById.get(classId) : null;
    const yearObj = academicYearId ? maps.yearsById.get(academicYearId) : null;

    if (!teacherObj) {
      issues.push({
        rowIndex,
        field: "teacherId",
        message: `${label}: select an active teacher${row?.teacherUnmatchedLabel ? ` ("${row.teacherUnmatchedLabel}" not found)` : ""}.`,
      });
    }
    if (!subjectObj) {
      issues.push({
        rowIndex,
        field: "subjectId",
        message: `${label}: select an active subject${row?.subjectUnmatchedLabel ? ` ("${row.subjectUnmatchedLabel}" not found)` : ""}.`,
      });
    }
    if (!classObj) {
      issues.push({
        rowIndex,
        field: "classId",
        message: `${label}: select an active class${row?.classUnmatchedLabel ? ` ("${row.classUnmatchedLabel}" not found)` : ""}.`,
      });
    }
    if (!yearObj) {
      issues.push({
        rowIndex,
        field: "academicYearId",
        message: `${label}: select an active academic year${row?.academicYearUnmatchedLabel ? ` ("${row.academicYearUnmatchedLabel}" not found)` : ""}.`,
      });
    }
    if (classTeacherRaw !== "true" && classTeacherRaw !== "false") {
      issues.push({
        rowIndex,
        field: "classTeacherValue",
        message: `${label}: Class Teacher must be Yes or No.`,
      });
    }
    if (statusRaw !== "active" && statusRaw !== "inactive") {
      issues.push({
        rowIndex,
        field: "statusValue",
        message: `${label}: Status must be Active or Inactive.`,
      });
    }

    if (
      !teacherObj ||
      !subjectObj ||
      !classObj ||
      !yearObj ||
      (classTeacherRaw !== "true" && classTeacherRaw !== "false") ||
      (statusRaw !== "active" && statusRaw !== "inactive")
    ) {
      return;
    }

    const isClassTeacher = classTeacherRaw === "true";
    const status = statusRaw;

    if (status === "active") {
      const slotKey = `${classObj.id}:${subjectObj.id}:${yearObj.id}`;
      if (previewClassSubjectOwner.has(slotKey)) {
        const firstRowNum = previewClassSubjectOwner.get(slotKey) + 1;
        issues.push({
          rowIndex,
          field: "subjectId",
          message: `${label}: duplicate assignment for "${subjectObj.name}" in "${classObj.name}" (${yearObj.year_label}) — already listed on Row ${firstRowNum}.`,
        });
        return;
      }
      previewClassSubjectOwner.set(slotKey, rowIndex);

      if (isClassTeacher) {
        const classYearKey = `${classObj.id}:${yearObj.id}`;
        if (previewClassTeacherOwner.has(classYearKey)) {
          const firstRowNum = previewClassTeacherOwner.get(classYearKey) + 1;
          issues.push({
            rowIndex,
            field: "classTeacherValue",
            message: `${label}: "${classObj.name}" already has Class Teacher = Yes on Row ${firstRowNum} for ${yearObj.year_label}.`,
          });
          return;
        }
        previewClassTeacherOwner.set(classYearKey, rowIndex);
      }

      const dbSlot = dbActiveByClassSubjectYear.get(slotKey);
      if (dbSlot) {
        if (dbSlot.teacherId === String(teacherObj.id)) {
          resolvedRows.push({
            rowIndex,
            alreadyExists: true,
            payload: null,
          });
          return;
        }
        issues.push({
          rowIndex,
          field: "teacherId",
          message: `${label}: ${dbSlot.teacherName} is already assigned to "${subjectObj.name}" in "${classObj.name}" (${yearObj.year_label}).`,
        });
        return;
      }

      if (isClassTeacher) {
        const existingCt = dbActiveClassTeacher.get(`${classObj.id}:${yearObj.id}`);
        if (existingCt) {
          issues.push({
            rowIndex,
            field: "classTeacherValue",
            message: `${label}: "${classObj.name}" already has active class teacher ${existingCt.teacherName} for ${yearObj.year_label}. Change Class Teacher to No.`,
          });
          return;
        }
      }
    }

    resolvedRows.push({
      rowIndex,
      alreadyExists: false,
      payload: {
        teacher_id: String(teacherObj.id),
        subject_id: String(subjectObj.id),
        class_id: String(classObj.id),
        academic_year_id: String(yearObj.id),
        is_class_teacher: isClassTeacher,
        status,
        description: String(row?.description || "").trim() || null,
      },
    });
  });

  if (issues.length) {
    return { valid: false, issues, toCreate: [], skippedCount: 0 };
  }

  const toCreate = resolvedRows.filter((item) => !item.alreadyExists).map((item) => item.payload);
  const skippedCount = resolvedRows.length - toCreate.length;

  if (toCreate.length === 0) {
    return {
      valid: false,
      issues: [
        {
          rowIndex: 0,
          field: "subjectId",
          message:
            "Every assignment in this preview already exists in the database. Modify rows or remove duplicates to import new assignments.",
        },
      ],
      toCreate: [],
      skippedCount,
    };
  }

  return {
    valid: true,
    issues: [],
    toCreate,
    skippedCount,
  };
}

async function downloadAssignmentImportTemplate() {
  const btn = document.getElementById("downloadAssignmentTemplateBtn");
  const originalHtml = btn ? btn.innerHTML : "";
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Preparing...';
  }

  let templateData = null;
  let usedFallback = false;

  try {
    const lookups = await fetchActiveAssignmentLookups();
    templateData = buildAssignmentTemplateData(lookups);
  } catch (err) {
    console.warn("Could not load school lookups for assignment template; using fallback:", err);
    usedFallback = true;
    templateData = buildAssignmentTemplateData();
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = originalHtml || '<i class="fa-solid fa-download"></i> Template';
    }
  }

  const csv = templateData.lines
    .map((line) =>
      line.map((value) => '"' + String(value).replace(/"/g, '""') + '"').join(","),
    )
    .join("\r\n");
  const url = URL.createObjectURL(
    new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = templateData.filename;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);

  if (typeof showToast === "function") {
    showToast(
      usedFallback
        ? "Could not load school records; downloaded a basic CSV template instead."
        : `Downloaded template for ${templateData.yearLabel} (${templateData.rowCount} class starter row${templateData.rowCount === 1 ? "" : "s"}).`,
      usedFallback ? "info" : "success",
    );
  }
}

function showAssignmentImportPreview(initialRows, lookups, onConfirmImport) {
  const modal = document.getElementById("assignmentImportPreviewModal");
  const summary = document.getElementById("assignmentImportPreviewSummary");
  const errorBanner = document.getElementById("assignmentImportPreviewError");
  const body = document.getElementById("assignmentImportPreviewBody");
  const addRowButton = document.getElementById("addAssignmentPreviewRowBtn");
  const cancelButton = document.getElementById("cancelAssignmentImportBtn");
  const closeButton = document.getElementById("closeAssignmentImportPreviewBtn");
  const confirmButton = document.getElementById("confirmAssignmentImportBtn");

  if (!modal || !summary || !body || !cancelButton || !closeButton || !confirmButton) {
    return Promise.resolve(null);
  }

  const editableRows = (initialRows || []).map((row) => ({ ...row }));
  const defaultYearId = lookups?.years?.[0]?.id ? String(lookups.years[0].id) : "";
  let removedCount = 0;
  let isSubmitting = false;

  const teacherOptions = (lookups.teachers || []).map((t) => ({
    value: String(t.id),
    label: t.staff_id ? `${t.full_name} (${t.staff_id})` : t.full_name,
  }));
  const subjectOptions = (lookups.subjects || []).map((s) => ({
    value: String(s.id),
    label: s.name || "Subject",
  }));
  const classOptions = (lookups.classes || []).map((c) => ({
    value: String(c.id),
    label: c.name || "Class",
  }));
  const yearOptions = (lookups.years || []).map((y) => ({
    value: String(y.id),
    label: y.year_label || "Academic Year",
  }));

  const clearValidationError = () => {
    if (errorBanner) {
      errorBanner.hidden = true;
      errorBanner.textContent = "";
    }
    body.querySelectorAll(".is-invalid").forEach((el) => el.classList.remove("is-invalid"));
  };

  const showValidationError = (issues) => {
    clearValidationError();
    if (!issues?.length) return;
    if (errorBanner) {
      const extra =
        issues.length > 1
          ? ` (+${issues.length - 1} more issue${issues.length === 2 ? "" : "s"})`
          : "";
      errorBanner.textContent = issues[0].message + extra;
      errorBanner.hidden = false;
    }

    let firstInvalidEl = null;
    issues.forEach((issue) => {
      if (issue.rowIndex < 0 || !issue.field) return;
      const el = body.querySelector(
        `[data-row-index="${issue.rowIndex}"][data-field="${issue.field}"]`,
      );
      if (el) {
        el.classList.add("is-invalid");
        if (!firstInvalidEl) firstInvalidEl = el;
      }
    });
    if (firstInvalidEl) {
      firstInvalidEl.scrollIntoView({ block: "nearest", behavior: "smooth" });
      if (typeof firstInvalidEl.focus === "function") firstInvalidEl.focus();
    }
  };

  const updateSummaryAndConfirmState = () => {
    const notes = removedCount ? ` ${removedCount} removed from preview.` : "";
    summary.textContent =
      `${editableRows.length} assignment row(s).` +
      notes +
      " Edit any field below, then click Import Assignments to validate and save.";
    confirmButton.disabled = isSubmitting || editableRows.length === 0;
  };

  const buildSelectControl = ({
    options,
    value,
    unmatchedLabel,
    placeholder,
    ariaLabel,
    rowIndex,
    field,
    extraClass = "",
    onChange,
  }) => {
    const select = document.createElement("select");
    select.className = `assign-import-preview-select ${extraClass}`.trim();
    select.setAttribute("aria-label", ariaLabel);
    select.dataset.rowIndex = String(rowIndex);
    select.dataset.field = field;

    if (unmatchedLabel) {
      select.add(new Option(`${unmatchedLabel} (not found)`, "__unmatched__"));
    } else if (placeholder) {
      select.add(new Option(placeholder, ""));
    }

    options.forEach((opt) => {
      select.add(new Option(opt.label, opt.value));
    });

    select.value = unmatchedLabel ? "__unmatched__" : value || "";
    select.addEventListener("change", () => {
      select.classList.remove("is-invalid");
      if (errorBanner) errorBanner.hidden = true;
      onChange(select.value === "__unmatched__" ? "" : select.value);
    });
    return select;
  };

  const renderPreviewRows = (focusRowIndex = null) => {
    body.replaceChildren();
    clearValidationError();

    if (editableRows.length === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 9;
      td.className = "assign-import-preview-empty";
      td.textContent =
        'No rows left to import. Click "Add Assignment" below or Cancel to choose another CSV.';
      tr.append(td);
      body.append(tr);
      updateSummaryAndConfirmState();
      return;
    }

    editableRows.forEach((row, rowIndex) => {
      const tr = document.createElement("tr");

      const numTd = document.createElement("td");
      numTd.className = "assign-import-preview-row-num";
      numTd.textContent = String(rowIndex + 1);
      tr.append(numTd);

      const teacherTd = document.createElement("td");
      teacherTd.append(
        buildSelectControl({
          options: teacherOptions,
          value: row.teacherId,
          unmatchedLabel: row.teacherId ? "" : row.teacherUnmatchedLabel,
          placeholder: "Select Teacher",
          ariaLabel: `Row ${rowIndex + 1} teacher`,
          rowIndex,
          field: "teacherId",
          extraClass: "assign-import-preview-select--teacher",
          onChange: (val) => {
            row.teacherId = val;
            if (val) row.teacherUnmatchedLabel = "";
          },
        }),
      );
      tr.append(teacherTd);

      const subjectTd = document.createElement("td");
      subjectTd.append(
        buildSelectControl({
          options: subjectOptions,
          value: row.subjectId,
          unmatchedLabel: row.subjectId ? "" : row.subjectUnmatchedLabel,
          placeholder: "Select Subject",
          ariaLabel: `Row ${rowIndex + 1} subject`,
          rowIndex,
          field: "subjectId",
          onChange: (val) => {
            row.subjectId = val;
            if (val) row.subjectUnmatchedLabel = "";
          },
        }),
      );
      tr.append(subjectTd);

      const classTd = document.createElement("td");
      classTd.append(
        buildSelectControl({
          options: classOptions,
          value: row.classId,
          unmatchedLabel: row.classId ? "" : row.classUnmatchedLabel,
          placeholder: "Select Class",
          ariaLabel: `Row ${rowIndex + 1} class`,
          rowIndex,
          field: "classId",
          onChange: (val) => {
            row.classId = val;
            if (val) row.classUnmatchedLabel = "";
          },
        }),
      );
      tr.append(classTd);

      const yearTd = document.createElement("td");
      yearTd.append(
        buildSelectControl({
          options: yearOptions,
          value: row.academicYearId,
          unmatchedLabel: row.academicYearId ? "" : row.academicYearUnmatchedLabel,
          placeholder: "Select Academic Year",
          ariaLabel: `Row ${rowIndex + 1} academic year`,
          rowIndex,
          field: "academicYearId",
          onChange: (val) => {
            row.academicYearId = val;
            if (val) row.academicYearUnmatchedLabel = "";
          },
        }),
      );
      tr.append(yearTd);

      const ctTd = document.createElement("td");
      ctTd.append(
        buildSelectControl({
          options: [
            { value: "false", label: "No" },
            { value: "true", label: "Yes" },
          ],
          value: row.classTeacherValue === "true" || row.classTeacherValue === "false" ? row.classTeacherValue : "",
          unmatchedLabel: row.classTeacherValue === "__invalid__" ? row.classTeacherInvalidLabel : "",
          placeholder: "",
          ariaLabel: `Row ${rowIndex + 1} class teacher`,
          rowIndex,
          field: "classTeacherValue",
          extraClass: "assign-import-preview-select--compact",
          onChange: (val) => {
            row.classTeacherValue = val;
            if (val) row.classTeacherInvalidLabel = "";
          },
        }),
      );
      tr.append(ctTd);

      const statusTd = document.createElement("td");
      statusTd.append(
        buildSelectControl({
          options: [
            { value: "active", label: "Active" },
            { value: "inactive", label: "Inactive" },
          ],
          value: row.statusValue === "active" || row.statusValue === "inactive" ? row.statusValue : "",
          unmatchedLabel: row.statusValue === "__invalid__" ? row.statusInvalidLabel : "",
          placeholder: "",
          ariaLabel: `Row ${rowIndex + 1} status`,
          rowIndex,
          field: "statusValue",
          extraClass: "assign-import-preview-select--compact",
          onChange: (val) => {
            row.statusValue = val;
            if (val) row.statusInvalidLabel = "";
          },
        }),
      );
      tr.append(statusTd);

      const descTd = document.createElement("td");
      const descInput = document.createElement("input");
      descInput.type = "text";
      descInput.className = "assign-import-preview-input assign-import-preview-input--desc";
      descInput.value = row.description || "";
      descInput.placeholder = "Optional";
      descInput.setAttribute("aria-label", `Row ${rowIndex + 1} description`);
      descInput.dataset.rowIndex = String(rowIndex);
      descInput.dataset.field = "description";
      descInput.addEventListener("input", () => {
        row.description = descInput.value;
        descInput.classList.remove("is-invalid");
        if (errorBanner) errorBanner.hidden = true;
      });
      descTd.append(descInput);
      tr.append(descTd);

      const actionTd = document.createElement("td");
      actionTd.style.textAlign = "right";
      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "assign-import-preview-icon-btn";
      removeBtn.title = "Remove row from import";
      removeBtn.setAttribute("aria-label", `Remove row ${rowIndex + 1} from import`);
      removeBtn.innerHTML = '<i class="fa-solid fa-xmark" aria-hidden="true"></i>';
      removeBtn.addEventListener("click", () => {
        if (isSubmitting) return;
        editableRows.splice(rowIndex, 1);
        removedCount += 1;
        renderPreviewRows();
      });
      actionTd.append(removeBtn);
      tr.append(actionTd);

      body.append(tr);
    });

    updateSummaryAndConfirmState();

    if (focusRowIndex !== null) {
      const target = body.querySelector(`[data-row-index="${focusRowIndex}"][data-field="teacherId"]`);
      target?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
      target?.focus?.();
    }
  };

  const lockScroll = () => {
    if (typeof lockBodyScroll === "function") lockBodyScroll();
    else document.body.style.overflow = "hidden";
  };
  const unlockScroll = () => {
    if (typeof unLockBodyScroll === "function") unLockBodyScroll();
    else document.body.style.overflow = "";
  };

  confirmButton.textContent = "Import Assignments";
  if (addRowButton) addRowButton.disabled = false;
  cancelButton.disabled = false;
  closeButton.disabled = false;
  renderPreviewRows();
  modal.classList.add("is-open");
  modal.setAttribute("aria-hidden", "false");
  lockScroll();

  return new Promise((resolve) => {
    let finished = false;
    let backdropMouseDown = false;

    const finish = (result) => {
      if (finished) return;
      finished = true;
      modal.classList.remove("is-open");
      modal.setAttribute("aria-hidden", "true");
      clearValidationError();
      unlockScroll();
      resolve(result);
    };

    const setSubmitting = (submitting) => {
      isSubmitting = submitting;
      confirmButton.disabled = submitting || editableRows.length === 0;
      if (addRowButton) addRowButton.disabled = submitting;
      cancelButton.disabled = submitting;
      closeButton.disabled = submitting;
      confirmButton.innerHTML = submitting
        ? '<i class="fa-solid fa-spinner fa-spin"></i> Validating & Importing...'
        : "Import Assignments";
    };

    if (addRowButton) {
      addRowButton.onclick = () => {
        if (isSubmitting) return;
        const lastRow = editableRows[editableRows.length - 1];
        editableRows.push({
          teacherId: "",
          teacherUnmatchedLabel: "",
          subjectId: "",
          subjectUnmatchedLabel: "",
          classId: lastRow?.classId || "",
          classUnmatchedLabel: "",
          academicYearId: lastRow?.academicYearId || defaultYearId,
          academicYearUnmatchedLabel: "",
          classTeacherValue: "false",
          classTeacherInvalidLabel: "",
          statusValue: "active",
          statusInvalidLabel: "",
          description: "",
        });
        renderPreviewRows(editableRows.length - 1);
      };
    }

    cancelButton.onclick = () => {
      if (!isSubmitting) finish(null);
    };
    closeButton.onclick = () => {
      if (!isSubmitting) finish(null);
    };

    confirmButton.onclick = async () => {
      if (isSubmitting) return;
      setSubmitting(true);
      try {
        const outcome = await onConfirmImport(editableRows);
        if (outcome?.ok) {
          finish(outcome.result ?? true);
          return;
        }
        setSubmitting(false);
        showValidationError(
          outcome?.issues?.length
            ? outcome.issues
            : [{ rowIndex: -1, field: "", message: outcome?.message || "Import validation failed." }],
        );
      } catch (err) {
        setSubmitting(false);
        const msg =
          err?.code || err?.status || err?.statusCode
            ? teacherAssignmentErrorMessage(err, "create")
            : err?.message || "Could not validate or import these assignments.";
        showValidationError([{ rowIndex: -1, field: "", message: msg }]);
      }
    };

    modal.onmousedown = (event) => {
      backdropMouseDown = event.target === modal;
    };
    modal.onclick = (event) => {
      if (!isSubmitting && backdropMouseDown && event.target === modal) finish(null);
      backdropMouseDown = false;
    };
    modal.onkeydown = (event) => {
      if (!isSubmitting && event.key === "Escape") finish(null);
    };

    confirmButton.focus();
  });
}

async function importAssignmentsFromCsv(file) {
  if (file.size > 5 * 1024 * 1024) {
    throw new Error("Choose a CSV file smaller than 5 MB.");
  }

  const parsedRows = parseAssignmentCsv(await file.text());
  if (parsedRows.length < 2) {
    throw new Error("The CSV has no assignment rows to import.");
  }

  const lookups = await fetchActiveAssignmentLookups();
  if (!lookups.schoolId) {
    throw new Error("Your school profile could not be found. Contact your school administrator.");
  }

  const previewRows = buildAssignmentImportRowsFromCsv(
    parsedRows[0],
    parsedRows.slice(1),
    lookups,
  );

  await showAssignmentImportPreview(previewRows, lookups, async (editedRows) => {
    const { data: existingAssignments, error: existingErr } = await window.supabaseClient
      .from("teacher_assignments")
      .select(
        "id, teacher_id, subject_id, class_id, academic_year_id, is_class_teacher, status, profiles!teacher_id(full_name)",
      )
      .eq("school_id", lookups.schoolId);

    if (existingErr) throw existingErr;

    const resolution = validateAndResolveAssignmentImportRows(editedRows, {
      ...lookups,
      existingAssignments: existingAssignments || [],
    });

    if (!resolution.valid) {
      return { ok: false, issues: resolution.issues };
    }

    const payloads = resolution.toCreate.map((item) => ({
      school_id: lookups.schoolId,
      ...item,
    }));

    const chunkSize = 200;
    let created = 0;
    for (let offset = 0; offset < payloads.length; offset += chunkSize) {
      const chunk = payloads.slice(offset, offset + chunkSize);
      const { error: insertErr } = await window.supabaseClient
        .from("teacher_assignments")
        .insert(chunk)
        .select("id");
      if (insertErr) throw insertErr;
      created += chunk.length;
    }

    await loadAssignmentsTable();

    const skippedNote = resolution.skippedCount
      ? `; skipped ${resolution.skippedCount} existing`
      : "";
    if (typeof showToast === "function") {
      showToast(
        `Imported ${created} teacher assignment${created === 1 ? "" : "s"}${skippedNote}.`,
        "success",
      );
    }
    return { ok: true, result: { created, skipped: resolution.skippedCount } };
  });
}

function initAssignmentBulkImport() {
  const templateBtn = document.getElementById("downloadAssignmentTemplateBtn");
  const importBtn = document.getElementById("importAssignmentsBtn");
  const importInput = document.getElementById("assignmentImportFile");

  templateBtn?.addEventListener("click", downloadAssignmentImportTemplate);
  importBtn?.addEventListener("click", () => importInput?.click());
  importInput?.addEventListener("change", async () => {
    const file = importInput.files?.[0];
    importInput.value = "";
    if (!file) return;

    importBtn.disabled = true;
    importBtn.innerHTML =
      '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Preparing preview...';

    try {
      await importAssignmentsFromCsv(file);
    } catch (err) {
      if (err?.code || err?.status || err?.statusCode) {
        showTeacherAssignmentError(err, "create");
      } else if (typeof showToast === "function") {
        showToast(err?.message || "Could not import this CSV file.", "error");
      }
    } finally {
      importBtn.disabled = false;
      importBtn.innerHTML = '<i class="fa-solid fa-file-import"></i> Import CSV';
    }
  });
}
