const DEFAULT_AVATAR =
  "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 128 128' width='128' height='128'><circle cx='64' cy='64' r='64' fill='%23E4E6EB'/><circle cx='64' cy='46' r='22' fill='%23B0B3B8'/><path d='M24 112c0-22 18-40 40-40s40 18 40 40' fill='%23B0B3B8'/></svg>";

let canDeleteStudents = false;
let pendingStudentDeleteId = null;
let studentDeleteTrigger = null;

function studentErrorMessage(error, action = "load") {
  const code = String(error?.code || "").toLowerCase();
  const status = Number(error?.status || error?.statusCode || 0);
  const diagnostic = `${code} ${error?.message || ""} ${error?.details || ""} ${error?.hint || ""}`.toLowerCase();

  if (status === 401 || code === "pgrst301" || /invalid jwt|session.*expired|refresh token/.test(diagnostic)) {
    return "Your session has expired. Sign in again, then reopen Students.";
  }
  if (/school.{0,30}inactive|inactive.{0,30}school/.test(diagnostic)) {
    return "This school is inactive. Student records can be viewed, but changes are unavailable until the school is reactivated.";
  }
  if (code === "42501" || status === 403 || /row-level security|permission denied|not authorized|unauthorized|access denied|insufficient privilege/.test(diagnostic)) {
    if (action === "load" || action === "view") {
      return "You do not have permission to view these student records. Contact your school administrator for access.";
    }
    if (action === "dropdowns") {
      return "You do not have permission to load the class and academic year options. Contact your school administrator.";
    }
    if (action === "permission") {
      return "Your access could not be verified. Student deletion is unavailable until an administrator confirms your access.";
    }
    return `You do not have permission to ${action} student records. Contact your school administrator.`;
  }
  if (/failed to fetch|fetch failed|network|connection|timeout|timed out/.test(diagnostic)) {
    const operation = {
      load: "loaded",
      view: "loaded",
      dropdowns: "loaded",
      permission: "verified",
      create: "created",
      update: "saved",
      delete: "deleted",
    }[action] || "processed";
    return `Student information could not be ${operation} because the connection failed. Check your internet connection and try again.`;
  }
  if (code === "23505" || /duplicate key|already exists|unique constraint/.test(diagnostic)) {
    return "That student ID or email is already in use. Check the details and try again.";
  }
  if (code === "23503" || /foreign key|violates.*constraint/.test(diagnostic)) {
    return action === "delete"
      ? "This student could not be deleted because linked records still need attention. Contact your administrator."
      : "A selected class or academic year is no longer available. Refresh the page and choose an available option.";
  }
  if (code === "23514" || code === "22p02" || /invalid input|invalid date|check constraint/.test(diagnostic)) {
    return "Some student information is invalid. Review the fields and try again.";
  }
  if (code === "pgrst116") {
    return action === "view"
      ? "This student record could not be found. Refresh the list and try again."
      : "The requested student record could not be found.";
  }

  const appMessage = String(error?.message || "").trim();
  if (appMessage && !/\b(?:postgrest|postgres|sqlstate|row-level security|failed to fetch|permission denied|edge function returned|\b(?:select|insert|update|delete)\b.*\b(?:table|relation)\b)\b/i.test(appMessage)) {
    return appMessage;
  }
  const labels = {
    load: "Student records could not be loaded. Please try again.",
    view: "Student details could not be loaded. Please try again.",
    create: "The student could not be added. Check the information and try again.",
    update: "Student changes could not be saved. Please try again.",
    delete: "The student could not be deleted. Please try again.",
    dropdowns: "Class and academic year options could not be loaded. Check your connection and try again.",
    permission: "Your access could not be verified. Student deletion is unavailable until access is confirmed.",
  };
  return labels[action] || "The request could not be completed. Please try again.";
}

function showStudentError(error, action = "load") {
  const message = studentErrorMessage(error, action);
  console.error(`Students page ${action} error:`, error);
  if (typeof showToast === "function") showToast(message, "error");
  return message;
}

function renderStudentsTable(studentsToRender) {
  const tableBody = document.getElementById("studentsTableBody");
  if (!tableBody) return;

  if (!studentsToRender || studentsToRender.length === 0) {
    tableBody.innerHTML = `
      <tr>
        <td colspan="5" style="text-align: center; padding: 20px; color: #64748b;">
          No students found matching the criteria.
        </td>
      </tr>
    `;
    return;
  }

  tableBody.innerHTML = studentsToRender
    .map((student) => {
      const profile = student.profiles || {};
      const className = student.classes?.name || "N/A";
      const photoSrc = escapeHTML(profile.photo_url ? profile.photo_url : DEFAULT_AVATAR);
      const status = (profile.status || "active").toLowerCase();
      const statusClass =
        status === "active"
          ? "students-status-active"
          : "students-status-inactive";

      return `
      <tr>
        <td>
          <span class="app-person-cell">
          <img
            src="${photoSrc}"
            class="student-photo"
            alt="${escapeHTML(profile.full_name || "Student")}"
            data-fallback-avatar="true"
          />
            <span class="app-person-meta">
              <span>${escapeHTML(profile.full_name || "N/A")}</span>
              <small class="app-person-id">Student ID: ${escapeHTML(student.student_id || "N/A")}</small>
            </span>
          </span>
        </td>
        <td>${escapeHTML(student.gender || "N/A")}</td>
        <td>${escapeHTML(className)}</td>
        <td>
          <span class="${statusClass}">${status.charAt(0).toUpperCase() + status.slice(1)}</span>
        </td>
        <td>
          <button type="button" class="students-actions-btn view" data-student-id="${escapeHTML(student.id)}">
            <i class="fa-solid fa-eye"></i>
          </button>
          <button type="button" class="students-actions-btn edit" data-student-id="${escapeHTML(student.id)}">
            <i class="fa-solid fa-pen"></i>
          </button>
          ${canDeleteStudents ? `<button class="students-actions-btn delete" type="button" data-student-id="${escapeHTML(student.id)}" aria-label="Delete ${escapeHTML(profile.full_name || "student")}" title="Delete student"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>` : ""}
        </td>
      </tr>
    `;
    })
    .join("");
}

function populateClassFilterDropdown() {
  const classFilterSelect = document.getElementById("studentClassFilter");
  if (!classFilterSelect) return;

  const currentSelection = classFilterSelect.value;
  classFilterSelect.innerHTML = '<option value="">All Classes</option>';

  const students = window.allStudentsCache || [];
  const uniqueClasses = new Set();

  students.forEach((student) => {
    if (student.classes && student.classes.name) {
      uniqueClasses.add(student.classes.name);
    }
  });

  const sortedClasses = Array.from(uniqueClasses).sort((a, b) =>
    a.localeCompare(b),
  );

  sortedClasses.forEach((className) => {
    const option = document.createElement("option");
    option.value = className;
    option.textContent = className;
    classFilterSelect.appendChild(option);
  });

  if (uniqueClasses.has(currentSelection)) {
    classFilterSelect.value = currentSelection;
  }
}

function filterStudents() {
  const searchVal = (document.getElementById("studentSearchInput")?.value || "")
    .trim()
    .toLowerCase();
  const selectedClassName =
    document.getElementById("studentClassFilter")?.value || "";
  const selectedStatus = (
    document.getElementById("studentStatusFilter")?.value || ""
  )
    .trim()
    .toLowerCase();
  const selectedGender = (
    document.getElementById("studentGenderFilter")?.value || ""
  )
    .trim()
    .toLowerCase();

  const students = window.allStudentsCache || [];

  const filtered = students.filter((student) => {
    const profile = student.profiles || {};
    const fullName = (profile.full_name || "").toLowerCase();
    const studentCustomId = (student.student_id || "").toLowerCase();

    const matchesSearch =
      !searchVal ||
      fullName.includes(searchVal) ||
      studentCustomId.includes(searchVal);

    const studentClassName = student.classes?.name || "";
    const matchesClass =
      !selectedClassName || studentClassName === selectedClassName;

    const studentStatus = (profile.status || "active").toLowerCase();
    const matchesStatus = !selectedStatus || studentStatus === selectedStatus;

    const studentGender = (student.gender || "").trim().toLowerCase();
    const matchesGender = !selectedGender || studentGender === selectedGender;

    return matchesSearch && matchesClass && matchesStatus && matchesGender;
  });

  const clearBtn = document.getElementById("clearStudentFiltersBtn");
  if (clearBtn) {
    clearBtn.hidden =
      !searchVal && !selectedClassName && !selectedStatus && !selectedGender;
  }

  const showingEl = document.getElementById("stuKpiShowing");
  if (showingEl) showingEl.textContent = String(filtered.length);
  const showingSubEl = document.getElementById("stuKpiShowingSub");
  if (showingSubEl) {
    showingSubEl.textContent =
      filtered.length === students.length
        ? `of ${students.length} loaded`
        : `filtered from ${students.length} loaded`;
  }
  const summaryEl = document.getElementById("studentsTableSummary");
  if (summaryEl) {
    summaryEl.textContent =
      filtered.length === students.length
        ? `Showing ${filtered.length} loaded student${filtered.length === 1 ? "" : "s"}`
        : `Showing ${filtered.length} of ${students.length} loaded students`;
  }

  renderStudentsTable(filtered);
}

async function loadStudentKpis(schoolId) {
  const totalEl = document.getElementById("stuKpiTotal");
  const activeEl = document.getElementById("stuKpiActive");
  const genderEl = document.getElementById("stuKpiGender");
  if (!totalEl && !activeEl && !genderEl) return;
  const targetSchoolId = schoolId || studentsSchoolId;
  if (!targetSchoolId || !window.supabaseClient) return;

  try {
    const [totalRes, activeRes, maleRes, femaleRes] = await Promise.all([
      window.supabaseClient
        .from("students")
        .select("id", { count: "exact", head: true })
        .eq("school_id", targetSchoolId),
      window.supabaseClient
        .from("profiles")
        .select("id", { count: "exact", head: true })
        .eq("school_id", targetSchoolId)
        .eq("role", "student")
        .ilike("status", "active"),
      window.supabaseClient
        .from("students")
        .select("id", { count: "exact", head: true })
        .eq("school_id", targetSchoolId)
        .ilike("gender", "male"),
      window.supabaseClient
        .from("students")
        .select("id", { count: "exact", head: true })
        .eq("school_id", targetSchoolId)
        .ilike("gender", "female"),
    ]);

    const total = totalRes.error ? null : (totalRes.count ?? 0);
    const active = activeRes.error ? null : (activeRes.count ?? 0);
    const males = maleRes.error ? null : (maleRes.count ?? 0);
    const females = femaleRes.error ? null : (femaleRes.count ?? 0);

    if (totalEl && total !== null) totalEl.textContent = total.toLocaleString();
    if (activeEl && active !== null) {
      activeEl.textContent = active.toLocaleString();
      const activeSub = document.getElementById("stuKpiActiveSub");
      if (activeSub && total !== null) {
        activeSub.textContent = `${Math.max(0, total - active).toLocaleString()} inactive`;
      }
    }
    if (genderEl && males !== null && females !== null) {
      genderEl.textContent = `${males.toLocaleString()} / ${females.toLocaleString()}`;
    }
  } catch (err) {
    console.warn("Could not load student summary KPIs:", err);
  }
}

document.addEventListener("DOMContentLoaded", () => {
  const searchInput = document.getElementById("studentSearchInput");
  const classFilter = document.getElementById("studentClassFilter");
  const statusFilter = document.getElementById("studentStatusFilter");
  const genderFilter = document.getElementById("studentGenderFilter");
  const clearFiltersBtn = document.getElementById("clearStudentFiltersBtn");

  if (searchInput) searchInput.addEventListener("input", filterStudents);
  if (classFilter) classFilter.addEventListener("change", filterStudents);
  if (statusFilter) statusFilter.addEventListener("change", filterStudents);
  if (genderFilter) genderFilter.addEventListener("change", filterStudents);
  if (clearFiltersBtn) {
    clearFiltersBtn.addEventListener("click", () => {
      if (searchInput) searchInput.value = "";
      if (classFilter) classFilter.value = "";
      if (statusFilter) statusFilter.value = "";
      if (genderFilter) genderFilter.value = "";
      filterStudents();
    });
  }

  document.getElementById("studentsTableBody")?.addEventListener("click", (event) => {
    const viewButton = event.target.closest(".students-actions-btn.view[data-student-id]");
    if (viewButton) {
      viewStudent(viewButton.dataset.studentId);
      return;
    }
    const editButton = event.target.closest(".students-actions-btn.edit[data-student-id]");
    if (editButton) {
      editStudent(editButton.dataset.studentId);
      return;
    }
    const deleteButton = event.target.closest(".students-actions-btn.delete");
    if (deleteButton) openStudentDeleteConfirmation(deleteButton.dataset.studentId);
  });
});

let cachedClasses = [];
let cachedAcademicYears = [];

window.togglePassword = function (inputId, button) {
  const input = document.getElementById(inputId);
  if (!input) return;

  const isVisible = input.type === "text";
  input.type = isVisible ? "password" : "text";

  if (button) {
    button.setAttribute("aria-pressed", String(!isVisible));
    button.setAttribute(
      "aria-label",
      isVisible ? "Show password" : "Hide password",
    );
  }
};

function isEligibleClassName(name) {
  return /(?:^|\D)(?:10|11|12)(?:\D|$)/.test(String(name || ""));
}

function isEligibleClass(classId) {
  const selectedClass = cachedClasses.find((c) => c.id === classId);
  if (!selectedClass) return false;
  const name = selectedClass.name || selectedClass.class_name || "";
  return isEligibleClassName(name);
}

function compressToBase64(file, maxWidth = 800, quality = 0.7) {
  return new Promise((resolve, reject) => {
    if (!file || !(file instanceof Blob || file instanceof File)) {
      return resolve(null);
    }

    const reader = new FileReader();
    reader.readAsDataURL(file);

    reader.onload = (event) => {
      const img = new Image();
      img.src = event.target.result;

      img.onload = () => {
        let width = img.width;
        let height = img.height;

        if (width > maxWidth) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        }

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);

        const compressedBase64 = canvas.toDataURL("image/jpeg", quality);
        resolve(compressedBase64);
      };

      img.onerror = (err) => reject(err);
    };

    reader.onerror = (err) => reject(err);
  });
}

function compressImageToBlob(file, maxWidth = 800, quality = 0.7) {
  return new Promise((resolve, reject) => {
    if (!file || !(file instanceof Blob || file instanceof File)) {
      return resolve(null);
    }

    const reader = new FileReader();
    reader.readAsDataURL(file);

    reader.onload = (event) => {
      const img = new Image();
      img.src = event.target.result;

      img.onload = () => {
        let width = img.width;
        let height = img.height;

        if (width > maxWidth) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        }

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);

        canvas.toBlob(
          (blob) => {
            if (blob) {
              resolve(blob);
            } else {
              reject(new Error("Canvas encoding failed."));
            }
          },
          "image/jpeg",
          quality,
        );
      };

      img.onerror = (err) => reject(err);
    };

    reader.onerror = (err) => reject(err);
  });
}

document.addEventListener("DOMContentLoaded", () => {
  const addStudentBtn =
    document.getElementById("addStudent") ||
    document.getElementById("addStudentBtn");
  const studentModal = document.getElementById("studentModal");
  const closeStudentModal = document.getElementById("closeStudentModal");
  const cancelStudentModal = document.getElementById("cancelStudentModal");
  const studentForm = document.getElementById("studentForm");

  const viewStudentModal = document.getElementById("viewStudentModal");
  const closeViewStudentModal = document.getElementById(
    "closeViewStudentModal",
  );
  const closeViewBtn = document.getElementById("closeViewBtn");

  const editStudentModal = document.getElementById("editStudentModal");
  const closeEditStudentModal = document.getElementById(
    "closeEditStudentModal",
  );
  const cancelEditStudentModal = document.getElementById(
    "cancelEditStudentModal",
  );

  const studentClassSelect = document.getElementById("studentClass");
  const studentAcademicYearSelect = document.getElementById(
    "studentAcademicYear",
  );
  const studentAdmissionDate = document.getElementById("studentAdmissionDate");

  const studentPhotoInput = document.getElementById("studentPhoto");
  const studentPhotoPreview = document.getElementById("studentPhotoPreview");
  const studentPhotoFileName = document.getElementById("studentPhotoFileName");

  loadStudentDropdowns();
  loadStudentDeletePermission();

  document.querySelectorAll(".edit").forEach((button) => {
    button.addEventListener("click", () => {
      if (editStudentModal) editStudentModal.style.display = "flex";
      if (typeof lockBodyScroll === "function") lockBodyScroll();
    });
  });

  if (closeEditStudentModal) {
    closeEditStudentModal.addEventListener("click", () => {
      if (editStudentModal) editStudentModal.style.display = "none";
      if (typeof unLockBodyScroll === "function") unLockBodyScroll();
    });
  }

  if (cancelEditStudentModal) {
    cancelEditStudentModal.addEventListener("click", () => {
      if (editStudentModal) editStudentModal.style.display = "none";
      if (typeof unLockBodyScroll === "function") unLockBodyScroll();
    });
  }

  document.querySelectorAll(".view").forEach((button) => {
    button.addEventListener("click", () => {
      if (viewStudentModal) viewStudentModal.style.display = "flex";
      if (typeof lockBodyScroll === "function") lockBodyScroll();
    });
  });

  if (closeViewStudentModal) {
    closeViewStudentModal.addEventListener("click", () => {
      if (viewStudentModal) viewStudentModal.style.display = "none";
      if (typeof unLockBodyScroll === "function") unLockBodyScroll();
    });
  }

  if (closeViewBtn) {
    closeViewBtn.addEventListener("click", () => {
      if (viewStudentModal) viewStudentModal.style.display = "none";
      if (typeof unLockBodyScroll === "function") unLockBodyScroll();
    });
  }

  window.addEventListener("click", (e) => {
    if (e.target === editStudentModal) {
      editStudentModal.style.display = "none";
      if (typeof unLockBodyScroll === "function") unLockBodyScroll();
    }
    if (e.target === studentModal) {
      hideStudentModal();
    }
    if (e.target === viewStudentModal) {
      viewStudentModal.style.display = "none";
      if (typeof unLockBodyScroll === "function") unLockBodyScroll();
    }
  });

  async function loadStudentDropdowns() {
    try {
      const classSelectEl =
        studentClassSelect ||
        document.getElementById("studentClassSelect") ||
        document.getElementById("studentClass");

      const authContext = await window.getAuthContext();
      const user = authContext?.user;
      if (!user) {
        const error = new Error("Your session has expired.");
        error.status = 401;
        throw error;
      }

      const profile = authContext.profile;

      if (!profile?.school_id) {
        throw new Error("Your account is not linked to a school. Contact your school administrator.");
      }

      const [classesResult, yearsResult] = await Promise.all([
        supabaseClient
          .from("classes")
          .select("id, name")
          .eq("school_id", profile.school_id)
          .eq("status", "active")
          .order("name", { ascending: true }),
        supabaseClient
          .from("academic_years")
          .select("id, year_label, status")
          .eq("status", "Active")
          .order("year_label", { ascending: false }),
      ]);

      const { data: classes, error } = classesResult;
      if (error) throw error;
      const { data: yearData, error: yearError } = yearsResult;
      if (yearError) throw yearError;

      cachedClasses = classes || [];

      if (classSelectEl) {
        classSelectEl.innerHTML = `<option value="">Select class</option>`;
        cachedClasses.forEach((c) => {
          const option = document.createElement("option");
          option.value = c.id;
          option.textContent = c.name;
          classSelectEl.appendChild(option);
        });

        updatePasswordVisibility();
      }

      cachedAcademicYears = yearData || [];

      const yearSelectEl =
        studentAcademicYearSelect ||
        document.getElementById("studentAcademicYear");

      if (yearSelectEl) {
        yearSelectEl.innerHTML = `<option value="">Select academic year</option>`;
        cachedAcademicYears.forEach((yr) => {
          const opt = document.createElement("option");
          opt.value = yr.id;
          opt.textContent = yr.year_label;
          yearSelectEl.appendChild(opt);
        });
      }
    } catch (err) {
      showStudentError(err, "dropdowns");
    }
  }

  function updatePasswordVisibility() {
    const classSelectEl =
      studentClassSelect ||
      document.getElementById("studentClassSelect") ||
      document.getElementById("studentClass");

    const selectedClassId = classSelectEl ? classSelectEl.value : "";

    const eligible =
      typeof isEligibleClass === "function" && isEligibleClass(selectedClassId);

    const emailEl = document.getElementById("studentEmail");
    const passEl = document.getElementById("newPassword");
    const confirmEl = document.getElementById("confirmPassword");
    const roleEl = document.getElementById("studentRole");
    const phoneEl = document.getElementById("studentPhone");
    const accountGroup = document.getElementById("studentPortalAccountGroup");
    const accountToggle = document.getElementById("createStudentPortalAccount");
    const createAccount = eligible && Boolean(accountToggle?.checked);

    if (accountGroup) accountGroup.style.display = eligible ? "" : "none";
    if (emailEl) {
      emailEl.closest(".form-group").style.display = createAccount ? "" : "none";
      emailEl.required = createAccount;
      if (!createAccount) emailEl.value = "";
    }
    if (phoneEl) {
      phoneEl.closest(".form-group").style.display = eligible ? "" : "none";
      phoneEl.required = createAccount;
      if (!eligible) phoneEl.value = "";
    }
    const phoneLabel = document.getElementById("studentPhoneLabel");
    if (phoneLabel) phoneLabel.textContent = createAccount ? "Phone *" : "Phone (optional)";
    const emailLabel = document.getElementById("studentEmailLabel");
    if (emailLabel) emailLabel.textContent = createAccount ? "Email *" : "Email (optional)";

    [passEl, confirmEl].forEach((field) => {
      if (!field) return;
      const container = field.closest(".form-group") || field.parentElement;
      if (container) container.style.display = createAccount ? "" : "none";
      field.required = createAccount;
      if (!createAccount) field.value = "";
    });

    if (roleEl) {
      const container = roleEl.closest(".form-group") || roleEl.parentElement;
      if (container) container.style.display = createAccount ? "" : "none";
      roleEl.required = false;
      if (!roleEl.value) roleEl.value = "student";
    }
  }

  const classDropdown =
    studentClassSelect ||
    document.getElementById("studentClassSelect") ||
    document.getElementById("studentClass");

  if (classDropdown) {
    classDropdown.addEventListener("change", () => {
      const accountToggle = document.getElementById("createStudentPortalAccount");
      if (accountToggle) accountToggle.checked = isEligibleClass(classDropdown.value);
      updatePasswordVisibility();
    });
  }
  document
    .getElementById("createStudentPortalAccount")
    ?.addEventListener("change", updatePasswordVisibility);

  function setAdmissionDateToToday() {
    if (studentAdmissionDate) {
      const today = new Date().toISOString().split("T")[0];
      studentAdmissionDate.value = today;
    }
  }

  const hideStudentModal = () => {
    if (studentModal) studentModal.style.display = "none";
    if (typeof unLockBodyScroll === "function") unLockBodyScroll();
    if (studentForm) studentForm.reset();

    if (studentPhotoPreview) studentPhotoPreview.src = DEFAULT_AVATAR;
    if (studentPhotoFileName)
      studentPhotoFileName.textContent = "No file chosen";

    updatePasswordVisibility();
  };

  if (addStudentBtn) {
    addStudentBtn.addEventListener("click", async () => {
      if (studentModal) studentModal.style.display = "flex";
      if (typeof lockBodyScroll === "function") lockBodyScroll();
      await loadStudentDropdowns();
      if (studentForm) studentForm.reset();
      setAdmissionDateToToday();
      updatePasswordVisibility();
    });
  }

  if (closeStudentModal)
    closeStudentModal.addEventListener("click", hideStudentModal);
  if (cancelStudentModal)
    cancelStudentModal.addEventListener("click", hideStudentModal);

  if (studentPhotoInput) {
    studentPhotoInput.addEventListener("change", (e) => {
      const file = e.target.files[0];
      if (file) {
        if (studentPhotoFileName) studentPhotoFileName.textContent = file.name;

        const reader = new FileReader();
        reader.onload = (event) => {
          if (studentPhotoPreview)
            studentPhotoPreview.src = event.target.result;
        };
        reader.readAsDataURL(file);
      } else {
        if (studentPhotoFileName)
          studentPhotoFileName.textContent = "No file chosen";
        if (studentPhotoPreview) studentPhotoPreview.src = DEFAULT_AVATAR;
      }
    });
  }

  if (studentForm) {
    studentForm.addEventListener("submit", async (e) => {
      e.preventDefault();

      const classSelectEl =
        studentClassSelect ||
        document.getElementById("studentClassSelect") ||
        document.getElementById("studentClass");
      const selectedClassId = classSelectEl ? classSelectEl.value : "";

      const requiresPortalAccount =
        typeof isEligibleClass === "function" &&
        isEligibleClass(selectedClassId) &&
        Boolean(document.getElementById("createStudentPortalAccount")?.checked);

      const newPassword = document.getElementById("newPassword")?.value || "";
      const confirmPassword =
        document.getElementById("confirmPassword")?.value || "";

      if (requiresPortalAccount) {
        const phone = document.getElementById("studentPhone")?.value.trim() || "";
        if (!/^(077|088)\d{7}$/.test(phone)) {
          showToast("Enter a 10-digit phone number starting with 077 or 088 to create the student login.", "error");
          return;
        }
        if (!newPassword) {
          if (typeof showToast === "function") {
            showToast(
              "Password is required for Grades 10, 11, and 12.",
              "error",
            );
          }
          return;
        }
        if (newPassword !== confirmPassword) {
          if (typeof showToast === "function") {
            showToast("Passwords do not match.", "error");
          }
          return;
        }
      }

      const submitBtn = document.getElementById("saveStudentBtn");
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Saving...";
      }

      try {
        let photoBase64 = null;

        if (
          studentPhotoInput &&
          studentPhotoInput.files.length > 0 &&
          typeof compressToBase64 === "function"
        ) {
          photoBase64 = await compressToBase64(
            studentPhotoInput.files[0],
            800,
            0.7,
          );
        }

        const firstName =
          document.getElementById("studentFirstName")?.value.trim() || "";
        const lastName =
          document.getElementById("studentLastName")?.value.trim() || "";
        const studentId =
          document.getElementById("studentCustomId")?.value.trim() ||
          document.getElementById("studentId")?.value.trim() ||
          "";

        const academicYearEl =
          document.getElementById("studentAcademicYear") ||
          document.getElementById("studentAcademicYearSelect");
        const academicYearId = academicYearEl ? academicYearEl.value : "";

        const dob =
          document.getElementById("studentDob")?.value ||
          document.getElementById("studentDateOfBirth")?.value ||
          "";

        const rawStatus =
          document.getElementById("studentStatus")?.value || "Active";

        const statusValue =
          rawStatus.charAt(0).toUpperCase() + rawStatus.slice(1).toLowerCase();

        const isEligible =
          typeof isEligibleClass === "function" &&
          isEligibleClass(selectedClassId);
        const createPortalAccount =
          isEligible &&
          Boolean(document.getElementById("createStudentPortalAccount")?.checked);

        const emailInput =
          document.getElementById("studentEmail")?.value.trim() || "";

        const phoneInput =
          document.getElementById("studentPhone")?.value.trim() || "";

        const payload = {
          student_id: studentId,
          first_name: firstName,
          last_name: lastName,
          full_name: `${firstName} ${lastName}`.trim(),
          class_id: selectedClassId,
          academic_year_id: academicYearId,
          date_of_birth: dob,
          gender: document.getElementById("studentGender")?.value || "",
          admission_date:
            document.getElementById("studentAdmissionDate")?.value || "",
          status: statusValue,
          phone_number: phoneInput,
          email: emailInput || null,
          create_portal_account: createPortalAccount,
          address:
            document.getElementById("studentAddress")?.value.trim() || "",
          medical_notes:
            document.getElementById("studentMedicalNotes")?.value.trim() || "",
          photo: photoBase64,
        };

        if (createPortalAccount) {
          payload.role = "student";
          payload.password = newPassword;
        }

        const { data: sessionData, error: sessionError } =
          await supabaseClient.auth.getSession();
        if (sessionError || !sessionData.session) {
          throw new Error("User session expired. Please log in again.");
        }

        const { data, error } = await supabaseClient.functions.invoke(
          "create-student",
          {
            body: payload,
            headers: {
              Authorization: `Bearer ${sessionData.session.access_token}`,
            },
          },
        );

        if (error) {
          let serverMessage = null;
          if (error.context) {
            try {
              const bodyText = await error.context.text();
              const jsonBody = JSON.parse(bodyText);
              serverMessage = jsonBody.message;
            } catch (e) {
              console.error("Failed to parse error body:", e);
            }
          }
          throw new Error(
            serverMessage ||
              data?.message ||
              error.message ||
              "Failed to create student.",
          );
        }

        if (data && !data.success) {
          throw new Error(data.message || "Failed to create student.");
        }

        if (typeof showToast === "function") {
          showToast("Student created successfully!", "success");
        }
        if (typeof hideStudentModal === "function") hideStudentModal();
        await window.invalidateSupabaseReadCache?.();
        if (typeof loadStudentsTable === "function") await loadStudentsTable();
      } catch (err) {
        showStudentError(err, "create");
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = "Save student";
        }
      }
    });
  }

  void initializeStudentsPage();
});

async function loadStudentDeletePermission() {
  try {
    const { data: { user }, error: authError } = await supabaseClient.auth.getUser();
    if (authError) throw authError;
    if (!user) {
      const error = new Error("Your session has expired.");
      error.status = 401;
      throw error;
    }

    const { data: profile, error } = await supabaseClient
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .single();

    if (error) throw error;
    canDeleteStudents = profile?.role === "admin";
    if (window.allStudentsCache) filterStudents();
  } catch (error) {
    showStudentError(error, "permission");
  }
}

function openStudentDeleteConfirmation(studentId) {
  if (!canDeleteStudents) return;
  const student = (window.allStudentsCache || []).find((item) => item.id === studentId);
  const dialog = document.getElementById("studentDeleteConfirm");
  const message = document.getElementById("studentDeleteMessage");
  const cancelButton = document.getElementById("cancelStudentDelete");
  if (!student || !dialog || !message || !cancelButton) return;

  const name = student.profiles?.full_name || "this student";
  const code = student.student_id ? ` (${student.student_id})` : "";
  message.textContent = `Permanently delete ${name}${code}? This also removes linked attendance, grades, enrollment, fees, payments, parent links, borrowing history, transfer history, and any student login. This cannot be undone.`;
  studentDeleteTrigger = document.activeElement;
  pendingStudentDeleteId = studentId;
  dialog.hidden = false;
  if (typeof lockBodyScroll === "function") lockBodyScroll();
  cancelButton.focus();
}

function closeStudentDeleteConfirmation(restoreFocus = true) {
  const dialog = document.getElementById("studentDeleteConfirm");
  if (!dialog) return;
  dialog.hidden = true;
  pendingStudentDeleteId = null;
  if (typeof unLockBodyScroll === "function") unLockBodyScroll();
  if (restoreFocus && studentDeleteTrigger?.isConnected) studentDeleteTrigger.focus();
  studentDeleteTrigger = null;
}

document.addEventListener("DOMContentLoaded", () => {
  const dialog = document.getElementById("studentDeleteConfirm");
  const cancelButton = document.getElementById("cancelStudentDelete");
  const confirmButton = document.getElementById("confirmStudentDelete");

  cancelButton?.addEventListener("click", () => closeStudentDeleteConfirmation());
  dialog?.addEventListener("click", (event) => {
    if (event.target === dialog) closeStudentDeleteConfirmation();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !dialog?.hidden) closeStudentDeleteConfirmation();
  });

  confirmButton?.addEventListener("click", async () => {
    const studentId = pendingStudentDeleteId;
    if (!canDeleteStudents || !studentId) return;

    confirmButton.disabled = true;
    confirmButton.textContent = "Deleting...";

    try {
      const { data, error } = await supabaseClient.functions.invoke("delete-student", {
        body: { student_id: studentId },
      });

      if (error) {
        let message = error.message || "Failed to delete student.";
        if (error.context) {
          try {
            const responseBody = await error.context.json();
            message = responseBody.message || message;
            if (Array.isArray(responseBody.blockers) && responseBody.blockers.length) {
              message += ` ${responseBody.blockers.join(" ")}`;
            }
          } catch {
            // Use the function error message when there is no JSON response.
          }
        }
        throw new Error(message);
      }

      if (!data?.success) throw new Error(data?.message || "Failed to delete student.");

      closeStudentDeleteConfirmation(false);
      if (typeof showToast === "function") {
        const warning = Array.isArray(data.warnings) ? data.warnings.join(" ") : "";
        showToast(warning || "Student and linked records deleted.", warning ? "error" : "success");
      }
      await window.invalidateSupabaseReadCache?.();
      await loadStudentsTable();
    } catch (error) {
      showStudentError(error, "delete");
    } finally {
      confirmButton.disabled = false;
      confirmButton.textContent = "Delete student";
    }
  });
});

const STUDENTS_PAGE_SIZE = 30;
let studentsOffset = 0;
let studentsHasMore = false;
let studentsLoading = false;
let studentsReloadRequested = false;
let studentsCacheKey = null;
let studentsSchoolId = null;

async function initializeStudentsPage() {
  let hasCachedStudents = false;
  try {
    const authContext = await window.getAuthContext?.();
    const userId = authContext?.user?.id;
    studentsSchoolId = authContext?.profile?.school_id || null;
    if (userId && studentsSchoolId) {
      studentsCacheKey = `students:${userId}:${studentsSchoolId}`;
      const cached = window.PageDataCache?.get(studentsCacheKey);
      if (Array.isArray(cached?.students)) {
        window.allStudentsCache = cached.students;
        studentsOffset = cached.students.length;
        studentsHasMore = cached.hasMore === true;
        populateClassFilterDropdown();
        filterStudents();
        const nextButton = document.getElementById("nextStudentsPage");
        if (nextButton) nextButton.hidden = !studentsHasMore;
        hasCachedStudents = true;
      }
    }
  } catch (error) {
    console.error("Could not restore the students cache:", error);
  }

  window.bindPageRefreshButton?.("refreshStudentsBtn", async () => {
    window.PageDataCache?.remove(studentsCacheKey);
    await loadStudentsTable({ silent: true, skipCache: true });
  });
  await loadStudentsTable({ silent: hasCachedStudents, skipCache: true });
}

function toStudentListCache(students) {
  return (students || []).map((student) => ({
    id: student.id,
    school_id: student.school_id,
    student_id: student.student_id,
    gender: student.gender,
    created_at: student.created_at,
    updated_at: student.updated_at,
    profiles: {
      full_name: student.profiles?.full_name || "",
      photo_url: student.profiles?.photo_url || "",
      status: student.profiles?.status || "",
      phone_number: student.profiles?.phone_number || "",
      email: student.profiles?.email || "",
    },
    classes: student.classes ? { name: student.classes.name } : null,
    academic_years: student.academic_years
      ? { year_label: student.academic_years.year_label }
      : null,
  }));
}

async function loadStudentsTable(options = {}) {
  const tableBody = document.getElementById("studentsTableBody");
  if (!tableBody) return;
  const append = options.append === true;
  const silent = options.silent === true;
  const nextButton = document.getElementById("nextStudentsPage");

  if (studentsLoading) {
    if (!append) studentsReloadRequested = options;
    return;
  }
  if (append && !studentsHasMore) return;
  studentsLoading = true;

  if (!append) {
    studentsOffset = 0;
    if (!silent) {
      studentsHasMore = false;
      window.allStudentsCache = [];
    }
    if (nextButton) {
      nextButton.hidden = true;
      nextButton.disabled = false;
      nextButton.textContent = "Load more students";
    }
    if (!silent) tableBody.innerHTML = `
      <tr>
       <td colspan="5" style="text-align: center; padding: 2rem; color: #64748b;">
          <i class="fa-solid fa-spinner fa-spin" style="margin-right: 0.5rem;"></i>
          Loading students...
        </td>
      </tr>
    `;
  } else if (nextButton) {
    nextButton.disabled = true;
    nextButton.textContent = "Loading...";
  }

  try {
    if (!append) void loadStudentKpis(studentsSchoolId);
    let studentsQuery = supabaseClient
      .from("students")
      .select(
        `
        id,
        school_id,
        student_id,
        gender,
        date_of_birth,
        admission_date,
        address,
        medical_notes,
        created_at,
        updated_at,
        profiles (
          full_name,
          photo_url,
          status,
          phone_number,
          email,
          created_at,
          updated_at
        ),
        classes (
          name
        ),
        academic_years (
          year_label
        )
      `,
      )
      .order("created_at", { ascending: false })
      .order("id", { ascending: false });
    if (studentsSchoolId) studentsQuery = studentsQuery.eq("school_id", studentsSchoolId);
    const { data: page, error } = await studentsQuery.range(
      studentsOffset,
      studentsOffset + STUDENTS_PAGE_SIZE,
    );

    if (error) throw error;

    const students = page || [];
    const visibleStudents = students.slice(0, STUDENTS_PAGE_SIZE);
    studentsHasMore = students.length > STUDENTS_PAGE_SIZE;
    studentsOffset += visibleStudents.length;

    if (!append && visibleStudents.length === 0) {
      window.allStudentsCache = [];
      window.PageDataCache?.set(studentsCacheKey, { students: [], hasMore: false });
      filterStudents();
      tableBody.innerHTML = `
        <tr>
          <td colspan="5" style="text-align: center; padding: 28px; color: #64748b;">
            No students found.
          </td>
        </tr>
      `;
      return;
    }

    window.allStudentsCache = append
      ? (window.allStudentsCache || []).concat(visibleStudents)
      : visibleStudents;
    if (!append) {
      window.PageDataCache?.set(studentsCacheKey, {
        students: toStudentListCache(visibleStudents),
        hasMore: studentsHasMore,
      });
    }

    populateClassFilterDropdown();
    filterStudents();
  } catch (err) {
    const message = studentErrorMessage(err, "load");
    console.error("Error fetching students:", err);
    if (silent) studentsOffset = (window.allStudentsCache || []).length;
    if (!append && !silent) {
      tableBody.replaceChildren();
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = 5;
      cell.className = "students-load-error";
      const text = document.createElement("p");
      text.textContent = message;
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "students-retry-btn";
      retry.textContent = "Try again";
      retry.addEventListener("click", () => loadStudentsTable(), { once: true });
      cell.append(text, retry);
      row.appendChild(cell);
      tableBody.appendChild(row);
    } else if (append) {
      if (typeof showToast === "function") showToast(message, "error");
      nextButton?.removeAttribute("disabled");
    } else if (typeof showToast === "function") {
      showToast(message, "error");
    }
  } finally {
    studentsLoading = false;
    if (nextButton) {
      nextButton.hidden = !studentsHasMore;
      nextButton.disabled = false;
      nextButton.textContent = "Load more students";
    }
    if (studentsReloadRequested) {
      const reloadOptions = studentsReloadRequested;
      studentsReloadRequested = false;
      queueMicrotask(() => { void loadStudentsTable(reloadOptions); });
    }
  }
}

document.addEventListener("DOMContentLoaded", () => {
  document
    .getElementById("nextStudentsPage")
    ?.addEventListener("click", () => loadStudentsTable({ append: true }));
});

document.addEventListener("DOMContentLoaded", async () => {
  const authContext = await window.getAuthContext?.();
  const schoolId = authContext?.profile?.school_id;
  if (!authContext?.user?.id || !schoolId) return;

  const client = window.supabaseClient || supabaseClient;
  if (typeof client.channel !== "function") return;
  let refreshTimer = null;
  const refresh = () => {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(async () => {
      await window.invalidateSupabaseReadCache?.();
      window.PageDataCache?.remove(studentsCacheKey);
      await loadStudentsTable({ silent: true, skipCache: true });
    }, 150);
  };
  const channel = client.channel(`students-list:${schoolId}`)
    .on("postgres_changes", {
      event: "*", schema: "public", table: "students", filter: `school_id=eq.${schoolId}`,
    }, refresh)
    .on("postgres_changes", {
      event: "UPDATE", schema: "public", table: "profiles", filter: `school_id=eq.${schoolId}`,
    }, refresh)
    .subscribe();
  const cleanup = () => {
    clearTimeout(refreshTimer);
    void client.removeChannel(channel);
  };
  window.addEventListener("pagehide", cleanup, { once: true });
  window.addEventListener("thub:page-dispose", cleanup, { once: true });
});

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

async function viewStudent(id) {
  let student = (window.allStudentsCache || []).find((s) => s.id === id) || null;
  let fetchError = null;

  if (!student) {
    try {
      const { data, error } = await supabaseClient
        .from("students")
        .select(
          `
          *,
          profiles (*),
          classes:class_id (name),
          academic_years:academic_year_id (year_label)
        `,
        )
        .eq("id", id)
        .single();

      if (error) throw error;
      if (data) student = data;
    } catch (err) {
      fetchError = err;
      console.warn(
        "Could not fetch student from network:",
        err,
      );
    }
  }

  if (!student) {
    console.error("Student not found for ID:", id);
    showToast(studentErrorMessage(fetchError || { code: "PGRST116" }, "view"), "error");
    return;
  }
  if (fetchError && typeof showToast === "function") {
    showToast("Could not refresh this student’s details. Showing the information already loaded.", "info");
  }

  const profile = student.profiles || {};
  const createLoginBtn = document.getElementById("createStudentLoginBtn");
  const canCreateLogin = isEligibleClassName(student.classes?.name || "");
  if (createLoginBtn) {
    createLoginBtn.hidden = true;
    createLoginBtn.dataset.studentRecordId = String(student.id || "");
    createLoginBtn.dataset.studentPhone = String(profile.phone_number || "");
    createLoginBtn.dataset.studentEmail = String(profile.email || "");
  }

  document.getElementById("viewStudentName").textContent =
    profile.full_name || "-";

  const photoEl = document.getElementById("viewStudentPhoto");
  if (photoEl) {
    photoEl.src = profile.photo_url || DEFAULT_AVATAR;
    photoEl.onerror = function () {
      this.onerror = null;
      this.src = DEFAULT_AVATAR;
    };
  }

  const statusElement = document.getElementById("viewStudentStatus");
  const rawStatus = (profile.status || "active").toLowerCase();
  if (statusElement) {
    statusElement.textContent =
      rawStatus.charAt(0).toUpperCase() + rawStatus.slice(1);
    statusElement.className = `view-student-status ${rawStatus === "active" ? "status-active" : "status-inactive"}`;
  }

  document.getElementById("viewStudentCustomId").textContent =
    student.student_id || "-";
  document.getElementById("viewStudentGender").textContent =
    student.gender || "-";
  document.getElementById("viewStudentDob").textContent = formatDate(
    student.date_of_birth,
  );
  document.getElementById("viewStudentClass").textContent =
    student.classes?.name || "-";
  document.getElementById("viewStudentAcademicYear").textContent =
    student.academic_years?.year_label || "-";
  document.getElementById("viewStudentAdmissionDate").textContent = formatDate(
    student.admission_date,
  );
  document.getElementById("viewStudentPhone").textContent =
    profile.phone_number || "-";
  document.getElementById("viewStudentEmail").textContent =
    profile.email || "-";
  document.getElementById("viewStudentAddress").textContent =
    student.address || "-";
  document.getElementById("viewStudentMedicalNotes").textContent =
    student.medical_notes || "-";
  document.getElementById("viewStudentCreatedAt").textContent = formatDate(
    student.created_at || profile.created_at,
  );
  document.getElementById("viewStudentUpdatedAt").textContent = formatDate(
    student.updated_at || profile.updated_at,
  );

  const viewStudentModal = document.getElementById("viewStudentModal");
  if (viewStudentModal) {
    viewStudentModal.style.display = "flex";
    if (typeof lockBodyScroll === "function") lockBodyScroll();
  }
  if (canCreateLogin && createLoginBtn) {
    void refreshStudentLoginAction(student.id, createLoginBtn);
  }
}

async function refreshStudentLoginAction(studentRecordId, button) {
  try {
    const { data: sessionData, error: sessionError } =
      await supabaseClient.auth.getSession();
    if (sessionError || !sessionData.session) throw new Error("Session expired.");
    const { data, error } = await supabaseClient.functions.invoke(
      "create-student-login",
      {
        body: { action: "status", student_record_id: studentRecordId },
        headers: {
          Authorization: `Bearer ${sessionData.session.access_token}`,
        },
      },
    );
    if (error || !data?.success) throw error || new Error(data?.message || "Login status unavailable.");
    if (button.dataset.studentRecordId === String(studentRecordId)) {
      button.hidden = data.has_login === true;
    }
  } catch (error) {
    console.warn("Could not verify student login status:", error);
    if (button.dataset.studentRecordId === String(studentRecordId)) {
      button.hidden = false;
      button.title = "Could not check login status. The server will prevent duplicate accounts.";
    }
  }
}

function closeViewStudentModal() {
  const viewStudentModal = document.getElementById("viewStudentModal");
  if (viewStudentModal) {
    viewStudentModal.style.display = "none";
    if (typeof unlockBodyScroll === "function") unlockBodyScroll();
  }
}

document.addEventListener("DOMContentLoaded", () => {
  const createLoginBtn = document.getElementById("createStudentLoginBtn");
  const createLoginModal = document.getElementById("createStudentLoginModal");
  const createLoginForm = document.getElementById("createStudentLoginForm");
  const closeCreateLoginModal = () => {
    if (!createLoginModal) return;
    createLoginModal.style.display = "none";
    createLoginModal.setAttribute("aria-hidden", "true");
    createLoginForm?.reset();
  };

  createLoginBtn?.addEventListener("click", () => {
    if (!createLoginModal) return;
    document.getElementById("studentLoginRecordId").value =
      createLoginBtn.dataset.studentRecordId || "";
    document.getElementById("studentLoginPhone").value =
      createLoginBtn.dataset.studentPhone || "";
    document.getElementById("studentLoginEmail").value =
      createLoginBtn.dataset.studentEmail || "";
    createLoginModal.style.display = "flex";
    createLoginModal.setAttribute("aria-hidden", "false");
    document.getElementById("studentLoginPhone")?.focus();
  });

  document
    .getElementById("closeStudentLoginModal")
    ?.addEventListener("click", closeCreateLoginModal);
  document
    .getElementById("cancelStudentLoginModal")
    ?.addEventListener("click", closeCreateLoginModal);
  createLoginModal?.addEventListener("click", (event) => {
    if (event.target === createLoginModal) closeCreateLoginModal();
  });

  createLoginForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const saveBtn = document.getElementById("saveStudentLoginBtn");
    const studentRecordId =
      document.getElementById("studentLoginRecordId")?.value || "";
    const phoneNumber =
      document.getElementById("studentLoginPhone")?.value.trim() || "";
    const email =
      document.getElementById("studentLoginEmail")?.value.trim().toLowerCase() || "";
    const password =
      document.getElementById("studentLoginPassword")?.value || "";

    if (!/^(077|088)\d{7}$/.test(phoneNumber)) {
      showToast("Enter a 10-digit phone number starting with 077 or 088.", "error");
      return;
    }
    if (!/^[a-zA-Z0-9._-]+@gmail\.com$/i.test(email)) {
      showToast("Use a valid @gmail.com address for the student login.", "error");
      return;
    }
    const strongPassword = /^(?=.*[a-z])(?=.*[A-Z])(?=.*[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]).{12,20}$/;
    if (!strongPassword.test(password) || /\s/.test(password)) {
      showToast("Password must be 12–20 characters with uppercase, lowercase, and a special character; no spaces.", "error");
      return;
    }

    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = "Creating...";
    }
    try {
      const { data: sessionData, error: sessionError } =
        await supabaseClient.auth.getSession();
      if (sessionError || !sessionData.session) {
        throw new Error("Your session expired. Sign in again and retry.");
      }
      const { data, error } = await supabaseClient.functions.invoke(
        "create-student-login",
        {
          body: {
            student_record_id: studentRecordId,
            phone_number: phoneNumber,
            email,
            password,
          },
          headers: {
            Authorization: `Bearer ${sessionData.session.access_token}`,
          },
        },
      );
      if (error) {
        let message = data?.message || error.message;
        if (error.context) {
          try {
            const responseBody = await error.context.json();
            message = responseBody?.message || message;
          } catch (_parseError) {
            // Keep the SDK error message if the response is not JSON.
          }
        }
        throw new Error(message || "Could not create the student login.");
      }
      if (!data?.success) {
        throw new Error(data?.message || "Could not create the student login.");
      }

      const student = (window.allStudentsCache || []).find(
        (entry) => String(entry.id) === String(studentRecordId),
      );
      if (student) {
        student.profiles = {
          ...(student.profiles || {}),
          email,
          phone_number: phoneNumber,
        };
      }
      document.getElementById("viewStudentEmail").textContent = email;
      document.getElementById("viewStudentPhone").textContent = phoneNumber;
      if (createLoginBtn) createLoginBtn.hidden = true;
      closeCreateLoginModal();
      const viewModal = document.getElementById("viewStudentModal");
      if (viewModal) viewModal.style.display = "none";
      if (typeof unLockBodyScroll === "function") unLockBodyScroll();
      showToast("Student login created. Share the email and temporary password with the student securely.", "success");
    } catch (error) {
      showStudentError(error, "create");
    } finally {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = "Create Login";
      }
    }
  });

  document
    .getElementById("closeViewStudentModal")
    ?.addEventListener("click", closeViewStudentModal);
  document
    .getElementById("closeViewBtn")
    ?.addEventListener("click", closeViewStudentModal);
});

let initialStudentData = {};

function editStudent(id) {
  const student = (window.allStudentsCache || []).find((s) => s.id === id);
  if (!student) {
    console.error("Student not found for ID:", id);
    if (typeof showToast === "function") {
      showToast(studentErrorMessage({ code: "PGRST116" }, "view"), "error");
    }
    return;
  }

  const profile = student.profiles || {};

  const fullName = (profile.full_name || "").trim();
  const spaceIndex = fullName.indexOf(" ");
  let firstName = fullName;
  let lastName = "";
  if (spaceIndex !== -1) {
    firstName = fullName.substring(0, spaceIndex);
    lastName = fullName.substring(spaceIndex + 1);
  }

  document.getElementById("editStudentDbId").value = student.id;
  document.getElementById("editStudentFirstName").value = firstName;
  document.getElementById("editStudentLastName").value = lastName;
  document.getElementById("editStudentGender").value = student.gender || "";
  document.getElementById("editStudentDob").value = student.date_of_birth || "";
  document.getElementById("editStudentAdmissionDate").value =
    student.admission_date || "";

  const status = (profile.status || "active").toLowerCase();
  const statusFormatted = status === "active" ? "Active" : "Inactive";
  document.getElementById("editStudentStatus").value = statusFormatted;

  document.getElementById("editStudentAddress").value = student.address || "";
  document.getElementById("editStudentMedicalNotes").value =
    student.medical_notes || "";

  const previewImg = document.getElementById("editStudentPhotoPreview");
  if (previewImg) {
    previewImg.src = profile.photo_url || DEFAULT_AVATAR;
  }

  const photoFileName = document.getElementById("editStudentPhotoFileName");
  if (photoFileName) {
    photoFileName.textContent = "No file chosen";
  }

  initialStudentData = {
    firstName: firstName,
    lastName: lastName,
    gender: student.gender || "",
    dateOfBirth: student.date_of_birth || "",
    admissionDate: student.admission_date || "",
    status: statusFormatted,
    address: (student.address || "").trim(),
    medicalNotes: (student.medical_notes || "").trim(),
  };

  const modal = document.getElementById("editStudentModal");
  if (modal) {
    modal.style.display = "flex";
    if (typeof lockBodyScroll === "function") lockBodyScroll();
  }
}

function closeEditStudentModal() {
  const modal = document.getElementById("editStudentModal");
  if (modal) {
    modal.style.display = "none";
    if (typeof unlockBodyScroll === "function") unlockBodyScroll();
  }
  document.getElementById("editStudentForm")?.reset();
}

document.addEventListener("DOMContentLoaded", () => {
  document
    .getElementById("closeEditStudentModal")
    ?.addEventListener("click", closeEditStudentModal);
  document
    .getElementById("cancelEditStudentModal")
    ?.addEventListener("click", closeEditStudentModal);

  const editPhotoInput = document.getElementById("editStudentPhoto");
  editPhotoInput?.addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (file) {
      document.getElementById("editStudentPhotoFileName").textContent =
        file.name;

      const previewEl = document.getElementById("editStudentPhotoPreview");
      if (previewEl) {
        previewEl.src = URL.createObjectURL(file);
      }
    }
  });

  const editForm = document.getElementById("editStudentForm");
  if (editForm) {
    editForm.addEventListener("submit", async (e) => {
      e.preventDefault();

      const firstName = document
        .getElementById("editStudentFirstName")
        .value.trim();
      const lastName = document
        .getElementById("editStudentLastName")
        .value.trim();
      const gender = document.getElementById("editStudentGender").value;
      const dateOfBirth = document.getElementById("editStudentDob").value;
      const admissionDate = document.getElementById(
        "editStudentAdmissionDate",
      ).value;
      const status = document.getElementById("editStudentStatus").value;
      const address = document
        .getElementById("editStudentAddress")
        .value.trim();
      const medicalNotes = document
        .getElementById("editStudentMedicalNotes")
        .value.trim();
      const hasNewPhoto = editPhotoInput && editPhotoInput.files.length > 0;

      const hasChanges =
        hasNewPhoto ||
        firstName !== initialStudentData.firstName ||
        lastName !== initialStudentData.lastName ||
        gender !== initialStudentData.gender ||
        dateOfBirth !== initialStudentData.dateOfBirth ||
        admissionDate !== initialStudentData.admissionDate ||
        status !== initialStudentData.status ||
        address !== initialStudentData.address ||
        medicalNotes !== initialStudentData.medicalNotes;

      if (!hasChanges) {
        if (typeof showToast === "function") {
          showToast("No changes detected.", "info");
        }
        return;
      }

      const submitBtn = document.getElementById("saveEditStudentBtn");
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Updating...";
      }

      try {
        const studentDbId = document.getElementById("editStudentDbId").value;
        let photoBase64 = null;

        if (
          editPhotoInput &&
          editPhotoInput.files.length > 0 &&
          typeof compressToBase64 === "function"
        ) {
          photoBase64 = await compressToBase64(
            editPhotoInput.files[0],
            800,
            0.7,
          );
        }

        const firstName = document
          .getElementById("editStudentFirstName")
          .value.trim();
        const lastName = document
          .getElementById("editStudentLastName")
          .value.trim();

        const payload = {
          student_id: studentDbId,
          first_name: firstName,
          last_name: lastName,
          full_name: `${firstName} ${lastName}`.trim(),
          gender: document.getElementById("editStudentGender").value,
          date_of_birth: document.getElementById("editStudentDob").value,
          admission_date: document.getElementById("editStudentAdmissionDate")
            .value,
          status: document.getElementById("editStudentStatus").value,
          address: document.getElementById("editStudentAddress").value.trim(),
          medical_notes: document
            .getElementById("editStudentMedicalNotes")
            .value.trim(),
          photo: photoBase64,
        };

        const { data: sessionData, error: sessionError } =
          await supabaseClient.auth.getSession();
        if (sessionError || !sessionData.session) {
          throw new Error("User session expired. Please log in again.");
        }

        const { data, error } = await supabaseClient.functions.invoke(
          "update-student",
          {
            body: payload,
            headers: {
              Authorization: `Bearer ${sessionData.session.access_token}`,
            },
          },
        );

        if (error) {
          let serverMessage = null;
          if (error.context) {
            try {
              const bodyText = await error.context.text();
              const jsonBody = JSON.parse(bodyText);
              serverMessage = jsonBody.message;
            } catch (e) {
              console.error("Failed to parse error body:", e);
            }
          }
          throw new Error(
            serverMessage ||
              data?.message ||
              error.message ||
              "Failed to update student.",
          );
        }

        if (data && !data.success) {
          throw new Error(data.message || "Failed to update student.");
        }

        await window.invalidateSupabaseReadCache?.();
        if (typeof showToast === "function") {
          showToast("Student updated successfully!", "success");
        }
        closeEditStudentModal();
        if (typeof loadStudentsTable === "function") await loadStudentsTable();
      } catch (err) {
        showStudentError(err, "update");
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = "Update Student";
        }
      }
    });
  }
});

function populateEditStudentModal(student) {
  document.getElementById("editStudentDbId").value = student.id || "";
  document.getElementById("editStudentFirstName").value =
    student.first_name || "";
  document.getElementById("editStudentLastName").value =
    student.last_name || "";
  document.getElementById("editStudentGender").value = student.gender || "";
  document.getElementById("editStudentDob").value = student.date_of_birth || "";
  document.getElementById("editStudentAdmissionDate").value =
    student.admission_date || "";
  document.getElementById("editStudentStatus").value = student.status || "";
  document.getElementById("editStudentAddress").value = student.address || "";
  document.getElementById("editStudentMedicalNotes").value =
    student.medical_notes || "";

  if (editPhotoInput) editPhotoInput.value = "";

  initialStudentData = {
    firstName: (student.first_name || "").trim(),
    lastName: (student.last_name || "").trim(),
    gender: (student.gender || "").trim(),
    dateOfBirth: (student.date_of_birth || "").trim(),
    admissionDate: (student.admission_date || "").trim(),
    status: (student.status || "").trim(),
    address: (student.address || "").trim(),
    medicalNotes: (student.medical_notes || "").trim(),
  };
}

// ==========================================
// BATCH STUDENT IMPORT
// ==========================================
const BATCH_DEFAULT_HEADERS = [
  "student_id",
  "first_name",
  "last_name",
  "gender",
  "date_of_birth",
  "class_name",
  "admission_date",
  "status",
  "phone_number",
  "email",
  "password",
  "address",
  "medical_notes",
  "photo_file",
  "create_portal_account",
];

const BATCH_TEMPLATE_HEADERS = [
  "student_id",
  "first_name",
  "last_name",
  "gender",
  "date_of_birth",
  "class_name",
  "academic_year",
  "admission_date",
  "status",
  "phone_number",
  "email",
  "password",
  "address",
  "medical_notes",
  "photo_file",
  "create_portal_account",
];

const BATCH_HEADER_ALIASES = {
  student_id: "student_id",
  studentid: "student_id",
  id: "student_id",
  first_name: "first_name",
  firstname: "first_name",
  last_name: "last_name",
  lastname: "last_name",
  full_name: "full_name",
  fullname: "full_name",
  name: "full_name",
  gender: "gender",
  sex: "gender",
  date_of_birth: "date_of_birth",
  dateofbirth: "date_of_birth",
  dob: "date_of_birth",
  birth_date: "date_of_birth",
  birthdate: "date_of_birth",
  class_name: "class_name",
  classname: "class_name",
  class: "class_name",
  grade: "class_name",
  academic_year: "academic_year",
  academicyear: "academic_year",
  year: "academic_year",
  year_label: "academic_year",
  yearlabel: "academic_year",
  admission_date: "admission_date",
  admissiondate: "admission_date",
  status: "status",
  phone_number: "phone_number",
  phonenumber: "phone_number",
  phone: "phone_number",
  email: "email",
  password: "password",
  create_portal_account: "create_portal_account",
  createportalaccount: "create_portal_account",
  portal_account: "create_portal_account",
  portalaccount: "create_portal_account",
  create_login: "create_portal_account",
  createlogin: "create_portal_account",
  address: "address",
  medical_notes: "medical_notes",
  medicalnotes: "medical_notes",
  photo: "photo",
  photo_file: "photo",
  photofile: "photo",
  photo_filename: "photo",
  photofilename: "photo",
  photo_url: "photo",
  photourl: "photo",
  image: "photo",
  avatar: "photo",
};

const STUDENT_TEMPLATE_SAMPLES = [
  { first: "Martha", last: "Kollie", gender: "Female", address: "Monrovia" },
  { first: "Joseph", last: "Weah", gender: "Male", address: "Paynesville" },
  { first: "Grace", last: "Toe", gender: "Female", address: "Sinkor" },
  { first: "Daniel", last: "Gaye", gender: "Male", address: "Congo Town" },
  { first: "Esther", last: "Flomo", gender: "Female", address: "Gardnersville" },
  { first: "Samuel", last: "Nimely", gender: "Male", address: "Brewerville" },
];

function batchImportLookupKey(value) {
  return String(value || "").trim().toLowerCase();
}

function normalizeBatchHeaderKey(raw) {
  const cleaned = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (BATCH_HEADER_ALIASES[cleaned]) return BATCH_HEADER_ALIASES[cleaned];
  const compact = cleaned.replace(/_/g, "");
  return BATCH_HEADER_ALIASES[compact] || null;
}

function detectBatchDelimiter(text) {
  const firstLine = (String(text || "").split(/\r?\n/).find((l) => l.trim()) || "");
  const tabCount = (firstLine.match(/\t/g) || []).length;
  const commaCount = (firstLine.match(/,/g) || []).length;
  return tabCount > commaCount ? "\t" : ",";
}

function parseDelimitedText(rawText) {
  const text = String(rawText || "").replace(/^\uFEFF/, "").trim();
  if (!text) return [];
  const delimiter = detectBatchDelimiter(text);
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"' && cell.length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && next === "\n") i += 1;
      row.push(cell.trim());
      if (row.some((v) => v !== "")) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }

  if (inQuotes) {
    throw new Error("The CSV or pasted text has an unclosed quoted value.");
  }

  row.push(cell.trim());
  if (row.some((v) => v !== "")) rows.push(row);
  return rows;
}

function isValidIsoCalendarDate(isoDate) {
  const match = String(isoDate || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function normalizeBatchDate(rawValue) {
  const val = String(rawValue || "").trim();
  if (!val) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
    return isValidIsoCalendarDate(val) ? val : null;
  }

  const slashMatch = val.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (slashMatch) {
    const first = Number(slashMatch[1]);
    const second = Number(slashMatch[2]);
    const year = slashMatch[3];
    let month = first;
    let day = second;
    if (first > 12 && second <= 12) {
      day = first;
      month = second;
    }
    const candidate = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    return isValidIsoCalendarDate(candidate) ? candidate : null;
  }

  const parsed = new Date(val);
  if (!Number.isNaN(parsed.getTime())) {
    const candidate = parsed.toISOString().slice(0, 10);
    return isValidIsoCalendarDate(candidate) ? candidate : null;
  }
  return null;
}

function normalizeBatchGender(rawGender) {
  const raw = String(rawGender || "").trim();
  if (!raw) return "";
  const g = raw.toLowerCase();
  if (g === "m" || g === "male") return "Male";
  if (g === "f" || g === "female") return "Female";
  return null;
}

function normalizeBatchStatus(rawStatus) {
  const raw = String(rawStatus || "").trim();
  if (!raw) return "";
  const s = raw.toLowerCase();
  if (s === "active") return "Active";
  if (s === "inactive") return "Inactive";
  return null;
}

function sortStudentBatchClasses(classes) {
  return [...(classes || [])]
    .filter((c) => String(c?.name || "").trim())
    .sort((a, b) =>
      String(a.name).localeCompare(String(b.name), undefined, { numeric: true }),
    );
}

function buildUniqueSampleStudentIds(existingIds, count, prefix = "ST-", startNum = 1001) {
  const taken = new Set(
    [...(existingIds || [])].map((id) => batchImportLookupKey(id)).filter(Boolean),
  );
  const result = [];
  let current = startNum;
  while (result.length < count) {
    const candidate = `${prefix}${current}`;
    const key = batchImportLookupKey(candidate);
    if (!taken.has(key)) {
      taken.add(key);
      result.push(candidate);
    }
    current += 1;
  }
  return result;
}

function inferSampleDobForClass(className, referenceYear) {
  const name = String(className || "").trim();
  const baseYear = Number(referenceYear) || new Date().getUTCFullYear();
  if (/abc|nursery|kg|kinder/i.test(name)) {
    return `${baseYear - 6}-05-14`;
  }
  const gradeMatch = name.match(/(\d+)/);
  const grade = gradeMatch ? Number(gradeMatch[1]) : 7;
  const age = Math.min(20, Math.max(6, grade + 6));
  return `${baseYear - age}-04-15`;
}

const MAX_BATCH_PHOTO_BYTES = 10 * 1024 * 1024;
const BATCH_PHOTO_ALLOWED_EXT_RE = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;

function normalizeBatchPhotoMatchKey(value) {
  return String(value || "")
    .trim()
    .replace(/^.*[\\/]/, "")
    .replace(/\.[^./\\]+$/, "")
    .trim()
    .toLowerCase();
}

function compactBatchPhotoKey(value) {
  return normalizeBatchPhotoMatchKey(value).replace(/[^a-z0-9]+/g, "");
}

function validateBatchPhotoFile(file) {
  if (!file) return "No photo file selected.";
  const mime = String(file.type || "").trim().toLowerCase();
  const name = String(file.name || "").trim();
  const isImageMime = mime.startsWith("image/");
  const isImageExt = BATCH_PHOTO_ALLOWED_EXT_RE.test(name);
  if ((mime && !isImageMime) || (!mime && !isImageExt)) {
    return "Choose an image file (JPG, PNG, or WebP).";
  }
  if (Number(file.size) > MAX_BATCH_PHOTO_BYTES) {
    return "Photo must be smaller than 10 MB.";
  }
  return "";
}

function matchPhotoFilesToStudentRows(files, rows) {
  const fileList = Array.from(files || []).filter(Boolean);
  const queuedRows = Array.isArray(rows) ? rows : [];
  const claimedRowIndices = new Set();
  const matches = [];
  const remainingFiles = [];

  const fileDescriptors = fileList.map((file) => {
    const baseName = String(file.name || "").trim().replace(/^.*[\\/]/, "").toLowerCase();
    const stemKey = normalizeBatchPhotoMatchKey(baseName);
    const compactKey = compactBatchPhotoKey(baseName);
    return { file, baseName, stemKey, compactKey };
  });

  const assignPass = (list, matcherFn) => {
    const nextRemaining = [];
    for (const desc of list) {
      let matchedIndex = -1;
      for (let i = 0; i < queuedRows.length; i += 1) {
        if (claimedRowIndices.has(i)) continue;
        const row = queuedRows[i];
        if (!row || row.imported) continue;
        if (matcherFn(desc, row)) {
          matchedIndex = i;
          break;
        }
      }
      if (matchedIndex >= 0) {
        claimedRowIndices.add(matchedIndex);
        matches.push({ rowIndex: matchedIndex, file: desc.file });
      } else {
        nextRemaining.push(desc);
      }
    }
    return nextRemaining;
  };

  // Priority 1: explicit CSV photo_file hint (filename or stem)
  let pending = assignPass(fileDescriptors, (desc, row) => {
    const rawHint = String(row.photoHint || "").trim();
    if (!rawHint || /^data:image\//i.test(rawHint)) return false;
    const hintBase = rawHint.replace(/^.*[\\/]/, "").toLowerCase();
    const hintStem = normalizeBatchPhotoMatchKey(hintBase);
    const hintCompact = compactBatchPhotoKey(hintBase);
    return (
      (hintBase && hintBase === desc.baseName) ||
      (hintStem && hintStem === desc.stemKey) ||
      (hintCompact && hintCompact === desc.compactKey)
    );
  });

  // Priority 2: Student ID match against filename stem
  pending = assignPass(pending, (desc, row) => {
    const idRaw = String(row.studentId || "").trim().toLowerCase();
    if (!idRaw) return false;
    const idCompact = idRaw.replace(/[^a-z0-9]+/g, "");
    return (
      idRaw === desc.stemKey ||
      (idCompact && idCompact === desc.compactKey)
    );
  });

  // Priority 3: Student full name match against filename stem
  pending = assignPass(pending, (desc, row) => {
    const fullName = `${row.firstName || ""} ${row.lastName || ""}`.trim().toLowerCase();
    if (!fullName) return false;
    const fullCompact = fullName.replace(/[^a-z0-9]+/g, "");
    return (
      fullName === desc.stemKey ||
      (fullCompact && fullCompact === desc.compactKey)
    );
  });

  for (const desc of pending) {
    remainingFiles.push(desc.file);
  }

  return { matches, unmatched: remainingFiles };
}

function buildStudentTemplateData(options = {}) {
  const {
    years = [],
    classes = [],
    existingStudentIds = new Set(),
    today = new Date().toISOString().slice(0, 10),
  } = options;

  const validYears = (years || []).filter((y) => String(y?.year_label || "").trim());
  const activeYear =
    validYears.find((y) => batchImportLookupKey(y.status) === "active") ||
    validYears[0] ||
    null;
  const yearLabel = activeYear ? String(activeYear.year_label).trim() : "2026/2027";
  const yearStartMatch = yearLabel.match(/(\d{4})/);
  const refYear = yearStartMatch ? Number(yearStartMatch[1]) : new Date().getUTCFullYear();

  const nonEmptyClasses = sortStudentBatchClasses(classes);
  const activeClasses = nonEmptyClasses.filter(
    (c) => !c.status || batchImportLookupKey(c.status) === "active",
  );
  const templateClasses = (activeClasses.length ? activeClasses : nonEmptyClasses).map(
    (c) => String(c.name).trim(),
  );
  const finalClasses = templateClasses.length ? templateClasses : ["Grade 7", "Grade 10"];

  const sampleIds = buildUniqueSampleStudentIds(existingStudentIds, finalClasses.length);
  const rows = finalClasses.map((className, index) => {
    const sample = STUDENT_TEMPLATE_SAMPLES[index % STUDENT_TEMPLATE_SAMPLES.length];
    const studentId = sampleIds[index];
    const isSenior = isEligibleClassName(className);
    const emailSlug = `${sample.first}.${sample.last}.${studentId}`
      .toLowerCase()
      .replace(/[^a-z0-9.]+/g, "");

    return {
      student_id: studentId,
      first_name: sample.first,
      last_name: sample.last,
      gender: sample.gender,
      date_of_birth: inferSampleDobForClass(className, refYear),
      class_name: className,
      academic_year: yearLabel,
      admission_date: today,
      status: "Active",
      phone_number: isSenior ? "0770000100" : "",
      email: isSenior ? `${emailSlug}@gmail.com` : "",
      password: isSenior ? "Student@2026" : "",
      address: sample.address,
      medical_notes: "",
      photo_file: "",
      create_portal_account: isSenior ? "true" : "false",
    };
  });

  const slug = yearLabel.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "");
  return {
    headers: BATCH_TEMPLATE_HEADERS,
    rows,
    yearLabel,
    classCount: finalClasses.length,
    filename: slug
      ? `students-import-template-${slug}.csv`
      : "students-import-template.csv",
  };
}

function buildStudentPreviewRowsFromDelimitedText(rawText, lookups = {}, defaults = {}) {
  const parsed = parseDelimitedText(rawText);
  if (!parsed.length) return [];

  const firstRowKeys = parsed[0].map(normalizeBatchHeaderKey);
  const hasHeaderRow = firstRowKeys.filter(Boolean).length >= 2;
  const headers = hasHeaderRow
    ? firstRowKeys.map((k, idx) => k || `col_${idx}`)
    : BATCH_DEFAULT_HEADERS;
  const dataRows = hasHeaderRow ? parsed.slice(1) : parsed;

  if (!dataRows.length) {
    throw new Error("The CSV has a header row, but no student rows to load.");
  }

  const classes = lookups.classes || [];
  const academicYears = lookups.academicYears || [];
  const classByName = new Map(
    classes.map((c) => [batchImportLookupKey(c.name), c]),
  );
  const classById = new Map(classes.map((c) => [String(c.id), c]));
  const yearByLabel = new Map(
    academicYears.map((y) => [batchImportLookupKey(y.year_label), y]),
  );
  const yearById = new Map(academicYears.map((y) => [String(y.id), y]));

  return dataRows.map((cells) => {
    const rawObj = {};
    headers.forEach((h, colIdx) => {
      rawObj[h] = String(cells[colIdx] || "").trim();
    });

    let firstName = rawObj.first_name || "";
    let lastName = rawObj.last_name || "";
    if (!firstName && !lastName && rawObj.full_name) {
      const parts = rawObj.full_name.trim().split(/\s+/);
      firstName = parts[0] || "";
      lastName = parts.slice(1).join(" ");
    }

    const rawGender = rawObj.gender || "";
    const parsedGender = normalizeBatchGender(rawGender);
    const genderRaw = parsedGender !== null ? parsedGender : rawGender;

    const rawDob = rawObj.date_of_birth || "";
    const parsedDob = normalizeBatchDate(rawDob);
    const dobRaw = parsedDob !== null ? parsedDob : rawDob;

    let classValue = "";
    let resolvedClassObj = null;
    if (rawObj.class_name) {
      const matchByName = classByName.get(batchImportLookupKey(rawObj.class_name));
      const matchById = classById.get(rawObj.class_name);
      resolvedClassObj = matchByName || matchById || null;
      classValue = resolvedClassObj
        ? String(resolvedClassObj.id)
        : `__raw__:${rawObj.class_name}`;
    } else if (defaults.classId) {
      resolvedClassObj = classById.get(String(defaults.classId)) || null;
      classValue = resolvedClassObj ? String(resolvedClassObj.id) : "";
    }

    let academicYearValue = "";
    if (rawObj.academic_year) {
      const matchByLabel = yearByLabel.get(batchImportLookupKey(rawObj.academic_year));
      const matchById = yearById.get(rawObj.academic_year);
      const matchedYear = matchByLabel || matchById || null;
      academicYearValue = matchedYear
        ? String(matchedYear.id)
        : `__raw__:${rawObj.academic_year}`;
    } else if (defaults.academicYearId) {
      const matchedDefault = yearById.get(String(defaults.academicYearId)) || null;
      academicYearValue = matchedDefault ? String(matchedDefault.id) : "";
    }

    const rawAdm = rawObj.admission_date || defaults.admissionDate || "";
    const parsedAdm = normalizeBatchDate(rawAdm);
    const admissionDateRaw = parsedAdm !== null ? parsedAdm : rawAdm;

    const rawStatus = rawObj.status || defaults.status || "Active";
    const parsedStatus = normalizeBatchStatus(rawStatus);
    const statusRaw = parsedStatus !== null ? parsedStatus : rawStatus;

    const isSenior = resolvedClassObj
      ? isEligibleClassName(resolvedClassObj.name)
      : false;
    const accountInput = String(rawObj.create_portal_account || "").trim().toLowerCase();
    const createPortalAccount = accountInput
      ? ["true", "yes", "1", "on"].includes(accountInput)
        ? true
        : ["false", "no", "0", "off"].includes(accountInput)
          ? false
          : accountInput
      : isSenior;
    const password =
      rawObj.password ||
      (createPortalAccount === true && defaults.password ? defaults.password : "");

    return {
      studentId: rawObj.student_id || "",
      firstName,
      lastName,
      genderRaw,
      dobRaw,
      classValue,
      academicYearValue,
      admissionDateRaw,
      statusRaw,
      phoneNumber: rawObj.phone_number || "",
      email: rawObj.email || "",
      password,
      createPortalAccount,
      address: rawObj.address || "",
      medicalNotes: rawObj.medical_notes || "",
      photoHint: /^data:image\/[a-z0-9.+-]+;base64,/i.test(String(rawObj.photo || "").trim())
        ? ""
        : String(rawObj.photo || "").trim(),
      photoDataUrl: /^data:image\/[a-z0-9.+-]+;base64,/i.test(String(rawObj.photo || "").trim())
        ? String(rawObj.photo || "").trim()
        : "",
      photoFileName: /^data:image\/[a-z0-9.+-]+;base64,/i.test(String(rawObj.photo || "").trim())
        ? "CSV image"
        : "",
      photoError: "",
      imported: false,
      serverError: "",
    };
  });
}

function applyBatchDefaultsToRows(rows, defaults = {}, classes = []) {
  const classById = new Map((classes || []).map((c) => [String(c.id), c]));
  let updatedCount = 0;

  (rows || []).forEach((row) => {
    if (row.imported) return;
    let touched = false;
    if (!row.classValue && defaults.classId) {
      row.classValue = String(defaults.classId);
      touched = true;
    }
    if (!row.academicYearValue && defaults.academicYearId) {
      row.academicYearValue = String(defaults.academicYearId);
      touched = true;
    }
    if (!row.admissionDateRaw && defaults.admissionDate) {
      row.admissionDateRaw = String(defaults.admissionDate);
      touched = true;
    }
    if (!row.statusRaw && defaults.status) {
      row.statusRaw = String(defaults.status);
      touched = true;
    }
    const cls = classById.get(String(row.classValue));
    if (
      cls &&
      isEligibleClassName(cls.name) &&
      row.createPortalAccount === true &&
      !row.password &&
      defaults.password
    ) {
      row.password = String(defaults.password);
      touched = true;
    }
    if (touched) {
      row.serverError = "";
      updatedCount += 1;
    }
  });

  return updatedCount;
}

function validateEditableStudentRows(rows, context = {}) {
  const classes = context.classes || [];
  const academicYears = context.academicYears || [];
  const existingStudentIds = context.existingStudentIds || new Set();

  const classById = new Map(classes.map((c) => [String(c.id), c]));
  const yearById = new Map(academicYears.map((y) => [String(y.id), y]));
  const seenIds = new Map();
  const seenEmails = new Map();

  const issues = [];
  const rowResults = (rows || []).map((row, rowIndex) => {
    const errors = [];
    const fieldErrors = new Set();

    const addFieldError = (field, message) => {
      errors.push(message);
      if (field) fieldErrors.add(field);
      const rowTag = row.studentId?.trim()
        ? `Row ${rowIndex + 1} (${row.studentId.trim()})`
        : `Row ${rowIndex + 1}`;
      issues.push({
        rowIndex,
        field,
        message: `${rowTag}: ${message}`,
      });
    };

    if (row.imported) {
      return {
        row,
        rowIndex,
        imported: true,
        valid: true,
        errors,
        fieldErrors,
        isSenior: false,
        className: classById.get(String(row.classValue))?.name || "",
        yearLabel: yearById.get(String(row.academicYearValue))?.year_label || "",
        payload: null,
      };
    }

    const studentId = String(row.studentId || "").trim();
    const firstName = String(row.firstName || "").trim();
    const lastName = String(row.lastName || "").trim();

    if (!studentId) {
      addFieldError("studentId", "Student ID is required.");
    } else {
      const idKey = batchImportLookupKey(studentId);
      if (existingStudentIds.has(idKey)) {
        addFieldError("studentId", `Student ID "${studentId}" already exists.`);
      } else if (seenIds.has(idKey)) {
        addFieldError("studentId", `Duplicate Student ID "${studentId}" in preview.`);
      } else {
        seenIds.set(idKey, rowIndex);
      }
    }

    if (!firstName) addFieldError("firstName", "First name is required.");
    if (!lastName) addFieldError("lastName", "Last name is required.");

    const gender = normalizeBatchGender(row.genderRaw);
    if (!gender) {
      addFieldError("genderRaw", "Select Male or Female.");
    }

    const dob = normalizeBatchDate(row.dobRaw);
    if (!dob) {
      addFieldError("dobRaw", "Enter a valid date of birth (YYYY-MM-DD).");
    }

    const resolvedClass = classById.get(String(row.classValue || "")) || null;
    if (!resolvedClass) {
      const rawClassLabel = String(row.classValue || "").startsWith("__raw__:")
        ? String(row.classValue).slice(8)
        : "";
      addFieldError(
        "classValue",
        rawClassLabel
          ? `Unknown class "${rawClassLabel}". Select a valid class.`
          : "Select a class.",
      );
    }

    const resolvedYear = yearById.get(String(row.academicYearValue || "")) || null;
    if (!resolvedYear) {
      const rawYearLabel = String(row.academicYearValue || "").startsWith("__raw__:")
        ? String(row.academicYearValue).slice(8)
        : "";
      addFieldError(
        "academicYearValue",
        rawYearLabel
          ? `Unknown academic year "${rawYearLabel}". Select a valid year.`
          : "Select an academic year.",
      );
    }

    const admissionDate = normalizeBatchDate(row.admissionDateRaw);
    if (!admissionDate) {
      addFieldError("admissionDateRaw", "Enter a valid admission date (YYYY-MM-DD).");
    }

    const status = normalizeBatchStatus(row.statusRaw);
    if (!status) {
      addFieldError("statusRaw", "Status must be Active or Inactive.");
    }

    const isSenior = resolvedClass ? isEligibleClassName(resolvedClass.name) : false;
    const createPortalAccount = isSenior && row.createPortalAccount === true;
    const email = String(row.email || "").trim();
    const password = String(row.password || "");

    if (isSenior && row.createPortalAccount !== true && row.createPortalAccount !== false) {
      addFieldError("createPortalAccount", "Choose Yes or No for portal login.");
    }

    if (createPortalAccount) {
      if (!/^077\d{7}$|^088\d{7}$/.test(String(row.phoneNumber || "").trim())) {
        addFieldError("phoneNumber", "Portal login requires a 10-digit phone number starting with 077 or 088.");
      }
      if (!email || !/^[a-zA-Z0-9._-]+@gmail\.com$/i.test(email)) {
        addFieldError("email", "A valid @gmail.com email is required for a portal login.");
      } else {
        const emailKey = batchImportLookupKey(email);
        if (seenEmails.has(emailKey)) {
          addFieldError("email", `Duplicate email "${email}" in preview.`);
        } else {
          seenEmails.set(emailKey, rowIndex);
        }
      }

      const strongPassword = /^(?=.*[a-z])(?=.*[A-Z])(?=.*[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]).{12,20}$/;
      if (!password || /\s/.test(password) || !strongPassword.test(password)) {
        addFieldError(
          "password",
          "Password must be 12–20 characters with uppercase, lowercase, and a special character; no spaces.",
        );
      }
    }

    if (row.photoError) {
      addFieldError("photo", row.photoError);
    }

    if (row.serverError) {
      addFieldError("", row.serverError);
    }

    const payload =
      errors.length === 0
        ? {
            student_id: studentId,
            first_name: firstName,
            last_name: lastName,
            full_name: `${firstName} ${lastName}`.trim(),
            class_id: resolvedClass.id,
            academic_year_id: resolvedYear.id,
            date_of_birth: dob,
            gender,
            admission_date: admissionDate,
            status,
            phone_number: String(row.phoneNumber || "").trim(),
            create_portal_account: createPortalAccount,
            address: String(row.address || "").trim(),
            medical_notes: String(row.medicalNotes || "").trim(),
            photo: row.photoDataUrl ? String(row.photoDataUrl) : null,
            ...(createPortalAccount ? { email, role: "student", password } : { email: String(row.email || "").trim() || null }),
          }
        : null;

    return {
      row,
      rowIndex,
      imported: false,
      valid: errors.length === 0,
      errors,
      fieldErrors,
      isSenior,
      className: resolvedClass
        ? resolvedClass.name
        : String(row.classValue || "").replace(/^__raw__:/, ""),
      yearLabel: resolvedYear
        ? resolvedYear.year_label
        : String(row.academicYearValue || "").replace(/^__raw__:/, ""),
      payload,
    };
  });

  const pendingResults = rowResults.filter((r) => !r.imported);
  const readyCount = pendingResults.filter((r) => r.valid).length;
  const errorCount = pendingResults.length - readyCount;
  const importedCount = rowResults.length - pendingResults.length;

  return {
    valid: pendingResults.length > 0 && errorCount === 0,
    issues,
    rowResults,
    readyCount,
    errorCount,
    importedCount,
    pendingCount: pendingResults.length,
  };
}

function escapeCsvCell(value) {
  const str = String(value ?? "");
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function downloadCsvFile(filename, headers, rows, includeBom = true) {
  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((r) => headers.map((h) => escapeCsvCell(r[h] ?? "")).join(",")),
  ];
  const content = (includeBom ? "\uFEFF" : "") + lines.join("\r\n");
  const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

async function invokeCreateStudentApi(payload, accessToken) {
  const { data, error } = await supabaseClient.functions.invoke("create-student", {
    body: payload,
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (error) {
    let serverMessage = null;
    if (error.context) {
      try {
        const bodyText = await error.context.text();
        const jsonBody = JSON.parse(bodyText);
        serverMessage = jsonBody.message;
      } catch (_parseErr) {
        // Ignore non-JSON error body
      }
    }
    throw new Error(serverMessage || data?.message || error.message || "Failed to create student.");
  }

  if (data && !data.success) {
    throw new Error(data.message || "Failed to create student.");
  }

  await window.invalidateSupabaseReadCache?.();

  return data;
}

document.addEventListener("DOMContentLoaded", () => {
  const openBatchBtn = document.getElementById("batchImportStudentsBtn");
  const batchModal = document.getElementById("batchImportModal");
  const closeBatchBtn = document.getElementById("closeBatchImportModal");
  const cancelBatchBtn = document.getElementById("cancelBatchImportBtn");
  const summaryTitleEl = document.getElementById("batchImportSummary");
  const errorBannerEl = document.getElementById("batchImportErrorBanner");

  const defaultClassEl = document.getElementById("batchDefaultClass");
  const defaultYearEl = document.getElementById("batchDefaultAcademicYear");
  const defaultAdmDateEl = document.getElementById("batchDefaultAdmissionDate");
  const defaultStatusEl = document.getElementById("batchDefaultStatus");
  const passwordGroupEl = document.getElementById("batchPasswordGroup");
  const defaultPasswordEl = document.getElementById("batchDefaultPassword");
  const applyDefaultsBtn = document.getElementById("applyBatchDefaultsBtn");

  const downloadTemplateBtn = document.getElementById("downloadStudentTemplateBtn");
  const csvFileInput = document.getElementById("batchCsvFileInput");
  const photosFileInput = document.getElementById("batchPhotosFileInput");
  const photosUploadBtn = document.querySelector?.(".batch-photos-btn") || null;
  const BATCH_DEFAULT_AVATAR = typeof DEFAULT_AVATAR !== "undefined" ? DEFAULT_AVATAR : "";
  const togglePasteBtn = document.getElementById("toggleBatchPasteBtn");
  const toggleDefaultsBtn = document.getElementById("toggleBatchDefaultsBtn");
  const defaultsPanelEl = document.getElementById("batchDefaultsPanel");
  const pastePanelEl = document.getElementById("batchPastePanel");
  const clearInputBtn = document.getElementById("clearBatchInputBtn");
  const pasteInputEl = document.getElementById("batchPasteInput");
  const loadPasteBtn = document.getElementById("loadBatchPasteBtn");
  const appendPasteBtn = document.getElementById("appendBatchPasteBtn");

  const summaryBar = document.getElementById("batchSummaryBar");
  const filterErrorsBtn = document.getElementById("filterBatchErrorsBtn");
  const removeInvalidBtn = document.getElementById("removeInvalidBatchRowsBtn");
  const previewBody = document.getElementById("batchPreviewBody");
  const addRowBtn = document.getElementById("addBatchStudentRowBtn");

  const progressWrap = document.getElementById("batchProgressWrap");
  const progressText = document.getElementById("batchProgressText");
  const progressCounts = document.getElementById("batchProgressCounts");
  const progressBar = document.getElementById("batchProgressBar");
  const resultActions = document.getElementById("batchResultActions");
  const downloadFailedBtn = document.getElementById("downloadFailedBatchBtn");
  const startImportBtn = document.getElementById("startBatchImportBtn");

  if (!openBatchBtn || !batchModal) return;

  let existingStudentIds = new Set();
  let editableRows = [];
  let failedImportRows = [];
  let isImporting = false;
  let filterErrorsOnly = false;
  let highlightValidationErrors = false;
  let backdropMouseDown = false;

  function getBatchDefaults() {
    return {
      classId: defaultClassEl?.value || "",
      academicYearId: defaultYearEl?.value || "",
      admissionDate: defaultAdmDateEl?.value || new Date().toISOString().slice(0, 10),
      status: defaultStatusEl?.value || "Active",
      password: defaultPasswordEl?.value || "",
    };
  }

  function setPanelOpen(panel, toggleBtn, isOpen) {
    if (panel) panel.hidden = !isOpen;
    if (toggleBtn) {
      toggleBtn.setAttribute("aria-expanded", String(isOpen));
      toggleBtn.classList.toggle("is-active", isOpen);
    }
  }

  function clearImportErrorBanner() {
    highlightValidationErrors = false;
    if (errorBannerEl) {
      errorBannerEl.hidden = true;
      errorBannerEl.textContent = "";
    }
    previewBody
      ?.querySelectorAll(".is-invalid")
      .forEach((el) => el.classList.remove("is-invalid"));
  }

  function showImportErrorBanner(issues, focusFirst = true) {
    highlightValidationErrors = true;
    if (errorBannerEl) {
      if (!issues.length) {
        errorBannerEl.hidden = true;
        errorBannerEl.textContent = "";
      } else {
        const extra =
          issues.length > 1
            ? ` (+${issues.length - 1} more issue${issues.length === 2 ? "" : "s"})`
            : "";
        errorBannerEl.textContent = issues[0].message + extra;
        errorBannerEl.hidden = false;
      }
    }

    let firstInvalidEl = null;
    if (previewBody) {
      previewBody
        .querySelectorAll(".is-invalid")
        .forEach((el) => el.classList.remove("is-invalid"));
      issues.forEach((issue) => {
        if (issue.rowIndex < 0 || !issue.field) return;
        const el = previewBody.querySelector(
          `[data-row-index="${issue.rowIndex}"][data-field="${issue.field}"]`,
        );
        if (el) {
          el.classList.add("is-invalid");
          if (!firstInvalidEl) firstInvalidEl = el;
        }
      });
    }

    if (focusFirst && firstInvalidEl) {
      firstInvalidEl.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "smooth" });
      firstInvalidEl.focus?.();
    }
  }

  async function ensureBatchLookupsAndIds(options = {}) {
    const authCtx =
      typeof window.getAuthContext === "function"
        ? await window.getAuthContext()
        : null;
    const schoolId = authCtx?.schoolId;

    if (options.forceLookups || !cachedClasses.length || !cachedAcademicYears.length) {
      let classesQuery = supabaseClient
        .from("classes")
        .select("id, name, status")
        .eq("status", "active")
        .order("name", { ascending: true });
      if (schoolId) classesQuery = classesQuery.eq("school_id", schoolId);

      const [classesRes, yearsRes] = await Promise.all([
        classesQuery,
        supabaseClient
          .from("academic_years")
          .select("id, year_label, status")
          .eq("status", "Active")
          .order("year_label", { ascending: false }),
      ]);
      if (!classesRes.error) {
        cachedClasses = sortStudentBatchClasses(classesRes.data || []);
      }
      if (!yearsRes.error) cachedAcademicYears = yearsRes.data || [];
    }

    if (defaultClassEl) {
      const prev = defaultClassEl.value;
      defaultClassEl.replaceChildren(
        new Option("Select class (or use class_name column)", ""),
      );
      cachedClasses.forEach((c) => {
        defaultClassEl.add(new Option(String(c.name || ""), String(c.id || "")));
      });
      if (prev) defaultClassEl.value = prev;
    }

    if (defaultYearEl) {
      const prev = defaultYearEl.value;
      defaultYearEl.replaceChildren(new Option("Select academic year", ""));
      cachedAcademicYears.forEach((yr) => {
        defaultYearEl.add(new Option(String(yr.year_label || ""), String(yr.id || "")));
      });
      if (prev) {
        defaultYearEl.value = prev;
      } else if (cachedAcademicYears.length > 0) {
        defaultYearEl.value = String(cachedAcademicYears[0].id);
      }
    }

    if (defaultAdmDateEl && !defaultAdmDateEl.value) {
      defaultAdmDateEl.value = new Date().toISOString().slice(0, 10);
    }

    if (schoolId && (options.forceIds || existingStudentIds.size === 0)) {
      const { data: idRows, error: idErr } = await supabaseClient
        .from("students")
        .select("student_id")
        .eq("school_id", schoolId);
      if (idErr && options.throwOnError) throw idErr;
      if (!idErr) {
        existingStudentIds = new Set(
          (idRows || [])
            .map((r) => batchImportLookupKey(r.student_id))
            .filter(Boolean),
        );
      }
    }

    return { schoolId };
  }

  function refreshValidationAndSummary() {
    const validation = validateEditableStudentRows(editableRows, {
      classes: cachedClasses,
      academicYears: cachedAcademicYears,
      existingStudentIds,
    });

    if (passwordGroupEl) {
      const anySeniorInBatch = validation.rowResults.some(
        (r) => r.isSenior && r.row.createPortalAccount === true,
      );
      const defaultSenior = isEligibleClass(defaultClassEl?.value || "");
      passwordGroupEl.style.display =
        anySeniorInBatch || defaultSenior ? "flex" : "none";
    }

    if (appendPasteBtn) {
      appendPasteBtn.hidden = editableRows.length === 0;
    }

    if (summaryTitleEl) {
      if (editableRows.length === 0) {
        summaryTitleEl.textContent =
          "Upload a CSV, paste rows from Excel or Google Sheets, or add students directly below.";
      } else {
        const parts = [`${editableRows.length} student row(s)`];
        if (validation.readyCount > 0) parts.push(`${validation.readyCount} ready`);
        if (validation.errorCount > 0) parts.push(`${validation.errorCount} need attention`);
        if (validation.importedCount > 0) parts.push(`${validation.importedCount} imported`);
        summaryTitleEl.textContent = `${parts.join(" · ")}. Edit any cell below before importing.`;
      }
    }

    if (summaryBar) {
      const pills = [`<span class="batch-pill">Total: ${editableRows.length}</span>`];
      if (validation.pendingCount > 0) {
        pills.push(
          `<span class="batch-pill batch-pill--ok">Ready: ${validation.readyCount}</span>`,
        );
      }
      if (validation.errorCount > 0) {
        pills.push(
          `<span class="batch-pill batch-pill--err">Issues: ${validation.errorCount}</span>`,
        );
      }
      if (validation.importedCount > 0) {
        pills.push(
          `<span class="batch-pill batch-pill--done">Imported: ${validation.importedCount}</span>`,
        );
      }
      const withPhotosCount = editableRows.filter((r) => Boolean(r.photoDataUrl)).length;
      if (withPhotosCount > 0) {
        pills.push(
          `<span class="batch-pill">Photos: ${withPhotosCount}/${editableRows.length}</span>`,
        );
      }
      summaryBar.innerHTML = pills.join("");
    }

    if (filterErrorsBtn) {
      if (validation.errorCount === 0 && filterErrorsOnly) {
        filterErrorsOnly = false;
      }
      filterErrorsBtn.hidden = validation.errorCount === 0 && !filterErrorsOnly;
      filterErrorsBtn.classList.toggle("is-active", filterErrorsOnly);
      filterErrorsBtn.innerHTML = filterErrorsOnly
        ? '<i class="fa-solid fa-list" aria-hidden="true"></i> Show All Rows'
        : `<i class="fa-solid fa-filter" aria-hidden="true"></i> Show Issues Only (${validation.errorCount})`;
    }

    if (removeInvalidBtn) {
      removeInvalidBtn.hidden = validation.errorCount === 0 || isImporting;
      removeInvalidBtn.innerHTML = `<i class="fa-solid fa-trash-can" aria-hidden="true"></i> Remove Invalid (${validation.errorCount})`;
    }

    if (addRowBtn) {
      addRowBtn.disabled = isImporting;
    }
    if (photosFileInput) {
      photosFileInput.disabled = isImporting;
    }
    if (photosUploadBtn) {
      photosUploadBtn.classList.toggle("is-disabled", isImporting);
    }

    if (startImportBtn) {
      startImportBtn.disabled = validation.pendingCount === 0 || isImporting;
      if (isImporting) {
        startImportBtn.innerHTML =
          '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Importing...';
      } else if (validation.pendingCount > 0) {
        const labelWord =
          validation.importedCount > 0 ? "Remaining" : "Student";
        const suffix =
          validation.importedCount > 0
            ? " Remaining"
            : ` Student${validation.pendingCount === 1 ? "" : "s"}`;
        startImportBtn.innerHTML = `<i class="fa-solid fa-upload" aria-hidden="true"></i> Import ${validation.pendingCount}${suffix}`;
        void labelWord;
      } else {
        startImportBtn.innerHTML =
          '<i class="fa-solid fa-upload" aria-hidden="true"></i> Import Students';
      }
    }

    if (previewBody) {
      validation.rowResults.forEach((res) => {
        const tr = previewBody.querySelector(`tr[data-row-index="${res.rowIndex}"]`);
        if (!tr) return;
        tr.classList.toggle("is-imported", res.imported);

        const badgeEl = tr.querySelector(".batch-validation-cell");
        if (badgeEl) {
          if (res.imported) {
            badgeEl.innerHTML = `<span class="batch-status-badge batch-status-badge--done">Imported</span>`;
          } else if (res.valid) {
            badgeEl.innerHTML = `<span class="batch-status-badge batch-status-badge--ok">Ready</span>`;
          } else {
            badgeEl.innerHTML = `<span class="batch-status-badge batch-status-badge--err">${escapeHTML(res.errors.join("; "))}</span>`;
          }
        }

        const emailInput = tr.querySelector('[data-field="email"]');
        if (emailInput) {
          emailInput.placeholder = res.isSenior ? "Required (Gr 10–12)" : "Optional";
        }
        const passwordInput = tr.querySelector('[data-field="password"]');
        if (passwordInput) {
          passwordInput.placeholder = res.isSenior
            ? (res.row.createPortalAccount ? "Strong login password" : "Not needed without login")
            : "Optional";
        }
        const phoneInput = tr.querySelector('[data-field="phoneNumber"]');
        if (phoneInput) phoneInput.placeholder = res.row.createPortalAccount ? "077/088 + 7 digits" : "Optional";
        const emailInputEl = tr.querySelector('[data-field="email"]');
        if (emailInputEl) emailInputEl.placeholder = res.row.createPortalAccount ? "Required @gmail.com" : "Optional";

        if (highlightValidationErrors) {
          tr.querySelectorAll("[data-field]").forEach((el) => {
            const field = el.dataset?.field || el.getAttribute("data-field");
            el.classList.toggle("is-invalid", !res.imported && res.fieldErrors.has(field));
          });
        }
      });
    }

    return validation;
  }

  function createRowCellInput(type, value, placeholder, ariaLabel, rowIndex, field, extraClass, disabled, onInput) {
    const input = document.createElement("input");
    input.type = type;
    input.className = `batch-cell-input ${extraClass}`;
    input.value = value || "";
    input.placeholder = placeholder || "";
    input.disabled = Boolean(disabled);
    input.setAttribute("aria-label", ariaLabel);
    input.dataset.rowIndex = String(rowIndex);
    input.dataset.field = field;
    input.addEventListener("input", () => {
      input.classList.remove("is-invalid");
      if (errorBannerEl) errorBannerEl.hidden = true;
      onInput(input.value);
      refreshValidationAndSummary();
    });
    return input;
  }

  function createRowDateControl(value, ariaLabel, rowIndex, field, disabled, onUpdate) {
    const normalized = normalizeBatchDate(value);
    const isIsoOrBlank = !value || (normalized !== null && isValidIsoCalendarDate(normalized));
    const input = document.createElement("input");
    input.type = isIsoOrBlank ? "date" : "text";
    input.className = "batch-cell-input batch-cell-date";
    input.value = isIsoOrBlank ? normalized || "" : String(value || "");
    if (!isIsoOrBlank) input.placeholder = "YYYY-MM-DD";
    input.disabled = Boolean(disabled);
    input.setAttribute("aria-label", ariaLabel);
    input.dataset.rowIndex = String(rowIndex);
    input.dataset.field = field;
    const handleEvent = () => {
      input.classList.remove("is-invalid");
      if (errorBannerEl) errorBannerEl.hidden = true;
      onUpdate(input.value);
      refreshValidationAndSummary();
    };
    input.addEventListener("input", handleEvent);
    input.addEventListener("change", handleEvent);
    return input;
  }

  function createRowSelectControl(options, selectedValue, emptyLabel, ariaLabel, rowIndex, field, extraClass, disabled, onChange) {
    const select = document.createElement("select");
    select.className = `batch-cell-select ${extraClass}`;
    select.disabled = Boolean(disabled);
    select.setAttribute("aria-label", ariaLabel);
    select.dataset.rowIndex = String(rowIndex);
    select.dataset.field = field;
    select.add(new Option(emptyLabel, ""));

    const rawStr = String(selectedValue || "");
    const hasExactMatch = options.some((opt) => String(opt.value) === rawStr);
    if (rawStr && !hasExactMatch) {
      const displayBad = rawStr.startsWith("__raw__:") ? rawStr.slice(8) : rawStr;
      select.add(new Option(`${displayBad} (invalid)`, rawStr));
    }
    options.forEach((opt) => {
      select.add(new Option(String(opt.label), String(opt.value)));
    });
    select.value = rawStr;

    select.addEventListener("change", () => {
      select.classList.remove("is-invalid");
      if (errorBannerEl) errorBannerEl.hidden = true;
      onChange(select.value);
      refreshValidationAndSummary();
    });
    return select;
  }

  async function compressBatchStudentPhoto(file) {
    if (typeof compressToBase64 === "function") {
      return await compressToBase64(file, 800, 0.7);
    }
    return null;
  }

  async function applyImageFileToStudentRow(row, file) {
    if (!row || row.imported) return false;
    row.serverError = "";
    const fileErr = validateBatchPhotoFile(file);
    if (fileErr) {
      row.photoDataUrl = "";
      row.photoFileName = file?.name || "";
      row.photoError = fileErr;
      return false;
    }
    try {
      const compressed = await compressBatchStudentPhoto(file);
      if (
        !compressed ||
        typeof compressed !== "string" ||
        !compressed.startsWith("data:image/")
      ) {
        row.photoDataUrl = "";
        row.photoFileName = file?.name || "";
        row.photoError = "Could not process this image file.";
        return false;
      }
      row.photoDataUrl = compressed;
      row.photoFileName = file.name || "Photo attached";
      row.photoError = "";
      return true;
    } catch {
      row.photoDataUrl = "";
      row.photoFileName = file?.name || "";
      row.photoError = "Could not read this image file.";
      return false;
    }
  }

  function renderBatchPreviewTable(focusRowIndex = null) {
    if (!previewBody) return;
    const validation = validateEditableStudentRows(editableRows, {
      classes: cachedClasses,
      academicYears: cachedAcademicYears,
      existingStudentIds,
    });

    previewBody.replaceChildren();

    const rowsToRender = filterErrorsOnly
      ? validation.rowResults.filter((r) => !r.imported && !r.valid)
      : validation.rowResults;

    if (editableRows.length === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 19;
      td.className = "batch-preview-empty";
      td.textContent =
        'No students loaded yet. Click "Import CSV", paste rows from Excel/Google Sheets, or click "+ Add Student" below.';
      tr.append(td);
      previewBody.append(tr);
      refreshValidationAndSummary();
      return;
    }

    if (rowsToRender.length === 0 && filterErrorsOnly) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 19;
      td.className = "batch-preview-empty";
      td.textContent = "All rows look valid! Click Show All Rows to inspect every student.";
      tr.append(td);
      previewBody.append(tr);
      refreshValidationAndSummary();
      return;
    }

    const classOptions = cachedClasses.map((c) => ({
      value: String(c.id),
      label: c.name,
    }));
    const yearOptions = cachedAcademicYears.map((y) => ({
      value: String(y.id),
      label: y.year_label,
    }));
    const genderOptions = [
      { value: "Male", label: "Male" },
      { value: "Female", label: "Female" },
    ];
    const statusOptions = [
      { value: "Active", label: "Active" },
      { value: "Inactive", label: "Inactive" },
    ];
    const portalAccountOptions = [
      { value: "not_applicable", label: "N/A" },
      { value: "true", label: "Yes" },
      { value: "false", label: "No" },
    ];

    rowsToRender.forEach((res) => {
      const { row, rowIndex } = res;
      const locked = Boolean(row.imported || isImporting);
      const rowNum = rowIndex + 1;
      const portalAccountValue = !res.isSenior
        ? "not_applicable"
        : row.createPortalAccount === true
        ? "true"
        : row.createPortalAccount === false
          ? "false"
          : String(row.createPortalAccount || "");

      const tr = document.createElement("tr");
      tr.dataset.rowIndex = String(rowIndex);
      if (row.imported) tr.classList.add("is-imported");

      const numTd = document.createElement("td");
      numTd.textContent = String(rowNum);
      tr.append(numTd);

      const photoTd = document.createElement("td");
      photoTd.className = "batch-photo-cell";
      const photoWrap = document.createElement("div");
      photoWrap.className = "batch-photo-wrap";
      photoWrap.dataset.rowIndex = String(rowIndex);
      photoWrap.dataset.field = "photo";
      photoWrap.setAttribute("data-row-index", String(rowIndex));
      photoWrap.setAttribute("data-field", "photo");
      if (highlightValidationErrors && res.fieldErrors.has("photo")) {
        photoWrap.classList.add("is-invalid");
      }

      const thumb = document.createElement("img");
      thumb.className = "batch-photo-thumb";
      thumb.alt = `Row ${rowNum} photo preview`;
      thumb.src = row.photoDataUrl || BATCH_DEFAULT_AVATAR;

      const meta = document.createElement("div");
      meta.className = "batch-photo-meta";

      const labelText = document.createElement("span");
      labelText.className = "batch-photo-label";
      const hasAttachedPhoto = Boolean(row.photoDataUrl);
      const hasPhotoError = Boolean(row.photoError);
      const displayPhotoText = row.photoError
        ? row.photoError
        : row.photoFileName
          ? row.photoFileName
          : row.photoHint
            ? `Match: ${row.photoHint}`
            : "Optional";
      labelText.textContent = displayPhotoText;
      labelText.title = displayPhotoText;

      const actions = document.createElement("div");
      actions.className = "batch-photo-actions";

      const rowFileId = `batchRowPhoto_${rowIndex}`;
      const rowFileInput = document.createElement("input");
      rowFileInput.type = "file";
      rowFileInput.accept = "image/*";
      rowFileInput.id = rowFileId;
      rowFileInput.hidden = true;
      rowFileInput.disabled = locked;
      rowFileInput.dataset.rowIndex = String(rowIndex);
      rowFileInput.dataset.field = "photoInput";
      rowFileInput.setAttribute("data-row-index", String(rowIndex));
      rowFileInput.setAttribute("data-field", "photoInput");
      rowFileInput.setAttribute("aria-label", `Row ${rowNum} photo file`);

      const pickLabel = document.createElement("label");
      pickLabel.className = `batch-photo-pick-btn${locked ? " is-disabled" : ""}`;
      pickLabel.setAttribute("for", rowFileId);
      pickLabel.innerHTML = `<i class="fa-solid fa-camera" aria-hidden="true"></i> ${hasAttachedPhoto ? "Change" : "Pick"}`;

      rowFileInput.addEventListener("change", async (e) => {
        const file = e.target.files?.[0];
        rowFileInput.value = "";
        if (!file || isImporting || row.imported) return;
        await applyImageFileToStudentRow(row, file);
        clearImportErrorBanner();
        renderBatchPreviewTable();
      });

      actions.append(pickLabel, rowFileInput);

      if (hasAttachedPhoto || hasPhotoError) {
        const clearPhotoBtn = document.createElement("button");
        clearPhotoBtn.type = "button";
        clearPhotoBtn.className = "batch-photo-clear-btn";
        clearPhotoBtn.disabled = locked;
        clearPhotoBtn.title = "Remove photo";
        clearPhotoBtn.setAttribute("aria-label", `Remove photo for row ${rowNum}`);
        clearPhotoBtn.setAttribute("data-no-auto-icon", "true");
        clearPhotoBtn.dataset.rowIndex = String(rowIndex);
        clearPhotoBtn.dataset.field = "photoClear";
        clearPhotoBtn.setAttribute("data-row-index", String(rowIndex));
        clearPhotoBtn.setAttribute("data-field", "photoClear");
        clearPhotoBtn.textContent = "×";
        clearPhotoBtn.addEventListener("click", () => {
          if (isImporting || row.imported) return;
          row.photoDataUrl = "";
          row.photoFileName = "";
          row.photoError = "";
          row.serverError = "";
          clearImportErrorBanner();
          renderBatchPreviewTable();
        });
        actions.append(clearPhotoBtn);
      }

      meta.append(labelText, actions);
      photoWrap.append(thumb, meta);
      photoTd.append(photoWrap);
      tr.append(photoTd);

      const editField = (key) => (val) => {
        row[key] = val;
        row.serverError = "";
      };

      const makeTd = (child) => {
        const td = document.createElement("td");
        td.append(child);
        return td;
      };

      tr.append(
        makeTd(
          createRowCellInput(
            "text",
            row.studentId,
            "ST-1001",
            `Row ${rowNum} student ID`,
            rowIndex,
            "studentId",
            "batch-cell-id",
            locked,
            editField("studentId"),
          ),
        ),
        makeTd(
          createRowCellInput(
            "text",
            row.firstName,
            "First name",
            `Row ${rowNum} first name`,
            rowIndex,
            "firstName",
            "batch-cell-name",
            locked,
            editField("firstName"),
          ),
        ),
        makeTd(
          createRowCellInput(
            "text",
            row.lastName,
            "Last name",
            `Row ${rowNum} last name`,
            rowIndex,
            "lastName",
            "batch-cell-name",
            locked,
            editField("lastName"),
          ),
        ),
        makeTd(
          createRowSelectControl(
            genderOptions,
            row.genderRaw,
            "Gender...",
            `Row ${rowNum} gender`,
            rowIndex,
            "genderRaw",
            "batch-cell-gender",
            locked,
            editField("genderRaw"),
          ),
        ),
        makeTd(
          createRowDateControl(
            row.dobRaw,
            `Row ${rowNum} date of birth`,
            rowIndex,
            "dobRaw",
            locked,
            editField("dobRaw"),
          ),
        ),
        makeTd(
          createRowSelectControl(
            classOptions,
            row.classValue,
            "Class...",
            `Row ${rowNum} class`,
            rowIndex,
            "classValue",
            "batch-cell-class",
            locked,
            (val) => {
              const previousClass = cachedClasses.find(
                (c) => String(c.id) === String(row.classValue),
              );
              const wasPortalEligible = previousClass
                ? isEligibleClassName(previousClass.name)
                : false;
              row.classValue = val;
              row.serverError = "";
              const matchedCls = cachedClasses.find((c) => String(c.id) === String(val));
              const isPortalEligible = matchedCls
                ? isEligibleClassName(matchedCls.name)
                : false;
              if (!isPortalEligible) {
                row.createPortalAccount = false;
              } else if (!wasPortalEligible) {
                row.createPortalAccount = true;
              }
              if (
                isPortalEligible &&
                row.createPortalAccount === true &&
                !row.password &&
                defaultPasswordEl?.value
              ) {
                row.password = defaultPasswordEl.value;
                const pwdInput = tr.querySelector('[data-field="password"]');
                if (pwdInput) pwdInput.value = row.password;
              }
              renderBatchPreviewTable(rowIndex);
            },
          ),
        ),
        makeTd(
          createRowSelectControl(
            yearOptions,
            row.academicYearValue,
            "Academic year...",
            `Row ${rowNum} academic year`,
            rowIndex,
            "academicYearValue",
            "batch-cell-year",
            locked,
            editField("academicYearValue"),
          ),
        ),
        makeTd(
          createRowDateControl(
            row.admissionDateRaw,
            `Row ${rowNum} admission date`,
            rowIndex,
            "admissionDateRaw",
            locked,
            editField("admissionDateRaw"),
          ),
        ),
        makeTd(
          createRowSelectControl(
            statusOptions,
            row.statusRaw,
            "Status...",
            `Row ${rowNum} status`,
            rowIndex,
            "statusRaw",
            "batch-cell-status",
            locked,
            editField("statusRaw"),
          ),
        ),
        makeTd(
          createRowSelectControl(
            portalAccountOptions,
            portalAccountValue,
            "Choose...",
            `Row ${rowNum} create portal login`,
            rowIndex,
            "createPortalAccount",
            "batch-cell-status",
            locked || !res.isSenior,
            (value) => editField("createPortalAccount")(value === "true"),
          ),
        ),
        makeTd(
          createRowCellInput(
            "tel",
            row.phoneNumber,
            "Optional",
            `Row ${rowNum} phone`,
            rowIndex,
            "phoneNumber",
            "batch-cell-phone",
            locked,
            editField("phoneNumber"),
          ),
        ),
        makeTd(
          createRowCellInput(
            "email",
            row.email,
            row.createPortalAccount ? "Required @gmail.com" : "Optional",
            `Row ${rowNum} email`,
            rowIndex,
            "email",
            "batch-cell-email",
            locked,
            editField("email"),
          ),
        ),
        makeTd(
          createRowCellInput(
            "text",
            row.password,
            row.createPortalAccount ? "12–20 chars, strong" : "Not needed",
            `Row ${rowNum} password`,
            rowIndex,
            "password",
            "batch-cell-password",
            locked,
            editField("password"),
          ),
        ),
        makeTd(
          createRowCellInput(
            "text",
            row.address,
            "Optional",
            `Row ${rowNum} address`,
            rowIndex,
            "address",
            "batch-cell-notes",
            locked,
            editField("address"),
          ),
        ),
        makeTd(
          createRowCellInput(
            "text",
            row.medicalNotes,
            "Optional",
            `Row ${rowNum} medical notes`,
            rowIndex,
            "medicalNotes",
            "batch-cell-notes",
            locked,
            editField("medicalNotes"),
          ),
        ),
      );

      const validationTd = document.createElement("td");
      validationTd.className = "batch-validation-cell";
      tr.append(validationTd);

      const actionTd = document.createElement("td");
      actionTd.style.textAlign = "right";
      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "batch-icon-btn";
      removeBtn.disabled = locked;
      removeBtn.title = row.imported ? "Already imported" : "Remove row from import";
      removeBtn.setAttribute("aria-label", `Remove row ${rowNum}`);
      removeBtn.innerHTML = '<i class="fa-solid fa-xmark" aria-hidden="true"></i>';
      removeBtn.addEventListener("click", () => {
        if (isImporting || row.imported) return;
        editableRows.splice(rowIndex, 1);
        clearImportErrorBanner();
        renderBatchPreviewTable();
      });
      actionTd.append(removeBtn);
      tr.append(actionTd);

      previewBody.append(tr);
    });

    refreshValidationAndSummary();

    if (focusRowIndex !== null) {
      const targetInput = previewBody.querySelector(
        `[data-row-index="${focusRowIndex}"][data-field="studentId"]`,
      );
      if (targetInput) {
        targetInput.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "smooth" });
        targetInput.focus?.();
      }
    }
  }

  function loadDelimitedIntoTable(rawText, { append = false } = {}) {
    const rows = buildStudentPreviewRowsFromDelimitedText(
      rawText,
      { classes: cachedClasses, academicYears: cachedAcademicYears },
      getBatchDefaults(),
    );
    if (!rows.length) {
      if (typeof showToast === "function") {
        showToast("No student rows found in that file or pasted text.", "info");
      }
      return false;
    }

    if (append) {
      editableRows.push(...rows);
    } else {
      editableRows = rows;
      failedImportRows = [];
      if (progressWrap) progressWrap.style.display = "none";
      if (resultActions) resultActions.style.display = "none";
    }

    clearImportErrorBanner();
    setPanelOpen(pastePanelEl, togglePasteBtn, false);
    renderBatchPreviewTable();
    return true;
  }

  function closeBatchModal() {
    if (isImporting) return;
    batchModal.style.display = "none";
    batchModal.setAttribute("aria-hidden", "true");
    if (typeof unLockBodyScroll === "function") unLockBodyScroll();
  }

  openBatchBtn.addEventListener("click", async () => {
    batchModal.style.display = "flex";
    batchModal.setAttribute("aria-hidden", "false");
    if (typeof lockBodyScroll === "function") lockBodyScroll();
    if (progressWrap) progressWrap.style.display = "none";
    if (resultActions) resultActions.style.display = "none";
    failedImportRows = [];
    filterErrorsOnly = false;
    clearImportErrorBanner();
    setPanelOpen(defaultsPanelEl, toggleDefaultsBtn, false);
    setPanelOpen(pastePanelEl, togglePasteBtn, editableRows.length === 0);
    try {
      await ensureBatchLookupsAndIds({ forceIds: true });
    } catch (err) {
      showStudentError(err, "dropdowns");
    }
    renderBatchPreviewTable();
  });

  if (closeBatchBtn) closeBatchBtn.addEventListener("click", closeBatchModal);
  if (cancelBatchBtn) cancelBatchBtn.addEventListener("click", closeBatchModal);
  batchModal.addEventListener("mousedown", (e) => {
    backdropMouseDown = e.target === batchModal;
  });
  batchModal.addEventListener("click", (e) => {
    if (!isImporting && backdropMouseDown && e.target === batchModal) {
      closeBatchModal();
    }
    backdropMouseDown = false;
  });
  document.addEventListener("keydown", (e) => {
    if (
      e.key === "Escape" &&
      !isImporting &&
      batchModal.style.display === "flex"
    ) {
      closeBatchModal();
    }
  });

  togglePasteBtn?.addEventListener("click", () => {
    const isHidden = Boolean(pastePanelEl?.hidden);
    setPanelOpen(pastePanelEl, togglePasteBtn, isHidden);
    if (isHidden) pasteInputEl?.focus();
  });

  toggleDefaultsBtn?.addEventListener("click", () => {
    const isHidden = Boolean(defaultsPanelEl?.hidden);
    setPanelOpen(defaultsPanelEl, toggleDefaultsBtn, isHidden);
  });

  [
    defaultClassEl,
    defaultYearEl,
    defaultAdmDateEl,
    defaultStatusEl,
    defaultPasswordEl,
  ].forEach((el) => {
    el?.addEventListener("change", () => {
      const updated = applyBatchDefaultsToRows(
        editableRows,
        getBatchDefaults(),
        cachedClasses,
      );
      if (updated > 0) renderBatchPreviewTable();
      else refreshValidationAndSummary();
    });
  });

  applyDefaultsBtn?.addEventListener("click", () => {
    const updated = applyBatchDefaultsToRows(
      editableRows,
      getBatchDefaults(),
      cachedClasses,
    );
    renderBatchPreviewTable();
    if (typeof showToast === "function") {
      showToast(
        updated > 0
          ? `Applied defaults to blank fields on ${updated} student row(s).`
          : "No blank fields needed defaults.",
        "info",
      );
    }
  });

  pasteInputEl?.addEventListener("paste", () => {
    if (editableRows.length !== 0) return;
    setTimeout(() => {
      const raw = pasteInputEl.value || "";
      if (!raw.trim()) return;
      try {
        loadDelimitedIntoTable(raw, { append: false });
      } catch (err) {
        showToast(err?.message || "Could not parse pasted rows.", "error");
      }
    }, 0);
  });

  loadPasteBtn?.addEventListener("click", () => {
    try {
      loadDelimitedIntoTable(pasteInputEl?.value || "", { append: false });
    } catch (err) {
      showToast(err?.message || "Could not parse pasted rows.", "error");
    }
  });

  appendPasteBtn?.addEventListener("click", () => {
    try {
      loadDelimitedIntoTable(pasteInputEl?.value || "", { append: true });
    } catch (err) {
      showToast(err?.message || "Could not parse pasted rows.", "error");
    }
  });

  if (csvFileInput) {
    csvFileInput.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      csvFileInput.value = "";
      if (!file) return;
      if (file.size > 5 * 1024 * 1024) {
        if (typeof showToast === "function") {
          showToast("Choose a CSV file smaller than 5 MB.", "error");
        }
        return;
      }
      try {
        const text = await file.text();
        if (pasteInputEl) pasteInputEl.value = text;
        loadDelimitedIntoTable(text, { append: false });
      } catch (err) {
        if (typeof showToast === "function") {
          showToast(err?.message || "Could not read this CSV file.", "error");
        }
      }
    });
  }

  if (photosFileInput) {
    photosFileInput.addEventListener("change", async (e) => {
      const files = Array.from(e.target.files || []);
      photosFileInput.value = "";
      if (!files.length || isImporting) return;

      const pendingRows = editableRows.filter((r) => !r.imported);
      if (!pendingRows.length) {
        if (typeof showToast === "function") {
          showToast(
            "Load CSV rows or add students first before uploading photos.",
            "info",
          );
        }
        return;
      }

      const { matches, unmatched } = matchPhotoFilesToStudentRows(files, editableRows);
      if (matches.length > 0) {
        await Promise.all(
          matches.map(({ rowIndex, file }) =>
            applyImageFileToStudentRow(editableRows[rowIndex], file),
          ),
        );
        clearImportErrorBanner();
        renderBatchPreviewTable();
      }

      if (typeof showToast === "function") {
        const errorMatches = matches.filter(({ rowIndex }) =>
          Boolean(editableRows[rowIndex]?.photoError),
        ).length;
        const okMatches = matches.length - errorMatches;
        const unmatchedPreview = unmatched
          .slice(0, 3)
          .map((f) => f.name)
          .join(", ");
        const moreUnmatched =
          unmatched.length > 3 ? ` +${unmatched.length - 3} more` : "";

        if (okMatches === 0 && errorMatches === 0) {
          showToast(
            `No selected photos matched queued rows (${unmatchedPreview}${moreUnmatched}). Name files by Student ID (e.g. ST-1001.jpg) or full name, or pick per row.`,
            "warning",
          );
        } else if (unmatched.length > 0 || errorMatches > 0) {
          const parts = [];
          if (okMatches > 0) {
            parts.push(`Attached ${okMatches} photo${okMatches === 1 ? "" : "s"}`);
          }
          if (errorMatches > 0) {
            parts.push(
              `${errorMatches} invalid image${errorMatches === 1 ? "" : "s"}`,
            );
          }
          if (unmatched.length > 0) {
            parts.push(
              `${unmatched.length} unmatched (${unmatchedPreview}${moreUnmatched})`,
            );
          }
          showToast(`${parts.join(". ")}.`, "warning");
        } else {
          showToast(
            `Matched and attached ${okMatches} student photo${okMatches === 1 ? "" : "s"}.`,
            "success",
          );
        }
      }
    });
  }

  addRowBtn?.addEventListener("click", () => {
    if (isImporting) return;
    if (filterErrorsOnly) filterErrorsOnly = false;
    const defaults = getBatchDefaults();
    const matchedCls = cachedClasses.find(
      (c) => String(c.id) === String(defaults.classId),
    );
    const isSenior = matchedCls ? isEligibleClassName(matchedCls.name) : false;
    const existingAndQueuedIds = new Set([
      ...existingStudentIds,
      ...editableRows.map((r) => batchImportLookupKey(r.studentId)).filter(Boolean),
    ]);
    const [suggestedId] = buildUniqueSampleStudentIds(existingAndQueuedIds, 1);

    editableRows.push({
      studentId: suggestedId || "",
      firstName: "",
      lastName: "",
      genderRaw: "",
      dobRaw: "",
      classValue: defaults.classId || "",
      academicYearValue: defaults.academicYearId || "",
      admissionDateRaw: defaults.admissionDate || new Date().toISOString().slice(0, 10),
      statusRaw: defaults.status || "Active",
      createPortalAccount: isSenior,
      phoneNumber: "",
      email: "",
      password: isSenior && defaults.password ? defaults.password : "",
      address: "",
      medicalNotes: "",
      photoHint: "",
      photoDataUrl: "",
      photoFileName: "",
      photoError: "",
      imported: false,
      serverError: "",
    });
    clearImportErrorBanner();
    setPanelOpen(pastePanelEl, togglePasteBtn, false);
    renderBatchPreviewTable(editableRows.length - 1);
  });

  filterErrorsBtn?.addEventListener("click", () => {
    filterErrorsOnly = !filterErrorsOnly;
    renderBatchPreviewTable();
  });

  removeInvalidBtn?.addEventListener("click", () => {
    if (isImporting) return;
    const validation = validateEditableStudentRows(editableRows, {
      classes: cachedClasses,
      academicYears: cachedAcademicYears,
      existingStudentIds,
    });
    const invalidIndices = new Set(
      validation.rowResults.filter((r) => !r.imported && !r.valid).map((r) => r.rowIndex),
    );
    if (!invalidIndices.size) return;
    editableRows = editableRows.filter((_, idx) => !invalidIndices.has(idx));
    filterErrorsOnly = false;
    clearImportErrorBanner();
    renderBatchPreviewTable();
  });

  if (clearInputBtn) {
    clearInputBtn.addEventListener("click", () => {
      if (isImporting) return;
      if (pasteInputEl) pasteInputEl.value = "";
      editableRows = [];
      failedImportRows = [];
      filterErrorsOnly = false;
      clearImportErrorBanner();
      if (progressWrap) progressWrap.style.display = "none";
      if (resultActions) resultActions.style.display = "none";
      setPanelOpen(pastePanelEl, togglePasteBtn, true);
      renderBatchPreviewTable();
    });
  }

  if (downloadTemplateBtn) {
    downloadTemplateBtn.addEventListener("click", async () => {
      const originalHtml = downloadTemplateBtn.innerHTML;
      downloadTemplateBtn.disabled = true;
      downloadTemplateBtn.innerHTML =
        '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Preparing...';

      let templateData = null;
      let usedFallback = false;

      try {
        await ensureBatchLookupsAndIds({ forceLookups: true, forceIds: true });
        templateData = buildStudentTemplateData({
          years: cachedAcademicYears,
          classes: cachedClasses,
          existingStudentIds,
        });
      } catch (err) {
        console.warn("Could not build smart student CSV template; using fallback:", err);
        usedFallback = true;
        templateData = buildStudentTemplateData({
          years: cachedAcademicYears,
          classes: cachedClasses,
          existingStudentIds,
        });
      } finally {
        downloadTemplateBtn.disabled = false;
        downloadTemplateBtn.innerHTML =
          originalHtml ||
          '<i class="fa-solid fa-download" aria-hidden="true"></i> Template';
      }

      downloadCsvFile(
        templateData.filename,
        templateData.headers,
        templateData.rows,
        true,
      );

      if (typeof showToast === "function") {
        if (usedFallback) {
          showToast(
            "Could not refresh school lookups; downloaded a template from available options.",
            "info",
          );
        } else {
          showToast(
            `Downloaded student template for ${templateData.yearLabel} (${templateData.classCount} class${templateData.classCount === 1 ? "" : "es"}).`,
            "success",
          );
        }
      }
    });
  }

  if (downloadFailedBtn) {
    downloadFailedBtn.addEventListener("click", () => {
      if (!failedImportRows.length) return;
      downloadCsvFile(
        "students-import-failed.csv",
        [...BATCH_TEMPLATE_HEADERS, "error"],
        failedImportRows,
        true,
      );
    });
  }

  if (startImportBtn) {
    startImportBtn.addEventListener("click", async () => {
      if (isImporting) return;

      const prePendingCount = editableRows.filter((r) => !r.imported).length;
      if (!prePendingCount) return;

      isImporting = true;
      startImportBtn.disabled = true;
      startImportBtn.innerHTML =
        '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Validating...';

      try {
        await ensureBatchLookupsAndIds({ forceIds: true, throwOnError: true });
      } catch (lookupErr) {
        isImporting = false;
        refreshValidationAndSummary();
        showStudentError(lookupErr, "batch");
        return;
      }

      const validation = validateEditableStudentRows(editableRows, {
        classes: cachedClasses,
        academicYears: cachedAcademicYears,
        existingStudentIds,
      });

      if (!validation.valid) {
        isImporting = false;
        if (filterErrorsOnly) renderBatchPreviewTable();
        else refreshValidationAndSummary();
        showImportErrorBanner(validation.issues, true);
        return;
      }

      clearImportErrorBanner();
      const readyResults = validation.rowResults.filter((r) => !r.imported && r.valid);
      failedImportRows = [];
      if (progressWrap) progressWrap.style.display = "block";
      if (resultActions) resultActions.style.display = "none";
      if (progressBar) progressBar.style.width = "0%";
      renderBatchPreviewTable();

      try {
        const { data: sessionData, error: sessionError } =
          await supabaseClient.auth.getSession();
        if (sessionError || !sessionData.session) {
          throw new Error("User session expired. Please log in again.");
        }

        const accessToken = sessionData.session.access_token;
        let completed = 0;
        let succeeded = 0;

        for (const res of readyResults) {
          const { row, payload } = res;
          if (progressText) {
            progressText.textContent = `Importing ${payload.full_name} (${payload.student_id})...`;
          }
          if (progressCounts) {
            progressCounts.textContent = `${completed} / ${readyResults.length}`;
          }

          try {
            await invokeCreateStudentApi(payload, accessToken);
            succeeded += 1;
            row.imported = true;
            row.serverError = "";
            existingStudentIds.add(batchImportLookupKey(payload.student_id));
          } catch (err) {
            const msg = err?.message || "Failed to create student";
            row.serverError = msg;
            failedImportRows.push({
              student_id: payload.student_id,
              first_name: payload.first_name,
              last_name: payload.last_name,
              gender: payload.gender,
              date_of_birth: payload.date_of_birth,
              class_name: res.className,
              academic_year: res.yearLabel,
              admission_date: payload.admission_date,
              status: payload.status,
              phone_number: payload.phone_number,
              email: payload.email || "",
              password: payload.password || "",
              address: payload.address,
              medical_notes: payload.medical_notes,
              photo_file: row.photoFileName || row.photoHint || "",
              error: msg,
            });
          }

          completed += 1;
          const pct = Math.round((completed / readyResults.length) * 100);
          if (progressBar) progressBar.style.width = `${pct}%`;
          if (progressCounts) {
            progressCounts.textContent = `${completed} / ${readyResults.length}`;
          }
        }

        if (progressText) {
          progressText.textContent = `Finished: ${succeeded} imported, ${failedImportRows.length} failed.`;
        }

        if (failedImportRows.length > 0 && resultActions) {
          resultActions.style.display = "flex";
        }

        if (succeeded > 0 && typeof loadStudentsTable === "function") {
          await loadStudentsTable();
        }

        if (typeof showToast === "function") {
          showToast(
            failedImportRows.length === 0
              ? `Successfully imported ${succeeded} student${succeeded === 1 ? "" : "s"}!`
              : `Imported ${succeeded} student(s). ${failedImportRows.length} failed — fix highlighted row(s) or download Failed CSV.`,
            failedImportRows.length === 0 ? "success" : "warning",
          );
        }
      } catch (err) {
        showStudentError(err, "batch");
      } finally {
        isImporting = false;
        renderBatchPreviewTable();
        if (failedImportRows.length > 0) {
          const postValidation = validateEditableStudentRows(editableRows, {
            classes: cachedClasses,
            academicYears: cachedAcademicYears,
            existingStudentIds,
          });
          showImportErrorBanner(postValidation.issues, true);
        }
      }
    });
  }
});
