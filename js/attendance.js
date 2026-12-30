let activeAcademicYearId = null;
let activeTermId = null;
let activeAssessmentId = null;
let currentTodayLessons = [];
let currentAttendanceProfile = null;

let currentAttendanceSession = {
  classId: null,
  className: "",
  periodId: null,
  periodName: "",
  subjectId: null,
  subjectName: "",
  teacherId: null,
  teacherName: "",
  teacherStaffId: "",
  teacherPhotoUrl: "",
  schoolId: null,
  academicYearId: null,
  termId: null,
  dateStr: getLocalDateString(),
};

function getLocalDateString() {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function lockAttendanceBodyScroll() {
  document.documentElement.classList.add("modal-open");
  document.body.classList.add("modal-open");
}

function unlockAttendanceBodyScroll() {
  document.documentElement.classList.remove("modal-open");
  document.body.classList.remove("modal-open");
}

function openModal(modal) {
  if (!modal) return;
  modal.style.display = "flex";
  modal.classList.add("active");
  lockAttendanceBodyScroll();
}

function closeModal(modal) {
  if (!modal) return;
  modal.style.display = "none";
  modal.classList.remove("active");
  unlockAttendanceBodyScroll();
}

document.addEventListener("DOMContentLoaded", () => {
  initModalEventListeners();
  initAttendanceModalLogic();
  loadAcademicContext();
  window.bindPageRefreshButton?.("refreshAttendanceBtn", async () => {
    invalidateAttendanceSummaryCache();
    await Promise.all([loadAcademicContext(), loadAttendanceTable()]);
  });
});

function setAttendanceRosterStatus(tbodyId, selectSelector, statusValue) {
  const tbody = document.getElementById(tbodyId);
  if (!tbody) return;
  const selects = [...tbody.querySelectorAll(selectSelector)];
  if (!selects.length) return;
  selects.forEach((select) => {
    select.value = statusValue;
  });
}

function initModalEventListeners() {
  const attendanceModal = document.getElementById("attendanceModal");
  const studentAttendanceModal = document.getElementById(
    "studentAttendanceModal",
  );
  const viewAttendanceModal = document.getElementById("viewAttendanceModal");
  const editAttendanceModal = document.getElementById("editAttendanceModal");

  document
    .getElementById("addAttendance")
    ?.addEventListener("click", async () => {
      resetAttendanceModal();
      openModal(attendanceModal);
      await populateClassOptions();
    });

  document
    .getElementById("closeAttendanceModal")
    ?.addEventListener("click", () => closeModal(attendanceModal));
  document
    .getElementById("cancelAttendanceModal")
    ?.addEventListener("click", () => closeModal(attendanceModal));

  document
    .getElementById("closeStudentAttendanceModal")
    ?.addEventListener("click", () => closeModal(studentAttendanceModal));
  document
    .getElementById("cancelStudentAttendanceModal")
    ?.addEventListener("click", () => closeModal(studentAttendanceModal));

  document.querySelectorAll(".view").forEach((button) => {
    button.addEventListener("click", () => openModal(viewAttendanceModal));
  });

  document
    .getElementById("closeViewAttendanceModal")
    ?.addEventListener("click", () => closeModal(viewAttendanceModal));
  document
    .getElementById("closeViewBtn")
    ?.addEventListener("click", () => closeModal(viewAttendanceModal));

  document
    .getElementById("markAllPresentBtn")
    ?.addEventListener("click", () =>
      setAttendanceRosterStatus("studentAttendanceRosterBody", ".attendance-status-dropdown", "present"),
    );
  document
    .getElementById("markAllAbsentBtn")
    ?.addEventListener("click", () =>
      setAttendanceRosterStatus("studentAttendanceRosterBody", ".attendance-status-dropdown", "absent"),
    );
  document
    .getElementById("editMarkAllPresentBtn")
    ?.addEventListener("click", () =>
      setAttendanceRosterStatus("editAttendanceRosterBody", ".edit-status-dropdown", "present"),
    );
  document
    .getElementById("editMarkAllAbsentBtn")
    ?.addEventListener("click", () =>
      setAttendanceRosterStatus("editAttendanceRosterBody", ".edit-status-dropdown", "absent"),
    );

  window.addEventListener("click", (e) => {
    if (e.target === attendanceModal) closeModal(attendanceModal);
    if (e.target === studentAttendanceModal) closeModal(studentAttendanceModal);
    if (e.target === viewAttendanceModal) closeModal(viewAttendanceModal);
    if (e.target === editAttendanceModal) closeModal(editAttendanceModal);
  });

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    [
      editAttendanceModal,
      studentAttendanceModal,
      viewAttendanceModal,
      attendanceModal,
    ].forEach((modal) => {
      if (modal && modal.classList.contains("active")) {
        closeModal(modal);
      }
    });
  });
}

async function loadAcademicContext() {
  try {
    const [yearRes, termRes, assessmentRes] = await Promise.all([
      supabaseClient
        .from("academic_years")
        .select("id")
        .ilike("status", "Active")
        .limit(1)
        .maybeSingle(),
      supabaseClient
        .from("terms")
        .select("id")
        .ilike("status", "Active")
        .limit(1)
        .maybeSingle(),
      supabaseClient
        .from("assessments")
        .select("id")
        .ilike("status", "Active")
        .limit(1)
        .maybeSingle(),
    ]);

    if (yearRes.data) {
      activeAcademicYearId = yearRes.data.id;
      window.activeAcademicYearId = yearRes.data.id;
    }
    if (termRes.data) {
      activeTermId = termRes.data.id;
      window.activeTermId = termRes.data.id;
    }
    if (assessmentRes.data) {
      activeAssessmentId = assessmentRes.data.id;
      window.activeAssessmentId = assessmentRes.data.id;
    }
  } catch (err) {
    console.error("Error loading academic context:", err);
  }
}

function setAttendanceModalFeedback(elementId, message = "", type = "error") {
  const panel = document.getElementById(elementId);
  if (!panel) return;
  panel.textContent = message;
  panel.classList.toggle("is-info", type === "info");
  panel.hidden = !message;
}

function initAttendanceModalLogic() {
  const classSelect = document.getElementById("attendanceClassSelect");
  const periodSelect = document.getElementById("attendancePeriodSelect");
  const loadStudentsBtn = document.getElementById("loadStudentAttendance");
  const studentForm = document.getElementById("studentAttendanceForm");
  const draftBtn = document.getElementById("saveDraftAttendanceBtn");

  classSelect?.addEventListener("change", async (e) => {
    await handleClassSelectChange(e.target.value);
  });

  loadStudentsBtn?.addEventListener("click", async () => {
    setAttendanceModalFeedback("attendanceSetupFeedback");
    const classId = classSelect.value;
    const className = classSelect.options[classSelect.selectedIndex]?.text;
    const selectedLessonValue = periodSelect.value;
    const periodName = periodSelect.options[periodSelect.selectedIndex]?.text;
    const selectedLesson =
      currentTodayLessons.find((item) => item.id === selectedLessonValue) ||
      currentTodayLessons.find((item) => item.period_id === selectedLessonValue) ||
      null;
    const periodId = selectedLesson?.period_id || selectedLessonValue;

    if (!classId || !periodId) {
      const missing = [!classId && "Class", !periodId && "Period"].filter(Boolean);
      const message = `Select a ${missing.join(" and ")} before loading students.`;
      setAttendanceModalFeedback("attendanceSetupFeedback", message);
      showToast(message, "error");
      return;
    }

    const origBtnText = loadStudentsBtn.textContent;
    loadStudentsBtn.disabled = true;
    loadStudentsBtn.textContent = "Loading Students...";

    try {
      const lesson = selectedLesson;
    let subjectId = lesson ? lesson.subject_id : null;
    let subjectName = lesson?.subjects?.name || null;

    const user = (await supabaseClient.auth.getUser()).data?.user;
    let profile = null;

    if (user) {
      let assignQuery = supabaseClient
        .from("teacher_assignments")
        .select("subject_id, subjects(id, name, status)")
        .eq("class_id", classId)
        .eq("teacher_id", user.id)
        .ilike("status", "active");

      const activeYearId = activeAcademicYearId || window.activeAcademicYearId;
      if (activeYearId) {
        assignQuery = assignQuery.eq("academic_year_id", activeYearId);
      }

      const [profileRes, assignmentRes] = await Promise.all([
        supabaseClient
          .from("profiles")
          .select("role, full_name, school_id, photo_url, teachers(staff_id)")
          .eq("id", user.id)
          .maybeSingle(),
        assignQuery.limit(1).maybeSingle(),
      ]);

      if (profileRes.data) profile = profileRes.data;
      const role = String(profile?.role || currentAttendanceProfile?.role || "").toLowerCase();
      const sessionTeacherId = role === "admin"
        ? lesson?.teacher_id || null
        : user.id;

      if (!subjectName && assignmentRes.data?.subjects) {
        subjectId = assignmentRes.data.subjects.id;
        subjectName = assignmentRes.data.subjects.name;
      }

      if (role === "teacher" && (!assignmentRes.data || !subjectId)) {
        showToast("You do not have an active assignment for this class/subject.", "error");
        return;
      }

      if (role === "admin" && sessionTeacherId) {
        const { data: scheduledTeacher, error: teacherProfileError } = await supabaseClient
          .from("profiles")
          .select("full_name, photo_url, teachers(staff_id)")
          .eq("id", sessionTeacherId)
          .maybeSingle();
        if (teacherProfileError) throw teacherProfileError;
        if (scheduledTeacher) {
          profile = { ...profile, ...scheduledTeacher };
        }
      }

      profile = { ...profile, attendanceTeacherId: sessionTeacherId };
      if (role === "admin" && !sessionTeacherId) {
        profile.full_name = "";
        profile.photo_url = "";
        profile.teachers = null;
      }
    }

    closeModal(document.getElementById("attendanceModal"));

    openStudentAttendanceModal({
      classId: classId,
      className: className,
      periodId: periodId,
      periodName: periodName,
      subjectId: subjectId,
      subjectName: subjectName || "-",
      teacherId: profile?.attendanceTeacherId ?? user?.id ?? null,
      teacherName: profile?.full_name || "-",
      teacherStaffId: profile?.teachers?.staff_id || "Not assigned",
      teacherPhotoUrl: profile?.photo_url || "",
      schoolId: profile?.school_id || null,
      academicYearId: activeAcademicYearId || window.activeAcademicYearId,
      termId: activeTermId || window.activeTermId,
      assessmentId: activeAssessmentId || window.activeAssessmentId,
      dateStr: getLocalDateString(),
      });
    } catch (err) {
      console.error("Error loading students for attendance:", err);
      const message = `Could not load students for this attendance session: ${err?.message || err?.details || "Unknown database or network error."}`;
      setAttendanceModalFeedback("attendanceSetupFeedback", message);
      showToast(message, "error");
    } finally {
      loadStudentsBtn.disabled = false;
      loadStudentsBtn.textContent = origBtnText;
    }
  });

  studentForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    await handleSaveAttendance("submitted");
  });

  draftBtn?.addEventListener("click", async () => {
    await handleSaveAttendance("drafted");
  });
}

async function populateClassOptions() {
  const classSelect = document.getElementById("attendanceClassSelect");
  if (!classSelect) return;
  classSelect.innerHTML = `<option value="">Select Class</option>`;

  const authContext = await window.getAuthContext();
  const user = authContext?.user;
  if (!user) return;

  try {
    if (authContext.profileError) throw authContext.profileError;
    const profile = authContext.profile;
    if (!profile) throw new Error("Your profile could not be loaded. Please retry.");
    currentAttendanceProfile = profile;

    const role = String(profile.role || "").toLowerCase();
    let classes = [];

    if (role === "admin") {
      if (!profile.school_id) {
        throw new Error("Your administrator profile is not linked to a school.");
      }

      const { data, error } = await supabaseClient
        .from("classes")
        .select("id, name")
        .eq("school_id", profile.school_id)
        .order("name");
      if (error) throw error;
      classes = data || [];
    } else if (role === "teacher") {
      let query = supabaseClient
        .from("teacher_assignments")
        .select("class_id, classes(id, name, status)")
        .eq("teacher_id", user.id)
        .ilike("status", "active");

      const activeYearId = activeAcademicYearId || window.activeAcademicYearId;
      if (activeYearId) {
        query = query.eq("academic_year_id", activeYearId);
      }

      const { data: assignments, error } = await query;
      if (error) throw error;

      classes = [
        ...new Map(
          (assignments || [])
            .filter((assignment) => assignment.classes && (!assignment.classes.status || assignment.classes.status.toLowerCase() === "active"))
            .map((assignment) => [
              assignment.classes.id,
              assignment.classes,
            ]),
        ).values(),
      ];
    } else {
      throw new Error("Only administrators and teachers can take attendance.");
    }

    classes.forEach((cls) => {
      const opt = document.createElement("option");
      opt.value = cls.id;
      opt.textContent = cls.name;
      classSelect.appendChild(opt);
    });

    if (classes.length === 0) {
      classSelect.innerHTML = `<option value="">${role === "admin" ? "No classes available" : "No active class assignments"}</option>`;
      classSelect.disabled = true;
      const addBtn = document.getElementById("addAttendance");
      if (role === "teacher" && addBtn) {
        addBtn.disabled = true;
        addBtn.title = "No active class assignments";
      }
      const message = role === "admin"
        ? "No classes are available for your school. Add or activate a class before taking attendance."
        : "You do not have any active class assignments. Ask an administrator to assign you to a class before taking attendance.";
      setAttendanceModalFeedback("attendanceSetupFeedback", message);
      showToast(message, "warning");
    } else {
      classSelect.disabled = false;
    }
  } catch (error) {
    currentAttendanceProfile = null;
    console.error("Error fetching attendance classes:", error);
    const message = `Could not load classes for attendance: ${error?.message || error?.details || "Unknown database or network error."}`;
    setAttendanceModalFeedback("attendanceSetupFeedback", message);
    showToast(message, "error");
  }
}

async function handleClassSelectChange(classId) {
  setAttendanceModalFeedback("attendanceSetupFeedback");
  const periodSelect = document.getElementById("attendancePeriodSelect");
  if (!periodSelect) return;

  periodSelect.innerHTML = `<option value="">Select Period</option>`;
  periodSelect.disabled = true;
  currentTodayLessons = [];

  if (!classId) return;

  const IS_DEV_MODE = true;

  const days = [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
  ];
  let todayName = days[new Date().getDay()];

  if (IS_DEV_MODE && (todayName === "Saturday" || todayName === "Sunday")) {
    console.warn("DEV MODE: Defaulting weekend to Monday for testing...");
    todayName = "Monday";
  }

  try {
    const user = (await supabaseClient.auth.getUser()).data?.user;
    if (!user) {
      await loadDefaultPeriods(periodSelect);
      return;
    }
    const profile =
      currentAttendanceProfile?.id === user.id
        ? currentAttendanceProfile
        : null;
    const isAdmin = String(profile?.role || "").toLowerCase() === "admin";

    let ttQuery = supabaseClient
      .from("timetables")
      .select("id")
      .eq("class_id", classId)
      .ilike("status", "active");

    const activeYearId = activeAcademicYearId || window.activeAcademicYearId;
    if (activeYearId) {
      ttQuery = ttQuery.eq("academic_year_id", activeYearId);
    }

    const { data: timetable, error: ttError } = await ttQuery
      .limit(1)
      .maybeSingle();

    if (ttError || !timetable) {
      console.warn("No active timetable found for this class.");
      if (isAdmin) {
        await loadDefaultPeriods(periodSelect);
      } else {
        periodSelect.innerHTML = `<option value="">No active timetable for this class</option>`;
        periodSelect.disabled = true;
        setAttendanceModalFeedback("attendanceSetupFeedback", "This class has no active timetable for the current academic year. Ask an administrator to set one up before taking attendance.");
      }
      return;
    }

    let lessonsQuery = supabaseClient
      .from("timetable_lessons")
      .select("id, period_id, subject_id, teacher_id, is_break")
      .eq("timetable_id", timetable.id)
      .ilike("day_of_week", todayName);
    if (!isAdmin) lessonsQuery = lessonsQuery.eq("teacher_id", user.id);

    const { data: rawLessons, error: lError } = await lessonsQuery;

    if (lError) {
      console.error("Timetable query error:", lError);
      setAttendanceModalFeedback("attendanceSetupFeedback", `Could not load today's timetable lessons: ${lError.message || lError.details || "Database request failed."}`);
      if (isAdmin) {
        await loadDefaultPeriods(periodSelect);
      } else {
        periodSelect.innerHTML = `<option value="">No active lessons scheduled for today</option>`;
        periodSelect.disabled = true;
      }
      return;
    }

    if (!rawLessons || rawLessons.length === 0) {
      console.warn(
        `No lessons found for teacher (${user.id}) on ${todayName}.`,
      );
      if (isAdmin) {
        await loadDefaultPeriods(periodSelect);
      } else {
        periodSelect.innerHTML = `<option value="">No active lessons scheduled for today</option>`;
        periodSelect.disabled = true;
        setAttendanceModalFeedback("attendanceSetupFeedback", "No active lessons are scheduled for this class today. Choose another class or ask an administrator to check the timetable.");
      }
      return;
    }

    const periodIds = [
      ...new Set(rawLessons.map((l) => l.period_id).filter(Boolean)),
    ];
    const subjectIds = [
      ...new Set(rawLessons.map((l) => l.subject_id).filter(Boolean)),
    ];

    const [periodsRes, subjectsRes] = await Promise.all([
      periodIds.length > 0
        ? supabaseClient
            .from("periods")
            .select("id, name, start_time, end_time")
            .in("id", periodIds)
        : { data: [] },
      subjectIds.length > 0
        ? supabaseClient
            .from("subjects")
            .select("id, name")
            .in("id", subjectIds)
        : { data: [] },
    ]);

    const periodMap = new Map((periodsRes.data || []).map((p) => [p.id, p]));
    const subjectMap = new Map((subjectsRes.data || []).map((s) => [s.id, s]));

    const lessons = rawLessons.map((l) => ({
      ...l,
      periods: periodMap.get(l.period_id) || null,
      subjects: subjectMap.get(l.subject_id) || null,
    }));

    currentTodayLessons = lessons;

    lessons.forEach((l) => {
      if (l.is_break === true) return;

      if (l.periods) {
        const periodName = l.periods.name || "";
        const startTime = l.periods.start_time
          ? l.periods.start_time.slice(0, 5)
          : "";
        const endTime = l.periods.end_time
          ? l.periods.end_time.slice(0, 5)
          : "";
        const timeRange =
          startTime && endTime ? ` (${startTime} - ${endTime})` : "";
        const subjectLabel = l.subjects?.name ? ` - ${l.subjects.name}` : "";

        const opt = document.createElement("option");
        opt.value = l.id;
        opt.textContent = `${periodName}${timeRange}${subjectLabel}`;
        periodSelect.appendChild(opt);
      }
    });

    periodSelect.disabled = false;
  } catch (err) {
    console.error("Error in handleClassSelectChange:", err);
    setAttendanceModalFeedback("attendanceSetupFeedback", `Could not load periods for this class: ${err?.message || err?.details || "Unknown database or network error."}`);
    await loadDefaultPeriods(periodSelect);
  }
}

async function loadDefaultPeriods(periodSelect) {
  if (!periodSelect) return;

  try {
    const { data: defaultPeriods, error } = await supabaseClient
      .from("periods")
      .select("id, name, start_time, end_time")
      .order("name", { ascending: true });

    if (error) {
      console.error("Error loading default periods:", error);
      return;
    }

    if (defaultPeriods && defaultPeriods.length > 0) {
      defaultPeriods.forEach((p) => {
        const periodName = p.name || "";
        const isBreak =
          periodName.toLowerCase().includes("recess") ||
          periodName.toLowerCase().includes("break");

        if (isBreak) return;

        const startTime = p.start_time ? p.start_time.slice(0, 5) : "";
        const endTime = p.end_time ? p.end_time.slice(0, 5) : "";
        const timeRange =
          startTime && endTime ? ` (${startTime} - ${endTime})` : "";

        const opt = document.createElement("option");
        opt.value = p.id;
        opt.textContent = `${periodName}${timeRange}`;
        periodSelect.appendChild(opt);
      });
    }
  } catch (err) {
    console.error("Exception in loadDefaultPeriods:", err);
  } finally {
    periodSelect.disabled = false;
  }
}

async function openStudentAttendanceModal(sessionData) {
  currentAttendanceSession = { ...currentAttendanceSession, ...sessionData };

  const modal = document.getElementById("studentAttendanceModal");
  setAttendanceModalFeedback("studentAttendanceFeedback");

  const elClass = document.getElementById("stModalClassName");
  const elSubject = document.getElementById("stModalSubjectName");
  const elPeriod = document.getElementById("stModalPeriodName");
  const elTeacher = document.getElementById("stModalTeacherName");
  const elDate = document.getElementById("stModalDateDisplay");

  if (elClass) elClass.textContent = currentAttendanceSession.className || "-";
  if (elSubject)
    elSubject.textContent = currentAttendanceSession.subjectName || "-";
  if (elPeriod)
    elPeriod.textContent = currentAttendanceSession.periodName || "-";
  if (elTeacher) {
    const teacherPhoto = escapeHtml(
      getAttendancePhotoUrl(currentAttendanceSession.teacherPhotoUrl),
    );
    elTeacher.innerHTML = `
      <span class="app-person-cell attendance-teacher-identity">
        <img class="app-person-avatar" src="${teacherPhoto}" alt="" loading="lazy" />
        <span class="app-person-meta">
          <span>${escapeHtml(currentAttendanceSession.teacherName || "-")}</span>
          <small class="app-person-id">Staff ID: ${escapeHtml(currentAttendanceSession.teacherStaffId || "Not assigned")}</small>
        </span>
      </span>
    `;
  }
  if (elDate) elDate.textContent = currentAttendanceSession.dateStr;

  openModal(modal);

  await loadRosterIntoModal(currentAttendanceSession.classId);
}

async function loadRosterIntoModal(classId) {
  const tbody = document.getElementById("studentAttendanceRosterBody");
  if (!tbody) return;

  tbody.innerHTML = `<tr><td colspan="2" style="text-align:center; padding: 12px;">Loading students...</td></tr>`;

  try {
    const cleanClassId = classId ? classId.trim() : "";
    const { data: activeStudents, error: studentErr } =
      await supabaseClient.rpc("get_active_class_students", {
        p_class_id: cleanClassId,
      });

    if (studentErr) {
      console.error("Error fetching active students:", studentErr);
      setAttendanceModalFeedback("studentAttendanceFeedback", `Could not load this class roster: ${studentErr.message || studentErr.details || "Database request failed."}`);
      tbody.innerHTML = `<tr><td colspan="2" style="text-align:center; padding: 12px; color: #dc2626;">Error loading students: ${escapeHtml(studentErr.message)}</td></tr>`;
      return;
    }

    if (!activeStudents || activeStudents.length === 0) {
      setAttendanceModalFeedback("studentAttendanceFeedback", "No active students were found for this class. Check enrollment or select a different class.");
      tbody.innerHTML = `<tr><td colspan="2" style="text-align:center; padding: 12px; color: #dc2626;">No active students found for this class.</td></tr>`;
      return;
    }

    const studentIds = activeStudents.map((student) => student.id).filter(Boolean);
    const { data: studentProfiles, error: profileError } = await supabaseClient
      .from("profiles")
      .select("id, photo_url")
      .in("id", studentIds);

    if (profileError) {
      console.error("Could not load student photos for attendance roster:", profileError);
    }
    const studentPhotoById = new Map(
      (studentProfiles || []).map((profile) => [profile.id, profile.photo_url]),
    );

    tbody.innerHTML = "";
    activeStudents.forEach((student) => {
      const displayName =
        student.full_name ||
        (student.student_id
          ? `Student (${student.student_id})`
          : `Student (${student.id.slice(0, 8)})`);
      const studentPhoto = escapeHtml(
        getAttendancePhotoUrl(studentPhotoById.get(student.id)),
      );
      const studentCode = escapeHtml(student.student_id || "Not assigned");

      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td style="padding: 10px 12px; font-weight: 500;">
          <span class="app-person-cell">
            <img class="app-person-avatar" src="${studentPhoto}" alt="" loading="lazy" />
            <span class="app-person-meta">
              <span>${escapeHtml(displayName)}</span>
              <small class="app-person-id">Student ID: ${studentCode}</small>
            </span>
          </span>
        </td>
        <td style="padding: 10px 12px;">
          <select class="attendance-status-dropdown" data-student-id="${escapeHtml(student.id)}" style="padding: 6px 10px; border: 2px solid rgb(219, 215, 215); width: 100%;">
            <option value="present">Present</option>
            <option value="absent">Absent</option>
          </select>
        </td>
      `;
      tbody.appendChild(tr);
    });
  } catch (err) {
    console.error("Roster exception:", err);
    setAttendanceModalFeedback("studentAttendanceFeedback", `Could not load this class roster: ${err?.message || err?.details || "Unknown database or network error."}`);
    tbody.innerHTML = `<tr><td colspan="2" style="text-align:center; padding: 12px; color: #dc2626;">Failed to load roster.</td></tr>`;
  }
}

async function handleSaveAttendance(passedWorkflowStatus = "submitted") {
  setAttendanceModalFeedback("studentAttendanceFeedback");
  const saveBtn = document.querySelector(
    "#studentAttendanceForm button[type='submit']",
  );
  const draftBtn = document.getElementById("saveDraftAttendanceBtn");

  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent =
      passedWorkflowStatus === "drafted" ? "Drafting..." : "Submitting...";
  }
  if (draftBtn) draftBtn.disabled = true;

  try {
    const activeContext = currentAttendanceSession;
    if (!activeContext?.classId) {
      const message = "Attendance class details are missing. Close this dialog and load the class roster again.";
      setAttendanceModalFeedback("studentAttendanceFeedback", message);
      showToast(message, "error");
      return;
    }
    const user = (await supabaseClient.auth.getUser()).data?.user;

    if (!user) {
      const message = "Your sign-in session expired. Sign in again, then reopen attendance.";
      setAttendanceModalFeedback("studentAttendanceFeedback", message);
      showToast(message, "error");
      return;
    }

    const workflowStatusSelect = document.getElementById(
      "attendanceWorkflowStatus",
    );
    const workflowStatus = workflowStatusSelect
      ? workflowStatusSelect.value
      : passedWorkflowStatus;

    let schoolId = activeContext.schoolId;
    if (!schoolId) {
      const { data: profile } = await supabaseClient
        .from("profiles")
        .select("school_id")
        .eq("id", user.id)
        .maybeSingle();

      schoolId = profile?.school_id;
    }

    if (!schoolId) {
      const message = "Your profile is missing a school ID. Contact your school administrator before saving attendance.";
      setAttendanceModalFeedback("studentAttendanceFeedback", message);
      showToast(message, "error");
      return;
    }

    let academicYearId =
      activeContext.academicYearId ||
      activeAcademicYearId ||
      window.activeAcademicYearId;

    if (!academicYearId) {
      const { data: activeYear } = await supabaseClient
        .from("academic_years")
        .select("id")
        .eq("school_id", schoolId)
        .ilike("status", "Active")
        .limit(1)
        .maybeSingle();

      academicYearId = activeYear?.id;
    }

    if (!academicYearId) {
      const message = "No active academic year was found for this school. Activate an academic year before saving attendance.";
      setAttendanceModalFeedback("studentAttendanceFeedback", message);
      showToast(message, "error");
      return;
    }

    let termId = activeContext.termId || activeTermId || window.activeTermId;

    if (!termId) {
      const { data: activeTerm } = await supabaseClient
        .from("terms")
        .select("id")
        .eq("academic_year_id", academicYearId)
        .ilike("status", "Active")
        .limit(1)
        .maybeSingle();

      termId = activeTerm?.id;
    }

    if (!termId) {
      const message = "No active semester or term was found for this academic year. Activate a term before saving attendance.";
      setAttendanceModalFeedback("studentAttendanceFeedback", message);
      showToast(message, "error");
      return;
    }

    let assessmentId =
      activeContext.assessmentId ||
      activeAssessmentId ||
      window.activeAssessmentId;

    if (!assessmentId) {
      const { data: activeAssessment } = await supabaseClient
        .from("assessments")
        .select("id")
        .eq("term_id", termId)
        .ilike("status", "Active")
        .limit(1)
        .maybeSingle();

      assessmentId = activeAssessment?.id;
    }

    if (!assessmentId) {
      const message = "No active assessment period was found for this term. Set up an active assessment period before saving attendance.";
      setAttendanceModalFeedback("studentAttendanceFeedback", message);
      showToast(message, "error");
      return;
    }

    const statusDropdowns = document.querySelectorAll(
      "#studentAttendanceForm .attendance-status-dropdown",
    );
    const recordsPayload = [];
    const invalidStatus = [...statusDropdowns].find(
      (dropdown) => !["present", "absent"].includes(dropdown.value),
    );
    if (invalidStatus) {
      const studentName =
        invalidStatus.closest("tr")?.querySelector(".app-person-meta > span")?.textContent?.trim() || "A student";
      const message = `${studentName} has an invalid attendance status. Choose Present or Absent before saving.`;
      setAttendanceModalFeedback("studentAttendanceFeedback", message);
      showToast(message, "error");
      return;
    }

    statusDropdowns.forEach((dropdown) => {
      const studentId = dropdown.getAttribute("data-student-id");
      const status = dropdown.value;

      if (studentId) {
        recordsPayload.push({
          student_id: studentId,
          status: status,
        });
      }
    });

    if (recordsPayload.length === 0) {
      const message = "No student attendance statuses are available to save. Reload the class roster and try again.";
      setAttendanceModalFeedback("studentAttendanceFeedback", message);
      showToast(message, "error");
      return;
    }

    const { data: savedAttendanceId, error: rpcError } =
      await supabaseClient.rpc("save_attendance_with_records", {
        p_school_id: schoolId,
        p_class_id: activeContext.classId,
        p_subject_id: activeContext.subjectId || null,
        p_period_id: activeContext.periodId || null,
        p_assessment_id: assessmentId,
        p_teacher_id: activeContext.teacherId ?? user.id,
        p_academic_year_id: academicYearId,
        p_term_id: termId,
        p_date: activeContext.dateStr || getLocalDateString(),
        p_status: workflowStatus,
        p_attendance_id: activeContext.id || null,
        p_records: recordsPayload,
      });

    if (rpcError) {
      const message = formatAttendanceSaveError(rpcError, "save");
      const details = rpcError.details || rpcError.hint || rpcError.message;
      setAttendanceModalFeedback("studentAttendanceFeedback", details && details !== message ? `${message}\nDatabase detail: ${details}` : message);
      showToast(message, "error");
      return;
    }

    showToast(
      `Attendance successfully ${workflowStatus === "drafted" ? "saved as Draft" : "Submitted"}!`,
      "success",
    );
    const savedId = savedAttendanceId || activeContext.id;
    closeModal(document.getElementById("studentAttendanceModal"));

    if (savedId) await refreshAttendanceTableRecord(savedId);
  } catch (err) {
    const message = formatAttendanceSaveError(err, "save");
    setAttendanceModalFeedback("studentAttendanceFeedback", `${message}${err?.details || err?.hint ? `\nDetails: ${err.details || err.hint}` : ""}`);
    showToast(message, "error");
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = "Save Attendance";
    }
    if (draftBtn) draftBtn.disabled = false;
  }
}

function formatAttendanceSaveError(error, action = "save") {
  const code = String(error?.code || "").toUpperCase();
  const status = Number(error?.status || error?.statusCode || 0);
  const details = `${error?.message || ""} ${error?.details || ""} ${error?.hint || ""}`.toLowerCase();

  if (/historical/.test(details) && error?.message) {
    return error.message;
  }
  if (
    code === "23505" ||
    /duplicate key|unique constraint|attendance_class_id_subject_id_period_id_date_key/.test(
      details,
    )
  ) {
    return "Attendance has already been recorded for this class, subject, period, and date. Edit the existing record instead.";
  }
  if (/school.{0,30}(inactive|not active)|inactive.{0,30}school|school is not active/.test(details)) {
    return "This school is inactive, so attendance cannot be saved right now.";
  }
  if (
    code === "42501" ||
    status === 403 ||
    /row-level security|permission denied|not authorized|unauthorized/.test(details)
  ) {
    return `You don't have permission to ${action} attendance for this class or school.`;
  }
  if (/jwt|session.*expired|not authenticated/.test(details) || status === 401) {
    return "Your session has expired. Sign in again and retry.";
  }
  if (/failed to fetch|network|connection|timeout|timed out/.test(details)) {
    return "Could not reach the server. Check your internet connection and try again.";
  }

  return `Could not ${action} attendance. Please try again.`;
}

function resetAttendanceModal() {
  setAttendanceModalFeedback("attendanceSetupFeedback");
  setAttendanceModalFeedback("studentAttendanceFeedback");
  document.getElementById("attendanceForm")?.reset();
  const periodSelect = document.getElementById("attendancePeriodSelect");
  if (periodSelect) periodSelect.disabled = true;
  currentTodayLessons = [];
}

let allAttendanceList = [];
let attendanceViewerRole = "";
let attendanceViewerId = "";
let attendanceViewerSchoolId = "";
const ATTENDANCE_PAGE_SIZE = 30;
let attendanceOffset = 0;
let attendanceHasMore = false;
let attendancePageLoading = false;
let attendanceListRequestId = 0;
let attendanceFiltersInitialized = false;
let attendanceReloadRequested = false;
let attendanceSummaryRequestId = 0;
let lastRenderedAttendanceSummaryKey = null;
let lastRequestedAttendanceSummaryKey = null;
const attendanceSummaryCache = new Map();
const attendanceSummaryPendingKeys = new Map();
const attendanceClassStudentsCache = new Map();
const attendanceSessionRecordCountCache = new Map();
const selectedAttendanceDraftIds = new Set();
let selectedAttendanceStudentId = "";
let currentAttendanceSummary = null;

function invalidateAttendanceSummaryCache() {
  attendanceSummaryCache.clear();
  attendanceSummaryPendingKeys.clear();
  attendanceSessionRecordCountCache.clear();
  lastRenderedAttendanceSummaryKey = null;
  lastRequestedAttendanceSummaryKey = null;
  attendanceSummaryRequestId += 1;
}

async function loadAttendanceTable(options = {}) {
  const tbody = document.getElementById("attendanceTableBody");
  if (!tbody) return;
  const append = options.append === true;
  if (!append) selectedAttendanceDraftIds.clear();
  const loadMoreButton = document.getElementById("loadMoreAttendance");
  if (attendancePageLoading) {
    if (!append) attendanceReloadRequested = true;
    return;
  }
  if (append && !attendanceHasMore) return;
  attendancePageLoading = true;
  const requestId = ++attendanceListRequestId;

  if (append) {
    if (loadMoreButton) {
      loadMoreButton.disabled = true;
      loadMoreButton.textContent = "Loading...";
    }
  } else {
    attendanceOffset = 0;
    attendanceHasMore = false;
    tbody.innerHTML = `<tr><td colspan="9" style="text-align:center; padding: 16px;">Loading attendance records...</td></tr>`;
  }

  try {
    const authContext = await window.getAuthContext();
    const user = authContext?.user;
    const profile = authContext?.profile;
    if (!user) {
      window.location.replace("/index.html?error=session_required");
      return;
    }
    if (!profile?.school_id) throw new Error("Your account is not linked to a school.");

    if (!attendanceFiltersInitialized) {
      await loadAttendanceFilterLookups(profile.school_id);
      attendanceFiltersInitialized = true;
    }

    let query = supabaseClient.from("attendance").select(
      `
    id,
    date,
    status,
    class_id,
    subject_id,
    academic_year_id,
    term_id,
    classes(id, name),
    subjects(id, name),
    academic_years(id, year_label),
    terms(id, name)
  `,
    );

    const role = String(profile?.role || "").toLowerCase();
    attendanceViewerRole = role;
    attendanceViewerId = user.id;
    attendanceViewerSchoolId = profile.school_id;
    if (!append) {
      updateAttendanceScopeChip();
      void loadAttendanceSummary(profile.school_id, role, user.id);
    }
    query = query.eq("school_id", profile.school_id);
    if (role === "teacher") {
      query = query.eq("teacher_id", user.id);
    } else if (shouldFilterAttendanceToSubmitted(role)) {
      query = query.eq("status", "submitted");
    }

    const filters = getCurrentAttendanceFilters();
    if (filters.classId !== "all") query = query.eq("class_id", filters.classId);
    if (filters.subjectId !== "all") query = query.eq("subject_id", filters.subjectId);
    if (filters.academicYearId !== "all") query = query.eq("academic_year_id", filters.academicYearId);
    if (filters.semesterId !== "all") query = query.eq("term_id", filters.semesterId);
    if (filters.status !== "all") query = query.eq("status", filters.status);
    if (filters.date) query = query.eq("date", filters.date);

    const start = append ? attendanceOffset : 0;
    const { data: attendanceList, error } = await query
      .order("date", { ascending: false })
      .order("id", { ascending: false })
      .range(start, start + ATTENDANCE_PAGE_SIZE);
    if (requestId !== attendanceListRequestId) return;

    if (error) {
      console.error("Error loading attendance table:", error);
      tbody.innerHTML = `<tr><td colspan="9" style="text-align:center; color:#dc2626; padding: 16px;">Error: ${escapeHtml(error.message)}</td></tr>`;
      return;
    }

    const received = attendanceList || [];
    const page = received.slice(0, ATTENDANCE_PAGE_SIZE);
    attendanceHasMore = received.length > ATTENDANCE_PAGE_SIZE;
    attendanceOffset = start + page.length;

    if (append) {
      allAttendanceList.push(...page);
    } else {
      allAttendanceList = page;
    }

    setupAttendanceFilterListeners();
    applyAttendanceFilters();
    if (loadMoreButton) loadMoreButton.hidden = !attendanceHasMore;
  } catch (err) {
    if (requestId !== attendanceListRequestId) return;
    console.error("Attendance table exception:", err);
    tbody.innerHTML = `<tr><td colspan="9" style="text-align:center; color:#dc2626; padding: 16px;">Failed to load attendance logs.</td></tr>`;
  } finally {
    if (requestId === attendanceListRequestId) {
      attendancePageLoading = false;
      if (loadMoreButton) {
        loadMoreButton.disabled = false;
        loadMoreButton.textContent = "Next";
        loadMoreButton.hidden = !attendanceHasMore;
      }
      if (attendanceReloadRequested) {
        attendanceReloadRequested = false;
        void loadAttendanceTable();
      }
    }
  }
}

function shouldFilterAttendanceToSubmitted(role) {
  return !["admin", "teacher"].includes(String(role || "").toLowerCase());
}

function populateClassFilter(records) {
  const classFilter = document.getElementById("attendanceClassFilter");
  if (!classFilter) return;

  populateAttendanceFilterOptions(
    classFilter,
    records,
    "classes",
    "class_id",
    "All Classes",
  );
}

function populateAttendanceFilterOptions(
  select,
  records,
  relationName,
  idField,
  allLabel,
) {
  select.replaceChildren(new Option(allLabel, "all"));

  const options = new Map();
  records.forEach((item) => {
    const relation = item[relationName];
    const id = relation?.id || item[idField];
    const label = relation?.name || relation?.year_label;
    if (id && label) options.set(id, label);
  });

  [...options.entries()]
    .sort(([, nameA], [, nameB]) => nameA.localeCompare(nameB))
    .forEach(([id, label]) => {
      select.add(new Option(label, id));
    });
}

function populateAttendanceFilters(records) {
  populateClassFilter(records);

  [
    ["attendanceSubjectFilter", "subjects", "subject_id", "All Subjects"],
    [
      "attendanceAcademicYearFilter",
      "academic_years",
      "academic_year_id",
      "All Academic Years",
    ],
    ["attendanceSemesterFilter", "terms", "term_id", "All Semesters"],
  ].forEach(([selectId, relation, idField, label]) => {
    const select = document.getElementById(selectId);
    if (select) {
      populateAttendanceFilterOptions(select, records, relation, idField, label);
    }
  });
}

let attendanceAllTerms = [];

function isAttendanceLookupActive(status) {
  return String(status || "").trim().toLowerCase() === "active";
}

function populateAttendanceTermFilterForYear(yearId) {
  const termSelect = document.getElementById("attendanceSemesterFilter");
  if (!termSelect) return;

  const previousLabel =
    termSelect.selectedOptions?.[0]?.textContent?.trim().toLowerCase() || "";
  const previousValue = termSelect.value;

  const sortedTerms = [...attendanceAllTerms].sort((a, b) => {
    const aYearMatch =
      yearId && String(a.academic_year_id) === String(yearId) ? 1 : 0;
    const bYearMatch =
      yearId && String(b.academic_year_id) === String(yearId) ? 1 : 0;
    if (bYearMatch !== aYearMatch) return bYearMatch - aYearMatch;

    const aActive = isAttendanceLookupActive(a.status) ? 1 : 0;
    const bActive = isAttendanceLookupActive(b.status) ? 1 : 0;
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
    const aActive = isAttendanceLookupActive(a.status) ? 1 : 0;
    const bActive = isAttendanceLookupActive(b.status) ? 1 : 0;
    if (bActive !== aActive) return bActive - aActive;

    return String(a.name || "").localeCompare(String(b.name || ""), undefined, {
      numeric: true,
      sensitivity: "base",
    });
  });

  if (!dedupedTerms.length) {
    termSelect.replaceChildren(new Option("All Semesters", "all"));
    termSelect.disabled = true;
    return;
  }

  termSelect.replaceChildren(
    new Option("All Semesters", "all"),
    ...dedupedTerms.map((term) => new Option(term.name, String(term.id))),
  );
  termSelect.disabled = false;

  if (previousValue === "all") {
    termSelect.value = "all";
  } else {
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
}

async function loadAttendanceFilterLookups(schoolId) {
  const classSelect = document.getElementById("attendanceClassFilter");
  const subjectSelect = document.getElementById("attendanceSubjectFilter");
  const yearSelect = document.getElementById("attendanceAcademicYearFilter");
  if (!classSelect || !subjectSelect || !yearSelect || !schoolId) return;

  const [yearsRes, termsRes, classesRes, subjectsRes] = await Promise.all([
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
    supabaseClient
      .from("subjects")
      .select("id, name, status, is_archived")
      .eq("school_id", schoolId)
      .eq("is_archived", false)
      .order("name", { ascending: true }),
  ]);

  if (yearsRes.error) throw yearsRes.error;
  if (termsRes.error) throw termsRes.error;
  if (classesRes.error) throw classesRes.error;
  if (subjectsRes.error) throw subjectsRes.error;

  const yearsSorted = (yearsRes.data || [])
    .filter((yr) => String(yr.status || "").toLowerCase() !== "deleted")
    .sort((a, b) => {
      const activeDiff =
        (isAttendanceLookupActive(b.status) ? 1 : 0) -
        (isAttendanceLookupActive(a.status) ? 1 : 0);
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
    yearSelect.replaceChildren(new Option("No Academic Years", ""));
  }

  attendanceAllTerms = termsRes.data || [];
  populateAttendanceTermFilterForYear(yearSelect.value);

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
      new Option("All Classes", "all"),
      ...classes.map((cls) => new Option(cls.name || "Class", String(cls.id))),
    );
    classSelect.selectedIndex = 0;
  } else {
    classSelect.replaceChildren(new Option("All Classes", "all"));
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
    new Option("All Subjects", "all"),
    ...subjects.map((sub) => new Option(sub.name || "Subject", String(sub.id))),
  );
}

function setupAttendanceFilterListeners() {
  const searchInput = document.getElementById("attendanceSearchInput");
  const filterIds = [
    "attendanceClassFilter",
    "attendanceSubjectFilter",
    "attendanceSemesterFilter",
    "attendanceStatusFilter",
    "attendanceDateFilter",
  ];
  if (searchInput) searchInput.oninput = applyAttendanceFilters;
  const yearSelect = document.getElementById("attendanceAcademicYearFilter");
  if (yearSelect) {
    yearSelect.onchange = () => {
      populateAttendanceTermFilterForYear(yearSelect.value);
      updateAttendanceScopeChip();
      syncAttendanceClearFiltersButton();
      loadAttendanceTable();
    };
  }
  filterIds.forEach((id) => {
    const select = document.getElementById(id);
    if (select) {
      select.onchange = () => {
        syncAttendanceClearFiltersButton();
        loadAttendanceTable();
      };
    }
  });
  const clearBtn = document.getElementById("clearAttendanceFiltersBtn");
  if (clearBtn && !clearBtn.dataset.bound) {
    clearBtn.dataset.bound = "true";
    clearBtn.addEventListener("click", () => {
      if (searchInput) searchInput.value = "";
      ["attendanceClassFilter", "attendanceSubjectFilter", "attendanceStatusFilter"].forEach(
        (id) => {
          const el = document.getElementById(id);
          if (el) el.value = "all";
        },
      );
      if (yearSelect && yearSelect.options.length > 0) {
        yearSelect.selectedIndex = 0;
        populateAttendanceTermFilterForYear(yearSelect.value);
      }
      const semSelect = document.getElementById("attendanceSemesterFilter");
      if (semSelect && semSelect.options.length > 0) {
        semSelect.value = "all";
      }
      const dateInput = document.getElementById("attendanceDateFilter");
      if (dateInput) dateInput.value = "";
      updateAttendanceScopeChip();
      syncAttendanceClearFiltersButton();
      loadAttendanceTable();
    });
  }
  syncAttendanceClearFiltersButton();
  const loadMoreButton = document.getElementById("loadMoreAttendance");
  if (loadMoreButton) {
    loadMoreButton.onclick = () => loadAttendanceTable({ append: true });
  }
  initAttendanceBulkActions();
  initAttendanceSummaryListeners();
}

function syncAttendanceBulkToolbar() {
  const toolbar = document.getElementById("attendanceBulkToolbar");
  const count = document.getElementById("attendanceBulkSelectionCount");
  const header = document.getElementById("selectAllDraftAttendanceHeader");
  const topSelect = document.getElementById("selectAllDraftAttendance");
  const checkboxes = [...document.querySelectorAll(".attendance-draft-select")];
  const selectedVisible = checkboxes.filter((checkbox) => checkbox.checked).length;
  const selectedTotal = selectedAttendanceDraftIds.size;
  if (toolbar) toolbar.hidden = checkboxes.length === 0 && selectedTotal === 0;
  if (count) count.textContent = `${selectedTotal} selected`;
  [header, topSelect].forEach((control) => {
    if (!control) return;
    control.checked = checkboxes.length > 0 && selectedVisible === checkboxes.length;
    control.indeterminate = selectedVisible > 0 && selectedVisible < checkboxes.length;
  });
}

let attendanceBulkListenersBound = false;
function initAttendanceBulkActions() {
  if (attendanceBulkListenersBound) return;
  attendanceBulkListenersBound = true;
  const tbody = document.getElementById("attendanceTableBody");
  const selectAllControls = [
    document.getElementById("selectAllDraftAttendance"),
    document.getElementById("selectAllDraftAttendanceHeader"),
  ].filter(Boolean);
  tbody?.addEventListener("change", (event) => {
    const checkbox = event.target.closest(".attendance-draft-select");
    if (!checkbox) return;
    const id = String(checkbox.dataset.attendanceId || "");
    if (checkbox.checked) selectedAttendanceDraftIds.add(id);
    else selectedAttendanceDraftIds.delete(id);
    syncAttendanceBulkToolbar();
  });
  selectAllControls.forEach((control) => {
    control.addEventListener("change", () => {
      document.querySelectorAll(".attendance-draft-select").forEach((checkbox) => {
        const id = String(checkbox.dataset.attendanceId || "");
        checkbox.checked = control.checked;
        if (control.checked) selectedAttendanceDraftIds.add(id);
        else selectedAttendanceDraftIds.delete(id);
      });
      syncAttendanceBulkToolbar();
    });
  });
  document.getElementById("submitSelectedAttendance")?.addEventListener("click", submitSelectedAttendanceDrafts);
}

async function submitSelectedAttendanceDrafts(event) {
  const ids = [...selectedAttendanceDraftIds];
  if (!ids.length || !attendanceViewerSchoolId) return;
  const button = event.currentTarget;
  const originalText = button.textContent;
  button.disabled = true;
  button.textContent = "Submitting…";
  try {
    const { data, error } = await supabaseClient.rpc("bulk_submit_attendance", {
      p_attendance_ids: ids,
    });
    if (error) throw error;
    const submittedCount = Number(data?.updated_count || 0);
    const notifiedCount = Number(data?.notified_student_count || 0);
    const parentCount = Number(data?.notified_parent_count || 0);
    showToast(`${submittedCount} attendance ${submittedCount === 1 ? "draft" : "drafts"} submitted. Summary notices created for ${notifiedCount} students and ${parentCount} parents.`, "success");
    await loadAttendanceTable();
  } catch (error) {
    console.error("Bulk attendance submission failed:", error);
    showToast(`Could not submit attendance drafts: ${error.message || "Please try again."}`, "error");
  } finally {
    button.disabled = false;
    button.textContent = originalText;
    syncAttendanceBulkToolbar();
  }
}

function matchesAttendanceFilters(item, filters) {
  const searchTerm = filters.search.toLowerCase().trim();
  const className = (item.classes?.name || "").toLowerCase();
  const subjectName = (item.subjects?.name || "").toLowerCase();
  const itemDate = item.date ? item.date.split("T")[0] : "";

  return (
    (!searchTerm ||
      className.includes(searchTerm) ||
      subjectName.includes(searchTerm)) &&
    (filters.classId === "all" ||
      (item.classes?.id || item.class_id) === filters.classId) &&
    (filters.subjectId === "all" ||
      (item.subjects?.id || item.subject_id) === filters.subjectId) &&
    (filters.academicYearId === "all" ||
      (item.academic_years?.id || item.academic_year_id) ===
        filters.academicYearId) &&
    (filters.semesterId === "all" ||
      (item.terms?.id || item.term_id) === filters.semesterId) &&
    (filters.status === "all" ||
      String(item.status || "").toLowerCase() === filters.status) &&
    (!filters.date || itemDate === filters.date)
  );
}

function summarizeAttendanceSessionRows(list = []) {
  let total = 0;
  let submitted = 0;
  let drafted = 0;
  let totalStudents = 0;

  for (const item of list) {
    total += 1;
    const status = String(item?.status || "").trim().toLowerCase();
    if (status === "drafted") {
      drafted += 1;
    } else if (status === "submitted") {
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

function updateAttendanceScopeChip() {
  const chip = document.getElementById("attendanceScopeChip");
  if (!chip) return;
  const yearSelect = document.getElementById("attendanceAcademicYearFilter");
  const yearLabel = yearSelect?.selectedOptions?.[0]?.textContent?.trim() || "";
  const roleLabel = attendanceViewerRole
    ? attendanceViewerRole.charAt(0).toUpperCase() + attendanceViewerRole.slice(1)
    : "";
  const parts = [];
  if (yearLabel && yearLabel !== "No Academic Years") parts.push(yearLabel);
  if (roleLabel) parts.push(`${roleLabel} Scope`);
  chip.textContent = parts.join(" · ");
  chip.hidden = parts.length === 0;
}

function syncAttendanceClearFiltersButton() {
  const clearBtn = document.getElementById("clearAttendanceFiltersBtn");
  if (!clearBtn) return;
  const yearSelect = document.getElementById("attendanceAcademicYearFilter");
  const filters = getCurrentAttendanceFilters();
  const hasNonDefaultYear = yearSelect && yearSelect.selectedIndex > 0;
  const hasActiveFilter = Boolean(
    filters.search.trim() ||
      (filters.classId && filters.classId !== "all") ||
      (filters.subjectId && filters.subjectId !== "all") ||
      hasNonDefaultYear ||
      (filters.semesterId && filters.semesterId !== "all") ||
      (filters.status && filters.status !== "all") ||
      filters.date,
  );
  clearBtn.hidden = !hasActiveFilter;
}

function updateAttendanceSummaryKpis(filteredList = []) {
  const summary = summarizeAttendanceSessionRows(filteredList);
  const totalEl = document.getElementById("attKpiTotal");
  const totalSubEl = document.getElementById("attKpiTotalSub");
  const submittedEl = document.getElementById("attKpiSubmitted");
  const draftsEl = document.getElementById("attKpiDrafts");
  const studentsEl = document.getElementById("attKpiStudents");
  const footerSummaryEl = document.getElementById("attendanceTableSummary");

  if (totalEl) totalEl.textContent = String(summary.total);
  if (totalSubEl) {
    totalSubEl.textContent = attendanceHasMore
      ? `${allAttendanceList.length} loaded · more available`
      : "In current view";
  }
  if (submittedEl) submittedEl.textContent = String(summary.submitted);
  if (draftsEl) draftsEl.textContent = String(summary.drafted);
  if (studentsEl) {
    const hasAnyCount = filteredList.some((item) =>
      Number.isFinite(item?._studentCount),
    );
    studentsEl.textContent =
      filteredList.length > 0 && !hasAnyCount
        ? "…"
        : String(summary.totalStudents);
  }
  if (footerSummaryEl) {
    const noun = summary.total === 1 ? "session" : "sessions";
    const totalLoaded = allAttendanceList.length;
    footerSummaryEl.textContent =
      totalLoaded > summary.total
        ? `Showing ${summary.total} matching ${noun} (${totalLoaded} loaded)`
        : `Showing ${summary.total} attendance ${noun}`;
  }
}

function applyAttendanceFilters() {
  syncAttendanceClearFiltersButton();
  const filters = getCurrentAttendanceFilters();
  const filtered = allAttendanceList.filter((item) =>
    matchesAttendanceFilters(item, filters),
  );
  renderFilteredAttendanceTable(filtered);
}

function getCurrentAttendanceFilters() {
  return {
    search: document.getElementById("attendanceSearchInput")?.value || "",
    classId: document.getElementById("attendanceClassFilter")?.value || "all",
    subjectId:
      document.getElementById("attendanceSubjectFilter")?.value || "all",
    academicYearId:
      document.getElementById("attendanceAcademicYearFilter")?.value || "all",
    semesterId:
      document.getElementById("attendanceSemesterFilter")?.value || "all",
    status: document.getElementById("attendanceStatusFilter")?.value || "all",
    date: document.getElementById("attendanceDateFilter")?.value || "",
  };
}

function createAttendanceTableRow(item, studentCount = 0) {
  const className = item.classes?.name || "N/A";
  const classId = item.classes?.id || item.class_id || "";
  const subjectName = item.subjects?.name || "General";
  const subjectId = item.subjects?.id || item.subject_id || "";
  const yearName = item.academic_years?.year_label || "N/A";
  const yearId = item.academic_years?.id || item.academic_year_id || "";
  const termName = item.terms?.name || "N/A";
  const termId = item.terms?.id || item.term_id || "";
  const isDraft = String(item.status || "").toLowerCase() === "drafted";
  const statusBadge = isDraft
    ? `<span class="status-badge status-drafted">Drafted</span>`
    : `<span class="status-badge status-submitted">Submitted</span>`;
  const actionButton = isDraft
    ? `<button class="attendances-actions-btn edit-attendance-btn" data-attendance-id="${escapeHtml(item.id)}" title="Edit Draft">
         <i class="fa-solid fa-pen-to-square"></i>
       </button>`
    : `<button class="attendances-actions-btn view-attendance-btn" data-attendance-id="${escapeHtml(item.id)}" title="View Details">
         <i class="fa-solid fa-eye"></i>
       </button>`;

  const row = document.createElement("tr");
  row.dataset.attendanceId = item.id;
  row.dataset.classId = classId;
  row.dataset.subjectId = subjectId;
  row.dataset.academicYearId = yearId;
  row.dataset.termId = termId;
  row.dataset.date = String(item.date || "").split("T")[0];
  row.innerHTML = `
    <td class="bulk-select-cell">${isDraft ? `<input type="checkbox" class="attendance-draft-select" data-attendance-id="${escapeHtml(item.id)}" aria-label="Select drafted attendance for ${escapeHtml(className)} on ${escapeHtml(formatDate(item.date))}" ${selectedAttendanceDraftIds.has(String(item.id)) ? "checked" : ""}>` : ""}</td>
    <td><span class="att-class-pill">${escapeHtml(className)}</span></td>
    <td>${escapeHtml(subjectName)}</td>
    <td data-year-id="${escapeHtml(yearId)}">${escapeHtml(yearName)}</td>
    <td data-term-id="${escapeHtml(termId)}">${escapeHtml(termName)}</td>
    <td>${formatDate(item.date)}</td>
    <td>${studentCount}</td>
    <td>${statusBadge}</td>
    <td>${actionButton}</td>
  `;
  return row;
}

function addAttendanceFilterOptionsForRecord(item) {
  [
    ["attendanceClassFilter", "classes", "class_id"],
    ["attendanceSubjectFilter", "subjects", "subject_id"],
    ["attendanceAcademicYearFilter", "academic_years", "academic_year_id"],
    ["attendanceSemesterFilter", "terms", "term_id"],
  ].forEach(([selectId, relationName, idField]) => {
    const select = document.getElementById(selectId);
    const relation = item[relationName];
    const id = relation?.id || item[idField];
    const label = relation?.name || relation?.year_label;
    if (!select || !id || !label) return;

    const value = String(id);
    if (![...select.options].some((option) => option.value === value)) {
      select.add(new Option(label, value));
    }
  });
}

async function ensureAttendanceStudentCounts(records) {
  const missingCounts = records.filter(
    (item) => !Number.isFinite(item._studentCount),
  );
  if (!missingCounts.length) return;

  missingCounts.forEach((item) => {
    const cached = attendanceSessionRecordCountCache.get(String(item.id));
    if (Number.isFinite(cached)) item._studentCount = cached;
  });

  const stillMissing = missingCounts.filter(
    (item) => !Number.isFinite(item._studentCount),
  );
  if (!stillMissing.length) return;

  const attendanceIds = stillMissing.map((item) => item.id);
  const { data: recordsData, error } = await supabaseClient
    .from("attendance_records")
    .select("attendance_id")
    .in("attendance_id", attendanceIds);

  const counts = new Map();
  if (error) {
    console.error("Error loading attendance student counts:", error);
  } else {
    (recordsData || []).forEach(({ attendance_id: id }) => {
      const key = String(id);
      counts.set(key, (counts.get(key) || 0) + 1);
    });
  }

  // Cache zero counts too, so typing in the filters never repeats this query.
  stillMissing.forEach((item) => {
    const count = counts.get(String(item.id)) || 0;
    item._studentCount = count;
    attendanceSessionRecordCountCache.set(String(item.id), count);
  });
}

async function refreshAttendanceTableRecord(attendanceId) {
  const tbody = document.getElementById("attendanceTableBody");
  if (!tbody || !attendanceId) return;

  let query = supabaseClient
    .from("attendance")
    .select(
      `id, date, status, class_id, subject_id, academic_year_id, term_id,
       classes(id, name), subjects(id, name),
       academic_years(id, year_label), terms(id, name)`,
    )
    .eq("id", attendanceId);

  if (attendanceViewerRole === "teacher") {
    query = query.eq("teacher_id", attendanceViewerId);
  } else if (shouldFilterAttendanceToSubmitted(attendanceViewerRole)) {
    query = query.eq("status", "submitted");
  }

  const { data: item, error } = await query.maybeSingle();
  if (error) {
    console.error("Error refreshing saved attendance row:", error);
    showToast(
      "Attendance saved, but its table row could not be refreshed.",
      "error",
    );
    return;
  }

  let studentCount = 0;
  if (item) {
    const { count, error: countError } = await supabaseClient
      .from("attendance_records")
      .select("id", { count: "exact", head: true })
      .eq("attendance_id", attendanceId);
    if (countError) {
      console.error("Error counting saved attendance students:", countError);
      studentCount = 0;
    } else {
      studentCount = count || 0;
    }
  }

  allAttendanceList = allAttendanceList.filter(
    (entry) => String(entry.id) !== String(attendanceId),
  );
  if (item) {
    item._studentCount = studentCount;
    allAttendanceList.push(item);
    allAttendanceList.sort((a, b) =>
      String(b.date || "").localeCompare(String(a.date || "")),
    );
    addAttendanceFilterOptionsForRecord(item);
  }

  const existingRow = [...tbody.querySelectorAll("tr[data-attendance-id]")].find(
    (row) => row.dataset.attendanceId === String(attendanceId),
  );
  existingRow?.remove();
  if (item && matchesAttendanceFilters(item, getCurrentAttendanceFilters())) {
    tbody
      .querySelectorAll("tr:not([data-attendance-id])")
      .forEach((row) => row.remove());
    const newRow = createAttendanceTableRow(item, studentCount);
    const rows = [...tbody.querySelectorAll("tr[data-attendance-id]")];
    const insertBefore = rows.find((row) => row.dataset.date < newRow.dataset.date);
    tbody.insertBefore(newRow, insertBefore || null);
    attachTableActionListeners(newRow);
  }

  if (!tbody.querySelector("tr[data-attendance-id]")) {
    tbody.innerHTML = `<tr><td colspan="9" style="text-align:center; padding: 16px;">No attendance records found.</td></tr>`;
  }
  syncAttendanceBulkToolbar();
  updateAttendanceSummaryKpis(
    allAttendanceList.filter((entry) =>
      matchesAttendanceFilters(entry, getCurrentAttendanceFilters()),
    ),
  );

  invalidateAttendanceSummaryCache();
  if (item) {
    attendanceSessionRecordCountCache.set(String(attendanceId), studentCount);
  }
  void loadAttendanceSummary();
}

function formatAttendancePercentage(present, total) {
  const presentNum = Number(present);
  const totalNum = Number(total);
  if (!Number.isFinite(presentNum) || !Number.isFinite(totalNum) || totalNum <= 0) {
    return null;
  }
  const pct = (presentNum / totalNum) * 100;
  const normalized = Math.abs(pct) < 0.05 ? 0 : pct;
  return `${normalized.toFixed(1).replace(/\.0$/, "")}%`;
}

function summarizeAttendanceRecords(
  sessions,
  records,
  studentMap = new Map(),
  identitySnapshots = new Map(),
) {
  const sessionList = Array.isArray(sessions) ? sessions : [];
  const recordList = Array.isArray(records) ? records : [];
  const sessionById = new Map(sessionList.map((s) => [String(s.id), s]));
  const students = new Map();
  let totalPresent = 0;
  let totalAbsent = 0;
  let totalMarked = 0;

  recordList.forEach((record) => {
    if (!record?.student_id) return;
    const studentId = String(record.student_id);
    const session = sessionById.get(String(record.attendance_id));
    if (!students.has(studentId)) {
      const studentRow =
        studentMap.get(record.student_id) || studentMap.get(studentId);
      const snapshot =
        identitySnapshots.get(record.student_id) ||
        identitySnapshots.get(studentId);
      students.set(studentId, {
        studentId,
        name:
          studentRow?.profiles?.full_name ||
          snapshot?.student_name_snapshot ||
          `Student (${studentId.slice(0, 8)})`,
        studentCode:
          studentRow?.student_id || snapshot?.student_code_snapshot || "",
        present: 0,
        absent: 0,
        total: 0,
        bySubject: new Map(),
      });
    }

    const student = students.get(studentId);
    const normalizedStatus = String(record.status || "").trim().toLowerCase();
    const isPresent = normalizedStatus === "present";
    const isAbsent = normalizedStatus === "absent";
    student.total += 1;
    totalMarked += 1;
    if (isPresent) {
      student.present += 1;
      totalPresent += 1;
    } else if (isAbsent) {
      student.absent += 1;
      totalAbsent += 1;
    }

    const subjectKey = String(session?.subject_id || "__general__");
    const subjectName = session?.subjects?.name || "General";
    if (!student.bySubject.has(subjectKey)) {
      student.bySubject.set(subjectKey, {
        subjectId: session?.subject_id || null,
        subjectName,
        present: 0,
        absent: 0,
        total: 0,
      });
    }
    const subjectStat = student.bySubject.get(subjectKey);
    subjectStat.total += 1;
    if (isPresent) subjectStat.present += 1;
    else if (isAbsent) subjectStat.absent += 1;
  });

  const sortedStudents = [...students.values()]
    .map((student) => ({
      studentId: student.studentId,
      name: student.name,
      studentCode: student.studentCode,
      present: student.present,
      absent: student.absent,
      total: student.total,
      subjects: [...student.bySubject.values()].sort((a, b) =>
        a.subjectName.localeCompare(b.subjectName, undefined, {
          sensitivity: "base",
        }),
      ),
    }))
    .sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
    );

  const draftCount = sessionList.filter(
    (s) => String(s.status || "").toLowerCase() === "drafted",
  ).length;

  return {
    sessionCount: sessionList.length,
    draftCount,
    totalPresent,
    totalAbsent,
    totalMarked,
    students: sortedStudents,
  };
}

function renderAttendanceStudentSummaryHtml(student, summary) {
  if (!student || !summary) return "";
  const rateText = formatAttendancePercentage(student.present, student.total) || "—";
  const subjectChips =
    student.subjects?.length > 1 ||
    (summary.subjectId === "all" && student.subjects?.length >= 1)
      ? `<div class="attendance-summary-subjects">
           ${student.subjects
             .map((subj) => {
               const subjPct =
                 formatAttendancePercentage(subj.present, subj.total) || "—";
               return `<span class="attendance-summary-subject-chip">${escapeHtml(subj.subjectName)}: ${subj.present}/${subj.total} (<strong>${escapeHtml(subjPct)}</strong>)</span>`;
             })
             .join("")}
         </div>`
      : "";

  return `
    <div class="attendance-summary-top">
      <div class="attendance-summary-identity">
        <strong>${escapeHtml(student.name)}</strong>
        <small>${student.studentCode ? `Student ID: ${escapeHtml(student.studentCode)}` : "Selected student"}</small>
      </div>
      <div class="attendance-summary-metrics">
        <div class="attendance-summary-metric">
          <span>Present</span>
          <strong>${student.present}</strong>
        </div>
        <div class="attendance-summary-metric">
          <span>Absent</span>
          <strong>${student.absent}</strong>
        </div>
        <div class="attendance-summary-metric">
          <span>Sessions</span>
          <strong>${student.total}</strong>
        </div>
        <div class="attendance-summary-metric attendance-summary-metric-pct">
          <span>Attendance %</span>
          <strong>${escapeHtml(rateText)}</strong>
        </div>
        <button type="button" id="clearAttendanceStudentBtn" class="attendance-clear-btn">Clear</button>
      </div>
    </div>
    ${subjectChips}
  `;
}

function resetAttendanceStudentControls() {
  currentAttendanceSummary = null;
  selectedAttendanceStudentId = "";
  const select = document.getElementById("attendanceStudentSelect");
  if (select) {
    select.replaceChildren(new Option("All Students", ""));
    select.disabled = true;
  }
  const summaryEl = document.getElementById("attendanceStudentSummary");
  if (summaryEl) {
    summaryEl.innerHTML = "";
    summaryEl.hidden = true;
  }
}

function updateAttendanceStudentSelection(studentId = "") {
  const select = document.getElementById("attendanceStudentSelect");
  const summaryEl = document.getElementById("attendanceStudentSummary");
  const body = document.getElementById("attendanceSummaryBody");

  const students = currentAttendanceSummary?.students || [];
  const selectedStudent = studentId
    ? students.find((s) => String(s.studentId) === String(studentId)) || null
    : null;

  selectedAttendanceStudentId = selectedStudent ? selectedStudent.studentId : "";

  if (select) {
    select.value = selectedAttendanceStudentId;
  }

  if (body) {
    body.querySelectorAll("tr[data-student-id]").forEach((row) => {
      const isSelected =
        Boolean(selectedAttendanceStudentId) &&
        row.dataset.studentId === selectedAttendanceStudentId;
      row.classList.toggle("attendance-row-selected", isSelected);
      row.setAttribute("aria-selected", isSelected ? "true" : "false");
    });
  }

  if (summaryEl) {
    if (selectedStudent) {
      summaryEl.innerHTML = renderAttendanceStudentSummaryHtml(
        selectedStudent,
        currentAttendanceSummary,
      );
      summaryEl.hidden = false;
    } else {
      summaryEl.innerHTML = "";
      summaryEl.hidden = true;
    }
  }
}

function initAttendanceSummaryListeners() {
  const studentSelect = document.getElementById("attendanceStudentSelect");
  const body = document.getElementById("attendanceSummaryBody");
  const summaryEl = document.getElementById("attendanceStudentSummary");

  if (studentSelect && !studentSelect.dataset.listenerBound) {
    studentSelect.addEventListener("change", (e) => {
      updateAttendanceStudentSelection(e.target.value);
    });
    studentSelect.dataset.listenerBound = "true";
  }

  if (body && !body.dataset.listenerBound) {
    body.addEventListener("click", (e) => {
      const row = e.target.closest("tr[data-student-id]");
      if (!row) return;
      const clickedId = row.dataset.studentId;
      const nextId =
        selectedAttendanceStudentId === clickedId ? "" : clickedId;
      updateAttendanceStudentSelection(nextId);
    });
    body.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const row = e.target.closest("tr[data-student-id]");
      if (!row) return;
      e.preventDefault();
      const clickedId = row.dataset.studentId;
      const nextId =
        selectedAttendanceStudentId === clickedId ? "" : clickedId;
      updateAttendanceStudentSelection(nextId);
    });
    body.dataset.listenerBound = "true";
  }

  if (summaryEl && !summaryEl.dataset.listenerBound) {
    summaryEl.addEventListener("click", (e) => {
      if (e.target.closest("#clearAttendanceStudentBtn")) {
        updateAttendanceStudentSelection("");
      }
    });
    summaryEl.dataset.listenerBound = "true";
  }
}

function renderAttendanceSummaryView(summary, filters = {}) {
  const head = document.getElementById("attendanceSummaryHead");
  const body = document.getElementById("attendanceSummaryBody");
  const hint = document.getElementById("attendanceSummaryHint");
  const studentSelect = document.getElementById("attendanceStudentSelect");
  if (!head || !body || !hint) return;

  if (!summary || !summary.sessionCount) {
    resetAttendanceStudentControls();
    head.innerHTML = "";
    body.innerHTML = `<tr><td>No attendance records found for these filters.</td></tr>`;
    hint.textContent = "No attendance sessions match the selected class, subject, year, or semester.";
    return;
  }

  const enrichedSummary = {
    ...summary,
    subjectId: filters.subjectId || "all",
  };
  currentAttendanceSummary = enrichedSummary;
  const { students } = enrichedSummary;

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

  head.innerHTML = `<tr><th>Student</th><th>Present</th><th>Absent</th><th>Sessions</th><th>Attendance %</th></tr>`;

  if (!students.length) {
    body.innerHTML = `<tr><td colspan="5">No student attendance marks recorded for these sessions yet.</td></tr>`;
    hint.textContent = `0 students · ${summary.sessionCount} ${summary.sessionCount === 1 ? "session" : "sessions"}.`;
    updateAttendanceStudentSelection("");
    return;
  }

  body.innerHTML = students
    .map((student) => {
      const name = escapeHtml(student.name);
      const code = escapeHtml(student.studentCode);
      const pctText =
        formatAttendancePercentage(student.present, student.total) || "—";
      return `<tr data-student-id="${escapeHtml(student.studentId)}" tabindex="0" aria-selected="false"><td><strong>${name}</strong>${code ? `<small>${code}</small>` : ""}</td><td>${student.present}</td><td>${student.absent}</td><td>${student.total}</td><td><strong class="attendance-summary-pct">${escapeHtml(pctText)}</strong></td></tr>`;
    })
    .join("");

  const overallPct = formatAttendancePercentage(
    summary.totalPresent,
    summary.totalMarked,
  );
  const draftPart = summary.draftCount
    ? ` · Includes ${summary.draftCount} draft`
    : "";
  hint.textContent = `${students.length} ${students.length === 1 ? "student" : "students"} · ${summary.sessionCount} ${summary.sessionCount === 1 ? "session" : "sessions"}${overallPct ? ` · Overall attendance: ${overallPct}` : ""}${draftPart}. Click a student row or select one to view their percentage breakdown.`;

  updateAttendanceStudentSelection(selectedAttendanceStudentId);
}

async function getAttendanceClassStudents(schoolId, classId) {
  if (!schoolId || !classId || classId === "all") return new Map();
  const cacheKey = `${schoolId}:${classId}`;
  if (attendanceClassStudentsCache.has(cacheKey)) {
    return attendanceClassStudentsCache.get(cacheKey);
  }

  const { data, error } = await supabaseClient
    .from("students")
    .select("id, student_id, profiles(full_name)")
    .eq("school_id", schoolId)
    .eq("class_id", classId);

  if (error) {
    console.warn("Could not preload class students for attendance summary:", error);
    return new Map();
  }

  const map = new Map((data || []).map((student) => [student.id, student]));
  attendanceClassStudentsCache.set(cacheKey, map);
  return map;
}

async function fetchAttendanceRecordsInParallel(sessionIds, isStaleFn) {
  if (!sessionIds.length) return [];
  const chunkSize = 25;
  const concurrency = 6;
  const chunks = [];
  for (let i = 0; i < sessionIds.length; i += chunkSize) {
    chunks.push(sessionIds.slice(i, i + chunkSize));
  }

  const results = new Array(chunks.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < chunks.length) {
      if (isStaleFn()) return;
      const chunkIndex = nextIndex++;
      const idBatch = chunks[chunkIndex];
      const chunkRecords = [];

      for (let offset = 0; ; offset += 1000) {
        const { data: recordBatch, error: recErr } = await supabaseClient
          .from("attendance_records")
          .select("attendance_id, student_id, status")
          .in("attendance_id", idBatch)
          .order("id", { ascending: true })
          .range(offset, offset + 999);
        if (recErr) throw recErr;
        if (isStaleFn()) return;

        chunkRecords.push(...(recordBatch || []));
        if (!recordBatch || recordBatch.length < 1000) break;
      }

      results[chunkIndex] = chunkRecords;
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, chunks.length) }, () => worker()),
  );
  return isStaleFn() ? [] : results.flat();
}

async function loadAttendanceSummary(schoolId, role, userId) {
  const head = document.getElementById("attendanceSummaryHead");
  const body = document.getElementById("attendanceSummaryBody");
  const hint = document.getElementById("attendanceSummaryHint");
  if (!head || !body || !hint) return;

  initAttendanceSummaryListeners();

  const filters = getCurrentAttendanceFilters();
  const hasClassFilter = Boolean(filters.classId && filters.classId !== "all");
  const hasSubjectFilter = Boolean(
    filters.subjectId && filters.subjectId !== "all",
  );
  if (!hasClassFilter && !hasSubjectFilter) {
    lastRenderedAttendanceSummaryKey = null;
    lastRequestedAttendanceSummaryKey = null;
    resetAttendanceStudentControls();
    head.innerHTML = "";
    body.innerHTML = `<tr><td>Select a class or subject to view student attendance percentages.</td></tr>`;
    hint.textContent = "Select a class or subject to view student attendance percentages.";
    return;
  }

  let resolvedSchoolId = schoolId || attendanceViewerSchoolId;
  let resolvedRole = role || attendanceViewerRole;
  let resolvedUserId = userId || attendanceViewerId;
  if (!resolvedSchoolId && typeof window.getAuthContext === "function") {
    const authContext = await window.getAuthContext();
    resolvedSchoolId = authContext?.profile?.school_id || "";
    resolvedRole = String(authContext?.profile?.role || "").toLowerCase();
    resolvedUserId = authContext?.user?.id || "";
  }
  if (!resolvedSchoolId) return;

  const queryKey = JSON.stringify([
    resolvedSchoolId,
    resolvedRole,
    resolvedUserId,
    filters.classId,
    filters.subjectId,
    filters.academicYearId,
    filters.semesterId,
    filters.status,
    filters.date,
  ]);
  if (queryKey === lastRenderedAttendanceSummaryKey) return;
  if (attendanceSummaryCache.has(queryKey)) {
    const cached = attendanceSummaryCache.get(queryKey);
    lastRenderedAttendanceSummaryKey = queryKey;
    lastRequestedAttendanceSummaryKey = queryKey;
    renderAttendanceSummaryView(cached, filters);
    return;
  }
  if (
    queryKey === lastRequestedAttendanceSummaryKey &&
    attendanceSummaryPendingKeys.has(queryKey)
  ) {
    return;
  }

  const requestId = ++attendanceSummaryRequestId;
  const isStale = () => requestId !== attendanceSummaryRequestId;
  lastRequestedAttendanceSummaryKey = queryKey;
  attendanceSummaryPendingKeys.set(queryKey, requestId);

  hint.textContent = "Loading student attendance percentages…";
  head.innerHTML = `<tr><th>Student</th><th>Present</th><th>Absent</th><th>Sessions</th><th>Attendance %</th></tr>`;
  body.innerHTML = `<tr><td colspan="5" style="text-align:center; padding: 16px; color: #64748b;">Loading student attendance percentages…</td></tr>`;

  try {
    const fetchSessions = async () => {
      const sessions = [];
      for (let offset = 0; ; offset += 1000) {
        let query = supabaseClient
          .from("attendance")
          .select("id, date, status, subject_id, subjects(name)")
          .eq("school_id", resolvedSchoolId)
          .order("date", { ascending: false })
          .order("id", { ascending: false })
          .range(offset, offset + 999);

        if (resolvedRole === "teacher") {
          query = query.eq("teacher_id", resolvedUserId);
        } else if (shouldFilterAttendanceToSubmitted(resolvedRole)) {
          query = query.eq("status", "submitted");
        }

        if (hasClassFilter) query = query.eq("class_id", filters.classId);
        if (hasSubjectFilter) query = query.eq("subject_id", filters.subjectId);
        if (filters.academicYearId && filters.academicYearId !== "all") {
          query = query.eq("academic_year_id", filters.academicYearId);
        }
        if (filters.semesterId && filters.semesterId !== "all") {
          query = query.eq("term_id", filters.semesterId);
        }
        if (filters.status && filters.status !== "all") {
          query = query.eq("status", filters.status);
        }
        if (filters.date) {
          query = query.eq("date", filters.date);
        }

        const { data: sessionBatch, error: sessionErr } = await query;
        if (sessionErr) throw sessionErr;
        if (isStale()) return [];

        sessions.push(...(sessionBatch || []));
        if (!sessionBatch || sessionBatch.length < 1000) break;
      }
      return sessions;
    };

    const [matchingSessions, classStudentMap] = await Promise.all([
      fetchSessions(),
      hasClassFilter
        ? getAttendanceClassStudents(resolvedSchoolId, filters.classId)
        : Promise.resolve(new Map()),
    ]);
    if (isStale()) return;

    if (!matchingSessions.length) {
      const emptySummary = summarizeAttendanceRecords([], []);
      attendanceSummaryCache.set(queryKey, emptySummary);
      lastRenderedAttendanceSummaryKey = queryKey;
      renderAttendanceSummaryView(emptySummary, filters);
      return;
    }

    const sessionIds = matchingSessions.map((s) => s.id).filter(Boolean);
    const allRecords = await fetchAttendanceRecordsInParallel(sessionIds, isStale);
    if (isStale()) return;

    const sessionCounts = new Map();
    allRecords.forEach((record) => {
      const key = String(record.attendance_id);
      sessionCounts.set(key, (sessionCounts.get(key) || 0) + 1);
    });
    sessionIds.forEach((id) => {
      attendanceSessionRecordCountCache.set(
        String(id),
        sessionCounts.get(String(id)) || 0,
      );
    });

    const studentMap = new Map(classStudentMap);
    const uniqueStudentIds = [
      ...new Set(allRecords.map((r) => r.student_id).filter(Boolean)),
    ];
    const missingStudentIds = uniqueStudentIds.filter((id) => !studentMap.has(id));

    if (missingStudentIds.length) {
      const studentBatches = [];
      for (let i = 0; i < missingStudentIds.length; i += 100) {
        studentBatches.push(missingStudentIds.slice(i, i + 100));
      }
      await Promise.all(
        studentBatches.map(async (studentBatch) => {
          const { data: studentsData, error: studentsErr } = await supabaseClient
            .from("students")
            .select("id, student_id, profiles(full_name)")
            .in("id", studentBatch);
          if (studentsErr) {
            console.warn(
              "Could not load student details for attendance summary:",
              studentsErr,
            );
            return;
          }
          if (isStale()) return;
          (studentsData || []).forEach((s) => studentMap.set(s.id, s));
        }),
      );
      if (isStale()) return;
    }

    const stillMissingNames = uniqueStudentIds.filter(
      (id) => !studentMap.get(id)?.profiles?.full_name,
    );
    const identitySnapshots =
      stillMissingNames.length &&
      typeof window.loadTransferredStudentIdentitySnapshots === "function"
        ? await window.loadTransferredStudentIdentitySnapshots(stillMissingNames)
        : new Map();
    if (isStale()) return;

    const summary = summarizeAttendanceRecords(
      matchingSessions,
      allRecords,
      studentMap,
      identitySnapshots,
    );
    attendanceSummaryCache.set(queryKey, summary);
    lastRenderedAttendanceSummaryKey = queryKey;
    renderAttendanceSummaryView(summary, filters);
  } catch (err) {
    if (isStale()) return;
    console.error("Error loading attendance summary:", err);
    lastRenderedAttendanceSummaryKey = null;
    lastRequestedAttendanceSummaryKey = null;
    resetAttendanceStudentControls();
    head.innerHTML = "";
    body.innerHTML = `<tr><td>Could not load student attendance percentages.</td></tr>`;
    hint.textContent = "There was a problem loading student attendance rates.";
  } finally {
    if (attendanceSummaryPendingKeys.get(queryKey) === requestId) {
      attendanceSummaryPendingKeys.delete(queryKey);
    }
  }
}

async function renderFilteredAttendanceTable(attendanceList) {
  const tbody = document.getElementById("attendanceTableBody");
  if (!tbody) return;

  updateAttendanceSummaryKpis(attendanceList || []);

  if (!attendanceList || attendanceList.length === 0) {
    tbody.innerHTML = `<tr><td colspan="9" style="text-align:center; padding: 16px;">No attendance records found.</td></tr>`;
    syncAttendanceBulkToolbar();
    return;
  }

  tbody.replaceChildren(
    ...attendanceList.map((item) =>
      createAttendanceTableRow(item, Number.isFinite(item._studentCount) ? item._studentCount : "…"),
    ),
  );
  syncAttendanceBulkToolbar();
  attachTableActionListeners(tbody);

  await ensureAttendanceStudentCounts(attendanceList);
  attendanceList.forEach((item) => {
    const row = [...tbody.querySelectorAll("tr[data-attendance-id]")].find(
      (candidate) => candidate.dataset.attendanceId === String(item.id),
    );
    if (row) row.cells[6].textContent = item._studentCount || 0;
  });
  updateAttendanceSummaryKpis(attendanceList);
}

function attachTableActionListeners(root = document) {
  root.querySelectorAll(".edit-attendance-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const attendanceId = e.currentTarget.getAttribute("data-attendance-id");
      if (typeof openEditAttendanceModal === "function") {
        openEditAttendanceModal(attendanceId);
      }
    });
  });

  root.querySelectorAll(".view-attendance-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const attendanceId = e.currentTarget.getAttribute("data-attendance-id");
      if (typeof openViewAttendanceModal === "function") {
        openViewAttendanceModal(attendanceId);
      }
    });
  });
}

function attachViewButtonListeners() {
  const viewModal = document.getElementById("viewAttendanceModal");
  document.querySelectorAll(".attendances-actions-btn.view").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const attendanceId = e.currentTarget.getAttribute("data-attendance-id");
      if (typeof openViewAttendanceModal === "function") {
        openViewAttendanceModal(attendanceId);
      } else if (viewModal) {
        openModal(viewModal);
      }
    });
  });
}

function formatDate(dateStr) {
  if (!dateStr) return "-";
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function getAttendancePhotoUrl(photoUrl) {
  const fallback = window.DEFAULT_PROFILE_AVATAR || "";
  if (!photoUrl) return fallback;

  try {
    const parsedUrl = new URL(photoUrl, window.location.href);
    return parsedUrl.protocol === "http:" || parsedUrl.protocol === "https:"
      ? parsedUrl.href
      : fallback;
  } catch {
    return fallback;
  }
}

async function resolveAttendanceEntrant(attendance) {
  if (!attendance.created_by) return attendance.profiles || null;
  const { data, error } = await supabaseClient
    .from("profiles")
    .select("full_name, photo_url, teachers(staff_id)")
    .eq("id", attendance.created_by)
    .maybeSingle();
  if (error) {
    console.warn("Could not load attendance entrant:", error);
    return null;
  }
  return data;
}

async function openViewAttendanceModal(attendanceId) {
  const modal = document.getElementById("viewAttendanceModal");
  if (!modal || !attendanceId) return;

  const elClass = document.getElementById("viewModalClassName");
  const elSubject = document.getElementById("viewModalSubjectName");
  const elYear = document.getElementById("viewModalAcademicYear");
  const elTerm = document.getElementById("viewModalTermName");
  const elAssessment = document.getElementById("viewModalAssessmentName");
  const elWorkflowStatus = document.getElementById("viewModalWorkflowStatus");
  const elTeacher = document.getElementById("viewModalTeacherName");
  const elDate = document.getElementById("viewModalDate");
  const tbody = document.getElementById("viewAttendanceRosterBody");

  if (elClass) elClass.textContent = "Loading...";
  if (elSubject) elSubject.textContent = "Loading...";
  if (elYear) elYear.textContent = "Loading...";
  if (elTerm) elTerm.textContent = "Loading...";
  if (elAssessment) elAssessment.textContent = "Loading...";
  if (elWorkflowStatus) elWorkflowStatus.textContent = "Loading...";
  if (elTeacher) elTeacher.textContent = "Loading...";
  if (elDate) elDate.textContent = "Loading...";
  if (tbody) {
    tbody.innerHTML = `<tr><td colspan="2" style="text-align:center; padding: 12px;">Loading student records...</td></tr>`;
  }

  openModal(modal);

  try {
    const { data: attendance, error: parentErr } = await supabaseClient
      .from("attendance")
      .select(
        `
        id,
        date,
        status,
        created_by,
        classes(name),
        subjects(name),
        academic_years(year_label),
        terms(name),
        assessments(name),
        profiles:teacher_id(full_name, photo_url, teachers(staff_id))
      `,
      )
      .eq("id", attendanceId)
      .single();

    if (parentErr || !attendance) {
      console.error("Error fetching attendance details:", parentErr);
      if (tbody) {
        tbody.innerHTML = `<tr><td colspan="2" style="text-align:center; color:#dc2626; padding: 12px;">Failed to load attendance metadata.</td></tr>`;
      }
      return;
    }

    const entrant = await resolveAttendanceEntrant(attendance);
    if (elClass) elClass.textContent = attendance.classes?.name || "N/A";
    if (elSubject)
      elSubject.textContent = attendance.subjects?.name || "General";
    if (elYear)
      elYear.textContent = attendance.academic_years?.year_label || "N/A";
    if (elTerm) elTerm.textContent = attendance.terms?.name || "N/A";
    if (elAssessment)
      elAssessment.textContent = attendance.assessments?.name || "General";
    if (elTeacher) {
      const teacherName = entrant?.full_name || "Unknown";
      const teacherStaffId =
        entrant?.teachers?.staff_id || "Not assigned";
      const teacherPhoto = escapeHtml(
        getAttendancePhotoUrl(entrant?.photo_url),
      );
      elTeacher.innerHTML = `
        <span class="app-person-cell attendance-teacher-identity">
          <img class="app-person-avatar" src="${teacherPhoto}" alt="" loading="lazy" />
          <span class="app-person-meta">
            <span>${escapeHtml(teacherName)}</span>
            <small class="app-person-id">Staff ID: ${escapeHtml(teacherStaffId)}</small>
          </span>
        </span>
      `;
    }
    if (elDate) elDate.textContent = formatDate(attendance.date);

    if (elWorkflowStatus) {
      const rawStatus = attendance.status || "drafted";
      const statusLabel =
        rawStatus.charAt(0).toUpperCase() + rawStatus.slice(1);
      const statusClass =
        rawStatus.toLowerCase() === "submitted"
          ? "status-submitted"
          : "status-drafted";

      elWorkflowStatus.innerHTML = `
        <span class="status-badge ${statusClass}" style="padding: 4px 10px; font-size: 0.85rem; margin-bottom: 5px; font-weight: 600;">
          ${escapeHtml(statusLabel)}
        </span>
      `;
    }

    const { data: records, error: recordsErr } = await supabaseClient
      .from("attendance_records")
      .select("student_id, status")
      .eq("attendance_id", attendanceId);

    if (recordsErr) {
      console.error("Error fetching attendance student records:", recordsErr);
      if (tbody) {
        tbody.innerHTML = `<tr><td colspan="2" style="text-align:center; color:#dc2626; padding: 12px;">Failed to load student records.</td></tr>`;
      }
      return;
    }

    if (!records || records.length === 0) {
      if (tbody) {
        tbody.innerHTML = `<tr><td colspan="2" style="text-align:center; padding: 12px;">No student records found for this session.</td></tr>`;
      }
      return;
    }

    const studentIds = records.map((r) => r.student_id);
    const identitySnapshots =
      await window.loadTransferredStudentIdentitySnapshots(studentIds);
    const { data: students, error: studentsError } = await supabaseClient
      .from("students")
      .select("id, student_id, profiles(full_name, photo_url)")
      .in("id", studentIds);

    if (studentsError) {
      console.error("Could not load student IDs for attendance details:", studentsError);
    }
    const studentMap = new Map(
      (students || []).map((student) => [student.id, student]),
    );

    if (tbody) {
      tbody.innerHTML = "";
      records.forEach((record) => {
        const student = studentMap.get(record.student_id);
        const snapshot = identitySnapshots.get(record.student_id);
        const studentName = student?.profiles?.full_name ||
          snapshot?.student_name_snapshot ||
          `Student (${record.student_id.slice(0, 8)})`;
        const studentPhoto = escapeHtml(
          getAttendancePhotoUrl(
            student?.profiles?.photo_url || snapshot?.student_photo_snapshot,
          ),
        );
        const studentCode = escapeHtml(
          student?.student_id || snapshot?.student_code_snapshot || "Not assigned",
        );
        const statusText = record.status
          ? record.status.charAt(0).toUpperCase() + record.status.slice(1)
          : "N/A";

        const statusClass = getStatusBadgeStyle(record.status);

        const tr = document.createElement("tr");
        tr.innerHTML = `
          <td style="padding: 10px 12px; font-weight: 500;">
            <span class="app-person-cell">
              <img class="app-person-avatar" src="${studentPhoto}" alt="" loading="lazy" />
              <span class="app-person-meta">
                <span>${escapeHtml(studentName)}</span>
                <small class="app-person-id">Student ID: ${studentCode}</small>
              </span>
            </span>
          </td>
          <td style="padding: 10px 12px;">
            <span class="status-badge ${statusClass}" style="padding: 4px 10px; font-size: 0.85rem; font-weight: 600;">
              ${escapeHtml(statusText)}
            </span>
          </td>
        `;
        tbody.appendChild(tr);
      });
    }
  } catch (err) {
    console.error("View modal exception:", err);
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="2" style="text-align:center; color:#dc2626; padding: 12px;">An error occurred while loading details.</td></tr>`;
    }
  }
}

function getStatusBadgeStyle(status) {
  switch (status?.toLowerCase()) {
    case "present":
      return "status-present";
    case "absent":
      return "status-absent";
  }
}

let currentEditingAttendanceId = null;

document
  .getElementById("closeEditAttendanceModal")
  ?.addEventListener("click", () => {
    closeModal(document.getElementById("editAttendanceModal"));
  });

document
  .getElementById("cancelEditAttendanceModal")
  ?.addEventListener("click", () => {
    closeModal(document.getElementById("editAttendanceModal"));
  });

document
  .getElementById("editAttendanceForm")
  ?.addEventListener("submit", async (e) => {
    e.preventDefault();
    await handleSaveEditAttendance();
  });

function hasFormChanged() {
  if (!initialEditState) return true;

  const workflowSelect = document.getElementById("editWorkflowStatus");
  const currentWorkflowStatus = workflowSelect
    ? workflowSelect.value
    : "drafted";
  if (currentWorkflowStatus !== initialEditState.workflowStatus) {
    return true;
  }

  const dropdowns = document.querySelectorAll(".edit-status-dropdown");
  for (const dd of dropdowns) {
    const studentId = dd.getAttribute("data-student-id");
    const currentStatus = dd.value;
    const initialStatus = initialEditState.studentStatuses[studentId];

    if (currentStatus !== initialStatus) {
      return true;
    }
  }

  return false;
}

let initialEditState = null;

async function openEditAttendanceModal(attendanceId) {
  const modal = document.getElementById("editAttendanceModal");
  const tbody = document.getElementById("editAttendanceRosterBody");
  const workflowSelect = document.getElementById("editWorkflowStatus");
  const creatorElement = document.getElementById("editAttendanceCreator");
  const classElement = document.getElementById("editAttendanceClass");
  const subjectElement = document.getElementById("editAttendanceSubject");
  const yearElement = document.getElementById("editAttendanceYear");
  const termElement = document.getElementById("editAttendanceTerm");
  const dateElement = document.getElementById("editAttendanceDate");
  const assessmentElement = document.getElementById("editAttendanceAssessment");

  if (!modal || !attendanceId) return;
  currentEditingAttendanceId = attendanceId;

  [classElement, subjectElement, yearElement, termElement, dateElement, assessmentElement]
    .forEach((element) => {
      if (element) element.textContent = "Loading...";
    });
  if (creatorElement) creatorElement.textContent = "Loading...";
  if (tbody) {
    tbody.innerHTML = `<tr><td colspan="2" style="text-align:center; padding: 12px;">Loading...</td></tr>`;
  }

  openModal(modal);

  try {
    const { data: attendance, error: parentErr } = await supabaseClient
      .from("attendance")
      .select(
        `
        date,
        status,
        created_by,
        classes(name),
        subjects(name),
        academic_years(year_label),
        terms(name),
        assessments(name),
        profiles:teacher_id(full_name, photo_url, teachers(staff_id))
      `,
      )
      .eq("id", attendanceId)
      .single();

    if (parentErr || !attendance) {
      showToast("Error loading attendance record.", "error");
      closeModal(modal);
      return;
    }

    if (classElement) classElement.textContent = attendance.classes?.name || "N/A";
    if (subjectElement) subjectElement.textContent = attendance.subjects?.name || "General";
    if (yearElement) yearElement.textContent = attendance.academic_years?.year_label || "N/A";
    if (termElement) termElement.textContent = attendance.terms?.name || "N/A";
    if (dateElement) dateElement.textContent = formatDate(attendance.date);
    if (assessmentElement) assessmentElement.textContent = attendance.assessments?.name || "General";

    if (creatorElement) {
      const creator = await resolveAttendanceEntrant(attendance);
      const creatorId = creator?.teachers?.staff_id
        ? `Staff ID: ${creator.teachers.staff_id}`
        : "No ID found";
      const creatorPhoto = escapeHtml(
        getAttendancePhotoUrl(creator?.photo_url),
      );
      creatorElement.innerHTML = `
        <span class="app-person-cell attendance-teacher-identity">
          <img class="app-person-avatar" src="${creatorPhoto}" alt="" loading="lazy" />
          <span class="app-person-meta">
            <span>${escapeHtml(creator?.full_name || "Unknown")}</span>
            <small class="app-person-id">${escapeHtml(creatorId)}</small>
          </span>
        </span>
      `;
    }

    const initialWorkflowStatus = attendance.status || "drafted";
    if (workflowSelect) {
      workflowSelect.value = initialWorkflowStatus;
    }

    const { data: records, error: recordsErr } = await supabaseClient
      .from("attendance_records")
      .select("student_id, status")
      .eq("attendance_id", attendanceId);

    if (recordsErr || !records || records.length === 0) {
      if (tbody)
        tbody.innerHTML = `<tr><td colspan="2" style="text-align:center;">No students found.</td></tr>`;
      return;
    }

    const studentIds = records.map((r) => r.student_id);
    const identitySnapshots =
      await window.loadTransferredStudentIdentitySnapshots(studentIds);
    const { data: students, error: studentsError } = await supabaseClient
      .from("students")
      .select("id, student_id, profiles(full_name, photo_url)")
      .in("id", studentIds);

    if (studentsError) {
      console.error("Could not load student IDs for attendance edit:", studentsError);
    }
    const studentMap = new Map(
      (students || []).map((student) => [student.id, student]),
    );

    const initialStudentStatuses = {};
    if (tbody) {
      tbody.innerHTML = "";
      records.forEach((record) => {
        const student = studentMap.get(record.student_id);
        const snapshot = identitySnapshots.get(record.student_id);
        const studentName =
          student?.profiles?.full_name ||
          snapshot?.student_name_snapshot ||
          `Student (${record.student_id.slice(0, 8)})`;
        const studentCode = escapeHtml(
          student?.student_id || snapshot?.student_code_snapshot || "Not assigned",
        );
        const studentPhoto = escapeHtml(
          getAttendancePhotoUrl(
            student?.profiles?.photo_url || snapshot?.student_photo_snapshot,
          ),
        );
        initialStudentStatuses[record.student_id] = record.status;

        const tr = document.createElement("tr");
        tr.innerHTML = `
          <td>
            <span class="app-person-cell">
              <img class="app-person-avatar" src="${studentPhoto}" alt="" loading="lazy" />
              <span class="app-person-meta">
                <span>${escapeHtml(studentName)}</span>
                <small class="app-person-id">Student ID: ${studentCode}</small>
              </span>
            </span>
          </td>
          <td>
            <select class="edit-status-dropdown" data-student-id="${escapeHtml(record.student_id)}">
              <option value="present" ${record.status === "present" ? "selected" : ""}>Present</option>
              <option value="absent" ${record.status === "absent" ? "selected" : ""}>Absent</option>
            </select>
          </td>
        `;
        tbody.appendChild(tr);
      });
    }

    initialEditState = {
      workflowStatus: initialWorkflowStatus,
      studentStatuses: initialStudentStatuses,
    };
  } catch (err) {
    console.error("Edit modal error:", err);
  }
}

async function handleSaveEditAttendance() {
  if (!currentEditingAttendanceId) return;

  if (!hasFormChanged()) {
    showToast("No changes detected.", "info");
    return;
  }

  const saveBtn = document.getElementById("saveEditAttendanceBtn");
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = "Updating...";
  }

  try {
    const user = (await supabaseClient.auth.getUser()).data?.user;
    if (!user) {
      showToast("Session expired. Please log in again.", "error");
      return;
    }

    let schoolId = currentAttendanceSession?.schoolId;
    if (!schoolId) {
      const { data: profile } = await supabaseClient
        .from("profiles")
        .select("school_id")
        .eq("id", user.id)
        .maybeSingle();

      schoolId = profile?.school_id;
    }

    if (!schoolId) {
      showToast("Error: Your profile is missing a school_id.", "error");
      return;
    }

    const workflowSelect = document.getElementById("editWorkflowStatus");
    const newWorkflowStatus = workflowSelect
      ? workflowSelect.value
      : "submitted";

    const dropdowns = document.querySelectorAll(".edit-status-dropdown");
    const recordsPayload = [];

    dropdowns.forEach((dd) => {
      const studentId = dd.getAttribute("data-student-id");
      if (studentId) {
        recordsPayload.push({
          student_id: studentId,
          status: dd.value,
        });
      }
    });

    if (recordsPayload.length === 0) {
      showToast("No student records found to update.", "error");
      return;
    }

    const { error: rpcError } = await supabaseClient.rpc(
      "update_attendance_records",
      {
        p_attendance_id: currentEditingAttendanceId,
        p_teacher_id: user.id,
        p_school_id: schoolId,
        p_workflow_status: newWorkflowStatus,
        p_records: recordsPayload,
      },
    );

    if (rpcError) {
      showToast(`Error: ${rpcError.message}`, "error");
      return;
    }

    showToast(
      `Attendance updated successfully as ${newWorkflowStatus === "drafted" ? "Draft" : "Submitted"}!`,
      "success",
    );

    const updatedAttendanceId = currentEditingAttendanceId;
    closeModal(document.getElementById("editAttendanceModal"));

    if (updatedAttendanceId) {
      await refreshAttendanceTableRecord(updatedAttendanceId);
    }
  } catch (err) {
    showToast(formatAttendanceSaveError(err, "update"), "error");
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = "Update Attendance";
    }
  }
}

loadAttendanceTable();
