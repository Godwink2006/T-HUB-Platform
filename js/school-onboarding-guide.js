(function () {
  "use strict";

  const TOTAL_ONBOARDING_STEPS = 10;
  const MINUTES_PER_STEP = 4;
  const STORAGE_KEY_PREFIX = "thub_onboarding_steps_v1";

  const STEP_META = {
    1: "Complete School Information",
    2: "Create & Activate Academic Year",
    3: "Create Semesters",
    4: "Departments, Classes, Subjects, Periods & Assessments",
    5: "Add Teachers & Staff Accounts",
    6: "Assign Teachers to Classes & Subjects",
    7: "Create Fee Structures (USD / LRD)",
    8: "Build Class Timetables",
    9: "Register Students & Confirm Enrollments",
    10: "Invite Parents (Optional)",
  };

  function summarizeOnboardingProgress(completedSteps = []) {
    const validSet = new Set(
      (Array.isArray(completedSteps) ? completedSteps : [])
        .map((n) => Number(n))
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= TOTAL_ONBOARDING_STEPS),
    );
    const completedCount = validSet.size;
    const percent = Math.round((completedCount / TOTAL_ONBOARDING_STEPS) * 100);
    const remainingSteps = TOTAL_ONBOARDING_STEPS - completedCount;
    const estimatedMinutes = remainingSteps * MINUTES_PER_STEP;

    let nextStepNum = null;
    for (let step = 1; step <= TOTAL_ONBOARDING_STEPS; step += 1) {
      if (!validSet.has(step)) {
        nextStepNum = step;
        break;
      }
    }

    return {
      completedCount,
      totalSteps: TOTAL_ONBOARDING_STEPS,
      percent,
      estimatedMinutes,
      estimatedLabel:
        remainingSteps === 0 ? "Complete!" : `~${estimatedMinutes} mins`,
      nextStepLabel: nextStepNum ? `Step ${nextStepNum}` : "All Done",
      nextStepTitle: nextStepNum
        ? STEP_META[nextStepNum]
        : "Your school is ready for daily operations",
      isAllDone: completedCount === TOTAL_ONBOARDING_STEPS,
    };
  }

  let currentStorageKey = STORAGE_KEY_PREFIX;
  let completedStepSet = new Set();
  let activePhaseFilter = "all";
  let hideCompleted = false;

  function loadCompletedStepsFromStorage(key) {
    try {
      const raw = window.localStorage?.getItem(key);
      if (!raw) return new Set();
      const parsed = JSON.parse(raw);
      return new Set(
        (Array.isArray(parsed) ? parsed : [])
          .map((n) => Number(n))
          .filter((n) => Number.isInteger(n) && n >= 1 && n <= TOTAL_ONBOARDING_STEPS),
      );
    } catch {
      return new Set();
    }
  }

  function saveCompletedStepsToStorage(key, set) {
    try {
      window.localStorage?.setItem(key, JSON.stringify([...set].sort((a, b) => a - b)));
    } catch {
      // Ignore storage quota or private-mode restrictions
    }
  }

  function renderOnboardingProgressUI() {
    const summary = summarizeOnboardingProgress([...completedStepSet]);

    const card = document.getElementById("ogKpiProgressCard");
    const kpiProgress = document.getElementById("ogKpiProgress");
    const kpiProgressSub = document.getElementById("ogKpiProgressSub");
    const kpiTime = document.getElementById("ogKpiTime");
    const kpiNext = document.getElementById("ogKpiNextStep");
    const kpiNextPath = document.getElementById("ogKpiNextPath");
    const progressLabel = document.getElementById("ogProgressLabel");
    const progressFill = document.getElementById("ogProgressFill");

    if (card) card.classList.toggle("is-complete", summary.isAllDone);
    if (kpiProgress) kpiProgress.textContent = `${summary.percent}%`;
    if (kpiProgressSub) {
      kpiProgressSub.textContent = `${summary.completedCount} of ${summary.totalSteps} steps completed`;
    }
    if (kpiTime) kpiTime.textContent = summary.estimatedLabel;
    if (kpiNext) kpiNext.textContent = summary.nextStepLabel;
    if (kpiNextPath) kpiNextPath.textContent = summary.nextStepTitle;
    if (progressLabel) {
      progressLabel.textContent = `${summary.completedCount} / ${summary.totalSteps} completed`;
    }
    if (progressFill) {
      progressFill.style.width = `${summary.percent}%`;
    }

    document.querySelectorAll(".step-card[data-step]").forEach((stepCard) => {
      const stepNum = Number(stepCard.dataset.step);
      const stepPhase = stepCard.dataset.phase || "";
      const isDone = completedStepSet.has(stepNum);
      stepCard.classList.toggle("is-done", isDone);

      const checkbox = stepCard.querySelector(".og-step-check");
      if (checkbox) checkbox.checked = isDone;

      const phaseVisible =
        activePhaseFilter === "all" || stepPhase === activePhaseFilter;
      const doneVisible = !hideCompleted || !isDone;
      stepCard.hidden = !(phaseVisible && doneVisible);
    });

    document.querySelectorAll(".og-phase-block[data-phase]").forEach((block) => {
      const blockPhase = block.dataset.phase || "";
      const phaseMatches =
        activePhaseFilter === "all" || blockPhase === activePhaseFilter;
      if (!phaseMatches) {
        block.hidden = true;
        return;
      }
      const hasVisibleCard = Array.from(block.querySelectorAll(".step-card")).some(
        (stepCard) => !stepCard.hidden,
      );
      block.hidden = !hasVisibleCard;
    });
  }

  async function loadSchoolOnboardingContext() {
    const schoolEl = document.getElementById("ogKpiSchoolName");
    const yearSemEl = document.getElementById("ogKpiYearSem");
    try {
      const authCtx = await window.getAuthContext?.();
      const schoolId = authCtx?.profile?.school_id;
      if (!schoolId || !window.supabaseClient) return;

      currentStorageKey = `${STORAGE_KEY_PREFIX}:${schoolId}`;
      completedStepSet = loadCompletedStepsFromStorage(currentStorageKey);
      renderOnboardingProgressUI();

      const [schoolRes, yearRes, termRes] = await Promise.all([
        window.supabaseClient
          .from("schools")
          .select("school_name")
          .eq("id", schoolId)
          .maybeSingle(),
        window.supabaseClient
          .from("academic_years")
          .select("year_label")
          .eq("school_id", schoolId)
          .ilike("status", "active")
          .maybeSingle(),
        window.supabaseClient
          .from("terms")
          .select("name")
          .eq("school_id", schoolId)
          .ilike("status", "active")
          .maybeSingle(),
      ]);

      if (schoolEl && schoolRes.data?.school_name) {
        schoolEl.textContent = schoolRes.data.school_name;
      }
      if (yearSemEl) {
        const parts = [
          yearRes.data?.year_label || "No Active Year",
          termRes.data?.name || "No Active Semester",
        ];
        yearSemEl.textContent = parts.join(" · ");
      }
    } catch {
      // Optional context enhancement; checklist stays usable without DB response
    }
  }

  function initSchoolOnboardingGuide() {
    completedStepSet = loadCompletedStepsFromStorage(currentStorageKey);
    renderOnboardingProgressUI();

    document.querySelector(".guide-sheet")?.addEventListener("change", (event) => {
      const checkbox = event.target.closest(".og-step-check");
      if (!checkbox) return;
      const stepNum = Number(checkbox.dataset.stepCheck);
      if (!Number.isInteger(stepNum)) return;
      if (checkbox.checked) completedStepSet.add(stepNum);
      else completedStepSet.delete(stepNum);
      saveCompletedStepsToStorage(currentStorageKey, completedStepSet);
      renderOnboardingProgressUI();
    });

    document.querySelectorAll("[data-phase-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        activePhaseFilter = btn.dataset.phaseFilter || "all";
        document.querySelectorAll("[data-phase-filter]").forEach((pill) => {
          pill.classList.toggle(
            "is-active",
            pill.dataset.phaseFilter === activePhaseFilter,
          );
        });
        renderOnboardingProgressUI();
      });
    });

    const hideDoneBtn = document.getElementById("ogHideDoneToggle");
    hideDoneBtn?.addEventListener("click", () => {
      hideCompleted = !hideCompleted;
      hideDoneBtn.setAttribute("aria-pressed", hideCompleted ? "true" : "false");
      hideDoneBtn.textContent = hideCompleted ? "Show Completed" : "Hide Completed";
      renderOnboardingProgressUI();
    });

    document
      .getElementById("ogResetProgressBtn")
      ?.addEventListener("click", () => {
        completedStepSet.clear();
        saveCompletedStepsToStorage(currentStorageKey, completedStepSet);
        renderOnboardingProgressUI();
        window.showToast?.("Onboarding checklist progress cleared.", "info");
      });

    void loadSchoolOnboardingContext();
  }

  if (typeof document !== "undefined") {
    document.addEventListener("DOMContentLoaded", initSchoolOnboardingGuide);
  }
})();
