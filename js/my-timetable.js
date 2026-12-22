document.addEventListener("DOMContentLoaded", async () => {
  await initMyTimetable();

  document
    .getElementById("printTimetableBtn")
    ?.addEventListener("click", () => {
      window.print();
    });

});

let myTimetableCacheKey = null;
let myTimetableRefreshTimer = null;
let myTimetableUserId = null;
let myTimetableSchoolId = null;
async function initMyTimetable() {
  try {
    let user = null;
    let profile = null;
    if (typeof window.getAuthContext === "function") {
      const authCtx = await window.getAuthContext(true);
      user = authCtx?.user || null;
      profile = authCtx?.profile || null;
    }

    if (!user) {
      const {
        data: { user: fetchedUser },
        error: authError,
      } = await supabaseClient.auth.getUser();
      if (authError || !fetchedUser) {
        renderEmptyState("User session not found. Please log in.");
        return;
      }
      user = fetchedUser;
    }

    if (!profile) {
      const { data: fetchedProfile, error: profileError } = await supabaseClient
        .from("profiles")
        .select("role, school_id")
        .eq("id", user.id)
        .single();

      if (profileError || !fetchedProfile) {
        console.error("Profile Fetch Error:", profileError);
        throw new Error("Could not retrieve user profile.");
      }
      profile = fetchedProfile;
    }

    const role = profile.role?.toLowerCase();
    currentUserRole = role || "teacher";
    const schoolId = profile.school_id;

    if (role !== "teacher") {
      renderEmptyState("Timetable access is only available for teachers.");
      return;
    }

    setupTimetableFilters();
    myTimetableUserId = user.id;
    myTimetableSchoolId = schoolId;
    myTimetableCacheKey = `my-timetable:${user.id}:${schoolId || "none"}`;
    const cachedLessons = window.PageDataCache?.get(myTimetableCacheKey);
    if (Array.isArray(cachedLessons)) {
      allCurrentLessons = cachedLessons;
      applyTimetableFilters();
    }
    window.bindPageRefreshButton?.("refreshTimetableBtn", async () => {
      window.PageDataCache?.remove(myTimetableCacheKey);
      await loadTeacherPersonalSchedule(myTimetableUserId, myTimetableSchoolId);
    });
    subscribeToMyTimetableChanges(user.id, schoolId);
    await loadTeacherPersonalSchedule(user.id, schoolId, {
      silent: Array.isArray(cachedLessons),
    });
    return;
  } catch (err) {
    console.error("Timetable Load Error:", err);
    if (!allCurrentLessons.length) renderEmptyState("Failed to load timetable schedule.");
    return null;
  }
}

function subscribeToMyTimetableChanges(userId, schoolId) {
  const client = window.supabaseClient || supabaseClient;
  if (!client || typeof client.channel !== "function") return;
  const channelName = `my-timetable:${userId}`;
  const channel = client.channel(channelName)
    .on("postgres_changes", {
      event: "*", schema: "public", table: "timetable_lessons",
      filter: `teacher_id=eq.${userId}`,
    }, () => {
      clearTimeout(myTimetableRefreshTimer);
      myTimetableRefreshTimer = setTimeout(() => {
        void loadTeacherPersonalSchedule(userId, schoolId, { silent: true });
      }, 120);
    })
    .on("postgres_changes", {
      event: "*", schema: "public", table: "timetables",
      ...(schoolId ? { filter: `school_id=eq.${schoolId}` } : {}),
    }, () => {
      clearTimeout(myTimetableRefreshTimer);
      myTimetableRefreshTimer = setTimeout(() => {
        void loadTeacherPersonalSchedule(userId, schoolId, { silent: true });
      }, 120);
    })
    .on("postgres_changes", {
      event: "UPDATE", schema: "public", table: "profiles", filter: `id=eq.${userId}`,
    }, async () => {
      const authContext = await window.getAuthContext?.(true);
      if (String(authContext?.profile?.role || "").toLowerCase() !== "teacher") {
        window.PageDataCache?.remove(myTimetableCacheKey);
        allCurrentLessons = [];
        renderEmptyState("Timetable access is only available for teachers.");
        void client.removeChannel(channel);
      } else if (authContext?.profile?.school_id !== schoolId) {
        window.PageDataCache?.remove(myTimetableCacheKey);
        window.location.reload();
      }
    })
    .subscribe();
  const cleanup = () => {
    clearTimeout(myTimetableRefreshTimer);
    void client.removeChannel(channel);
  };
  window.addEventListener("pagehide", cleanup, { once: true });
  window.addEventListener("thub:page-dispose", cleanup, { once: true });
}

function showGraduatedTimetableNotice() {
  const content = document.getElementById("timetableContent");
  const notice = document.getElementById("timetablePageNotice");
  if (content) content.hidden = true;
  if (!notice) return;

  notice.replaceChildren();
  notice.dataset.type = "graduated";

  const icon = document.createElement("i");
  icon.className = "fa-solid fa-graduation-cap";
  icon.setAttribute("aria-hidden", "true");

  const message = document.createElement("span");
  message.textContent =
    "Your timetable is unavailable because your enrollment at this school is marked as graduated or transferred. Contact your school administrator if you think this is a mistake.";

  notice.append(icon, message);
  notice.hidden = false;
}

async function loadStudentClassSchedule(classId, schoolId) {
  if (!classId) {
    renderEmptyState("You are not assigned to any class yet.");
    return;
  }

  let classQuery = supabaseClient
    .from("classes")
    .select("name")
    .eq("id", classId);

  if (schoolId) {
    classQuery = classQuery.eq("school_id", schoolId);
  }

  const { data: classData } = await classQuery.maybeSingle();

  if (classData) {
    const classNameEl = document.getElementById("classNameDisplay");
    if (classNameEl) classNameEl.textContent = classData.name;
  }

  const { data: timetableTeachers, error: teachersError } =
    await supabaseClient.rpc("student_timetable_teacher_names", {
      p_class_id: classId,
    });

  if (teachersError) {
    console.warn("Timetable teacher names unavailable:", teachersError);
  }

  const teacherProfilesMap = new Map(
    (timetableTeachers || []).map((teacher) => [teacher.teacher_id, teacher]),
  );

  let teacherName = "Not Assigned";
  const classTeacher = (timetableTeachers || []).find(
    (teacher) => teacher.is_class_teacher,
  );
  if (classTeacher?.full_name) {
    teacherName = classTeacher.full_name;
  }

  const classTeacherEl = document.getElementById("classTeacherDisplay");
  if (classTeacherEl) {
    classTeacherEl.textContent = teacherName;
  }

  document.getElementById("classMetaBanner")?.classList.remove("hidden");

  let ttQuery = supabaseClient
    .from("timetables")
    .select("id, status, academic_year_id")
    .eq("class_id", classId)
    .eq("status", "Active");

  if (schoolId) {
    ttQuery = ttQuery.eq("school_id", schoolId);
  }

  const { data: timetables, error: ttErr } = await ttQuery.order("created_at", {
    ascending: false,
  });

  if (ttErr) {
    console.error("Timetable Fetch Error:", ttErr);
    renderEmptyState("Error loading timetable data.");
    return;
  }

  const activeTimetable =
    timetables?.find((t) => t.status?.toLowerCase() === "active") ||
    timetables?.[0];

  if (!activeTimetable) {
    renderEmptyState("No timetable found.");
    return;
  }

  const { data: rawLessons, error: lessonsErr } = await supabaseClient
    .from("timetable_lessons")
    .select("id, day_of_week, is_break, subject_id, teacher_id, period_id")
    .eq("timetable_id", activeTimetable.id);

  if (lessonsErr || !rawLessons || rawLessons.length === 0) {
    console.error("Lessons Fetch Error:", lessonsErr);
    renderEmptyState("No timetable found.");
    return;
  }

  const [subjectsRes, periodsRes] = await Promise.all([
    subjectIds.length
      ? supabaseClient
          .from("subjects")
          .select("id, name")
          .in("id", subjectIds)
      : Promise.resolve({ data: [], error: null }),
    periodIds.length
      ? supabaseClient
          .from("periods")
          .select("id, name, start_time, end_time")
          .in("id", periodIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const subjectsMap = new Map((subjectsRes.data || []).map((s) => [s.id, s]));
  const periodsMap = new Map((periodsRes.data || []).map((p) => [p.id, p]));

  const formattedLessons = rawLessons.map((lesson) => {
    const subjectObj = subjectsMap.get(lesson.subject_id);
    const periodObj = periodsMap.get(lesson.period_id);
    const teacherProfile = teacherProfilesMap.get(lesson.teacher_id);

    const isBreak = Boolean(
      lesson.is_break === true ||
      lesson.is_break === "true" ||
      (!lesson.subject_id && !subjectObj),
    );

    const breakDisplayName = periodObj?.name || "BREAK";

    return {
      ...lesson,
      is_break: isBreak,
      subject: subjectObj
        ? { name: subjectObj.name }
        : { name: breakDisplayName },
      teacher: { full_name: teacherProfile?.full_name || "-" },
      period: periodObj || { start_time: null, end_time: null },
    };
  });

  const breakSlots = formattedLessons
    .filter((l) => l.is_break)
    .map((l) => {
      const start = l.period?.start_time?.slice(0, 5);
      const end = l.period?.end_time?.slice(0, 5);
      const name = l.period?.name || l.subject?.name || "Break";
      if (start && end) return `${name} (${start}–${end})`;
      return name;
    });
  const uniqueBreaks = [...new Set(breakSlots)];
  const breaksEl = document.getElementById("classBreaksDisplay");
  if (breaksEl) {
    breaksEl.textContent = uniqueBreaks.length
      ? uniqueBreaks.join(" · ")
      : "None";
  }

  allCurrentLessons = formattedLessons;
}

async function loadTeacherPersonalSchedule(teacherId, schoolId, { silent = false } = {}) {
  document.getElementById("classMetaBanner")?.classList.add("hidden");
  document.getElementById("timetableSubtitle").textContent =
    "Your personal weekly teaching schedule";

  let query = supabaseClient
    .from("timetable_lessons")
    .select(
      `
      id,
      day_of_week,
      is_break,
      subject:subjects (name),
      period:periods (name, start_time, end_time),
      timetable:timetables (class:classes(name))
    `,
    )
    .eq("teacher_id", teacherId);

  if (schoolId) {
    query = query.eq("school_id", schoolId);
  }

  const { data: lessons, error } = await query;

  if (error) {
    console.error("Timetable Fetch Error:", error);
    if (!silent && !allCurrentLessons.length) renderEmptyState("Error loading timetable data.");
    return;
  }

  if (!lessons || lessons.length === 0) {
    allCurrentLessons = [];
    window.PageDataCache?.set(myTimetableCacheKey, []);
    renderEmptyState("You have no assigned teaching periods.");
    return;
  }

  const formattedLessons = lessons.map((lesson) => {
    const isBreak = Boolean(
      lesson.is_break || (!lesson.subject && !lesson.subject?.name),
    );

    return {
      ...lesson,
      is_break: isBreak,
      subject: lesson.subject
        ? { name: lesson.subject.name }
        : { name: lesson.period?.name || "BREAK" },
      class: { name: lesson.timetable?.class?.name || "" },
      period: lesson.period || { start_time: null, end_time: null },
    };
  });

  allCurrentLessons = formattedLessons;
  window.PageDataCache?.set(myTimetableCacheKey, formattedLessons);
  applyTimetableFilters();
}

function renderScheduleCards(lessons, roleContext) {
  const container = document.getElementById("timetableCardsGrid");
  if (!container) return;

  const selectedDay = document.getElementById("filterTimetableDays")?.value;
  const daysOfWeek = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];

  const activeDays = selectedDay
    ? daysOfWeek.filter(
        (day) => day.toLowerCase() === selectedDay.toLowerCase(),
      )
    : daysOfWeek;

  const groupedLessons = activeDays.reduce((acc, day) => {
    acc[day] = lessons.filter(
      (l) => l.day_of_week === day || l.day_of_week === "All",
    );

    acc[day].sort((a, b) => {
      const timeA = a.period?.start_time || "00:00";
      const timeB = b.period?.start_time || "00:00";
      return timeA.localeCompare(timeB);
    });

    return acc;
  }, {});

  container.innerHTML = activeDays
    .map((day) => {
      const dayLessons = groupedLessons[day] || [];

      return `
        <div class="day-card">
          <div class="day-card-header">
            <span>${day}</span>
            <span class="lesson-count">${dayLessons.length} Periods</span>
          </div>
          <div class="day-card-body">
            ${
              dayLessons.length === 0
                ? `<div class="empty-state" style="display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 5rem 2rem; min-height: 250px; text-align: center; color: #64748b;">
  <i class="fa-solid fa-calendar-days" style="font-size: 5rem; margin-bottom: 1rem; color: #cbd5e1; display: block;"></i>
  <span style="font-size: 1.1rem; font-weight: 600; color: #334155;">No classes scheduled</span>
</div>`
                : dayLessons
                    .map((item) => renderLessonCardItem(item, roleContext))
                    .join("")
            }
          </div>
        </div>
      `;
    })
    .join("");
}

function renderLessonCardItem(item, roleContext) {
  const timeStr =
    item.period?.start_time && item.period?.end_time
      ? `${item.period.start_time.slice(0, 5)} - ${item.period.end_time.slice(0, 5)}`
      : "--:--";

  const isBreak = Boolean(
    item.is_break === true ||
    item.is_break === "true" ||
    (!item.subject_id && !item.subject?.name),
  );

  const subjectName = isBreak
    ? item.period?.name || item.subject?.name || "Break"
    : item.subject?.name || "";

  let secondaryLabel = "";
  if (!isBreak) {
    if (roleContext === "student") {
      const teacherName = item.teacher?.full_name || "—";
      secondaryLabel = `<div class="lesson-teacher"><i class="fa-solid fa-user-tie"></i> ${escapeHTML(teacherName)}</div>`;
    } else if (roleContext === "teacher") {
      const className =
        item.timetable?.class?.name || item.class?.name || "Class —";
      secondaryLabel = `<div class="lesson-teacher"><i class="fa-solid fa-graduation-cap"></i> ${escapeHTML(className)}</div>`;
    }
  }

  return `
    <div class="lesson-card-item">
      <div class="lesson-time"><i class="fa-regular fa-clock"></i> ${timeStr}</div>
      <div class="lesson-subject">${escapeHTML(subjectName)}</div>
      ${secondaryLabel}
    </div>
  `;
}

function renderEmptyState(message) {
  const container = document.getElementById("timetableCardsGrid");
  if (!container) return;

  container.innerHTML = `
    <div class="empty-state">
      <i class="fa-solid fa-calendar-xmark" style="font-size: 5.5rem; margin-bottom: 12px; color: #94a3b8;"></i>
      <p>${escapeHTML(message)}</p>
    </div>
  `;
}

let allCurrentLessons = [];

function setupTimetableFilters() {
  const daySelect = document.getElementById("filterTimetableDays");

  if (daySelect && daySelect.options.length <= 1) {
    daySelect.innerHTML = '<option value="">All Days</option>';
    const days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];
    days.forEach((day) => {
      const opt = document.createElement("option");
      opt.value = day;
      opt.textContent = day;
      daySelect.appendChild(opt);
    });
  }
  if (daySelect) {
    daySelect.onchange = applyTimetableFilters;
  }
}

function applyTimetableFilters() {
  const selectedDay = document.getElementById("filterTimetableDays")?.value;

  let filtered = allCurrentLessons.filter(
    (lesson) => currentUserRole !== "student" || !lesson.is_break,
  );

  if (selectedDay) {
    filtered = filtered.filter(
      (lesson) =>
        lesson.day_of_week?.toLowerCase() === selectedDay.toLowerCase() ||
        lesson.day_of_week?.toLowerCase() === "all",
    );
  }

  renderScheduleCards(filtered, currentUserRole);
}
