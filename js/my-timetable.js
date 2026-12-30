const MT_WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];

let currentUserRole = "teacher";
let allCurrentLessons = [];
let myTimetableCacheKey = null;
let myTimetableRefreshTimer = null;
let myTimetableUserId = null;
let myTimetableSchoolId = null;
let activeTimetableView = "columns";

function formatClock12h(rawTime) {
  const clean = String(rawTime || "").trim();
  const match = clean.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return "";
  let hours = Number(match[1]);
  const minutes = match[2];
  if (!Number.isInteger(hours) || hours < 0 || hours > 23) return clean.slice(0, 5);
  const period = hours >= 12 ? "PM" : "AM";
  hours = hours % 12 || 12;
  return `${hours}:${minutes} ${period}`;
}

function formatTimetableTimeRange(startTime, endTime) {
  const start = formatClock12h(startTime);
  const end = formatClock12h(endTime);
  if (start && end) return `${start} – ${end}`;
  if (start) return start;
  return "--:--";
}

function getWeekdayNameForDate(date = new Date()) {
  const idx = date instanceof Date && typeof date.getDay === "function" ? date.getDay() : -1;
  return idx >= 1 && idx <= 5 ? MT_WEEKDAYS[idx - 1] : "";
}

function compareMtClassNames(a = "", b = "") {
  return String(a || "").localeCompare(String(b || ""), undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

function summarizeMyTimetable(lessons = [], todayName = getWeekdayNameForDate()) {
  const teaching = (Array.isArray(lessons) ? lessons : []).filter((item) => !item?.is_break);
  const normalizedToday = String(todayName || "").trim().toLowerCase();

  const distinctClasses = new Set();
  const distinctSubjects = new Set();
  let todayPeriods = 0;

  for (const lesson of teaching) {
    const className = String(lesson?.timetable?.class?.name || lesson?.class?.name || "").trim();
    if (className) distinctClasses.add(className.toLowerCase());

    const subjectName = String(lesson?.subject?.name || "").trim();
    if (subjectName) distinctSubjects.add(subjectName.toLowerCase());

    const day = String(lesson?.day_of_week || "").trim().toLowerCase();
    if (normalizedToday && (day === normalizedToday || day === "all")) {
      todayPeriods += 1;
    }
  }

  return {
    totalPeriods: teaching.length,
    todayPeriods,
    todayLabel: todayName || "Weekend",
    distinctClasses: distinctClasses.size,
    distinctSubjects: distinctSubjects.size,
  };
}

function filterMyTimetableLessons(lessons = [], filters = {}) {
  const list = Array.isArray(lessons) ? lessons : [];
  const selectedDay = String(filters.day || "").trim().toLowerCase();
  const selectedClass = String(filters.className || "").trim().toLowerCase();
  const query = String(filters.query || "").trim().toLowerCase();
  const role = String(filters.role || currentUserRole || "teacher").toLowerCase();

  return list.filter((lesson) => {
    if (role === "student" && lesson?.is_break) return false;

    if (selectedDay) {
      const lessonDay = String(lesson?.day_of_week || "").trim().toLowerCase();
      if (lessonDay !== selectedDay && lessonDay !== "all") return false;
    }

    const lessonClass = String(lesson?.timetable?.class?.name || lesson?.class?.name || "").trim();
    if (selectedClass && lessonClass.toLowerCase() !== selectedClass) {
      return false;
    }

    if (!query) return true;
    const searchable = [
      lesson?.subject?.name,
      lessonClass,
      lesson?.period?.name,
      lesson?.day_of_week,
      lesson?.teacher?.full_name,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return searchable.includes(query);
  });
}

function groupLessonsByWeekday(lessons = [], selectedDay = "") {
  const targetDay = String(selectedDay || "").trim().toLowerCase();
  const activeDays = targetDay
    ? MT_WEEKDAYS.filter((day) => day.toLowerCase() === targetDay)
    : MT_WEEKDAYS;

  const grouped = new Map();
  for (const day of activeDays) {
    const items = (Array.isArray(lessons) ? lessons : [])
      .filter((lesson) => {
        const d = String(lesson?.day_of_week || "").trim().toLowerCase();
        return d === day.toLowerCase() || d === "all";
      })
      .sort((a, b) =>
        String(a?.period?.start_time || "99:99").localeCompare(
          String(b?.period?.start_time || "99:99"),
        ),
      );
    grouped.set(day, items);
  }
  return { activeDays, grouped };
}

function buildWeeklyMatrixSlots(lessons = []) {
  const slotsMap = new Map();

  for (const lesson of Array.isArray(lessons) ? lessons : []) {
    const startRaw = String(lesson?.period?.start_time || "").slice(0, 5);
    const endRaw = String(lesson?.period?.end_time || "").slice(0, 5);
    const periodName = String(lesson?.period?.name || "Period").trim();
    const slotKey = `${startRaw || "99:99"}|${endRaw || "99:99"}|${periodName.toLowerCase()}`;

    if (!slotsMap.has(slotKey)) {
      slotsMap.set(slotKey, {
        key: slotKey,
        startRaw: startRaw || "99:99",
        periodName,
        timeRange: formatTimetableTimeRange(startRaw, endRaw),
        byDay: Object.fromEntries(MT_WEEKDAYS.map((day) => [day, []])),
      });
    }

    const slot = slotsMap.get(slotKey);
    const rawDay = String(lesson?.day_of_week || "").trim().toLowerCase();
    for (const day of MT_WEEKDAYS) {
      if (rawDay === day.toLowerCase() || rawDay === "all") {
        slot.byDay[day].push(lesson);
      }
    }
  }

  return [...slotsMap.values()].sort((a, b) => {
    const t = a.startRaw.localeCompare(b.startRaw);
    if (t !== 0) return t;
    return a.periodName.localeCompare(b.periodName, undefined, { numeric: true });
  });
}

function escapeMtHtml(str) {
  if (typeof window !== "undefined" && typeof window.escapeHTML === "function") {
    return window.escapeHTML(str);
  }
  return String(str ?? "").replace(/[&<>"']/g, (ch) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch],
  );
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", async () => {
    await initMyTimetable();
  });
}

async function initMyTimetable() {
  try {
    const client = window.supabaseClient || (typeof supabaseClient !== "undefined" ? supabaseClient : null);
    let user = null;
    let profile = null;

    if (typeof window.getAuthContext === "function") {
      const authCtx = await window.getAuthContext(false);
      user = authCtx?.user || null;
      profile = authCtx?.profile || null;
    }

    if (!user && client?.auth) {
      const {
        data: { user: fetchedUser },
        error: authError,
      } = await client.auth.getUser();
      if (authError || !fetchedUser) {
        renderEmptyState("User session not found. Please log in.");
        return;
      }
      user = fetchedUser;
    }

    if (!profile && client && user) {
      const { data: fetchedProfile, error: profileError } = await client
        .from("profiles")
        .select("role, school_id, full_name")
        .eq("id", user.id)
        .single();

      if (profileError || !fetchedProfile) {
        console.error("Profile Fetch Error:", profileError);
        throw new Error("Could not retrieve user profile.");
      }
      profile = fetchedProfile;
    }

    const role = String(profile?.role || "").toLowerCase();
    currentUserRole = role || "teacher";
    const schoolId = profile?.school_id;

    if (role !== "teacher") {
      renderEmptyState("Timetable access is only available for teachers.");
      return;
    }

    const teacherChip = document.getElementById("mtTeacherChip");
    if (teacherChip && profile?.full_name) {
      teacherChip.textContent = profile.full_name;
    }

    const todayName = getWeekdayNameForDate();
    const todayChip = document.getElementById("mtTodayChip");
    if (todayChip && todayName) {
      todayChip.textContent = `Today: ${todayName}`;
      todayChip.hidden = false;
    }

    setupTimetableFilters();
    myTimetableUserId = user.id;
    myTimetableSchoolId = schoolId;
    myTimetableCacheKey = `my-timetable:${user.id}:${schoolId || "none"}`;

    const cachedLessons = window.PageDataCache?.get(myTimetableCacheKey);
    if (Array.isArray(cachedLessons)) {
      allCurrentLessons = cachedLessons;
      populateTimetableClassFilter(cachedLessons);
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
  } catch (err) {
    console.error("Timetable Load Error:", err);
    if (!allCurrentLessons.length) {
      renderEmptyState("Failed to load timetable schedule.");
    }
  }
}

function subscribeToMyTimetableChanges(userId, schoolId) {
  const client = window.supabaseClient || (typeof supabaseClient !== "undefined" ? supabaseClient : null);
  if (!client || typeof client.channel !== "function") return;

  const channel = client
    .channel(`my-timetable:${userId}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "timetable_lessons",
        filter: `teacher_id=eq.${userId}`,
      },
      () => {
        clearTimeout(myTimetableRefreshTimer);
        myTimetableRefreshTimer = setTimeout(() => {
          void loadTeacherPersonalSchedule(userId, schoolId, { silent: true });
        }, 120);
      },
    )
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "timetables",
        ...(schoolId ? { filter: `school_id=eq.${schoolId}` } : {}),
      },
      () => {
        clearTimeout(myTimetableRefreshTimer);
        myTimetableRefreshTimer = setTimeout(() => {
          void loadTeacherPersonalSchedule(userId, schoolId, { silent: true });
        }, 120);
      },
    )
    .on(
      "postgres_changes",
      {
        event: "UPDATE",
        schema: "public",
        table: "profiles",
        filter: `id=eq.${userId}`,
      },
      async () => {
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
      },
    )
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

async function loadTeacherPersonalSchedule(teacherId, schoolId, { silent = false } = {}) {
  const client = window.supabaseClient || (typeof supabaseClient !== "undefined" ? supabaseClient : null);
  if (!client) return;

  document.getElementById("classMetaBanner")?.classList.add("hidden");
  const subtitleEl = document.getElementById("timetableSubtitle");
  if (subtitleEl) {
    subtitleEl.textContent = "Your personal Monday–Friday teaching timetable across active school classes.";
  }

  let query = client
    .from("timetable_lessons")
    .select(
      `
      id,
      day_of_week,
      is_break,
      subject:subjects (name),
      period:periods (name, start_time, end_time),
      timetable:timetables (status, class:classes(name))
    `,
    )
    .eq("teacher_id", teacherId);

  if (schoolId) {
    query = query.eq("school_id", schoolId);
  }

  const { data: lessons, error } = await query;

  if (error) {
    console.error("Timetable Fetch Error:", error);
    if (!silent && !allCurrentLessons.length) {
      renderEmptyState("Error loading timetable data.");
    }
    return;
  }

  const activeOnly = (lessons || []).filter((lesson) => {
    const ttStatus = String(lesson?.timetable?.status || "active").trim().toLowerCase();
    return ttStatus === "active";
  });

  if (activeOnly.length === 0) {
    allCurrentLessons = [];
    window.PageDataCache?.set(myTimetableCacheKey, []);
    updateTimetableKpis([]);
    populateTimetableClassFilter([]);
    renderEmptyState("You have no assigned teaching periods.");
    return;
  }

  const formattedLessons = activeOnly.map((lesson) => {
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
      period: lesson.period || { name: "", start_time: null, end_time: null },
    };
  });

  allCurrentLessons = formattedLessons;
  window.PageDataCache?.set(myTimetableCacheKey, formattedLessons);
  populateTimetableClassFilter(formattedLessons);
  applyTimetableFilters();
}

function updateTimetableKpis(lessons = []) {
  const stats = summarizeMyTimetable(lessons);
  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };

  setText("mtKpiPeriods", String(stats.totalPeriods));
  setText(
    "mtKpiPeriodsSub",
    stats.totalPeriods === 1 ? "1 period assigned this week" : `${stats.totalPeriods} teaching slots this week`,
  );

  setText("mtKpiToday", stats.todayLabel === "Weekend" ? "Off" : String(stats.todayPeriods));
  setText(
    "mtKpiTodaySub",
    stats.todayLabel === "Weekend"
      ? "Weekend — Monday–Friday schedule"
      : `${stats.todayLabel} teaching period${stats.todayPeriods === 1 ? "" : "s"}`,
  );

  setText("mtKpiClasses", String(stats.distinctClasses));
  setText("mtKpiSubjects", String(stats.distinctSubjects));
}

function renderScheduleCards(lessons, roleContext) {
  const container = document.getElementById("timetableCardsGrid");
  if (!container) return;

  const selectedDay = document.getElementById("filterTimetableDays")?.value || "";
  const { activeDays, grouped } = groupLessonsByWeekday(lessons, selectedDay);
  const todayName = getWeekdayNameForDate();

  container.innerHTML = activeDays
    .map((day) => {
      const dayLessons = grouped.get(day) || [];
      const isToday = Boolean(todayName && day === todayName);

      return `
        <section class="day-card${isToday ? " is-today" : ""}" aria-label="${escapeMtHtml(day)} schedule">
          <div class="day-card-header">
            <div class="day-title-wrap">
              <span>${escapeMtHtml(day)}</span>
              ${isToday ? '<span class="day-today-tag">Today</span>' : ""}
            </div>
            <span class="lesson-count">${dayLessons.length} ${dayLessons.length === 1 ? "Period" : "Periods"}</span>
          </div>
          <div class="day-card-body">
            ${
              dayLessons.length === 0
                ? `<div class="day-empty-box">
                    <i class="fa-solid fa-calendar-days" aria-hidden="true"></i>
                    <span>No classes scheduled</span>
                  </div>`
                : dayLessons.map((item) => renderLessonCardItem(item, roleContext)).join("")
            }
          </div>
        </section>
      `;
    })
    .join("");
}

function renderLessonCardItem(item, roleContext) {
  const timeStr = formatTimetableTimeRange(item?.period?.start_time, item?.period?.end_time);
  const isBreak = Boolean(
    item?.is_break === true ||
    item?.is_break === "true" ||
    (!item?.subject_id && !item?.subject?.name),
  );
  const subjectName = isBreak
    ? item?.period?.name || item?.subject?.name || "Break"
    : item?.subject?.name || "";
  const periodName = !isBreak && item?.period?.name ? item.period.name : "";

  let secondaryLabel = "";
  if (!isBreak) {
    if (roleContext === "student") {
      const teacherName = item?.teacher?.full_name || "—";
      secondaryLabel = `<div class="lesson-teacher"><i class="fa-solid fa-user-tie" aria-hidden="true"></i> ${escapeMtHtml(teacherName)}</div>`;
    } else {
      const className =
        item?.timetable?.class?.name || item?.class?.name || "Class —";
      secondaryLabel = `<div class="lesson-teacher"><i class="fa-solid fa-graduation-cap" aria-hidden="true"></i> ${escapeMtHtml(className)}</div>`;
    }
  }

  return `
    <article class="lesson-card-item${isBreak ? " is-break" : ""}">
      <div class="lesson-top-meta">
        <span class="lesson-time"><i class="fa-regular fa-clock" aria-hidden="true"></i> ${escapeMtHtml(timeStr)}</span>
        ${periodName ? `<span class="lesson-period-pill">${escapeMtHtml(periodName)}</span>` : ""}
      </div>
      <div class="lesson-subject">${escapeMtHtml(subjectName)}</div>
      ${secondaryLabel}
    </article>
  `;
}

function renderWeeklyMatrix(lessons = []) {
  const tbody = document.getElementById("timetableMatrixBody");
  if (!tbody) return;

  const slots = buildWeeklyMatrixSlots(lessons);
  if (!slots.length) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" style="text-align: center; padding: 36px; color: #64748b;">
          No lessons match your current filters.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = slots
    .map(
      (slot) => `
    <tr>
      <td>
        <div class="mt-slot-label">${escapeMtHtml(slot.periodName)}</div>
        <div class="mt-slot-time">${escapeMtHtml(slot.timeRange)}</div>
      </td>
      ${MT_WEEKDAYS.map((day) => {
        const items = slot.byDay[day] || [];
        if (!items.length) {
          return '<td><span class="mt-matrix-empty">—</span></td>';
        }
        return `<td>${items
          .map((item) => {
            const cls = item?.timetable?.class?.name || item?.class?.name || "—";
            return `
            <div class="mt-matrix-lesson">
              <strong>${escapeMtHtml(item?.subject?.name || "Subject")}</strong>
              <span>${escapeMtHtml(cls)}</span>
            </div>`;
          })
          .join("")}</td>`;
      }).join("")}
    </tr>
  `,
    )
    .join("");
}

function renderEmptyState(message) {
  const container = document.getElementById("timetableCardsGrid");
  const matrixSection = document.getElementById("timetableMatrixSection");
  if (matrixSection) matrixSection.hidden = true;
  if (!container) return;

  container.hidden = false;
  container.innerHTML = `
    <div class="empty-state">
      <i class="fa-solid fa-calendar-xmark" aria-hidden="true"></i>
      <p>${escapeMtHtml(message)}</p>
    </div>
  `;
}

function populateTimetableClassFilter(lessons = []) {
  const select = document.getElementById("filterTimetableClass");
  if (!select) return;

  const previous = select.value;
  const classes = new Set();
  for (const lesson of lessons) {
    if (lesson?.is_break) continue;
    const name = String(lesson?.timetable?.class?.name || lesson?.class?.name || "").trim();
    if (name) classes.add(name);
  }

  const sorted = [...classes].sort(compareMtClassNames);
  select.replaceChildren(new Option("All Classes", ""));
  sorted.forEach((cls) => select.add(new Option(cls, cls)));
  if (previous && sorted.includes(previous)) {
    select.value = previous;
  }
}

function syncDayPillsWithSelect(selectedDay) {
  const todayName = getWeekdayNameForDate();
  document.querySelectorAll("#mtDayPills [data-mt-day]").forEach((btn) => {
    const val = btn.dataset.mtDay || "";
    const isActive = val === (selectedDay || "");
    btn.classList.toggle("is-active", isActive);
    btn.classList.toggle("is-today", Boolean(todayName && val === todayName));
    btn.setAttribute("aria-selected", String(isActive));
  });
}

function applyTimetableViewMode() {
  const cardsGrid = document.getElementById("timetableCardsGrid");
  const matrixSection = document.getElementById("timetableMatrixSection");
  const isMatrix = activeTimetableView === "matrix";

  if (cardsGrid) cardsGrid.hidden = isMatrix;
  if (matrixSection) matrixSection.hidden = !isMatrix;

  document.querySelectorAll("#mtViewToggle [data-mt-view]").forEach((btn) => {
    const active = btn.dataset.mtView === activeTimetableView;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", String(active));
  });
}

function setupTimetableFilters() {
  const daySelect = document.getElementById("filterTimetableDays");
  if (daySelect && daySelect.options.length <= 1) {
    daySelect.replaceChildren(new Option("All Days", ""));
    MT_WEEKDAYS.forEach((day) => daySelect.add(new Option(day, day)));
  }

  syncDayPillsWithSelect(daySelect?.value || "");

  if (document.body.dataset.mtFiltersBound === "true") return;
  document.body.dataset.mtFiltersBound = "true";

  daySelect?.addEventListener("change", () => {
    syncDayPillsWithSelect(daySelect.value);
    applyTimetableFilters();
  });

  document.getElementById("filterTimetableClass")?.addEventListener("change", applyTimetableFilters);
  document.getElementById("mtSearchInput")?.addEventListener("input", applyTimetableFilters);

  document.getElementById("mtDayPills")?.addEventListener("click", (event) => {
    const pill = event.target.closest("[data-mt-day]");
    if (!pill) return;
    const day = pill.dataset.mtDay || "";
    if (daySelect) daySelect.value = day;
    syncDayPillsWithSelect(day);
    applyTimetableFilters();
  });

  document.getElementById("mtViewToggle")?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-mt-view]");
    if (!btn) return;
    activeTimetableView = btn.dataset.mtView === "matrix" ? "matrix" : "columns";
    applyTimetableViewMode();
    applyTimetableFilters();
  });

  document.getElementById("clearTimetableFilters")?.addEventListener("click", () => {
    if (daySelect) daySelect.value = "";
    const clsSelect = document.getElementById("filterTimetableClass");
    const searchInput = document.getElementById("mtSearchInput");
    if (clsSelect) clsSelect.value = "";
    if (searchInput) searchInput.value = "";
    syncDayPillsWithSelect("");
    applyTimetableFilters();
  });
}

function applyTimetableFilters() {
  const selectedDay = document.getElementById("filterTimetableDays")?.value || "";
  const selectedClass = document.getElementById("filterTimetableClass")?.value || "";
  const searchQuery = document.getElementById("mtSearchInput")?.value || "";

  updateTimetableKpis(allCurrentLessons);

  const filtered = filterMyTimetableLessons(allCurrentLessons, {
    day: selectedDay,
    className: selectedClass,
    query: searchQuery,
    role: currentUserRole,
  });

  applyTimetableViewMode();
  if (activeTimetableView === "matrix") {
    renderWeeklyMatrix(filtered);
  } else {
    renderScheduleCards(filtered, currentUserRole);
  }
}
