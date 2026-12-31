(function (global) {
  function periodNumber(name) {
    const match = String(name || "").match(
      /(?:^|\D)(\d+)(?:st|nd|rd|th)?\s*period/i,
    );
    return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
  }

  function makeTermOrder(terms) {
    const termList = Array.isArray(terms) ? terms : [];
    return function termOrder(termId) {
      const term = termList.find((item) => item.id === termId);
      const ordinal = String(term?.name || "").match(
        /(?:^|\D)(\d+)(?:st|nd|rd|th)\s*(?:semester|term)/i,
      );
      if (ordinal) return Number(ordinal[1]);
      return term?.start_date
        ? new Date(`${term.start_date}T00:00:00`).getTime()
        : Number.MAX_SAFE_INTEGER;
    };
  }

  function mean(values) {
    if (!values.length) return null;
    return values.reduce((sum, value) => sum + value, 0) / values.length;
  }

  function buildReportData(params) {
    const {
      student = {},
      school = {},
      gradeRows = [],
      attendanceRows = [],
      historicalSummaries = [],
      historicalResults = [],
      terms = [],
      selectedTermId = "",
      selectedAssessmentId = "",
      yearLabel = "Academic year",
      termLabel = "Full academic year",
      assessmentLabel = null,
      reportTitle = "Report Card",
    } = params || {};

    const termList = Array.isArray(terms) ? terms : [];
    const getTermLabel = (termId) =>
      termList.find((term) => term.id === termId)?.name || "Unassigned term";
    const termOrder = makeTermOrder(termList);

    const assessments = new Map();
    const subjects = new Map();
    const liveCells = new Set();

    for (const row of gradeRows || []) {
      const grade = row.grades || {};
      const subjectName = grade.subjects?.name || "Subject";
      const assessment = grade.assessments || {};
      const assessmentName = assessment.name || "Assessment";
      const termKey = selectedTermId
        ? grade.term_id || "no-term"
        : getTermLabel(grade.term_id).toLowerCase();
      const columnKey = `${termKey}:${assessmentName.trim().toLowerCase()}`;
      const category = grade.assessment_categories || {};

      if (!assessments.has(columnKey)) {
        assessments.set(columnKey, {
          id: columnKey,
          assessmentId: grade.assessment_id || null,
          termId: grade.term_id || null,
          termLabel: getTermLabel(grade.term_id),
          name: assessmentName,
          max: Number(assessment.maximum_marks) || 0,
        });
      }

      const subjectKey = grade.subject_id || subjectName;
      if (!subjects.has(subjectKey)) {
        subjects.set(subjectKey, {
          name: subjectName,
          assessments: new Map(),
        });
      }
      const subjectAssessments = subjects.get(subjectKey).assessments;
      if (!subjectAssessments.has(columnKey)) {
        subjectAssessments.set(columnKey, {
          score: 0,
          categoryMax: 0,
          histMax: 0,
          remarks: [],
          source: "live",
        });
      }

      const cell = subjectAssessments.get(columnKey);
      if (
        row.score !== null &&
        row.score !== undefined &&
        Number.isFinite(Number(row.score))
      ) {
        cell.score += Number(row.score);
      }
      if (Number(category.marks) > 0) {
        cell.categoryMax += Number(category.marks);
      }
      if (row.remarks?.trim()) {
        cell.remarks.push(row.remarks.trim());
      }
      liveCells.add(JSON.stringify([subjectKey, columnKey]));
    }

    let hasHistoricalGrades = false;
    for (const row of historicalResults || []) {
      const subjectName = row.subjects?.name || "Subject";
      const assessment = row.assessments || {};
      const assessmentName = assessment.name || "Assessment";
      const termKey = selectedTermId
        ? row.term_id || "no-term"
        : getTermLabel(row.term_id).toLowerCase();
      const columnKey = `${termKey}:${assessmentName.trim().toLowerCase()}`;
      const subjectKey = row.subject_id || subjectName;

      // Never let a historical record overwrite or double-count live submitted T-HUB grades.
      if (liveCells.has(JSON.stringify([subjectKey, columnKey]))) {
        continue;
      }

      if (!assessments.has(columnKey)) {
        assessments.set(columnKey, {
          id: columnKey,
          assessmentId: row.assessment_id || null,
          termId: row.term_id || null,
          termLabel: getTermLabel(row.term_id),
          name: assessmentName,
          max:
            Number(assessment.maximum_marks) ||
            Number(row.maximum_marks) ||
            0,
        });
      }

      if (!subjects.has(subjectKey)) {
        subjects.set(subjectKey, {
          name: subjectName,
          assessments: new Map(),
        });
      }
      const subjectAssessments = subjects.get(subjectKey).assessments;
      if (subjectAssessments.has(columnKey)) {
        continue;
      }

      const scoreNum = Number(row.score);
      const maxNum = Number(row.maximum_marks);
      if (!Number.isFinite(scoreNum) || !Number.isFinite(maxNum) || maxNum <= 0) {
        continue;
      }

      subjectAssessments.set(columnKey, {
        score: scoreNum,
        categoryMax: 0,
        histMax: maxNum,
        remarks: row.remarks?.trim() ? [row.remarks.trim()] : [],
        source: "historical",
      });
      hasHistoricalGrades = true;
    }

    const assessmentList = [...assessments.values()].sort(
      (a, b) =>
        termOrder(a.termId) - termOrder(b.termId) ||
        periodNumber(a.name) - periodNumber(b.name) ||
        a.name.localeCompare(b.name, undefined, { numeric: true }),
    );

    const assessmentGroups = [];
    for (const assessment of assessmentList) {
      const groupKey = selectedTermId
        ? assessment.termId || "no-term"
        : assessment.termLabel.toLowerCase();
      let group = assessmentGroups.find((item) => item.key === groupKey);
      if (!group) {
        group = {
          key: groupKey,
          label: selectedTermId ? "Assessment periods" : assessment.termLabel,
          count: 0,
        };
        assessmentGroups.push(group);
      }
      group.count += 1;
    }

    const resultCells = [];
    const subjectGroupPercentages = new Map();
    const allAssessmentPercentages = [];

    if (assessmentList.length && subjects.size) {
      for (const [
        subjectId,
        { name: subjectName, assessments: marksByAssessment },
      ] of subjects) {
        const byGroup = new Map();
        subjectGroupPercentages.set(subjectId, byGroup);

        for (const assessment of assessmentList) {
          const value = marksByAssessment.get(assessment.id);
          if (!value) continue;
          const max = value.histMax || assessment.max || value.categoryMax;
          const pct = max > 0 ? (value.score / max) * 100 : null;
          if (Number.isFinite(pct)) {
            allAssessmentPercentages.push(pct);
            const groupKey = selectedTermId
              ? assessment.termId || "no-term"
              : assessment.termLabel.toLowerCase();
            if (!byGroup.has(groupKey)) byGroup.set(groupKey, []);
            byGroup.get(groupKey).push(pct);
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
            source: value.source,
          });
        }
      }
    }

    const isGradeSheet = Boolean(selectedAssessmentId || assessmentLabel);
    const summaryColumns = [];
    const subjectSummaries = [];
    const summaryAverages = {};

    if (!isGradeSheet && assessmentList.length && subjects.size) {
      if (selectedTermId) {
        if (assessmentList.length >= 2 || hasHistoricalGrades) {
          const groupKey = assessmentGroups[0]?.key || selectedTermId;
          summaryColumns.push({
            key: "sem_avg",
            name: "Sem Avg",
            groupKey,
          });
        }
      } else if (assessmentGroups.length >= 2) {
        for (const group of assessmentGroups) {
          summaryColumns.push({
            key: `term:${group.key}`,
            name: `${group.label} Avg`,
            groupKey: group.key,
          });
        }
        summaryColumns.push({
          key: "annual_avg",
          name: "Annual Avg",
        });
      } else if (assessmentList.length >= 2 && assessmentGroups.length === 1) {
        const onlyGroup = assessmentGroups[0];
        summaryColumns.push({
          key: `term:${onlyGroup.key}`,
          name: `${onlyGroup.label} Avg`,
          groupKey: onlyGroup.key,
        });
      }
    }

    let overallAverage = mean(allAssessmentPercentages);

    if (summaryColumns.length) {
      const columnValues = new Map(
        summaryColumns.map((column) => [column.key, []]),
      );

      for (const [subjectId] of subjects) {
        const byGroup = subjectGroupPercentages.get(subjectId) || new Map();
        const subjectTermAverages = [];

        for (const column of summaryColumns) {
          if (column.key === "annual_avg") {
            const annualPct = mean(subjectTermAverages);
            subjectSummaries.push({
              subject_id: subjectId,
              key: column.key,
              percentage: annualPct,
            });
            if (Number.isFinite(annualPct)) {
              columnValues.get(column.key).push(annualPct);
            }
          } else {
            const groupPct = mean(byGroup.get(column.groupKey) || []);
            subjectSummaries.push({
              subject_id: subjectId,
              key: column.key,
              percentage: groupPct,
            });
            if (Number.isFinite(groupPct)) {
              columnValues.get(column.key).push(groupPct);
              subjectTermAverages.push(groupPct);
            }
          }
        }
      }

      for (const column of summaryColumns) {
        summaryAverages[column.key] = mean(columnValues.get(column.key) || []);
      }

      const lastSummaryKey = summaryColumns[summaryColumns.length - 1].key;
      if (Number.isFinite(summaryAverages[lastSummaryKey])) {
        overallAverage = summaryAverages[lastSummaryKey];
      }
    }

    const liveAttendance = attendanceRows || [];
    const attendanceStatuses = liveAttendance.map((record) =>
      String(record.status || "unmarked")
        .trim()
        .toLowerCase(),
    );
    let presentCount = attendanceStatuses.filter(
      (status) => status === "present",
    ).length;
    let absentCount = attendanceStatuses.filter(
      (status) => status === "absent",
    ).length;
    let totalMarks = liveAttendance.length;

    const liveAttendanceScopes = new Set();
    for (const record of liveAttendance) {
      const tId = record.term_id || "";
      const aId = record.assessment_id || "";
      if (aId) {
        liveAttendanceScopes.add(`id:${tId}|${aId}`);
      }
      const assessName = String(record.assessment_name || "")
        .trim()
        .toLowerCase();
      if (assessName) {
        liveAttendanceScopes.add(
          `name:${getTermLabel(tId).toLowerCase()}|${assessName}`,
        );
      }
    }

    let hasHistoricalAttendance = false;
    for (const summary of historicalSummaries || []) {
      const hPresent = Math.max(
        0,
        Math.trunc(Number(summary.present_count) || 0),
      );
      const hAbsent = Math.max(
        0,
        Math.trunc(Number(summary.absent_count) || 0),
      );
      if (hPresent === 0 && hAbsent === 0) continue;

      const tId = summary.term_id || "";
      const aId = summary.assessment_id || "";
      const assessName = String(summary.assessments?.name || "")
        .trim()
        .toLowerCase();

      if (
        (aId && liveAttendanceScopes.has(`id:${tId}|${aId}`)) ||
        (assessName &&
          liveAttendanceScopes.has(
            `name:${getTermLabel(tId).toLowerCase()}|${assessName}`,
          ))
      ) {
        continue;
      }

      presentCount += hPresent;
      absentCount += hAbsent;
      totalMarks += hPresent + hAbsent;
      hasHistoricalAttendance = true;
    }

    const calcBrand =
      String(
        params?.platformName ||
          (typeof global !== "undefined" &&
            typeof global.getPlatformBrandName === "function" &&
            global.getPlatformBrandName({ short: true })) ||
          "",
      ).trim() || "T-HUB";
    let gradeNote = null;
    if (hasHistoricalGrades && hasHistoricalAttendance) {
      gradeNote =
        `Includes approved historical paper grades and attendance merged with submitted ${calcBrand} records. Equal semester weighting is applied when combining semesters.`;
    } else if (hasHistoricalGrades) {
      gradeNote =
        `Includes approved historical paper grades merged with submitted ${calcBrand} grades. Equal semester weighting is applied when combining semesters.`;
    } else if (hasHistoricalAttendance) {
      gradeNote =
        `Attendance totals include approved historical paper summaries combined with submitted ${calcBrand} attendance records.`;
    } else if (summaryColumns.some((column) => column.key === "annual_avg")) {
      gradeNote =
        "Annual Avg applies equal weighting across available semesters. Overall average is the simple average of subject annual averages.";
    }

    const address = [school.address, school.city, school.country]
      .filter(Boolean)
      .join(", ");
    const className = student.classes?.name || "—";

    const data = {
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
        total_marks: totalMarks,
      },
    };

    if (summaryColumns.length) {
      data.summary_columns = summaryColumns.map(({ key, name }) => ({
        key,
        name,
      }));
      data.subject_summaries = subjectSummaries;
      data.summary_averages = summaryAverages;
    }
    if (gradeNote) {
      data.grade_note = gradeNote;
    }

    return {
      data,
      hasHistoricalGrades,
      hasHistoricalAttendance,
    };
  }

  global.StudentReportCalculator = {
    buildReportData,
  };
})(typeof window !== "undefined" ? window : globalThis);
