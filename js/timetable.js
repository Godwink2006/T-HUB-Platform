function hideModal(modal) {
  if (!modal) return;
  modal.style.display = "none";
  modal.style.visibility = "hidden";
  modal.style.opacity = "0";
  modal.classList.remove("active");
}

function setTimetableModalFeedback(elementId, message = "", type = "error") {
  const panel = document.getElementById(elementId);
  if (!panel) return;
  panel.textContent = message;
  panel.classList.toggle("is-info", type === "info");
  panel.hidden = !message;
}

let getTimetableLookupsForView = () => ({
  periods: [],
  subjects: [],
  teachers: [],
});
let ensureTimetableLookupsReady = () => Promise.resolve();

function getTeacherStaffId(profile) {
  const teacherDetails = Array.isArray(profile?.teachers)
    ? profile.teachers[0]
    : profile?.teachers;
  return teacherDetails?.staff_id || "No ID found";
}

function escapeHTML(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

const TIMETABLE_LEVEL_LABELS = {
  nursery: "Nursery",
  junior_primary: "Junior Primary",
  senior_primary: "Senior Primary",
  primary: "Primary",
  junior_secondary: "Junior Secondary",
  senior_secondary: "Senior Secondary",
  secondary: "Secondary",
  primary_and_secondary: "Primary & Secondary",
  secondary_and_high_school: "Secondary & High School",
  primary_secondary_and_high_school: "Primary, Secondary & High School",
  all: "All School Levels",
  all_levels: "All School Levels",
  all_school_levels: "All School Levels",
  all_classes: "All Classes",
  other: "Other",
};

const TIMETABLE_PERIOD_LEVEL_TARGETS = {
  nursery: new Set(["nursery"]),
  junior_primary: new Set(["junior_primary"]),
  senior_primary: new Set(["senior_primary"]),
  primary: new Set(["primary", "junior_primary", "senior_primary"]),
  junior_secondary: new Set(["junior_secondary"]),
  senior_secondary: new Set(["senior_secondary"]),
  secondary: new Set(["secondary", "junior_secondary", "senior_secondary"]),
  primary_and_secondary: new Set([
    "primary",
    "junior_primary",
    "senior_primary",
    "secondary",
    "junior_secondary",
    "senior_secondary",
  ]),
  secondary_and_high_school: new Set([
    "secondary",
    "junior_secondary",
    "senior_secondary",
  ]),
  primary_secondary_and_high_school: new Set([
    "primary",
    "junior_primary",
    "senior_primary",
    "secondary",
    "junior_secondary",
    "senior_secondary",
  ]),
  other: new Set(["other"]),
};

const TIMETABLE_ALL_LEVEL_KEYS = new Set([
  "all",
  "all_levels",
  "all_school_levels",
  "all_classes",
]);

const TIMETABLE_SIBLING_LEVEL_FALLBACKS = {
  senior_primary: ["primary", "junior_primary"],
  junior_primary: ["primary", "senior_primary"],
  senior_secondary: ["secondary", "junior_secondary"],
  junior_secondary: ["secondary", "senior_secondary"],
};

function normalizeTimetableLevelKey(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function inferClassSchoolLevelKey(className) {
  const trimmed = String(className || "").trim();
  if (!trimmed) return "";

  if (/^(abc|k1|k2)\b/i.test(trimmed)) return "nursery";
  if (/^grade\s*(10|11|12)\b/i.test(trimmed)) return "senior_secondary";
  if (/^grade\s*[789]\b/i.test(trimmed)) return "junior_secondary";
  if (/^grade\s*[456]\b/i.test(trimmed)) return "senior_primary";
  if (/^grade\s*[123]\b/i.test(trimmed)) return "junior_primary";
  return "";
}

function formatTimetableLevelLabel(schoolLevel) {
  const trimmed = String(schoolLevel || "").trim();
  if (!trimmed) return "";
  const key = normalizeTimetableLevelKey(trimmed);
  return TIMETABLE_LEVEL_LABELS[key] || trimmed;
}

function getClassLevelKey(classObj) {
  if (!classObj) return "";
  const explicit = normalizeTimetableLevelKey(classObj.school_level);
  if (explicit && explicit !== "other") return explicit;
  return inferClassSchoolLevelKey(classObj.name) || explicit;
}

function doesPeriodMatchClass(period, classObj) {
  if (!classObj) return false;
  const rawPeriodLevel = String(period?.school_level || "").trim();
  if (!rawPeriodLevel) return true;

  const periodKey = normalizeTimetableLevelKey(rawPeriodLevel);
  if (!periodKey || TIMETABLE_ALL_LEVEL_KEYS.has(periodKey)) return true;

  const className = String(classObj.name || "").trim();
  if (className && rawPeriodLevel.toLowerCase() === className.toLowerCase()) {
    return true;
  }

  const classLevelKey = getClassLevelKey(classObj);
  if (!classLevelKey || classLevelKey === "other") {
    return (
      periodKey === "other" ||
      Boolean(TIMETABLE_PERIOD_LEVEL_TARGETS[periodKey])
    );
  }

  if (periodKey === classLevelKey) return true;

  const targets = TIMETABLE_PERIOD_LEVEL_TARGETS[periodKey];
  if (targets) {
    return targets.has(classLevelKey);
  }

  return false;
}

function periodTimeSortKey(timeStr) {
  const parts = String(timeStr || "")
    .trim()
    .split(":");
  if (parts.length < 2) return Number.MAX_SAFE_INTEGER;
  const hours = Number(parts[0]);
  const mins = Number(parts[1]);
  if (!Number.isFinite(hours) || !Number.isFinite(mins)) {
    return Number.MAX_SAFE_INTEGER;
  }
  return hours * 60 + mins;
}

function sortPeriodsChronologically(periods) {
  return [...(periods || [])].sort((a, b) => {
    const timeDiff =
      periodTimeSortKey(a?.start_time) - periodTimeSortKey(b?.start_time);
    if (timeDiff !== 0) return timeDiff;
    return String(a?.name || "").localeCompare(
      String(b?.name || ""),
      undefined,
      {
        numeric: true,
        sensitivity: "base",
      },
    );
  });
}

function filterPeriodsForClass(periods, classObj, options = {}) {
  const sorted = sortPeriodsChronologically(periods);
  if (options.showAll) return sorted;
  if (!classObj) return [];
  const strict = sorted.filter((period) =>
    doesPeriodMatchClass(period, classObj),
  );
  if (strict.length > 0) return strict;

  const fallbacks =
    TIMETABLE_SIBLING_LEVEL_FALLBACKS[getClassLevelKey(classObj)] || [];
  for (const fallbackLevel of fallbacks) {
    const matched = sorted.filter((period) =>
      doesPeriodMatchClass(period, {
        ...classObj,
        name: "",
        school_level: fallbackLevel,
      }),
    );
    if (matched.length > 0) return matched;
  }
  return [];
}

function formatPeriodTimeRange(period) {
  const startShort = String(period?.start_time || "").slice(0, 5);
  const endShort = String(period?.end_time || "").slice(0, 5);
  if (startShort && endShort) return `${startShort} - ${endShort}`;
  return "";
}

function formatPeriodOptionLabel(period, includeLevel = true) {
  const name = String(period?.name || "Period").trim();
  const timeRange = formatPeriodTimeRange(period);
  const levelLabel = formatTimetableLevelLabel(period?.school_level);
  return `${name}${timeRange ? ` (${timeRange})` : ""}${includeLevel && levelLabel ? ` — ${levelLabel}` : ""}`;
}

const TIMETABLE_WEEKDAYS = Object.freeze([
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
]);

function normalizeTimetableImportKey(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase();
}

function parseTimetableCsv(text) {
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

function normalizeTimetableImportDay(rawValue, isBreak = false) {
  if (isBreak) return { valid: true, value: "All" };
  const cleaned = String(rawValue ?? "")
    .trim()
    .toLowerCase();
  if (!cleaned) return { valid: false, value: "" };

  const aliases = {
    mon: "Monday",
    monday: "Monday",
    tue: "Tuesday",
    tues: "Tuesday",
    tuesday: "Tuesday",
    wed: "Wednesday",
    wednesday: "Wednesday",
    thu: "Thursday",
    thur: "Thursday",
    thurs: "Thursday",
    thursday: "Thursday",
    fri: "Friday",
    friday: "Friday",
    all: "All",
    everyday: "All",
    daily: "All",
  };

  if (aliases[cleaned]) {
    return { valid: true, value: aliases[cleaned] };
  }
  return { valid: false, value: String(rawValue ?? "").trim() };
}

function normalizeTimetableBreakCell(rawValue) {
  const cleaned = String(rawValue ?? "")
    .trim()
    .toLowerCase();
  if (
    !cleaned ||
    cleaned === "no" ||
    cleaned === "false" ||
    cleaned === "0" ||
    cleaned === "n"
  ) {
    return { valid: true, value: false };
  }
  if (
    cleaned === "yes" ||
    cleaned === "true" ||
    cleaned === "1" ||
    cleaned === "y" ||
    cleaned === "break"
  ) {
    return { valid: true, value: true };
  }
  return { valid: false, value: false };
}

function normalizeTimetableImportStatus(rawValue) {
  const cleaned = String(rawValue ?? "")
    .trim()
    .toLowerCase();
  if (!cleaned || cleaned === "active") return { valid: true, value: "Active" };
  if (cleaned === "inactive") return { valid: true, value: "Inactive" };
  return { valid: false, value: String(rawValue ?? "").trim() };
}

function extractTimetableTeacherStaffId(teacher) {
  const details = Array.isArray(teacher?.teachers)
    ? teacher.teachers[0]
    : teacher?.teachers;
  return String(details?.staff_id ?? teacher?.staff_id ?? "").trim();
}

function buildTimetableImportLookupMaps(lookups = {}) {
  const classesById = new Map();
  const classesByName = new Map();
  const yearsById = new Map();
  const yearsByLabel = new Map();
  const periodsById = new Map();
  const subjectsById = new Map();
  const subjectsByName = new Map();
  const teachersById = new Map();
  const teachersByStaffId = new Map();
  const teachersByName = new Map();

  const pushUnique = (map, rawKey, item) => {
    const key = normalizeTimetableImportKey(rawKey);
    if (!key) return;
    map.set(key, [...(map.get(key) || []), item]);
  };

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

  (lookups.periods || []).forEach((period) => {
    if (!period?.id) return;
    periodsById.set(String(period.id), period);
  });

  (lookups.subjects || []).forEach((subject) => {
    if (!subject?.id) return;
    subjectsById.set(String(subject.id), subject);
    pushUnique(subjectsByName, subject.name, subject);
  });

  (lookups.teachers || []).forEach((teacher) => {
    if (!teacher?.id) return;
    teachersById.set(String(teacher.id), teacher);
    pushUnique(
      teachersByStaffId,
      extractTimetableTeacherStaffId(teacher),
      teacher,
    );
    pushUnique(teachersByName, teacher.full_name || teacher.name, teacher);
  });

  return {
    classesById,
    classesByName,
    yearsById,
    yearsByLabel,
    periodsById,
    subjectsById,
    subjectsByName,
    teachersById,
    teachersByStaffId,
    teachersByName,
  };
}

function getAssignmentsForTimetableClass(
  teacherAssignments,
  classId,
  academicYearId = "",
) {
  return (teacherAssignments || []).filter((ta) => {
    if (String(ta?.class_id || "") !== String(classId || "")) return false;
    if (academicYearId && ta?.academic_year_id) {
      return String(ta.academic_year_id) === String(academicYearId);
    }
    return true;
  });
}

function findMatchingTeacherAssignment(
  teacherAssignments,
  classId,
  subjectId,
  teacherId,
  academicYearId = "",
) {
  return (
    (teacherAssignments || []).find((ta) => {
      if (String(ta?.class_id || "") !== String(classId || "")) return false;
      if (String(ta?.subject_id || "") !== String(subjectId || ""))
        return false;
      if (String(ta?.teacher_id || "") !== String(teacherId || ""))
        return false;
      if (academicYearId && ta?.academic_year_id) {
        return String(ta.academic_year_id) === String(academicYearId);
      }
      return true;
    }) || null
  );
}

function resolveTimetablePeriodForClass(periodRaw, classObj, periods = []) {
  const label = String(periodRaw || "").trim();
  if (!label) return { matchedId: "", label: "" };

  const rawKey = normalizeTimetableImportKey(label);
  const directById = (periods || []).find((p) => String(p.id) === label);
  if (directById) return { matchedId: String(directById.id), label };

  const pool = classObj
    ? filterPeriodsForClass(periods, classObj)
    : sortPeriodsChronologically(periods);
  const candidates = pool.length ? pool : sortPeriodsChronologically(periods);

  const matchByFormatted = candidates.filter((p) => {
    const withLevel = normalizeTimetableImportKey(
      formatPeriodOptionLabel(p, true),
    );
    const withoutLevel = normalizeTimetableImportKey(
      formatPeriodOptionLabel(p, false),
    );
    return rawKey === withLevel || rawKey === withoutLevel;
  });
  if (matchByFormatted.length === 1) {
    return { matchedId: String(matchByFormatted[0].id), label };
  }

  const normalizedShorthand = /^p(\d+)$/i.test(label)
    ? `period ${label.replace(/^p/i, "")}`
    : /^\d+$/.test(label)
      ? `period ${label}`
      : rawKey;

  const byExactName = candidates.filter((p) => {
    const pKey = normalizeTimetableImportKey(p.name);
    return pKey === rawKey || pKey === normalizedShorthand;
  });

  if (byExactName.length === 1) {
    return { matchedId: String(byExactName[0].id), label };
  }

  if (byExactName.length > 1 && classObj) {
    const classNameKey = normalizeTimetableImportKey(classObj.name);
    const classLevelKey = getClassLevelKey(classObj);

    const exactClass = byExactName.filter(
      (p) => normalizeTimetableImportKey(p.school_level) === classNameKey,
    );
    if (exactClass.length === 1) {
      return { matchedId: String(exactClass[0].id), label };
    }

    const exactLevel = byExactName.filter(
      (p) => normalizeTimetableImportKey(p.school_level) === classLevelKey,
    );
    if (exactLevel.length === 1) {
      return { matchedId: String(exactLevel[0].id), label };
    }
  }

  return { matchedId: "", label };
}

function resolveTimetableTeacherMatch(
  staffIdRaw,
  teacherRaw,
  maps,
  classId = "",
  subjectId = "",
  academicYearId = "",
  teacherAssignments = [],
) {
  const staffId = String(staffIdRaw || "").trim();
  const teacherText = String(teacherRaw || "").trim();

  if (staffId) {
    const byStaff =
      maps.teachersByStaffId.get(normalizeTimetableImportKey(staffId)) || [];
    if (byStaff.length === 1) {
      return {
        matchedId: String(byStaff[0].id),
        label: `${byStaff[0].full_name} (${staffId})`,
      };
    }
  }

  if (teacherText) {
    const staffMatch = teacherText.match(
      /(?:Staff ID:\s*|[(])([A-Za-z0-9_-]+)[)]?\s*$/i,
    );
    if (staffMatch) {
      const code = staffMatch[1].trim();
      const byCode =
        maps.teachersByStaffId.get(normalizeTimetableImportKey(code)) || [];
      if (byCode.length === 1) {
        return { matchedId: String(byCode[0].id), label: teacherText };
      }
    }

    const byName =
      maps.teachersByName.get(normalizeTimetableImportKey(teacherText)) || [];
    if (byName.length === 1) {
      return { matchedId: String(byName[0].id), label: teacherText };
    }

    const asStaff =
      maps.teachersByStaffId.get(normalizeTimetableImportKey(teacherText)) ||
      [];
    if (asStaff.length === 1) {
      return { matchedId: String(asStaff[0].id), label: teacherText };
    }
  }

  if (!staffId && !teacherText && classId && subjectId) {
    const classMatches = getAssignmentsForTimetableClass(
      teacherAssignments,
      classId,
      academicYearId,
    ).filter((ta) => String(ta.subject_id || "") === String(subjectId));
    if (classMatches.length === 1 && classMatches[0].teacher_id) {
      return { matchedId: String(classMatches[0].teacher_id), label: "" };
    }
  }

  return {
    matchedId: "",
    label: [teacherText, staffId].filter(Boolean).join(" / "),
  };
}

function buildTimetableImportGroupsFromCsv(headers, dataRows, lookups = {}) {
  const aliases = new Map([
    ["class", "class"],
    ["class_name", "class"],
    ["academic_year", "academic_year"],
    ["year", "academic_year"],
    ["year_label", "academic_year"],
    ["day", "day"],
    ["day_of_week", "day"],
    ["period", "period"],
    ["period_name", "period"],
    ["slot", "period"],
    ["is_break", "is_break"],
    ["break", "is_break"],
    ["interval", "is_break"],
    ["subject", "subject"],
    ["subject_name", "subject"],
    ["teacher", "teacher"],
    ["teacher_name", "teacher"],
    ["full_name", "teacher"],
    ["staff_id", "staff_id"],
    ["teacher_staff_id", "staff_id"],
    ["status", "status"],
    ["timetable_status", "status"],
  ]);

  const normalizedHeaders = (headers || []).map((h) => {
    const cleaned = String(h || "")
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, "_");
    return aliases.get(cleaned) || cleaned;
  });

  const columnIndex = new Map();
  normalizedHeaders.forEach((name, idx) => {
    if (!columnIndex.has(name)) columnIndex.set(name, idx);
  });

  const missing = ["class", "academic_year", "period"].filter(
    (col) => !columnIndex.has(col),
  );
  if (missing.length) {
    throw new Error(`Missing CSV columns: ${missing.join(", ")}.`);
  }

  const maps = buildTimetableImportLookupMaps(lookups);
  const teacherAssignments = lookups.teacherAssignments || [];
  const groupsMap = new Map();

  (dataRows || []).forEach((values) => {
    const read = (col) => {
      if (!columnIndex.has(col)) return "";
      return String(values[columnIndex.get(col)] ?? "").trim();
    };

    const classRaw = read("class");
    const yearRaw = read("academic_year");
    const statusRaw = read("status") || "Active";
    const statusCell = normalizeTimetableImportStatus(statusRaw);

    const classMatches = classRaw
      ? maps.classesByName.get(normalizeTimetableImportKey(classRaw)) || []
      : [];
    const classObj = classMatches.length === 1 ? classMatches[0] : null;
    const classId = classObj ? String(classObj.id) : "";

    const yearMatches = yearRaw
      ? maps.yearsByLabel.get(normalizeTimetableImportKey(yearRaw)) || []
      : [];
    const yearObj = yearMatches.length === 1 ? yearMatches[0] : null;
    const academicYearId = yearObj ? String(yearObj.id) : "";

    const groupKey = `${normalizeTimetableImportKey(classRaw)}:${normalizeTimetableImportKey(yearRaw)}`;
    let group = groupsMap.get(groupKey);
    if (!group) {
      group = {
        classId,
        classUnmatchedLabel: classId ? "" : classRaw,
        academicYearId,
        academicYearUnmatchedLabel: academicYearId ? "" : yearRaw,
        status: statusCell.valid ? statusCell.value : "__invalid__",
        statusInvalidLabel: statusCell.valid ? "" : statusCell.value,
        statusesSeen: new Set([statusCell.value]),
        statusConflict: "",
        lessons: [],
      };
      groupsMap.set(groupKey, group);
    } else {
      group.statusesSeen.add(statusCell.value);
      if (group.statusesSeen.size > 1) {
        group.statusConflict = [...group.statusesSeen]
          .filter(Boolean)
          .join(", ");
      }
    }

    const periodRaw = read("period");
    const dayRaw = read("day");
    const subjectRaw = read("subject");
    const teacherRaw = read("teacher");
    const staffIdRaw = read("staff_id");
    const rawBreakCol = read("is_break");

    const breakCell = normalizeTimetableBreakCell(rawBreakCol);
    const periodMatch = resolveTimetablePeriodForClass(
      periodRaw,
      classObj,
      lookups.periods || [],
    );
    const matchedPeriodObj = periodMatch.matchedId
      ? maps.periodsById.get(periodMatch.matchedId) || null
      : null;

    const inferredBreak =
      breakCell.value ||
      normalizeTimetableImportKey(dayRaw) === "all" ||
      (!subjectRaw &&
        !teacherRaw &&
        !staffIdRaw &&
        matchedPeriodObj &&
        /break|recess|lunch|interval/i.test(matchedPeriodObj.name || ""));

    const isBreak = Boolean(inferredBreak);
    const dayCell = normalizeTimetableImportDay(dayRaw, isBreak);

    let subjectId = "";
    let subjectUnmatchedLabel = "";
    let teacherId = "";
    let teacherUnmatchedLabel = "";

    if (!isBreak) {
      const subjectMatches = subjectRaw
        ? maps.subjectsByName.get(normalizeTimetableImportKey(subjectRaw)) || []
        : [];
      subjectId =
        subjectMatches.length === 1 ? String(subjectMatches[0].id) : "";
      subjectUnmatchedLabel = subjectId ? "" : subjectRaw;

      const teacherMatch = resolveTimetableTeacherMatch(
        staffIdRaw,
        teacherRaw,
        maps,
        classId,
        subjectId,
        academicYearId,
        teacherAssignments,
      );
      teacherId = teacherMatch.matchedId;
      teacherUnmatchedLabel = teacherId ? "" : teacherMatch.label;
    }

    group.lessons.push({
      day: dayCell.valid ? dayCell.value : "__invalid__",
      dayInvalidLabel: dayCell.valid ? "" : dayCell.value,
      periodId: periodMatch.matchedId,
      periodUnmatchedLabel: periodMatch.matchedId ? "" : periodMatch.label,
      isBreak,
      subjectId,
      subjectUnmatchedLabel,
      teacherId,
      teacherUnmatchedLabel,
    });
  });

  if (!groupsMap.size) {
    throw new Error("No timetable rows were found in the CSV.");
  }

  return [...groupsMap.values()].map((group) => ({
    classId: group.classId,
    classUnmatchedLabel: group.classUnmatchedLabel,
    academicYearId: group.academicYearId,
    academicYearUnmatchedLabel: group.academicYearUnmatchedLabel,
    status: group.statusConflict ? "__conflict__" : group.status,
    statusInvalidLabel: group.statusInvalidLabel,
    statusConflict: group.statusConflict,
    lessons: group.lessons,
  }));
}

function buildTimetableTemplateData(options = {}) {
  const {
    classes = [],
    years = [],
    periods = [],
    subjects = [],
    teachers = [],
    teacherAssignments = [],
  } = options;
  const headers = [
    "class",
    "academic_year",
    "day",
    "period",
    "is_break",
    "subject",
    "teacher",
    "status",
  ];

  const yearLabel = years?.[0]?.year_label
    ? String(years[0].year_label).trim()
    : "2026/2027";
  const yearId = years?.[0]?.id ? String(years[0].id) : "";

  const maps = buildTimetableImportLookupMaps(options);
  const sortedClasses = [...(classes || [])].sort((a, b) =>
    String(a?.name || "").localeCompare(String(b?.name || ""), undefined, {
      numeric: true,
      sensitivity: "base",
    }),
  );

  const lines = [headers];
  const assignedClasses = sortedClasses.filter(
    (cls) =>
      getAssignmentsForTimetableClass(teacherAssignments, cls.id, yearId)
        .length > 0,
  );
  const targetClasses = assignedClasses.length
    ? assignedClasses
    : sortedClasses.length
      ? sortedClasses
      : [{ id: "sample", name: "Grade 12", school_level: "senior_secondary" }];

  targetClasses.forEach((cls) => {
    const classPeriods = filterPeriodsForClass(periods, cls);
    const lessonPeriod = classPeriods.find(
      (p) => !/break|recess|lunch|interval/i.test(p.name || ""),
    );
    const breakPeriod = classPeriods.find((p) =>
      /break|recess|lunch|interval/i.test(p.name || ""),
    );
    const classAssignments = getAssignmentsForTimetableClass(
      teacherAssignments,
      cls.id,
      yearId,
    );
    const firstAssignment = classAssignments[0] || null;
    const subObj = firstAssignment
      ? maps.subjectsById.get(String(firstAssignment.subject_id))
      : subjects?.[0];
    const teacherObj = firstAssignment
      ? maps.teachersById.get(String(firstAssignment.teacher_id))
      : teachers?.[0];

    lines.push([
      cls.name || "Grade 12",
      yearLabel,
      "Monday",
      lessonPeriod?.name || "Period 1",
      "No",
      subObj?.name || "Mathematics",
      teacherObj?.full_name || "Samuel Konneh",
      "Active",
    ]);

    if (breakPeriod) {
      lines.push([
        cls.name || "Grade 12",
        yearLabel,
        "All",
        breakPeriod.name,
        "Yes",
        "",
        "",
        "Active",
      ]);
    }
  });

  const slug = yearLabel.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "");
  return {
    lines,
    yearLabel,
    classCount: targetClasses.length,
    filename: slug
      ? `timetable-template-${slug}.csv`
      : "timetable-import-template.csv",
  };
}

function validateAndResolveTimetableImportGroups(groups, lookups = {}) {
  const issues = [];
  if (!Array.isArray(groups) || groups.length === 0) {
    issues.push({
      groupIndex: -1,
      itemIndex: -1,
      field: "",
      message: "Keep at least one timetable to import.",
    });
    return { valid: false, issues, toCreate: [], skippedCount: 0 };
  }

  const maps = buildTimetableImportLookupMaps(lookups);
  const teacherAssignments = lookups.teacherAssignments || [];
  const existingTimetableKeys = new Set(
    (lookups.existingTimetables || []).map(
      (t) => `${String(t.class_id || "")}:${String(t.academic_year_id || "")}`,
    ),
  );

  // Build lookup of existing active lessons in DB: `${academic_year_id}:${day_of_week}:${period_id}:${teacher_id}` -> className
  const existingTimetableById = new Map(
    (lookups.existingTimetables || []).map((t) => [String(t.id), t]),
  );
  const dbActiveTeacherSlots = new Map();
  (lookups.existingLessons || []).forEach((lesson) => {
    if (
      lesson?.is_break ||
      !lesson?.teacher_id ||
      !lesson?.period_id ||
      !lesson?.day_of_week
    ) {
      return;
    }
    const tt = existingTimetableById.get(String(lesson.timetable_id || ""));
    if (
      !tt ||
      String(tt.status || "")
        .trim()
        .toLowerCase() !== "active"
    ) {
      return;
    }
    const slotKey = `${tt.academic_year_id}:${lesson.day_of_week}:${lesson.period_id}:${lesson.teacher_id}`;
    const clsName =
      maps.classesById.get(String(tt.class_id))?.name || "another class";
    dbActiveTeacherSlots.set(slotKey, clsName);
  });

  const seenGroupKeys = new Set();
  const previewActiveTeacherSlots = new Map();
  const resolvedGroups = [];

  groups.forEach((group, groupIndex) => {
    const classId = String(group?.classId || "").trim();
    const academicYearId = String(group?.academicYearId || "").trim();
    const statusRaw = String(group?.status || "").trim();
    const statusLower = statusRaw.toLowerCase();

    const classObj = classId ? maps.classesById.get(classId) : null;
    const yearObj = academicYearId ? maps.yearsById.get(academicYearId) : null;
    const groupLabel =
      classObj?.name ||
      group?.classUnmatchedLabel ||
      `Timetable #${groupIndex + 1}`;

    if (!classObj) {
      issues.push({
        groupIndex,
        itemIndex: -1,
        field: "classId",
        message: `${groupLabel}: select an active class${group?.classUnmatchedLabel ? ` ("${group.classUnmatchedLabel}" not found)` : ""}.`,
      });
    }
    if (!yearObj) {
      issues.push({
        groupIndex,
        itemIndex: -1,
        field: "academicYearId",
        message: `${groupLabel}: select an active academic year${group?.academicYearUnmatchedLabel ? ` ("${group.academicYearUnmatchedLabel}" not found)` : ""}.`,
      });
    }
    if (group?.statusConflict) {
      issues.push({
        groupIndex,
        itemIndex: -1,
        field: "status",
        message: `${groupLabel}: CSV has mixed statuses (${group.statusConflict}). Select Active or Inactive.`,
      });
    } else if (statusLower !== "active" && statusLower !== "inactive") {
      issues.push({
        groupIndex,
        itemIndex: -1,
        field: "status",
        message: `${groupLabel}: status must be Active or Inactive.`,
      });
    }

    if (classObj && yearObj) {
      const pairKey = `${classObj.id}:${yearObj.id}`;
      if (seenGroupKeys.has(pairKey)) {
        issues.push({
          groupIndex,
          itemIndex: -1,
          field: "classId",
          message: `${groupLabel}: duplicate timetable for "${classObj.name}" (${yearObj.year_label}) in preview.`,
        });
        return;
      }
      seenGroupKeys.add(pairKey);
    }

    const lessons = Array.isArray(group?.lessons) ? group.lessons : [];
    if (lessons.length === 0) {
      issues.push({
        groupIndex,
        itemIndex: -1,
        field: "lessons",
        message: `${groupLabel}: add at least one lesson or break row, or remove this timetable.`,
      });
    }

    const pairKey = classObj && yearObj ? `${classObj.id}:${yearObj.id}` : "";
    const alreadyExists = Boolean(
      pairKey && existingTimetableKeys.has(pairKey),
    );
    const normalizedStatus = statusLower === "active" ? "Active" : "Inactive";
    const normalizedLessons = [];
    const seenClassPeriodDays = new Set();
    const seenBreakPeriods = new Set();
    const seenLessonPeriods = new Set();

    lessons.forEach((lesson, itemIndex) => {
      const isBreak = Boolean(lesson?.isBreak);
      const dayRaw = isBreak ? "All" : String(lesson?.day || "").trim();
      const periodId = String(lesson?.periodId || "").trim();
      const subjectId = isBreak ? "" : String(lesson?.subjectId || "").trim();
      const teacherId = isBreak ? "" : String(lesson?.teacherId || "").trim();

      const periodObj = periodId ? maps.periodsById.get(periodId) : null;
      const subjectObj = subjectId ? maps.subjectsById.get(subjectId) : null;
      const teacherObj = teacherId ? maps.teachersById.get(teacherId) : null;

      if (!periodObj) {
        issues.push({
          groupIndex,
          itemIndex,
          field: "periodId",
          message: `${groupLabel} row #${itemIndex + 1}: select a valid active period${lesson?.periodUnmatchedLabel ? ` ("${lesson.periodUnmatchedLabel}" not found)` : ""}.`,
        });
      }

      if (!isBreak) {
        if (!TIMETABLE_WEEKDAYS.includes(dayRaw)) {
          issues.push({
            groupIndex,
            itemIndex,
            field: "day",
            message: `${groupLabel} row #${itemIndex + 1}: select a valid weekday (Monday–Friday).`,
          });
        }
        if (!subjectObj) {
          issues.push({
            groupIndex,
            itemIndex,
            field: "subjectId",
            message: `${groupLabel} row #${itemIndex + 1}: select an active subject${lesson?.subjectUnmatchedLabel ? ` ("${lesson.subjectUnmatchedLabel}" not found)` : ""}.`,
          });
        }
        if (!teacherObj) {
          issues.push({
            groupIndex,
            itemIndex,
            field: "teacherId",
            message: `${groupLabel} row #${itemIndex + 1}: select an active teacher${lesson?.teacherUnmatchedLabel ? ` ("${lesson.teacherUnmatchedLabel}" not found)` : ""}.`,
          });
        }
      }

      if (
        !periodObj ||
        (!isBreak &&
          (!TIMETABLE_WEEKDAYS.includes(dayRaw) || !subjectObj || !teacherObj))
      ) {
        return;
      }

      if (isBreak) {
        if (seenBreakPeriods.has(periodObj.id)) {
          issues.push({
            groupIndex,
            itemIndex,
            field: "periodId",
            message: `${groupLabel}: duplicate break in "${periodObj.name}".`,
          });
          return;
        }
        if (seenLessonPeriods.has(periodObj.id)) {
          issues.push({
            groupIndex,
            itemIndex,
            field: "isBreak",
            message: `${groupLabel}: "${periodObj.name}" cannot be both a break and a regular lesson.`,
          });
          return;
        }
        seenBreakPeriods.add(periodObj.id);
      } else {
        if (seenBreakPeriods.has(periodObj.id)) {
          issues.push({
            groupIndex,
            itemIndex,
            field: "periodId",
            message: `${groupLabel}: "${periodObj.name}" is already marked as a Break.`,
          });
          return;
        }
        seenLessonPeriods.add(periodObj.id);
        const classSlotKey = `${dayRaw}:${periodObj.id}`;
        if (seenClassPeriodDays.has(classSlotKey)) {
          issues.push({
            groupIndex,
            itemIndex,
            field: "periodId",
            message: `${groupLabel}: duplicate lesson on ${dayRaw} during "${periodObj.name}".`,
          });
          return;
        }
        seenClassPeriodDays.add(classSlotKey);

        if (
          classObj &&
          !findMatchingTeacherAssignment(
            teacherAssignments,
            classObj.id,
            subjectObj.id,
            teacherObj.id,
            yearObj?.id || "",
          )
        ) {
          issues.push({
            groupIndex,
            itemIndex,
            field: "teacherId",
            message: `${groupLabel}: ${teacherObj.full_name || "Teacher"} is not actively assigned to teach "${subjectObj.name}" for "${classObj.name}".`,
          });
          return;
        }

        if (!alreadyExists && normalizedStatus === "Active" && yearObj) {
          const teacherSlotKey = `${yearObj.id}:${dayRaw}:${periodObj.id}:${teacherObj.id}`;
          const dbConflictClass = dbActiveTeacherSlots.get(teacherSlotKey);
          if (dbConflictClass) {
            issues.push({
              groupIndex,
              itemIndex,
              field: "teacherId",
              message: `${groupLabel} (${dayRaw} ${periodObj.name}): teacher conflict — ${teacherObj.full_name || "Teacher"} is already scheduled in ${dbConflictClass}.`,
            });
            return;
          }
          const previewConflictClass =
            previewActiveTeacherSlots.get(teacherSlotKey);
          if (previewConflictClass) {
            issues.push({
              groupIndex,
              itemIndex,
              field: "teacherId",
              message: `${groupLabel} (${dayRaw} ${periodObj.name}): teacher conflict — ${teacherObj.full_name || "Teacher"} is also booked for ${previewConflictClass}.`,
            });
            return;
          }
          previewActiveTeacherSlots.set(
            teacherSlotKey,
            classObj?.name || groupLabel,
          );
        }
      }

      normalizedLessons.push({
        day_of_week: isBreak ? "All" : dayRaw,
        period_id: String(periodObj.id),
        is_break: isBreak,
        subject_id: isBreak ? null : String(subjectObj.id),
        teacher_id: isBreak ? null : String(teacherObj.id),
      });
    });

    if (
      classObj &&
      yearObj &&
      (normalizedStatus === "Active" || normalizedStatus === "Inactive")
    ) {
      resolvedGroups.push({
        groupIndex,
        classObj,
        yearObj,
        status: normalizedStatus,
        lessons: normalizedLessons,
        alreadyExists,
      });
    }
  });

  if (issues.length) {
    return { valid: false, issues, toCreate: [], skippedCount: 0 };
  }

  const toCreate = resolvedGroups.filter((g) => !g.alreadyExists);
  const skippedCount = resolvedGroups.length - toCreate.length;

  if (toCreate.length === 0) {
    return {
      valid: false,
      issues: resolvedGroups.map((g) => ({
        groupIndex: g.groupIndex,
        itemIndex: -1,
        field: "classId",
        message:
          "Every timetable in this preview already exists in the database. Remove existing rows or choose another academic year.",
      })),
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

const DRAFT_KEY = "draft_timetable_lessons";

function saveDraftToStorage(lessons) {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(lessons));
  } catch (e) {
    console.error("Failed to write to LocalStorage:", e);
  }
}

function clearDraftStorage() {
  try {
    localStorage.removeItem(DRAFT_KEY);
  } catch (e) {
    console.error("Failed to clear LocalStorage:", e);
  }
}

(() => {
  const state = {
    lessons: [],
    editLessons: [],
    deletedEditLessonIds: new Set(),
    timetableId: null,
    editingTimetableId: null,
    schoolId: null,
    userRole: null,
    editingLessonId: null,
    isEditModalContext: false,
    lookups: {
      classes: [],
      years: [],
      subjects: [],
      periods: [],
      teachers: [],
    },
  };

  const getEl = (id) => document.getElementById(id);
  const supabaseClient = window.supabaseClient || window.supabase;

  function showModal(modal) {
    if (!modal) return;
    modal.style.display = "flex";
    modal.style.visibility = "visible";
    modal.style.opacity = "1";
    modal.classList.add("active");
  }

  function resetForm(formId) {
    const form = getEl(formId);
    if (form) form.reset();
  }

  const isReadOnlyViewer = () => state.userRole === "receptionist";

  function applyReadOnlyTimetableUi() {
    if (!isReadOnlyViewer()) return;
    const subtitle = document.querySelector(
      ".timetables-main-content header p",
    );
    if (subtitle)
      subtitle.textContent = "View and print school timetables (read-only).";
    for (const id of [
      "downloadTimetableTemplateBtn",
      "importTimetableCsvBtn",
      "addTimetable",
    ]) {
      const btn = getEl(id);
      if (btn) {
        btn.hidden = true;
        btn.style.display = "none";
      }
    }
  }

  async function fetchUserProfileAndSchool() {
    try {
      if (!supabaseClient) throw new Error("Supabase client missing.");

      const authContext = await window.getAuthContext();
      const profile = authContext?.profile;
      if (!authContext?.user || !profile)
        throw new Error("Authentication required");
      state.schoolId = profile.school_id;
      state.userRole = String(profile.role || "")
        .trim()
        .toLowerCase();
      applyReadOnlyTimetableUi();
      return profile.school_id;
    } catch (err) {
      console.error("Auth initialization failed:", err.message);
      showToast("Failed to authenticate user context.", "error");
      return null;
    }
  }

  getTimetableLookupsForView = () => state.lookups;
  ensureTimetableLookupsReady = ensureDropdownDataLoaded;
  let dropdownDataLoaded = false;
  let dropdownDataPromise = null;

  function ensureDropdownDataLoaded() {
    if (dropdownDataLoaded) return Promise.resolve();
    if (dropdownDataPromise) return dropdownDataPromise;
    dropdownDataPromise = loadDropdownData()
      .then(() => {
        dropdownDataLoaded = true;
      })
      .catch((err) => {
        dropdownDataLoaded = false;
        throw err;
      })
      .finally(() => {
        dropdownDataPromise = null;
      });
    return dropdownDataPromise;
  }

  async function loadDropdownData() {
    try {
      const [
        { data: classes },
        { data: years },
        { data: periods },
        { data: teachers },
        { data: subjects },
        { data: teacherAssignments },
      ] = await Promise.all([
        supabaseClient
          .from("classes")
          .select("id, name, school_level")
          .eq("school_id", state.schoolId)
          .eq("status", "active"),

        supabaseClient
          .from("academic_years")
          .select("id, year_label")
          .eq("school_id", state.schoolId)
          .eq("status", "Active"),

        supabaseClient
          .from("periods")
          .select("id, name, start_time, end_time, school_level")
          .eq("school_id", state.schoolId)
          .in("status", ["active", "Active"])
          .order("start_time", { ascending: true }),

        supabaseClient
          .from("profiles")
          .select("id, full_name, teachers(staff_id)")
          .eq("school_id", state.schoolId)
          .eq("role", "teacher")
          .eq("status", "active"),

        supabaseClient
          .from("subjects")
          .select("id, name")
          .eq("school_id", state.schoolId)
          .eq("status", "Active"),

        supabaseClient
          .from("teacher_assignments")
          .select("id, teacher_id, class_id, subject_id, academic_year_id")
          .eq("school_id", state.schoolId)
          .eq("status", "active"),
      ]);

      state.teacherAssignments = teacherAssignments || [];
      state.lookups = {
        classes: classes || [],
        years: years || [],
        periods: periods || [],
        teachers: teachers || [],
        subjects: subjects || [],
      };

      const assignedClassIds = new Set(
        state.teacherAssignments.map((ta) => ta.class_id),
      );
      const assignedClasses = state.lookups.classes.filter((c) =>
        assignedClassIds.has(c.id),
      );

      populateSelectOptions(
        "timetableClassSelect",
        assignedClasses,
        "id",
        "name",
      );
      populateSelectOptions(
        "timetableYearSelect",
        state.lookups.years,
        "id",
        "year_label",
      );

      updateCascadingDropdowns("addLesson");
      updateCascadingDropdowns("editLesson");
    } catch (err) {
      console.error("Failed loading dropdowns:", err);
      showToast("Error loading interface dropdowns.", "error");
      throw err;
    }
  }

  function getSelectedClassId() {
    if (state.isEditModalContext && state.editingTimetableClassId) {
      return state.editingTimetableClassId;
    }
    return getEl("timetableClassSelect")?.value || null;
  }

  function updatePeriodTimeLabel(selectEl, displayEl) {
    if (!selectEl || !displayEl) return;

    const selectedOption = selectEl.options[selectEl.selectedIndex];
    if (!selectedOption || !selectedOption.value) {
      displayEl.textContent = "--:--";
      return;
    }

    let timeText = selectedOption.dataset?.time;

    if (!timeText) {
      const match = selectedOption.textContent.match(/\((.*?)\)/);
      if (match && match[1]) {
        timeText = match[1];
      }
    }

    displayEl.textContent = timeText || "--:--";
  }

  function updateLessonPeriodDropdown(prefix, classId = getSelectedClassId()) {
    const periodSelect =
      getEl(`${prefix}PeriodSelect`) || getEl(`${prefix}Period`);
    if (!periodSelect) return;

    const showAll = Boolean(getEl(`${prefix}ShowAllPeriods`)?.checked);
    const hintEl = getEl(`${prefix}PeriodFilterHint`);
    const timeDisplay =
      getEl(`${prefix}TimeDisplay`) ||
      (prefix === "editLesson" ? getEl("editTimeDisplay") : null);

    const currentPeriodId = periodSelect.value;
    const selectedClass =
      state.lookups.classes.find((c) => c.id === classId) || null;
    const allPeriods = sortPeriodsChronologically(state.lookups.periods || []);

    if (!showAll && (!classId || !selectedClass)) {
      populatePeriodOptions(periodSelect.id, [], "Select a class first...");
      if (hintEl) {
        hintEl.textContent = "Select a class first to filter matching periods.";
      }
      updatePeriodTimeLabel(periodSelect, timeDisplay);
      return;
    }

    const filteredPeriods = filterPeriodsForClass(allPeriods, selectedClass, {
      showAll,
    });
    const classLevelLabel = selectedClass
      ? formatTimetableLevelLabel(getClassLevelKey(selectedClass))
      : "";
    const summary = selectedClass
      ? classLevelLabel
        ? `${selectedClass.name} (${classLevelLabel})`
        : selectedClass.name
      : "selected class";

    const placeholder =
      filteredPeriods.length > 0
        ? "Select period..."
        : showAll
          ? "No active periods found"
          : `No matching periods for ${summary}`;

    populatePeriodOptions(periodSelect.id, filteredPeriods, placeholder, true);

    const hasCurrent =
      Boolean(currentPeriodId) &&
      filteredPeriods.some((p) => String(p.id) === String(currentPeriodId));
    periodSelect.value = hasCurrent ? currentPeriodId : "";

    if (hintEl) {
      if (showAll) {
        hintEl.textContent = `Showing all active periods (${filteredPeriods.length}).`;
      } else if (filteredPeriods.length > 0) {
        hintEl.textContent = `Showing periods for ${summary} (${filteredPeriods.length}).`;
      } else {
        hintEl.textContent = `No active periods match ${summary} — tick "Show all" or add one in Periods.`;
      }
    }

    updatePeriodTimeLabel(periodSelect, timeDisplay);
  }

  function updateCascadingDropdowns(prefix) {
    const classId = getSelectedClassId();
    updateLessonPeriodDropdown(prefix, classId);

    const teacherSelect = getEl(`${prefix}Teacher`);
    const subjectSelect = getEl(`${prefix}Subject`);

    if (!teacherSelect || !subjectSelect) return;

    const currentTeacherId = teacherSelect.value;
    const currentSubjectId = subjectSelect.value;

    if (!classId) {
      populateSelectOptions(`${prefix}Teacher`, [], "id", "full_name");
      populateSelectOptions(`${prefix}Subject`, [], "id", "name");
      return;
    }

    const classAssignments = state.teacherAssignments.filter(
      (ta) => ta.class_id === classId,
    );

    let validAssignmentsForTeachers = classAssignments;
    if (currentSubjectId) {
      validAssignmentsForTeachers = classAssignments.filter(
        (ta) => ta.subject_id === currentSubjectId,
      );
    }

    const validTeacherIds = new Set(
      validAssignmentsForTeachers.map((ta) => ta.teacher_id),
    );
    const availableTeachers = state.lookups.teachers.filter((t) =>
      validTeacherIds.has(t.id),
    );

    let validAssignmentsForSubjects = classAssignments;
    if (currentTeacherId) {
      validAssignmentsForSubjects = classAssignments.filter(
        (ta) => ta.teacher_id === currentTeacherId,
      );
    }

    const validSubjectIds = new Set(
      validAssignmentsForSubjects.map((ta) => ta.subject_id),
    );
    const availableSubjects = state.lookups.subjects.filter((s) =>
      validSubjectIds.has(s.id),
    );

    populateSelectOptions(
      `${prefix}Teacher`,
      availableTeachers,
      "id",
      "full_name",
      (teacher) =>
        `${teacher.full_name || "Teacher"} (Staff ID: ${getTeacherStaffId(teacher)})`,
    );
    teacherSelect.value = validTeacherIds.has(currentTeacherId)
      ? currentTeacherId
      : "";

    populateSelectOptions(`${prefix}Subject`, availableSubjects, "id", "name");
    subjectSelect.value = validSubjectIds.has(currentSubjectId)
      ? currentSubjectId
      : "";
  }

  function bindCascadingEvents() {
    getEl("timetableClassSelect")?.addEventListener("change", () => {
      updateCascadingDropdowns("addLesson");
      updateCascadingDropdowns("editLesson");
    });

    getEl("addLessonShowAllPeriods")?.addEventListener("change", () =>
      updateLessonPeriodDropdown("addLesson", getSelectedClassId()),
    );
    getEl("editLessonShowAllPeriods")?.addEventListener("change", () =>
      updateLessonPeriodDropdown("editLesson", getSelectedClassId()),
    );

    getEl("addLessonTeacher")?.addEventListener("change", () =>
      updateCascadingDropdowns("addLesson"),
    );
    getEl("addLessonSubject")?.addEventListener("change", () =>
      updateCascadingDropdowns("addLesson"),
    );

    getEl("editLessonTeacher")?.addEventListener("change", () =>
      updateCascadingDropdowns("editLesson"),
    );
    getEl("editLessonSubject")?.addEventListener("change", () =>
      updateCascadingDropdowns("editLesson"),
    );
  }

  function populateSelectOptions(
    elementId,
    items,
    valueKey,
    labelKey,
    labelFormatter = (item) => item[labelKey],
  ) {
    const select = getEl(elementId);
    if (!select) return;

    let html = `<option value="">Select option...</option>`;
    items.forEach((item) => {
      html += `<option value="${escapeHTML(item[valueKey])}">${escapeHTML(labelFormatter(item))}</option>`;
    });
    select.innerHTML = html;
  }

  function populatePeriodOptions(
    elementId,
    periods,
    placeholder = "Select period...",
    includeLevel = true,
  ) {
    const select = getEl(elementId);
    if (!select) return;

    let html = `<option value="">${escapeHTML(placeholder)}</option>`;
    periods.forEach((p) => {
      const timeRange = formatPeriodTimeRange(p);
      html += `<option value="${escapeHTML(p.id)}" data-time="${escapeHTML(timeRange || `${p.start_time || ""} - ${p.end_time || ""}`)}">${escapeHTML(formatPeriodOptionLabel(p, includeLevel))}</option>`;
    });
    select.innerHTML = html;
  }

  function resolveLessonDisplayData(lesson) {
    if (lesson.is_break) {
      const period = state.lookups?.periods?.find(
        (p) => p.id === lesson.period_id,
      );
      const timeStr = period
        ? `${period.start_time.slice(0, 5)} - ${period.end_time.slice(0, 5)}`
        : lesson.time || "-";

      return {
        day: "All",
        time: timeStr,
        subject: `<span class="badge bg-secondary">Break / Recess</span>`,
        teacher: "-",
        isBreak: true,
      };
    }

    const period = state.lookups?.periods?.find(
      (p) => p.id === lesson.period_id,
    );
    const subject = state.lookups?.subjects?.find(
      (s) => s.id === lesson.subject_id,
    );
    const teacher = state.lookups?.teachers?.find(
      (t) => t.id === lesson.teacher_id,
    );

    const timeStr = period
      ? `${period.start_time.slice(0, 5)} - ${period.end_time.slice(0, 5)}`
      : lesson.time || "N/A";

    const subjectName = subject
      ? subject.name
      : lesson.subject_name || lesson.subject || "N/A";

    const teacherName = teacher
      ? teacher.full_name || teacher.name
      : lesson.teacher_name || lesson.teacher || "N/A";
    const teacherStaffId = teacher ? getTeacherStaffId(teacher) : "No ID found";

    return {
      day: lesson.day || "N/A",
      time: timeStr,
      subject: escapeHTML(subjectName),
      teacher: `
        <span class="timetable-teacher">
          <span>${escapeHTML(teacherName)}</span>
          <small>Staff ID: ${escapeHTML(teacherStaffId)}</small>
        </span>
      `,
      isBreak: false,
    };
  }

  function renderLessonsTable() {
    const tbody =
      getEl("timetableLessonsTbody") ||
      document.querySelector("#timetableModal .timetables-table-card tbody");
    if (!tbody) return;

    tbody.innerHTML = "";

    if (!state.lessons || state.lessons.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;">No lessons added yet.</td></tr>`;
      return;
    }

    state.lessons.forEach((lesson) => {
      const display = resolveLessonDisplayData(lesson);
      const tr = document.createElement("tr");
      tr.dataset.id = lesson.id;

      tr.innerHTML = `
      <td>${escapeHTML(display.day)}</td>
      <td>${escapeHTML(display.time)}</td>
      <td>${display.subject}</td>
      <td>${display.teacher}</td>
      <td><span class="timetables-status-active">${escapeHTML(lesson.status || "Active")}</span></td>
      <td>
        <button type="button" class="timetables-actions-btn edit-lesson" title="Edit">
          <i class="fa-solid fa-pen"></i>
        </button>
        <button type="button" class="timetables-actions-btn delete-lesson" title="Delete">
          <i class="fa-solid fa-trash-can"></i>
        </button>
      </td>
    `;
      tbody.appendChild(tr);
    });
  }

  function renderEditLessonsTable() {
    const tbody = getEl("editTimetableLessonsTbody");
    if (!tbody) return;

    tbody.innerHTML = "";

    if (!state.editLessons || state.editLessons.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;">No lessons available.</td></tr>`;
      return;
    }

    state.editLessons.forEach((lesson) => {
      const display = resolveLessonDisplayData(lesson);
      const tr = document.createElement("tr");
      tr.dataset.id = lesson.id;

      tr.innerHTML = `
      <td>${escapeHTML(display.day)}</td>
      <td>${escapeHTML(display.time)}</td>
      <td>${display.subject}</td>
      <td>${display.teacher}</td>
      <td><span class="timetables-status-active">${escapeHTML(lesson.status || "Active")}</span></td>
      <td>
        <button type="button" class="timetables-actions-btn edit-lesson" title="Edit">
          <i class="fa-solid fa-pen"></i>
        </button>
        <button type="button" class="timetables-actions-btn delete-lesson" title="Delete">
          <i class="fa-solid fa-trash-can"></i>
        </button>
      </td>
    `;
      tbody.appendChild(tr);
    });
  }
  async function openEditTimetableModal(timetableId) {
    setTimetableModalFeedback("editTimetableFeedback");
    try {
      state.editingTimetableId = timetableId;
      state.deletedEditLessonIds = new Set();

      const [
        ,
        { data: timetable, error: ttErr },
        { data: lessons, error: lessonsErr },
      ] = await Promise.all([
        ensureDropdownDataLoaded(),
        supabaseClient
          .from("timetables")
          .select(
            "id, status, class_id, academic_year_id, academic_years(id, year_label)",
          )
          .eq("id", timetableId)
          .single(),
        supabaseClient
          .from("timetable_lessons")
          .select(
            "id, day_of_week, subject_id, period_id, teacher_id, is_break",
          )
          .eq("timetable_id", timetableId),
      ]);

      if (ttErr) throw ttErr;
      if (lessonsErr) throw lessonsErr;

      state.isEditModalContext = true;
      state.editingTimetableClassId = timetable.class_id;

      const classObj = state.lookups.classes.find(
        (c) => c.id === timetable.class_id,
      );
      const yearObj =
        timetable.academic_years ||
        state.lookups.years.find((y) => y.id === timetable.academic_year_id);

      const classEl = getEl("editModalClassName");
      const yearEl = getEl("editModalYearLabel");
      const statusSelect = getEl("editTimetableStatusSelect");

      if (classEl) classEl.textContent = classObj ? classObj.name : "-";
      if (yearEl) yearEl.textContent = yearObj ? yearObj.year_label : "-";
      if (statusSelect) statusSelect.value = timetable.status || "Active";

      state.editLessons = (lessons || []).map((l) => {
        const subjectObj = state.lookups.subjects.find(
          (s) => s.id === l.subject_id,
        );
        const periodObj = state.lookups.periods.find(
          (p) => p.id === l.period_id,
        );
        const teacherObj = state.lookups.teachers.find(
          (t) => t.id === l.teacher_id,
        );

        return {
          id: l.id,
          day: l.day_of_week,
          is_break: Boolean(l.is_break),
          subject_id: l.subject_id,
          subject_name: subjectObj ? subjectObj.name : "-",
          period_id: l.period_id,
          time: periodObj
            ? `${periodObj.start_time} - ${periodObj.end_time}`
            : "-",
          teacher_id: l.teacher_id,
          teacher_name: teacherObj ? teacherObj.full_name : "-",
          status: timetable.status || "Active",
        };
      });

      state.initialEditStatus = timetable.status;
      state.initialEditLessons = JSON.parse(JSON.stringify(state.editLessons));

      renderEditLessonsTable();
      showModal(getEl("editTimetableModal"));
    } catch (err) {
      console.error("Error opening edit modal:", err);
      const message = `Could not load this timetable for editing: ${err?.message || err?.details || "Unknown database or network error."}`;
      setTimetableModalFeedback("editTimetableFeedback", message);
      showToast(message, "error");
      showModal(getEl("editTimetableModal"));
    }
  }

  async function loadTimetableFilterLookups() {
    const yearSelect = getEl("academicYearFilter");
    if (!yearSelect || !state.schoolId) return;

    const { data, error } = await supabaseClient
      .from("academic_years")
      .select("id, year_label, status")
      .eq("school_id", state.schoolId)
      .order("year_label", { ascending: false });

    if (error) throw error;

    const sorted = (data || [])
      .filter((yr) => String(yr.status || "").toLowerCase() !== "deleted")
      .sort((a, b) => {
        const aActive =
          String(a.status || "")
            .trim()
            .toLowerCase() === "active"
            ? 1
            : 0;
        const bActive =
          String(b.status || "")
            .trim()
            .toLowerCase() === "active"
            ? 1
            : 0;
        if (bActive !== aActive) return bActive - aActive;
        return String(b.year_label || "").localeCompare(
          String(a.year_label || ""),
          undefined,
          { numeric: true, sensitivity: "base" },
        );
      });

    const uniqueYears = new Map();
    sorted.forEach((yr) => {
      const key = String(yr.year_label || "")
        .trim()
        .toLowerCase();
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
  }

  async function loadTimetables() {
    const tbody = getEl("timetablesTableBody");
    if (!tbody) return;

    tbody.innerHTML = `<tr><td colspan="4" class="tt-empty-cell"><i class="fa-solid fa-spinner fa-spin" style="margin-right: 0.5rem;"></i>Loading timetables...</td></tr>`;

    try {
      if (!state.schoolId) return;

      const selectedYearId = getEl("academicYearFilter")?.value || "";
      const selectedStatus = (getEl("statusFilter")?.value || "").trim();

      let query = supabaseClient
        .from("timetables")
        .select(
          `
          id,
          status,
          classes ( id, name ),
          academic_years ( id, year_label )
        `,
        )
        .eq("school_id", state.schoolId);

      if (selectedYearId) {
        query = query.eq("academic_year_id", selectedYearId);
      }
      if (selectedStatus) {
        query = query.ilike("status", selectedStatus);
      }

      const { data: timetables, error } = await query.order("created_at", {
        ascending: false,
      });

      if (error) throw error;

      cachedTimetables = timetables || [];
      cachedTimetableLessonsById.clear();

      if (!timetables || timetables.length === 0) {
        updateTimetableSummaryKpis([]);
        tbody.innerHTML = `<tr><td colspan="4" class="tt-empty-cell">No timetables found.</td></tr>`;
        return;
      }

      applyTimetableFilters();
      return;

      tbody.innerHTML = timetables
        .map((item) => {
          const className = item.classes?.name || "-";
          const yearLabel = item.academic_years?.year_label || "-";
          const isStatusActive = (item.status || "").toLowerCase() === "active";
          const statusClass = isStatusActive
            ? "timetables-status-active"
            : "timetables-status-inactive";

          return `
            <tr data-timetable-id="${escapeHTML(item.id)}">
              <td>${escapeHTML(className)}</td>
              <td>${escapeHTML(yearLabel)}</td>
              <td>
                <span class="${statusClass}">${escapeHTML(item.status || "Inactive")}</span>
              </td>
              <td>
                <button class="timetables-actions-btn view" data-id="${escapeHTML(item.id)}" title="View">
                  <i class="fa-solid fa-eye"></i>
                </button>
                <button class="timetables-actions-btn edit" data-id="${escapeHTML(item.id)}" title="Edit">
                  <i class="fa-solid fa-pen"></i>
                </button>
                <button class="timetables-actions-btn copy" data-id="${escapeHTML(item.id)}" title="Copy to active academic year" aria-label="Copy timetable to active academic year">
                  <i class="fa-solid fa-copy"></i>
                </button>
              </td>
            </tr>
          `;
        })
        .join("");
    } catch (err) {
      console.error("Failed to load timetables:", err.message);
      updateTimetableSummaryKpis([]);
      tbody.innerHTML = `<tr><td colspan="4" style="text-align:center; color:#dc2626;">Failed to load data. ${escapeHTML(err.message)}</td></tr>`;
    }
  }

  function bindEvents() {
    document.addEventListener("click", (e) => {
      const createTrigger = e.target.closest(
        "#createTimetableBtn, .create-timetable-btn, #addTimetable, .add-timetables-btn",
      );
      if (createTrigger) {
        if (isReadOnlyViewer()) return;
        e.preventDefault();
        setTimetableModalFeedback("createTimetableFeedback");
        state.timetableId = null;
        state.editingTimetableClassId = null;
        state.isEditModalContext = false;
        state.lessons = [];
        clearDraftStorage();
        resetForm("timetableForm");
        updateCascadingDropdowns("addLesson");
        renderLessonsTable();
        showModal(getEl("timetableModal"));
        if (!dropdownDataLoaded) {
          const classSelect = getEl("timetableClassSelect");
          const yearSelect = getEl("timetableYearSelect");
          if (classSelect && classSelect.options.length <= 1) {
            classSelect.innerHTML = `<option value="">Loading classes...</option>`;
          }
          if (yearSelect && yearSelect.options.length <= 1) {
            yearSelect.innerHTML = `<option value="">Loading years...</option>`;
          }
          ensureDropdownDataLoaded().catch((err) => {
            setTimetableModalFeedback(
              "createTimetableFeedback",
              `Could not load class, year, teacher, subject, or period choices: ${err?.message || err?.details || "Database request failed."}`,
            );
          });
        }
      }

      const editTrigger = e.target.closest(".timetables-actions-btn.edit");
      if (editTrigger) {
        if (isReadOnlyViewer()) return;
        e.preventDefault();
        e.stopPropagation();

        const timetableId =
          editTrigger.dataset.id ||
          editTrigger.closest("tr")?.dataset?.timetableId;

        if (timetableId && timetableId !== "undefined") {
          openEditTimetableModal(timetableId);
        }
      }

      const copyTrigger = e.target.closest(".timetables-actions-btn.copy");
      if (copyTrigger) {
        if (isReadOnlyViewer()) return;
        e.preventDefault();
        e.stopPropagation();
        const timetableId = copyTrigger.dataset.id;
        if (timetableId) copyTimetableToActiveYear(timetableId, copyTrigger);
      }
    });

    getEl("addLessonBtn")?.addEventListener("click", (e) => {
      e.preventDefault();
      setTimetableModalFeedback("addLessonFeedback");
      state.isEditModalContext = false;
      resetForm("addLessonForm");

      if (getEl("addLessonShowAllPeriods")) {
        getEl("addLessonShowAllPeriods").checked = false;
      }
      if (getEl("addLessonTeacher")) getEl("addLessonTeacher").value = "";
      if (getEl("addLessonSubject")) getEl("addLessonSubject").value = "";

      updateCascadingDropdowns("addLesson");
      showModal(getEl("lessonModal"));
    });

    getEl("addLessonEditBtn")?.addEventListener("click", (e) => {
      e.preventDefault();
      setTimetableModalFeedback("addLessonFeedback");
      state.isEditModalContext = true;
      resetForm("addLessonForm");

      if (getEl("addLessonShowAllPeriods")) {
        getEl("addLessonShowAllPeriods").checked = false;
      }
      if (getEl("addLessonTeacher")) getEl("addLessonTeacher").value = "";
      if (getEl("addLessonSubject")) getEl("addLessonSubject").value = "";

      updateCascadingDropdowns("addLesson");
      showModal(getEl("lessonModal"));
    });

    [getEl("closeTimetableModal"), getEl("cancelTimetableModalBtn")].forEach(
      (btn) => {
        btn?.addEventListener("click", () =>
          hideModal(getEl("timetableModal")),
        );
      },
    );

    [
      getEl("closeEditTimetableModal"),
      getEl("cancelEditTimetableModal"),
    ].forEach((btn) => {
      btn?.addEventListener("click", () => {
        state.isEditModalContext = false;
        state.editingTimetableClassId = null;
        hideModal(getEl("editTimetableModal"));
      });
    });

    [getEl("closeLessonModalHeaderBtn"), getEl("cancelLessonModalBtn")].forEach(
      (btn) => {
        btn?.addEventListener("click", () => hideModal(getEl("lessonModal")));
      },
    );

    [
      getEl("closeEditLessonModalHeaderBtn"),
      getEl("cancelEditLessonModalBtn"),
    ].forEach((btn) => {
      btn?.addEventListener("click", () => hideModal(getEl("editLessonModal")));
    });

    getEl("saveLessonBtn")?.addEventListener("click", () => {
      setTimetableModalFeedback("addLessonFeedback");
      const lessonData = extractLessonFormData("addLesson");

      const isValid = lessonData.is_break
        ? Boolean(lessonData.period_id)
        : Boolean(
            lessonData.day &&
            lessonData.subject_id &&
            lessonData.period_id &&
            lessonData.teacher_id,
          );

      if (!isValid) {
        const message = lessonData.is_break
          ? "Choose a period for this break or interval before adding it."
          : "Complete the day, period, subject, and teacher before adding this lesson.";
        setTimetableModalFeedback("addLessonFeedback", message);
        showToast(message, "error");
        return;
      }

      const newLesson = { id: crypto.randomUUID(), ...lessonData };

      if (state.isEditModalContext) {
        state.editLessons.push(newLesson);
        renderEditLessonsTable();
      } else {
        state.lessons.push(newLesson);
        renderLessonsTable();
        saveDraftToStorage(state.lessons);
      }

      hideModal(getEl("lessonModal"));

      resetForm("addLessonForm");
      if (getEl("addLessonTeacher")) getEl("addLessonTeacher").value = "";
      if (getEl("addLessonSubject")) getEl("addLessonSubject").value = "";
    });

    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      const isVisible = (el) => el && el.style.display === "flex";
      if (isVisible(getEl("editLessonModal"))) {
        hideModal(getEl("editLessonModal"));
        return;
      }
      if (isVisible(getEl("lessonModal"))) {
        hideModal(getEl("lessonModal"));
        return;
      }
      if (isVisible(getEl("editTimetableModal"))) {
        state.isEditModalContext = false;
        state.editingTimetableClassId = null;
        hideModal(getEl("editTimetableModal"));
        return;
      }
      if (isVisible(getEl("timetableModal"))) {
        hideModal(getEl("timetableModal"));
      }
    });

    getEl("timetableLessonsTbody")?.addEventListener("click", (e) => {
      handleLessonTableActions(e, state.lessons, renderLessonsTable);
    });

    getEl("editTimetableLessonsTbody")?.addEventListener("click", (e) => {
      handleLessonTableActions(
        e,
        state.editLessons,
        renderEditLessonsTable,
        true,
      );
    });

    function handleLessonTableActions(e, lessonList, renderFn, isEditContext) {
      const editBtn = e.target.closest(".edit-lesson");
      const deleteBtn = e.target.closest(".delete-lesson");
      if (!editBtn && !deleteBtn) return;

      const tr = e.target.closest("tr");
      if (!tr) return;

      const lessonId = tr.dataset.id;
      const rowIndex = Array.from(tr.parentNode.children).indexOf(tr);
      const targetIndex = lessonId
        ? lessonList.findIndex((lesson) => lesson.id === lessonId)
        : -1;

      // Prefer ID-based lookup; fall back to row index only for locally-added rows with no saved ID
      const index = targetIndex !== -1 ? targetIndex : lessonId ? -1 : rowIndex;

      if (index === -1 || !lessonList[index]) return;

      if (deleteBtn) {
        const removedLesson = lessonList[index];
        const removedLessonId = tr.dataset.id || removedLesson?.id;
        if (
          isEditContext &&
          removedLessonId &&
          removedLessonId !== "undefined"
        ) {
          state.deletedEditLessonIds.add(String(removedLessonId));
        }
        lessonList.splice(index, 1);
        renderFn();
        if (lessonList === state.lessons) {
          saveDraftToStorage(state.lessons);
        }
      }

      if (editBtn) {
        const lesson = lessonList[index];

        state.editingLessonIndex = index;
        state.editingLessonId = lesson.id || null;
        state.isEditModalContext = isEditContext;

        if (getEl("editLessonShowAllPeriods")) {
          getEl("editLessonShowAllPeriods").checked = false;
        }
        if (typeof updateCascadingDropdowns === "function") {
          updateCascadingDropdowns("editLesson");
        }

        populateEditFormValues(lesson);
        showModal(getEl("editLessonModal"));
      }
    }

    getEl("updateLessonBtn")?.addEventListener("click", () => {
      setTimetableModalFeedback("editLessonFeedback");
      if (
        state.editingLessonIndex === null ||
        state.editingLessonIndex === undefined
      ) {
        setTimetableModalFeedback(
          "editLessonFeedback",
          "No lesson is selected for editing. Close this window and choose a lesson row again.",
        );
        return;
      }

      const updatedData = extractLessonFormData("editLesson");

      const isValid = updatedData.is_break
        ? Boolean(updatedData.period_id)
        : Boolean(
            updatedData.day &&
            updatedData.subject_id &&
            updatedData.period_id &&
            updatedData.teacher_id,
          );

      if (!isValid) {
        const message = updatedData.is_break
          ? "Choose a period for this break or interval before updating the lesson."
          : "Complete the day, period, subject, and teacher before updating this lesson.";
        setTimetableModalFeedback("editLessonFeedback", message);
        showToast(message, "error");
        return;
      }

      const targetList = state.isEditModalContext
        ? state.editLessons
        : state.lessons;

      if (targetList[state.editingLessonIndex]) {
        targetList[state.editingLessonIndex] = {
          ...targetList[state.editingLessonIndex],
          ...updatedData,
        };
      }

      if (state.isEditModalContext) {
        renderEditLessonsTable();
      } else {
        renderLessonsTable();
        saveDraftToStorage(state.lessons);
      }

      hideModal(getEl("editLessonModal"));
      state.editingLessonIndex = null;
      state.editingLessonId = null;
    });

    function setupPeriodTimeDisplay(selectId, displayId) {
      const select = getEl(selectId);
      const display = getEl(displayId);

      if (!select || !display) return;

      select.addEventListener("change", () => {
        updatePeriodTimeLabel(select, display);
      });
    }

    function ensureDropdownOptionsExist(prefix) {
      const subjectSelect =
        getEl(`${prefix}SubjectSelect`) || getEl(`${prefix}Subject`);
      const teacherSelect =
        getEl(`${prefix}TeacherSelect`) || getEl(`${prefix}Teacher`);

      if (
        subjectSelect &&
        subjectSelect.options.length <= 1 &&
        state.lookups?.subjects
      ) {
        subjectSelect.innerHTML =
          `<option value="">Select option...</option>` +
          state.lookups.subjects
            .map(
              (s) =>
                `<option value="${escapeHTML(s.id)}">${escapeHTML(s.name)}</option>`,
            )
            .join("");
      }

      if (
        teacherSelect &&
        teacherSelect.options.length <= 1 &&
        state.lookups?.teachers
      ) {
        teacherSelect.innerHTML =
          `<option value="">Select option...</option>` +
          state.lookups.teachers
            .map(
              (t) =>
                `<option value="${escapeHTML(t.id)}">${escapeHTML(t.full_name || t.name)} (Staff ID: ${escapeHTML(getTeacherStaffId(t))})</option>`,
            )
            .join("");
      }
    }

    function populateEditFormValues(lesson) {
      const isBreak = Boolean(lesson.is_break);

      ensureDropdownOptionsExist("editLesson");

      const daySelect = getEl("editLessonDaySelect") || getEl("editLessonDay");
      const periodSelect =
        getEl("editLessonPeriodSelect") || getEl("editLessonPeriod");
      const subjectSelect =
        getEl("editLessonSubjectSelect") || getEl("editLessonSubject");
      const teacherSelect =
        getEl("editLessonTeacherSelect") || getEl("editLessonTeacher");
      const isBreakCheckbox =
        getEl("editLessonIsBreakCheckbox") || getEl("editLessonIsBreak");

      if (isBreakCheckbox) isBreakCheckbox.checked = isBreak;
      if (periodSelect) {
        if (
          lesson.period_id &&
          ![...periodSelect.options].some(
            (opt) => String(opt.value) === String(lesson.period_id),
          )
        ) {
          const savedPeriod = (state.lookups?.periods || []).find(
            (p) => String(p.id) === String(lesson.period_id),
          );
          if (savedPeriod) {
            const option = document.createElement("option");
            option.value = savedPeriod.id;
            option.dataset.time =
              formatPeriodTimeRange(savedPeriod) ||
              `${savedPeriod.start_time || ""} - ${savedPeriod.end_time || ""}`;
            option.textContent = `${formatPeriodOptionLabel(savedPeriod, true)} (Saved)`;
            periodSelect.appendChild(option);
          }
        }
        periodSelect.value = lesson.period_id || "";
      }

      if (daySelect) {
        daySelect.disabled = isBreak;
        daySelect.value = isBreak ? "All" : lesson.day || "Monday";
      }

      if (subjectSelect) {
        subjectSelect.disabled = isBreak;
        subjectSelect.value = isBreak ? "" : lesson.subject_id || "";
      }

      if (teacherSelect) {
        teacherSelect.disabled = isBreak;
        teacherSelect.value = isBreak ? "" : lesson.teacher_id || "";
      }

      const editTimeDisplay =
        getEl("editLessonTimeDisplay") || getEl("editTimeDisplay");
      updatePeriodTimeLabel(periodSelect, editTimeDisplay);
    }

    function extractLessonFormData(prefix) {
      const isBreak =
        getEl(`${prefix}IsBreakCheckbox`)?.checked ||
        getEl(`${prefix}IsBreak`)?.checked ||
        false;

      return {
        day: isBreak
          ? "All"
          : getEl(`${prefix}DaySelect`)?.value ||
            getEl(`${prefix}Day`)?.value ||
            "",
        period_id:
          getEl(`${prefix}PeriodSelect`)?.value ||
          getEl(`${prefix}Period`)?.value ||
          "",
        subject_id: isBreak
          ? null
          : getEl(`${prefix}SubjectSelect`)?.value ||
            getEl(`${prefix}Subject`)?.value ||
            null,
        teacher_id: isBreak
          ? null
          : getEl(`${prefix}TeacherSelect`)?.value ||
            getEl(`${prefix}Teacher`)?.value ||
            null,
        is_break: isBreak,
      };
    }

    getEl("timetableForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      setTimetableModalFeedback("createTimetableFeedback");

      const classId = getEl("timetableClassSelect")?.value;
      const yearId = getEl("timetableYearSelect")?.value;
      const statusVal = getEl("timetableStatusSelect")?.value || "Active";

      const missing = [
        !state.schoolId && "school context",
        !classId && "class",
        !yearId && "academic year",
        state.lessons.length === 0 && "at least one lesson",
      ].filter(Boolean);
      if (missing.length) {
        const message = `Cannot create the timetable yet. Add ${missing.join(", ")}.`;
        setTimetableModalFeedback("createTimetableFeedback", message);
        showToast(message, "error");
        return;
      }

      const invalidLesson = state.lessons.find((lesson) =>
        lesson.is_break
          ? !lesson.period_id
          : !lesson.day ||
            !lesson.period_id ||
            !lesson.subject_id ||
            !lesson.teacher_id,
      );
      if (invalidLesson) {
        const lessonNumber = state.lessons.indexOf(invalidLesson) + 1;
        const message = invalidLesson.is_break
          ? `Lesson ${lessonNumber} is a break or interval without a period. Edit that row and choose a period.`
          : `Lesson ${lessonNumber}${invalidLesson.day ? ` (${invalidLesson.day})` : ""} is missing its day, period, subject, or teacher. Edit that row before saving.`;
        setTimetableModalFeedback("createTimetableFeedback", message);
        showToast(message, "error");
        return;
      }

      const submitBtn = getEl("timetableForm")?.querySelector(
        'button[type="submit"]',
      );
      const originalBtnText = submitBtn ? submitBtn.innerHTML : "Save";

      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = `Saving...`;
      }

      const payload = {
        p_timetable_id: state.timetableId || null,
        p_school_id: state.schoolId,
        p_class_id: classId,
        p_academic_year_id: yearId,
        p_status: statusVal,
        p_lessons: state.lessons.map((l) => ({
          day_of_week: l.is_break ? "All" : l.day,
          period_id: l.period_id,
          is_break: l.is_break || false,
          subject_id: l.is_break ? null : l.subject_id,
          teacher_id: l.is_break ? null : l.teacher_id,
        })),
      };

      try {
        const { error } = await supabaseClient.rpc(
          "save_timetable_with_lessons",
          payload,
        );
        if (error) throw error;

        showToast("Timetable created successfully!", "success");

        state.lessons = [];
        clearDraftStorage();

        hideModal(getEl("timetableModal"));
        resetForm("timetableForm");
        await loadTimetables();
      } catch (err) {
        const message = formatTimetableErrorMessage(
          err,
          "Failed to save timetable.",
        );
        const details = err?.details || err?.hint || err?.message;
        setTimetableModalFeedback(
          "createTimetableFeedback",
          details && details !== message
            ? `${message}\nDatabase detail: ${details}`
            : message,
        );
        showToast(message, "error");
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.innerHTML = originalBtnText;
        }
      }
    });

    getEl("editTimetableForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();

      if (!state.editingTimetableId || !state.schoolId) {
        const message =
          "Timetable or school details are missing. Close this form, refresh the page, and try again.";
        setTimetableModalFeedback("editTimetableFeedback", message);
        showToast(message, "error");
        return;
      }

      const statusVal = getEl("editTimetableStatusSelect")?.value || "Active";

      const hasStatusChanged =
        statusVal !== (state.initialEditStatus || "Active");
      const currentLessonsJSON = JSON.stringify(state.editLessons);
      const initialLessonsJSON = JSON.stringify(state.initialEditLessons || []);
      const hasLessonsChanged = currentLessonsJSON !== initialLessonsJSON;
      const deletedLessonIds = new Set(
        [...state.deletedEditLessonIds].map((lessonId) => String(lessonId)),
      );
      const lessonsToSave = state.editLessons.filter(
        (lesson) => !deletedLessonIds.has(String(lesson.id)),
      );

      setTimetableModalFeedback("editTimetableFeedback");
      if (!hasStatusChanged && !hasLessonsChanged) {
        setTimetableModalFeedback(
          "editTimetableFeedback",
          "No changes detected. Change the status or edit the lesson list before updating.",
          "info",
        );
        showToast("No changes detected.", "info");
        return;
      }

      if (hasLessonsChanged && lessonsToSave.length === 0) {
        const message =
          "Please add at least one lesson before updating the timetable.";
        setTimetableModalFeedback("editTimetableFeedback", message);
        showToast(message, "error");
        return;
      }

      const invalidLesson = lessonsToSave.find((lesson) =>
        lesson.is_break
          ? !lesson.period_id
          : !lesson.day ||
            !lesson.period_id ||
            !lesson.subject_id ||
            !lesson.teacher_id,
      );
      if (invalidLesson) {
        const lessonNumber = lessonsToSave.indexOf(invalidLesson) + 1;
        const message = invalidLesson.is_break
          ? `Lesson ${lessonNumber} is a break or interval without a period. Edit that row and choose a period.`
          : `Lesson ${lessonNumber}${invalidLesson.day ? ` (${invalidLesson.day})` : ""} is missing its day, period, subject, or teacher. Edit that row before updating.`;
        setTimetableModalFeedback("editTimetableFeedback", message);
        showToast(message, "error");
        return;
      }

      const payload = {
        p_timetable_id: state.editingTimetableId,
        p_school_id: state.schoolId,
        p_status: statusVal,
        p_lessons: lessonsToSave.map((l) => ({
          id: l.id && l.id.includes("-") ? l.id : null,
          day_of_week: l.is_break ? "All" : l.day,
          period_id: l.period_id,
          is_break: l.is_break || false,
          subject_id: l.is_break ? null : l.subject_id,
          teacher_id: l.is_break ? null : l.teacher_id,
          status: l.status || "Active",
        })),
      };

      const statusOnlyChange = hasStatusChanged && !hasLessonsChanged;
      const rpcName = statusOnlyChange
        ? "set_timetable_status"
        : "update_timetable_with_lessons";
      const rpcPayload = statusOnlyChange
        ? {
            p_timetable_id: state.editingTimetableId,
            p_status: statusVal,
          }
        : payload;

      const submitBtn = getEl("editTimetableForm")?.querySelector(
        "button[type='submit']",
      );
      const originalBtnText = submitBtn ? submitBtn.innerHTML : "Update";

      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Updating...";
      }

      try {
        const { error } = await supabaseClient.rpc(rpcName, rpcPayload);

        if (error) {
          let customMessage = error.message;

          if (customMessage.includes("Failed to update timetable:")) {
            customMessage = customMessage
              .replace("Failed to update timetable:", "")
              .trim();
          }

          if (
            error.code === "23P02" ||
            customMessage.includes("Teacher Conflict")
          ) {
            const message =
              "Teacher conflict: this teacher is already booked for another class during this period. Choose a different teacher or time.";
            setTimetableModalFeedback(
              "editTimetableFeedback",
              `${message}\nDatabase detail: ${customMessage}`,
            );
            showToast(message, "error");
            return;
          }

          if (
            error.code === "23P03" ||
            customMessage.includes("Invalid lesson")
          ) {
            const message =
              "Assignment error: this teacher is not actively assigned to teach this subject for this class. Check the teacher assignment or select a different teacher.";
            setTimetableModalFeedback(
              "editTimetableFeedback",
              `${message}\nDatabase detail: ${customMessage}`,
            );
            showToast(message, "error");
            return;
          }

          const message = formatTimetableErrorMessage(
            error,
            "Failed to update timetable.",
          );
          const details = error.details || error.hint || error.message;
          setTimetableModalFeedback(
            "editTimetableFeedback",
            details && details !== message
              ? `${message}\nDatabase detail: ${details}`
              : message,
          );
          showToast(message, "error");
          return;
        }

        showToast("Timetable updated successfully!", "success");

        state.editLessons = [];
        state.initialEditLessons = [];
        state.deletedEditLessonIds = new Set();
        state.editingTimetableId = null;
        state.editingTimetableClassId = null;
        state.isEditModalContext = false;
        clearDraftStorage();

        hideModal(getEl("editTimetableModal"));
        await loadTimetables();
      } catch (err) {
        const message = `Could not update timetable: ${err?.message || err?.details || "Unknown database or network error."}`;
        setTimetableModalFeedback("editTimetableFeedback", message);
        showToast(message, "error");
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.innerHTML = originalBtnText;
        }
      }
    });
    setupPeriodTimeDisplay("addLessonPeriod", "addLessonTimeDisplay");
    setupPeriodTimeDisplay("editLessonPeriod", "editLessonTimeDisplay");

    getEl("downloadTimetableTemplateBtn")?.addEventListener(
      "click",
      downloadTimetableImportTemplate,
    );
    const importBtn = getEl("importTimetableCsvBtn");
    const importFileInput = getEl("timetableImportFile");
    importBtn?.addEventListener("click", () => importFileInput?.click());
    importFileInput?.addEventListener("change", async () => {
      const file = importFileInput.files?.[0];
      importFileInput.value = "";
      if (!file) return;

      importBtn.disabled = true;
      importBtn.innerHTML =
        '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Preparing preview...';
      try {
        await importTimetablesFromCsv(file);
      } catch (err) {
        if (err?.code || err?.status || err?.statusCode) {
          showToast(
            formatTimetableErrorMessage(err, "Failed to import timetable CSV."),
            "error",
          );
        } else {
          showToast(err?.message || "Could not import this CSV file.", "error");
        }
      } finally {
        importBtn.disabled = false;
        importBtn.innerHTML =
          '<i class="fa-solid fa-file-import"></i> Import CSV';
      }
    });
  }

  async function downloadTimetableImportTemplate() {
    const btn = getEl("downloadTimetableTemplateBtn");
    const originalHtml = btn ? btn.innerHTML : "";
    if (btn) {
      btn.disabled = true;
      btn.innerHTML =
        '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Preparing...';
    }

    let templateData = null;
    let usedFallback = false;
    try {
      if (!state.schoolId) {
        await fetchUserProfileAndSchool();
      }
      await ensureDropdownDataLoaded();
      templateData = buildTimetableTemplateData({
        ...state.lookups,
        teacherAssignments: state.teacherAssignments,
      });
    } catch (err) {
      console.warn(
        "Could not build smart timetable template; using fallback:",
        err,
      );
      usedFallback = true;
      templateData = buildTimetableTemplateData();
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML =
          originalHtml || '<i class="fa-solid fa-download"></i> Template';
      }
    }

    const csv = templateData.lines
      .map((line) =>
        line.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(","),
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

    showToast(
      usedFallback
        ? "Could not load school records; downloaded a basic CSV template instead."
        : `Downloaded timetable template for ${templateData.yearLabel} (${templateData.classCount} class${templateData.classCount === 1 ? "" : "es"}).`,
      usedFallback ? "info" : "success",
    );
  }

  function showTimetableImportPreview(initialGroups, lookups, onConfirmImport) {
    const modal = getEl("timetableImportPreviewModal");
    const summary = getEl("timetableImportPreviewSummary");
    const errorBanner = getEl("timetableImportPreviewError");
    const body = getEl("timetableImportPreviewBody");
    const addGroupButton = getEl("addTimetablePreviewGroupBtn");
    const cancelButton = getEl("cancelTimetableImportBtn");
    const closeButton = getEl("closeTimetableImportPreviewBtn");
    const confirmButton = getEl("confirmTimetableImportBtn");

    if (
      !modal ||
      !summary ||
      !body ||
      !cancelButton ||
      !closeButton ||
      !confirmButton
    ) {
      return Promise.resolve(null);
    }

    const naturalCompare = (a, b) =>
      String(a || "").localeCompare(String(b || ""), undefined, {
        numeric: true,
        sensitivity: "base",
      });

    const sortedClasses = [...(lookups.classes || [])].sort((a, b) =>
      naturalCompare(a.name, b.name),
    );
    const sortedYears = [...(lookups.years || [])].sort((a, b) =>
      naturalCompare(b.year_label, a.year_label),
    );
    const sortedSubjects = [...(lookups.subjects || [])].sort((a, b) =>
      naturalCompare(a.name, b.name),
    );
    const sortedTeachers = [...(lookups.teachers || [])].sort((a, b) =>
      naturalCompare(a.full_name, b.full_name),
    );
    const maps = buildTimetableImportLookupMaps(lookups);
    const defaultYearId = sortedYears[0]?.id ? String(sortedYears[0].id) : "";

    const editableGroups = (initialGroups || []).map((group) => ({
      ...group,
      lessons: (group.lessons || []).map((l) => ({ ...l })),
    }));
    let removedCount = 0;
    let isSubmitting = false;

    const clearValidationError = () => {
      if (errorBanner) {
        errorBanner.hidden = true;
        errorBanner.textContent = "";
      }
      body
        .querySelectorAll(".is-invalid")
        .forEach((el) => el.classList.remove("is-invalid"));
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
        if (issue.groupIndex < 0 || !issue.field) return;
        const selector =
          issue.itemIndex >= 0
            ? `[data-group-index="${issue.groupIndex}"][data-item-index="${issue.itemIndex}"][data-field="${issue.field}"]`
            : `[data-group-index="${issue.groupIndex}"][data-field="${issue.field}"]`;
        const el = body.querySelector(selector);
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
      const totalRows = editableGroups.reduce(
        (sum, g) => sum + g.lessons.length,
        0,
      );
      const notes = removedCount
        ? ` ${removedCount} removed from preview.`
        : "";
      summary.textContent =
        `${editableGroups.length} timetable(s), ${totalRows} lesson/break row(s).` +
        notes +
        " Edit any field below, then click Import Timetables to validate and save.";
      confirmButton.disabled = isSubmitting || editableGroups.length === 0;
    };

    const populateSelectElement = (
      select,
      options,
      selectedValue,
      unmatchedLabel,
      placeholder,
    ) => {
      select.replaceChildren();
      if (unmatchedLabel) {
        select.add(
          new Option(`${unmatchedLabel} (not found)`, "__unmatched__"),
        );
      } else if (placeholder) {
        select.add(new Option(placeholder, ""));
      }
      options.forEach((opt) => {
        select.add(new Option(opt.label, opt.value));
      });
      select.value = unmatchedLabel ? "__unmatched__" : selectedValue || "";
    };

    const renderPreviewRows = (focusGroupIndex = null) => {
      body.replaceChildren();
      clearValidationError();

      if (editableGroups.length === 0) {
        const emptyTr = document.createElement("tr");
        const emptyTd = document.createElement("td");
        emptyTd.colSpan = 6;
        emptyTd.className = "timetable-import-preview-empty";
        emptyTd.textContent =
          'No timetables left to import. Click "Add Timetable" below or Cancel to choose another CSV.';
        emptyTr.append(emptyTd);
        body.append(emptyTr);
        updateSummaryAndConfirmState();
        return;
      }

      editableGroups.forEach((group, groupIndex) => {
        const tr = document.createElement("tr");

        const classTd = document.createElement("td");
        const classSelect = document.createElement("select");
        classSelect.className =
          "timetable-import-preview-select timetable-import-preview-select--meta";
        classSelect.setAttribute(
          "aria-label",
          `Timetable ${groupIndex + 1} class`,
        );
        classSelect.dataset.groupIndex = String(groupIndex);
        classSelect.dataset.field = "classId";
        populateSelectElement(
          classSelect,
          sortedClasses.map((c) => ({ value: String(c.id), label: c.name })),
          group.classId,
          group.classId ? "" : group.classUnmatchedLabel,
          "Select Class",
        );
        classTd.append(classSelect);
        tr.append(classTd);

        const yearTd = document.createElement("td");
        const yearSelect = document.createElement("select");
        yearSelect.className =
          "timetable-import-preview-select timetable-import-preview-select--meta";
        yearSelect.setAttribute(
          "aria-label",
          `Timetable ${groupIndex + 1} academic year`,
        );
        yearSelect.dataset.groupIndex = String(groupIndex);
        yearSelect.dataset.field = "academicYearId";
        populateSelectElement(
          yearSelect,
          sortedYears.map((y) => ({
            value: String(y.id),
            label: y.year_label,
          })),
          group.academicYearId,
          group.academicYearId ? "" : group.academicYearUnmatchedLabel,
          "Select Year",
        );
        yearTd.append(yearSelect);
        tr.append(yearTd);

        const statusTd = document.createElement("td");
        const statusSelect = document.createElement("select");
        statusSelect.className =
          "timetable-import-preview-select timetable-import-preview-select--meta";
        statusSelect.setAttribute(
          "aria-label",
          `Timetable ${groupIndex + 1} status`,
        );
        statusSelect.dataset.groupIndex = String(groupIndex);
        statusSelect.dataset.field = "status";
        if (group.statusConflict) {
          populateSelectElement(
            statusSelect,
            [
              { value: "Active", label: "Active" },
              { value: "Inactive", label: "Inactive" },
            ],
            "__unmatched__",
            `Mixed (${group.statusConflict})`,
            "",
          );
        } else {
          populateSelectElement(
            statusSelect,
            [
              { value: "Active", label: "Active" },
              { value: "Inactive", label: "Inactive" },
            ],
            group.status === "Active" || group.status === "Inactive"
              ? group.status
              : "__unmatched__",
            group.status === "__invalid__" ? group.statusInvalidLabel : "",
            "",
          );
        }
        statusSelect.addEventListener("change", () => {
          statusSelect.classList.remove("is-invalid");
          if (errorBanner) errorBanner.hidden = true;
          group.statusConflict = "";
          group.statusInvalidLabel = "";
          group.status =
            statusSelect.value === "__unmatched__" ? "" : statusSelect.value;
        });
        statusTd.append(statusSelect);
        tr.append(statusTd);

        const lessonsTd = document.createElement("td");
        const lessonsWrap = document.createElement("div");
        lessonsWrap.className = "timetable-import-preview-items";
        lessonsWrap.dataset.groupIndex = String(groupIndex);
        lessonsWrap.dataset.field = "lessons";

        const countTd = document.createElement("td");
        countTd.className = "timetable-import-preview-count";
        const refreshCount = () => {
          const breakCount = group.lessons.filter((l) => l.isBreak).length;
          const regularCount = group.lessons.length - breakCount;
          countTd.textContent = `${regularCount} lesson${regularCount === 1 ? "" : "s"}, ${breakCount} break${breakCount === 1 ? "" : "s"}`;
        };

        const renderGroupLessons = (focusItemIndex = null) => {
          lessonsWrap.replaceChildren();
          const selectedClass = group.classId
            ? maps.classesById.get(group.classId) || null
            : null;
          const filteredPeriods = selectedClass
            ? filterPeriodsForClass(lookups.periods || [], selectedClass)
            : sortPeriodsChronologically(lookups.periods || []);
          const periodList = filteredPeriods.length
            ? filteredPeriods
            : sortPeriodsChronologically(lookups.periods || []);

          const classAssignments = group.classId
            ? getAssignmentsForTimetableClass(
                lookups.teacherAssignments || [],
                group.classId,
                group.academicYearId,
              )
            : [];
          const assignedSubjectIds = new Set(
            classAssignments.map((ta) => String(ta.subject_id || "")),
          );
          const groupSubjects = assignedSubjectIds.size
            ? sortedSubjects.filter((s) => assignedSubjectIds.has(String(s.id)))
            : sortedSubjects;

          if (group.lessons.length === 0) {
            const emptyNote = document.createElement("span");
            emptyNote.className = "timetable-import-preview-empty-items";
            emptyNote.textContent =
              "No lessons yet. Add a lesson/break row below.";
            lessonsWrap.append(emptyNote);
          } else {
            group.lessons.forEach((lesson, itemIndex) => {
              const itemRow = document.createElement("div");
              itemRow.className = "timetable-import-preview-item";

              const daySelect = document.createElement("select");
              daySelect.className = "timetable-import-preview-select";
              daySelect.setAttribute(
                "aria-label",
                `Timetable ${groupIndex + 1} row ${itemIndex + 1} day`,
              );
              daySelect.dataset.groupIndex = String(groupIndex);
              daySelect.dataset.itemIndex = String(itemIndex);
              daySelect.dataset.field = "day";
              if (lesson.isBreak) {
                populateSelectElement(
                  daySelect,
                  [{ value: "All", label: "All (Break)" }],
                  "All",
                  "",
                  "",
                );
                daySelect.disabled = true;
              } else {
                populateSelectElement(
                  daySelect,
                  TIMETABLE_WEEKDAYS.map((d) => ({ value: d, label: d })),
                  TIMETABLE_WEEKDAYS.includes(lesson.day) ? lesson.day : "",
                  lesson.day === "__invalid__" ? lesson.dayInvalidLabel : "",
                  "Select Day",
                );
                daySelect.disabled = false;
              }
              daySelect.addEventListener("change", () => {
                daySelect.classList.remove("is-invalid");
                if (errorBanner) errorBanner.hidden = true;
                lesson.dayInvalidLabel = "";
                lesson.day =
                  daySelect.value === "__unmatched__" ? "" : daySelect.value;
              });

              const periodSelect = document.createElement("select");
              periodSelect.className = "timetable-import-preview-select";
              periodSelect.setAttribute(
                "aria-label",
                `Timetable ${groupIndex + 1} row ${itemIndex + 1} period`,
              );
              periodSelect.dataset.groupIndex = String(groupIndex);
              periodSelect.dataset.itemIndex = String(itemIndex);
              periodSelect.dataset.field = "periodId";
              const periodOptions = [...periodList];
              if (
                lesson.periodId &&
                !periodOptions.some(
                  (p) => String(p.id) === String(lesson.periodId),
                )
              ) {
                const extraPeriod = maps.periodsById.get(
                  String(lesson.periodId),
                );
                if (extraPeriod) periodOptions.push(extraPeriod);
              }
              populateSelectElement(
                periodSelect,
                periodOptions.map((p) => ({
                  value: String(p.id),
                  label: formatPeriodOptionLabel(p, true),
                })),
                lesson.periodId,
                lesson.periodId ? "" : lesson.periodUnmatchedLabel,
                "Select Period",
              );
              periodSelect.addEventListener("change", () => {
                periodSelect.classList.remove("is-invalid");
                if (errorBanner) errorBanner.hidden = true;
                lesson.periodUnmatchedLabel = "";
                lesson.periodId =
                  periodSelect.value === "__unmatched__"
                    ? ""
                    : periodSelect.value;
              });

              const breakLabel = document.createElement("label");
              breakLabel.className = "timetable-import-preview-break-label";
              const breakCheckbox = document.createElement("input");
              breakCheckbox.type = "checkbox";
              breakCheckbox.checked = Boolean(lesson.isBreak);
              breakCheckbox.setAttribute(
                "aria-label",
                `Timetable ${groupIndex + 1} row ${itemIndex + 1} is break`,
              );
              breakCheckbox.dataset.groupIndex = String(groupIndex);
              breakCheckbox.dataset.itemIndex = String(itemIndex);
              breakCheckbox.dataset.field = "isBreak";
              const breakText = document.createElement("span");
              breakText.textContent = "Break";
              breakLabel.append(breakCheckbox, breakText);

              const subjectSelect = document.createElement("select");
              subjectSelect.className = "timetable-import-preview-select";
              subjectSelect.setAttribute(
                "aria-label",
                `Timetable ${groupIndex + 1} row ${itemIndex + 1} subject`,
              );
              subjectSelect.dataset.groupIndex = String(groupIndex);
              subjectSelect.dataset.itemIndex = String(itemIndex);
              subjectSelect.dataset.field = "subjectId";
              const subjectPool = [...groupSubjects];
              if (
                lesson.subjectId &&
                !subjectPool.some(
                  (s) => String(s.id) === String(lesson.subjectId),
                )
              ) {
                const extraSub = maps.subjectsById.get(
                  String(lesson.subjectId),
                );
                if (extraSub) subjectPool.push(extraSub);
              }
              populateSelectElement(
                subjectSelect,
                subjectPool.map((s) => ({
                  value: String(s.id),
                  label: s.name,
                })),
                lesson.isBreak ? "" : lesson.subjectId,
                lesson.isBreak || lesson.subjectId
                  ? ""
                  : lesson.subjectUnmatchedLabel,
                lesson.isBreak ? "— Break —" : "Select Subject",
              );
              subjectSelect.disabled = Boolean(lesson.isBreak);

              const teacherSelect = document.createElement("select");
              teacherSelect.className = "timetable-import-preview-select";
              teacherSelect.setAttribute(
                "aria-label",
                `Timetable ${groupIndex + 1} row ${itemIndex + 1} teacher`,
              );
              teacherSelect.dataset.groupIndex = String(groupIndex);
              teacherSelect.dataset.itemIndex = String(itemIndex);
              teacherSelect.dataset.field = "teacherId";
              const refreshTeacherOptions = () => {
                const matchingTeacherIds = new Set(
                  classAssignments
                    .filter(
                      (ta) =>
                        !lesson.subjectId ||
                        String(ta.subject_id) === String(lesson.subjectId),
                    )
                    .map((ta) => String(ta.teacher_id || "")),
                );
                const teacherPool = matchingTeacherIds.size
                  ? sortedTeachers.filter((t) =>
                      matchingTeacherIds.has(String(t.id)),
                    )
                  : sortedTeachers;
                if (
                  lesson.teacherId &&
                  !teacherPool.some(
                    (t) => String(t.id) === String(lesson.teacherId),
                  )
                ) {
                  const extraTeacher = maps.teachersById.get(
                    String(lesson.teacherId),
                  );
                  if (extraTeacher) teacherPool.push(extraTeacher);
                }
                populateSelectElement(
                  teacherSelect,
                  teacherPool.map((t) => {
                    const sid = extractTimetableTeacherStaffId(t);
                    return {
                      value: String(t.id),
                      label: sid
                        ? `${t.full_name} (${sid})`
                        : t.full_name || "Teacher",
                    };
                  }),
                  lesson.isBreak ? "" : lesson.teacherId,
                  lesson.isBreak || lesson.teacherId
                    ? ""
                    : lesson.teacherUnmatchedLabel,
                  lesson.isBreak ? "— Break —" : "Select Teacher",
                );
                teacherSelect.disabled = Boolean(lesson.isBreak);
              };
              refreshTeacherOptions();

              subjectSelect.addEventListener("change", () => {
                subjectSelect.classList.remove("is-invalid");
                if (errorBanner) errorBanner.hidden = true;
                lesson.subjectUnmatchedLabel = "";
                lesson.subjectId =
                  subjectSelect.value === "__unmatched__"
                    ? ""
                    : subjectSelect.value;

                // Auto-select assigned teacher when a single active assignment exists for (class, subject)
                if (group.classId && lesson.subjectId) {
                  const matches = classAssignments.filter(
                    (ta) => String(ta.subject_id) === String(lesson.subjectId),
                  );
                  if (matches.length === 1 && matches[0].teacher_id) {
                    lesson.teacherId = String(matches[0].teacher_id);
                    lesson.teacherUnmatchedLabel = "";
                  }
                }
                refreshTeacherOptions();
              });

              teacherSelect.addEventListener("change", () => {
                teacherSelect.classList.remove("is-invalid");
                if (errorBanner) errorBanner.hidden = true;
                lesson.teacherUnmatchedLabel = "";
                lesson.teacherId =
                  teacherSelect.value === "__unmatched__"
                    ? ""
                    : teacherSelect.value;
              });

              breakCheckbox.addEventListener("change", () => {
                if (isSubmitting) return;
                lesson.isBreak = breakCheckbox.checked;
                if (lesson.isBreak) {
                  lesson.day = "All";
                  lesson.subjectId = "";
                  lesson.subjectUnmatchedLabel = "";
                  lesson.teacherId = "";
                  lesson.teacherUnmatchedLabel = "";
                } else {
                  lesson.day = "Monday";
                }
                clearValidationError();
                renderGroupLessons();
                refreshCount();
                updateSummaryAndConfirmState();
              });

              const removeItemBtn = document.createElement("button");
              removeItemBtn.type = "button";
              removeItemBtn.className = "timetable-import-preview-icon-btn";
              removeItemBtn.title = "Remove lesson";
              removeItemBtn.setAttribute(
                "aria-label",
                `Remove row ${itemIndex + 1}`,
              );
              removeItemBtn.innerHTML =
                '<i class="fa-solid fa-trash-can" aria-hidden="true"></i>';
              removeItemBtn.addEventListener("click", () => {
                if (isSubmitting) return;
                group.lessons.splice(itemIndex, 1);
                clearValidationError();
                renderGroupLessons();
                refreshCount();
                updateSummaryAndConfirmState();
              });

              itemRow.append(
                daySelect,
                periodSelect,
                breakLabel,
                subjectSelect,
                teacherSelect,
                removeItemBtn,
              );
              lessonsWrap.append(itemRow);
            });
          }

          const addLessonRowBtn = document.createElement("button");
          addLessonRowBtn.type = "button";
          addLessonRowBtn.className = "timetable-import-preview-add-item";
          addLessonRowBtn.innerHTML =
            '<i class="fa-solid fa-plus" aria-hidden="true"></i> Add Lesson';
          addLessonRowBtn.addEventListener("click", () => {
            if (isSubmitting) return;
            group.lessons.push({
              day: "Monday",
              dayInvalidLabel: "",
              periodId: "",
              periodUnmatchedLabel: "",
              isBreak: false,
              subjectId: "",
              subjectUnmatchedLabel: "",
              teacherId: "",
              teacherUnmatchedLabel: "",
            });
            clearValidationError();
            renderGroupLessons(group.lessons.length - 1);
            refreshCount();
            updateSummaryAndConfirmState();
          });
          lessonsWrap.append(addLessonRowBtn);

          if (focusItemIndex !== null) {
            const focusEl = lessonsWrap.querySelector(
              `[data-group-index="${groupIndex}"][data-item-index="${focusItemIndex}"][data-field="day"]`,
            );
            focusEl?.focus?.();
          }
        };

        classSelect.addEventListener("change", () => {
          classSelect.classList.remove("is-invalid");
          if (errorBanner) errorBanner.hidden = true;
          group.classUnmatchedLabel = "";
          group.classId =
            classSelect.value === "__unmatched__" ? "" : classSelect.value;
          renderGroupLessons();
        });

        yearSelect.addEventListener("change", () => {
          yearSelect.classList.remove("is-invalid");
          if (errorBanner) errorBanner.hidden = true;
          group.academicYearUnmatchedLabel = "";
          group.academicYearId =
            yearSelect.value === "__unmatched__" ? "" : yearSelect.value;
          renderGroupLessons();
        });

        renderGroupLessons();
        lessonsTd.append(lessonsWrap);
        tr.append(lessonsTd);

        refreshCount();
        tr.append(countTd);

        const actionTd = document.createElement("td");
        actionTd.style.textAlign = "right";
        const removeGroupBtn = document.createElement("button");
        removeGroupBtn.type = "button";
        removeGroupBtn.className = "timetable-import-preview-icon-btn";
        removeGroupBtn.title = "Remove timetable from import";
        removeGroupBtn.setAttribute(
          "aria-label",
          `Remove timetable ${groupIndex + 1} from import`,
        );
        removeGroupBtn.innerHTML =
          '<i class="fa-solid fa-xmark" aria-hidden="true"></i>';
        removeGroupBtn.addEventListener("click", () => {
          if (isSubmitting) return;
          editableGroups.splice(groupIndex, 1);
          removedCount += 1;
          renderPreviewRows();
        });
        actionTd.append(removeGroupBtn);
        tr.append(actionTd);

        body.append(tr);
      });

      updateSummaryAndConfirmState();

      if (focusGroupIndex !== null) {
        const target = body.querySelector(
          `[data-group-index="${focusGroupIndex}"][data-field="classId"]`,
        );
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

    confirmButton.textContent = "Import Timetables";
    if (addGroupButton) addGroupButton.disabled = false;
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
        confirmButton.disabled = submitting || editableGroups.length === 0;
        if (addGroupButton) addGroupButton.disabled = submitting;
        cancelButton.disabled = submitting;
        closeButton.disabled = submitting;
        confirmButton.innerHTML = submitting
          ? '<i class="fa-solid fa-spinner fa-spin"></i> Validating & Importing...'
          : "Import Timetables";
      };

      if (addGroupButton) {
        addGroupButton.onclick = () => {
          if (isSubmitting) return;
          const lastGroup = editableGroups[editableGroups.length - 1];
          editableGroups.push({
            classId: "",
            classUnmatchedLabel: "",
            academicYearId: lastGroup?.academicYearId || defaultYearId,
            academicYearUnmatchedLabel: "",
            status: "Active",
            statusInvalidLabel: "",
            statusConflict: "",
            lessons: [
              {
                day: "Monday",
                dayInvalidLabel: "",
                periodId: "",
                periodUnmatchedLabel: "",
                isBreak: false,
                subjectId: "",
                subjectUnmatchedLabel: "",
                teacherId: "",
                teacherUnmatchedLabel: "",
              },
            ],
          });
          renderPreviewRows(editableGroups.length - 1);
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
          const outcome = await onConfirmImport(editableGroups);
          if (outcome?.ok) {
            finish(outcome.result ?? true);
            return;
          }
          setSubmitting(false);
          showValidationError(
            outcome?.issues?.length
              ? outcome.issues
              : [
                  {
                    groupIndex: -1,
                    itemIndex: -1,
                    field: "",
                    message: outcome?.message || "Import validation failed.",
                  },
                ],
          );
        } catch (err) {
          setSubmitting(false);
          const msg =
            err?.code || err?.status || err?.statusCode
              ? formatTimetableErrorMessage(
                  err,
                  "Failed to validate or import timetables.",
                )
              : err?.message ||
                "Could not validate or import these timetables.";
          showValidationError([
            { groupIndex: -1, itemIndex: -1, field: "", message: msg },
          ]);
        }
      };

      modal.onmousedown = (event) => {
        backdropMouseDown = event.target === modal;
      };
      modal.onclick = (event) => {
        if (!isSubmitting && backdropMouseDown && event.target === modal)
          finish(null);
        backdropMouseDown = false;
      };
      modal.onkeydown = (event) => {
        if (!isSubmitting && event.key === "Escape") finish(null);
      };

      confirmButton.focus();
    });
  }

  async function importTimetablesFromCsv(file) {
    if (file.size > 5 * 1024 * 1024) {
      throw new Error("Choose a CSV file smaller than 5 MB.");
    }

    const parsedRows = parseTimetableCsv(await file.text());
    if (parsedRows.length < 2) {
      throw new Error("The CSV has no timetable rows to import.");
    }

    if (!state.schoolId) {
      await fetchUserProfileAndSchool();
    }
    if (!state.schoolId) {
      throw new Error("Failed to authenticate school context.");
    }

    dropdownDataLoaded = false;
    await ensureDropdownDataLoaded();

    const lookups = {
      ...state.lookups,
      teacherAssignments: state.teacherAssignments,
    };
    const previewGroups = buildTimetableImportGroupsFromCsv(
      parsedRows[0],
      parsedRows.slice(1),
      lookups,
    );

    await showTimetableImportPreview(
      previewGroups,
      lookups,
      async (editedGroups) => {
        const [ttRes, assignRes] = await Promise.all([
          supabaseClient
            .from("timetables")
            .select("id, class_id, academic_year_id, status")
            .eq("school_id", state.schoolId),
          supabaseClient
            .from("teacher_assignments")
            .select("id, teacher_id, class_id, subject_id, academic_year_id")
            .eq("school_id", state.schoolId)
            .eq("status", "active"),
        ]);

        const failedLookup = [ttRes, assignRes].find((r) => r.error);
        if (failedLookup) throw failedLookup.error;

        const activeTimetableIds = (ttRes.data || [])
          .filter(
            (timetable) =>
              String(timetable.status || "")
                .trim()
                .toLowerCase() === "active",
          )
          .map((timetable) => timetable.id)
          .filter(Boolean);
        const lessonsRes = activeTimetableIds.length
          ? await supabaseClient
              .from("timetable_lessons")
              .select(
                "id, timetable_id, day_of_week, period_id, teacher_id, is_break",
              )
              .eq("school_id", state.schoolId)
              .in("timetable_id", activeTimetableIds)
          : { data: [], error: null };
        if (lessonsRes.error) throw lessonsRes.error;

        const freshAssignments = assignRes.data || state.teacherAssignments;
        state.teacherAssignments = freshAssignments;

        const resolution = validateAndResolveTimetableImportGroups(
          editedGroups,
          {
            ...state.lookups,
            teacherAssignments: freshAssignments,
            existingTimetables: ttRes.data || [],
            existingLessons: lessonsRes.data || [],
          },
        );

        if (!resolution.valid) {
          return { ok: false, issues: resolution.issues };
        }

        let created = 0;
        let skipped = resolution.skippedCount;
        const failures = [];
        let nextImportIndex = 0;
        const importWorkerCount = Math.min(2, resolution.toCreate.length);
        await Promise.all(
          Array.from({ length: importWorkerCount }, async () => {
            while (nextImportIndex < resolution.toCreate.length) {
              const item = resolution.toCreate[nextImportIndex++];
              let error = null;
              try {
                ({ error } = await supabaseClient.rpc(
                  "save_timetable_with_lessons",
                  {
                    p_timetable_id: null,
                    p_school_id: state.schoolId,
                    p_class_id: item.classObj.id,
                    p_academic_year_id: item.yearObj.id,
                    p_status: item.status,
                    p_lessons: item.lessons,
                  },
                ));
              } catch (requestError) {
                error = requestError;
              }
              if (!error) {
                created += 1;
              } else if (
                String(error.code || "") === "23505" ||
                String(error.message || "")
                  .toLowerCase()
                  .includes("duplicate key")
              ) {
                skipped += 1;
              } else {
                failures.push(
                  `${item.classObj.name} (${item.yearObj.year_label}): ${formatTimetableErrorMessage(error, "Failed to save timetable.")}`,
                );
              }
            }
          }),
        );

        if (created === 0 && skipped === 0 && failures.length) {
          return { ok: false, message: failures[0] };
        }

        await loadTimetables();
        updateCascadingDropdowns("addLesson");

        if (failures.length) {
          showToast(
            `Imported ${created} timetable(s); skipped ${skipped}. ${failures[0]}`,
            "error",
          );
        } else {
          const skippedNote = skipped ? `; skipped ${skipped} existing` : "";
          showToast(
            `Imported ${created} timetable${created === 1 ? "" : "s"}${skippedNote}.`,
            "success",
          );
        }
        return { ok: true, result: { created, skipped, failures } };
      },
    );
  }

  function formatTimetableErrorMessage(
    error,
    fallback = "Something went wrong. Please try again.",
  ) {
    const code = String(error?.code || "").toUpperCase();
    const rawMessage = String(error?.message || "")
      .replace("Failed to update timetable:", "")
      .trim();
    const diagnostic =
      `${rawMessage} ${error?.details || ""} ${error?.hint || ""}`.toLowerCase();

    if (
      code === "23505" ||
      diagnostic.includes("timetables_class_id_academic_year_id_key") ||
      diagnostic.includes("duplicate key value violates unique constraint")
    ) {
      return "A timetable already exists for this class and academic year. Edit the existing timetable instead.";
    }
    if (
      /school.{0,30}inactive|inactive.{0,30}school|school is not active/.test(
        diagnostic,
      )
    ) {
      return "This school is inactive. You cannot make changes until the school is reactivated.";
    }
    if (
      code === "42501" ||
      /row-level security|permission denied|insufficient privilege|not authorized|unauthorized/.test(
        diagnostic,
      )
    ) {
      return "You do not have permission to perform this action on timetables.";
    }
    if (
      /failed to fetch|network|timeout|timed out|canceling statement/.test(
        diagnostic,
      )
    ) {
      return "The request timed out or could not connect. Please try again.";
    }
    return rawMessage || fallback;
  }

  async function copyTimetableToActiveYear(timetableId, button) {
    if (!supabaseClient) {
      showToast("Database connection is unavailable.", "error");
      return;
    }

    const originalTitle = button?.title || "Copy to active academic year";
    if (button) {
      button.disabled = true;
      button.title = "Copying timetable...";
    }

    try {
      const { data, error } = await supabaseClient.rpc(
        "copy_timetable_to_active_year",
        { p_timetable_id: timetableId },
      );
      if (error) throw error;

      const result = Array.isArray(data) ? data[0] : data;
      if (!result?.timetable_id) {
        throw new Error("The copy completed without returning a timetable.");
      }

      const replacedCount = Number(result.replaced_timetables || 0);
      const lessonCount = Number(result.copied_lessons || 0);
      const replacedMessage = replacedCount
        ? ` Marked ${replacedCount} existing timetable${replacedCount === 1 ? "" : "s"} inactive.`
        : "";
      showToast(
        `Timetable copied with ${lessonCount} lesson${lessonCount === 1 ? "" : "s"}.${replacedMessage}`,
        "success",
      );
      await loadTimetables();
    } catch (err) {
      console.error("Failed to copy timetable:", err.message);
      showToast(
        formatTimetableErrorMessage(err, "Failed to copy timetable."),
        "error",
      );
    } finally {
      if (button) {
        button.disabled = false;
        button.title = originalTitle;
      }
    }
  }
  async function initApp() {
    const tbody = getEl("timetablesTableBody");
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="4" class="tt-empty-cell"><i class="fa-solid fa-spinner fa-spin" style="margin-right: 0.5rem;"></i>Loading timetables...</td></tr>`;
    }
    bindEvents();
    window.bindPageRefreshButton?.("refreshTimetablesBtn", async () => {
      await loadTimetableFilterLookups();
      await loadTimetables();
    });
    await fetchUserProfileAndSchool();
    if (state.schoolId) {
      await loadTimetableFilterLookups();
      await loadTimetables();
      bindCascadingEvents();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initApp);
  } else {
    initApp();
  }

  let cachedTimetables = [];

  function summarizeTimetableRows(list = []) {
    let total = 0;
    let active = 0;
    const classes = new Set();

    for (const item of list) {
      total += 1;
      if (
        String(item?.status || "")
          .trim()
          .toLowerCase() === "active"
      ) {
        active += 1;
      }
      if (item?.classes?.id) classes.add(String(item.classes.id));
      else if (item?.classes?.name)
        classes.add(String(item.classes.name).trim());
    }

    return {
      total,
      active,
      inactive: Math.max(0, total - active),
      classCount: classes.size,
    };
  }

  function updateTimetableScopeChip(yearLabel = "") {
    const chip = getEl("timetableScopeChip");
    if (!chip) return;
    const parts = [];
    if (yearLabel && !/^(?:all\s|no\s)/i.test(yearLabel)) {
      parts.push(yearLabel);
    }
    if (isReadOnlyViewer()) {
      parts.push("Read-Only");
    }
    chip.textContent = parts.join(" · ");
    chip.hidden = parts.length === 0;
  }

  function updateTimetableSummaryKpis(filteredList = []) {
    const summary = summarizeTimetableRows(filteredList);
    const loadedCount = Array.isArray(cachedTimetables)
      ? cachedTimetables.length
      : 0;
    const yearLabel =
      getEl("academicYearFilter")?.selectedOptions?.[0]?.textContent?.trim() ||
      "";

    const totalEl = getEl("ttKpiTotal");
    const totalSubEl = getEl("ttKpiTotalSub");
    if (totalEl) totalEl.textContent = summary.total.toLocaleString();
    if (totalSubEl) {
      totalSubEl.textContent =
        summary.total === loadedCount
          ? `${loadedCount.toLocaleString()} loaded schedule${loadedCount === 1 ? "" : "s"}`
          : `filtered from ${loadedCount.toLocaleString()} loaded`;
    }

    const activeEl = getEl("ttKpiActive");
    const activeSubEl = getEl("ttKpiActiveSub");
    if (activeEl) activeEl.textContent = summary.active.toLocaleString();
    if (activeSubEl) {
      activeSubEl.textContent = `${summary.inactive.toLocaleString()} inactive`;
    }

    const classesEl = getEl("ttKpiClasses");
    if (classesEl) classesEl.textContent = summary.classCount.toLocaleString();

    const yearEl = getEl("ttKpiYear");
    if (yearEl) {
      yearEl.textContent = yearLabel || "All Years";
    }

    const summaryEl = getEl("timetablesTableSummary");
    if (summaryEl) {
      summaryEl.textContent =
        summary.total === loadedCount
          ? `Showing ${summary.total.toLocaleString()} timetable${summary.total === 1 ? "" : "s"}`
          : `Showing ${summary.total.toLocaleString()} of ${loadedCount.toLocaleString()} timetables`;
    }

    const clearBtn = getEl("clearTimetableFiltersBtn");
    if (clearBtn) {
      const hasSearch = Boolean(
        (getEl("timetableSearchInput")?.value || "").trim(),
      );
      const hasStatus = Boolean(getEl("statusFilter")?.value || "");
      clearBtn.hidden = !hasSearch && !hasStatus;
    }

    updateTimetableScopeChip(yearLabel);
  }

  function applyTimetableFilters() {
    const searchQuery = (getEl("timetableSearchInput")?.value || "")
      .toLowerCase()
      .trim();
    const selectedYearId = getEl("academicYearFilter")?.value || "";
    const selectedStatus = (getEl("statusFilter")?.value || "")
      .toLowerCase()
      .trim();

    const filtered = cachedTimetables.filter((item) => {
      const className = (item.classes?.name || "").toLowerCase();
      const yearLabel = (item.academic_years?.year_label || "").toLowerCase();
      const yearId = item.academic_years?.id || "";
      const status = (item.status || "inactive").toLowerCase();

      const matchesSearch =
        !searchQuery ||
        className.includes(searchQuery) ||
        yearLabel.includes(searchQuery);

      const matchesYear = !selectedYearId || yearId === selectedYearId;

      const matchesStatus = !selectedStatus || status === selectedStatus;

      return matchesSearch && matchesYear && matchesStatus;
    });

    updateTimetableSummaryKpis(filtered);
    renderTimetablesTable(filtered);
  }

  function renderTimetablesTable(list) {
    const tbody = getEl("timetablesTableBody");
    if (!tbody) return;

    if (!list || list.length === 0) {
      tbody.innerHTML = `<tr><td colspan="4" class="tt-empty-cell">No timetables found.</td></tr>`;
      return;
    }

    tbody.innerHTML = list
      .map((item) => {
        const className = item.classes?.name || "-";
        const yearLabel = item.academic_years?.year_label || "-";
        const isStatusActive = (item.status || "").toLowerCase() === "active";
        const statusClass = isStatusActive
          ? "timetables-status-active"
          : "timetables-status-inactive";
        const statusLabel = isStatusActive ? "Active" : "Inactive";

        return `
        <tr data-timetable-id="${escapeHTML(item.id)}">
          <td><span class="tt-class-pill">${escapeHTML(className)}</span></td>
          <td>${escapeHTML(yearLabel)}</td>
          <td>
            <span class="${statusClass}">${escapeHTML(statusLabel)}</span>
          </td>
          <td>
            <button type="button" class="timetables-actions-btn view" data-id="${escapeHTML(item.id)}" aria-label="View ${escapeHTML(className)} timetable" title="View">
              <i class="fa-solid fa-eye" aria-hidden="true"></i>
            </button>
            ${
              isReadOnlyViewer()
                ? ""
                : `
            <button type="button" class="timetables-actions-btn edit" data-id="${escapeHTML(item.id)}" aria-label="Edit ${escapeHTML(className)} timetable" title="Edit">
              <i class="fa-solid fa-pen" aria-hidden="true"></i>
            </button>
            <button type="button" class="timetables-actions-btn copy" data-id="${escapeHTML(item.id)}" title="Copy to active academic year" aria-label="Copy timetable to active academic year">
              <i class="fa-solid fa-copy" aria-hidden="true"></i>
            </button>
            `
            }
          </td>
        </tr>
      `;
      })
      .join("");
  }

  function populateAcademicYearFilterOptions(timetables) {
    const yearSelect = getEl("academicYearFilter");
    if (!yearSelect) return;

    const currentSelection = yearSelect.value;

    const yearMap = new Map();
    timetables.forEach((item) => {
      if (item.academic_years?.id) {
        yearMap.set(item.academic_years.id, item.academic_years.year_label);
      }
    });

    let optionsHTML = `<option value="">All Academic Years</option>`;
    yearMap.forEach((label, id) => {
      optionsHTML += `<option value="${escapeHTML(id)}">${escapeHTML(label)}</option>`;
    });

    yearSelect.innerHTML = optionsHTML;
    yearSelect.value = currentSelection;
  }

  getEl("timetableSearchInput")?.addEventListener(
    "input",
    applyTimetableFilters,
  );
  getEl("academicYearFilter")?.addEventListener("change", loadTimetables);
  getEl("statusFilter")?.addEventListener("change", loadTimetables);
  getEl("clearTimetableFiltersBtn")?.addEventListener("click", () => {
    const searchEl = getEl("timetableSearchInput");
    if (searchEl) searchEl.value = "";
    const statusEl = getEl("statusFilter");
    if (statusEl) statusEl.value = "";
    loadTimetables();
  });
})();

async function getActiveSchoolId() {
  try {
    return (await window.getAuthContext())?.profile?.school_id || null;
  } catch (err) {
    console.error("Error fetching school ID:", err.message);
    return null;
  }
}

const cachedTimetableLessonsById = new Map();

function enrichFlatTimetableLessons(rawLessons) {
  const lookups = getTimetableLookupsForView() || {};
  const periodById = new Map((lookups.periods || []).map((p) => [p.id, p]));
  const subjectById = new Map((lookups.subjects || []).map((s) => [s.id, s]));
  const teacherById = new Map((lookups.teachers || []).map((t) => [t.id, t]));

  return (rawLessons || []).map((lesson) => ({
    ...lesson,
    periods: lesson.periods || periodById.get(lesson.period_id) || null,
    subjects: lesson.subjects || subjectById.get(lesson.subject_id) || null,
    teacher: lesson.teacher || teacherById.get(lesson.teacher_id) || null,
  }));
}

async function handleViewTimetable(timetableId, rowEl = null) {
  const modal = document.getElementById("viewTimetableModal");
  if (!modal) return;

  modal.style.display = "flex";
  modal.style.visibility = "visible";
  modal.style.opacity = "1";
  modal.classList.add("active", "show", "open");
  if (typeof lockBodyScroll === "function") lockBodyScroll();

  const classLabel = document.getElementById("viewClassLabel");
  const yearLabel = document.getElementById("viewYearLabel");
  const gridBody = document.getElementById("viewTimetableGridBody");

  const rowCells = rowEl ? rowEl.querySelectorAll("td") : null;
  const rowClassName = rowCells?.[0]?.textContent?.trim() || "";
  const rowYearLabel = rowCells?.[1]?.textContent?.trim() || "";

  if (classLabel) classLabel.textContent = rowClassName || "Loading...";
  if (yearLabel) yearLabel.textContent = rowYearLabel || "Loading...";

  const cachedLessons = cachedTimetableLessonsById.get(timetableId);
  if (cachedLessons && rowClassName && rowYearLabel) {
    renderViewTimetableGrid(
      gridBody,
      enrichFlatTimetableLessons(cachedLessons),
    );
    return;
  }

  if (gridBody) {
    gridBody.innerHTML = `<tr><td colspan="6" style="text-align:center;">Loading timetable details...</td></tr>`;
  }

  try {
    const supabaseClient = window.supabaseClient || window.supabase;
    const schoolId = await getActiveSchoolId();

    // Flat query avoids 5-table nested RLS joins (periods/subjects/teacher:profiles!teacher_id ( full_name, teachers(staff_id) )) that cause 504 timeouts.
    let lessonsQuery = supabaseClient
      .from("timetable_lessons")
      .select("id, day_of_week, is_break, period_id, subject_id, teacher_id")
      .eq("timetable_id", timetableId);

    if (schoolId) {
      lessonsQuery = lessonsQuery.eq("school_id", schoolId);
    }

    const needsHeaderFetch = !rowClassName || !rowYearLabel;
    const [ttResult, lessonsResult] = await Promise.all([
      needsHeaderFetch
        ? supabaseClient
            .from("timetables")
            .select("id, classes(name), academic_years(year_label)")
            .eq("id", timetableId)
            .single()
        : Promise.resolve({ data: null, error: null }),
      cachedLessons
        ? Promise.resolve({ data: cachedLessons, error: null })
        : lessonsQuery,
      ensureTimetableLookupsReady(),
    ]);

    if (ttResult.error) throw ttResult.error;
    if (lessonsResult.error) throw lessonsResult.error;

    const timetable = ttResult.data;
    const lessons = lessonsResult.data || [];
    cachedTimetableLessonsById.set(timetableId, lessons);

    if (timetable) {
      if (classLabel) classLabel.textContent = timetable.classes?.name || "-";
      if (yearLabel)
        yearLabel.textContent = timetable.academic_years?.year_label || "-";
    }

    renderViewTimetableGrid(gridBody, enrichFlatTimetableLessons(lessons));
  } catch (err) {
    console.error("Failed to load timetable view:", err.message);
    if (gridBody) {
      gridBody.innerHTML = `<tr><td colspan="6" style="text-align:center; color:#dc2626;">Failed to display timetable: ${escapeHTML(err.message)}</td></tr>`;
    }
  }
}

function renderViewTimetableGrid(gridBody, lessonList) {
  if (!gridBody) return;
  if (!lessonList || lessonList.length === 0) {
    gridBody.innerHTML = `<tr><td colspan="6" style="text-align:center;">No lessons added to this timetable yet.</td></tr>`;
    return;
  }

  const periodMap = new Map();
  lessonList.forEach((lesson) => {
    if (lesson.periods && !periodMap.has(lesson.periods.id)) {
      periodMap.set(lesson.periods.id, lesson.periods);
    }
  });

  const activePeriods = Array.from(periodMap.values()).sort((a, b) =>
    (a.start_time || "").localeCompare(b.start_time || ""),
  );

  const daysOfWeek = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];

  gridBody.innerHTML = activePeriods
    .map((period) => {
      const breakLesson = lessonList.find(
        (l) =>
          l.period_id === period.id && (l.is_break || l.day_of_week === "All"),
      );

      const isBreak =
        Boolean(breakLesson) ||
        (period.period_type || period.type || "").toLowerCase() === "break" ||
        (period.name || "").toLowerCase().includes("break");

      const startTime = period.start_time
        ? period.start_time.slice(0, 5)
        : "--:--";
      const endTime = period.end_time ? period.end_time.slice(0, 5) : "--:--";
      const timeLabel = `${startTime} - ${endTime}`;

      if (isBreak) {
        const breakTitle =
          breakLesson?.subjects?.name || period.name || "BREAK";
        return `
              <tr class="break-row">
                <td class="tt-time-cell">${escapeHTML(timeLabel)}</td>
                <td colspan="5" class="tt-break-cell">
                  <span class="tt-break-pill"><i class="fa-solid fa-mug-hot" aria-hidden="true"></i> ${escapeHTML(breakTitle)}</span>
                </td>
              </tr>
            `;
      }

      const dayCellsHtml = daysOfWeek
        .map((day) => {
          const lesson = lessonList.find(
            (l) =>
              l.period_id === period.id &&
              (l.day_of_week || "").toLowerCase() === day.toLowerCase(),
          );

          if (lesson) {
            const subjectName = lesson.subjects?.name || "Subject";
            const teacherName = lesson.teacher?.full_name || "";
            const teacherStaffId = getTeacherStaffId(lesson.teacher);
            return `
                  <td>
                    <div class="tt-lesson-card">
                      <span class="tt-lesson-subject">${escapeHTML(subjectName)}</span>
                      ${
                        teacherName
                          ? `
                        <span class="timetable-teacher">
                          <span>${escapeHTML(teacherName)}</span>
                          <small>Staff ID: ${escapeHTML(teacherStaffId)}</small>
                        </span>
                      `
                          : ""
                      }
                    </div>
                  </td>
                `;
          }

          return `<td><span class="tt-empty-slot">—</span></td>`;
        })
        .join("");

      return `
            <tr>
              <td class="tt-time-cell">${escapeHTML(timeLabel)}</td>
              ${dayCellsHtml}
            </tr>
          `;
    })
    .join("");
}

function closeViewModal() {
  const modal = document.getElementById("viewTimetableModal");
  if (modal) {
    modal.style.display = "none";
    modal.classList.remove("active", "show", "open");
  }
  if (typeof unLockBodyScroll === "function") unLockBodyScroll();
}

document
  .getElementById("closeViewTimetableModal")
  ?.addEventListener("click", closeViewModal);
document
  .getElementById("closeViewBtn")
  ?.addEventListener("click", closeViewModal);
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  const viewModal = document.getElementById("viewTimetableModal");
  if (viewModal && viewModal.style.display === "flex") {
    closeViewModal();
  }
});

let cachedTimetablePrintSchool = null;

async function getTimetablePrintSchoolProfile() {
  if (cachedTimetablePrintSchool) return cachedTimetablePrintSchool;
  try {
    const supabaseClient = window.supabaseClient || window.supabase;
    const schoolId = await getActiveSchoolId();
    if (!supabaseClient || !schoolId) return {};
    const { data, error } = await supabaseClient
      .from("schools")
      .select("school_name, school_motto, logo_url, address, city, country")
      .eq("id", schoolId)
      .maybeSingle();
    if (!error && data) {
      cachedTimetablePrintSchool = data;
      return data;
    }
  } catch (err) {
    console.warn(
      "Could not load school info for timetable print:",
      err?.message,
    );
  }
  return {};
}

async function printCurrentTimetableSheet() {
  const sheet = document.getElementById("timetablePrintSheet");
  const gridBody = document.getElementById("viewTimetableGridBody");
  if (!sheet || !gridBody) {
    window.print();
    return;
  }

  const className =
    document.getElementById("viewClassLabel")?.textContent?.trim() || "-";
  const yearLabel =
    document.getElementById("viewYearLabel")?.textContent?.trim() || "-";
  const school = await getTimetablePrintSchoolProfile();
  const address = [school.address, school.city, school.country]
    .filter(Boolean)
    .join(", ");
  const logoHtml = school.logo_url
    ? `<img class="tt-print-logo" src="${escapeHTML(school.logo_url)}" alt="School logo" />`
    : "";
  const generatedDate = new Date().toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

  sheet.innerHTML = `
    <header class="tt-print-header">
      <div class="tt-print-brand">
        ${logoHtml}
        <div class="tt-print-school">
          <h1>${escapeHTML(school.school_name || "School Timetable")}</h1>
          ${school.school_motto ? `<p class="tt-print-motto">${escapeHTML(school.school_motto)}</p>` : ""}
          ${address ? `<p>${escapeHTML(address)}</p>` : ""}
        </div>
      </div>
      <div class="tt-print-title">
        <span class="tt-print-badge">Official Class Schedule</span>
        <h2>Class Timetable</h2>
      </div>
    </header>

    <section class="tt-print-meta">
      <div class="tt-print-meta-item">
        <span class="tt-print-meta-label">Class</span>
        <span class="tt-print-meta-value">${escapeHTML(className)}</span>
      </div>
      <div class="tt-print-meta-item">
        <span class="tt-print-meta-label">Academic Year</span>
        <span class="tt-print-meta-value">${escapeHTML(yearLabel)}</span>
      </div>
    </section>

    <div class="tt-print-table-wrap">
      <table class="tt-print-table">
        <thead>
          <tr>
            <th>Time</th>
            <th>Monday</th>
            <th>Tuesday</th>
            <th>Wednesday</th>
            <th>Thursday</th>
            <th>Friday</th>
          </tr>
        </thead>
        <tbody>${gridBody.innerHTML}</tbody>
      </table>
    </div>

    <footer class="tt-print-footer">
      <span>${escapeHTML(school.school_name || "School")} · Class Timetable</span>
      <span>Generated ${escapeHTML(generatedDate)}</span>
    </footer>
  `;

  const images = [...sheet.querySelectorAll("img")].filter(
    (img) => !img.complete,
  );
  if (!images.length) {
    window.requestAnimationFrame(() => window.print());
    return;
  }

  let printed = false;
  const runPrint = () => {
    if (printed) return;
    printed = true;
    window.print();
  };
  const fallbackTimer = window.setTimeout(runPrint, 800);
  Promise.all(
    images.map(
      (img) =>
        new Promise((resolve) => {
          img.addEventListener("load", resolve, { once: true });
          img.addEventListener("error", resolve, { once: true });
        }),
    ),
  ).then(() => {
    window.clearTimeout(fallbackTimer);
    runPrint();
  });
}

document
  .getElementById("printViewTimetableBtn")
  ?.addEventListener("click", printCurrentTimetableSheet);

window.addEventListener("click", (e) => {
  const modalIds = [
    "viewTimetableModal",
    "timetableModal",
    "editTimetableModal",
    "lessonModal",
    "editLessonModal",
  ];

  modalIds.forEach((id) => {
    const modal = document.getElementById(id);
    if (modal && e.target === modal) {
      if (id === "viewTimetableModal" && typeof closeViewModal === "function") {
        closeViewModal();
      } else {
        hideModal(modal);
      }
    }
  });
});

document
  .getElementById("timetablesTableBody")
  ?.addEventListener("click", (e) => {
    const viewBtn = e.target.closest(".timetables-actions-btn.view");
    const editBtn = e.target.closest(".timetables-actions-btn.edit");

    if (viewBtn) {
      const timetableId = viewBtn.getAttribute("data-id");
      if (timetableId) handleViewTimetable(timetableId, viewBtn.closest("tr"));
    } else if (editBtn) {
      const timetableId = editBtn.getAttribute("data-id");
      if (typeof handleEditTimetable === "function")
        handleEditTimetable(timetableId);
    }
  });
