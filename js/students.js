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
            onerror="this.onerror=null; this.src='${DEFAULT_AVATAR}';"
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
          <button class="students-actions-btn view" onclick="viewStudent('${student.id}')">
            <i class="fa-solid fa-eye"></i>
          </button>
          <button class="students-actions-btn edit" onclick="editStudent('${student.id}')">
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

    return matchesSearch && matchesClass && matchesStatus;
  });

  renderStudentsTable(filtered);
}

document.addEventListener("DOMContentLoaded", () => {
  const searchInput = document.getElementById("studentSearchInput");
  const classFilter = document.getElementById("studentClassFilter");
  const statusFilter = document.getElementById("studentStatusFilter");

  if (searchInput) searchInput.addEventListener("input", filterStudents);
  if (classFilter) classFilter.addEventListener("change", filterStudents);
  if (statusFilter) statusFilter.addEventListener("change", filterStudents);

  document.getElementById("studentsTableBody")?.addEventListener("click", (event) => {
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

function isEligibleClass(classId) {
  const selectedClass = cachedClasses.find((c) => c.id === classId);
  if (!selectedClass) return false;
  const name = selectedClass.name || selectedClass.class_name || "";
  return /(?:10|11|12|Grade\s*(?:10|11|12))/i.test(name);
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

    const fields = [emailEl, passEl, confirmEl, roleEl, phoneEl].filter(
      Boolean,
    );

    fields.forEach((field) => {
      const container = field.closest(".form-group") || field.parentElement;

      if (eligible) {
        if (container) container.style.display = "";
        field.setAttribute("required", "required");

        if (field.id === "studentRole" && !field.value) {
          field.value = "student";
        }
      } else {
        if (container) container.style.display = "none";
        field.removeAttribute("required");

        if (field.id !== "studentRole") {
          field.value = "";
        }
      }
    });
  }

  const classDropdown =
    studentClassSelect ||
    document.getElementById("studentClassSelect") ||
    document.getElementById("studentClass");

  if (classDropdown) {
    classDropdown.addEventListener("change", updatePasswordVisibility);
  }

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

      const requiresPassword =
        typeof isEligibleClass === "function" &&
        isEligibleClass(selectedClassId);

      const newPassword = document.getElementById("newPassword")?.value || "";
      const confirmPassword =
        document.getElementById("confirmPassword")?.value || "";

      if (requiresPassword) {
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
          address:
            document.getElementById("studentAddress")?.value.trim() || "",
          medical_notes:
            document.getElementById("studentMedicalNotes")?.value.trim() || "",
          photo: photoBase64,
        };

        if (isEligible) {
          payload.email = emailInput;
          payload.role = "student";
          payload.password = newPassword;
          payload.phone_number = phoneInput;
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
      nextButton.textContent = "Next";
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
      tableBody.innerHTML = `
        <tr>
          <td colspan="5" style="text-align: center; padding: 20px;">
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
      nextButton.textContent = "Next";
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
}

function closeViewStudentModal() {
  const viewStudentModal = document.getElementById("viewStudentModal");
  if (viewStudentModal) {
    viewStudentModal.style.display = "none";
    if (typeof unlockBodyScroll === "function") unlockBodyScroll();
  }
}

document.addEventListener("DOMContentLoaded", () => {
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
];

const BATCH_HEADER_ALIASES = {
  student_id: "student_id",
  studentid: "student_id",
  id: "student_id",
  first_name: "first_name",
  firstname: "first_name",
  last_name: "last_name",
  lastname: "last_name",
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
  admission_date: "admission_date",
  admissiondate: "admission_date",
  status: "status",
  phone_number: "phone_number",
  phonenumber: "phone_number",
  phone: "phone_number",
  email: "email",
  password: "password",
  address: "address",
  medical_notes: "medical_notes",
  medicalnotes: "medical_notes",
};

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

    if (ch === '"') {
      if (inQuotes && next === '"') {
        cell += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      row.push(cell.trim());
      cell = "";
    } else if ((ch === "\n" || ch === "\r") && !inQuotes) {
      if (ch === "\r" && next === "\n") i += 1;
      row.push(cell.trim());
      if (row.some((v) => v !== "")) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }

  row.push(cell.trim());
  if (row.some((v) => v !== "")) rows.push(row);
  return rows;
}

function normalizeBatchDate(rawValue) {
  const val = String(rawValue || "").trim();
  if (!val) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return val;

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
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }

  const parsed = new Date(val);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return null;
}

function normalizeBatchGender(rawGender) {
  const g = String(rawGender || "").trim().toLowerCase();
  if (g === "m" || g === "male") return "Male";
  if (g === "f" || g === "female") return "Female";
  return "";
}

function escapeCsvCell(value) {
  const str = String(value ?? "");
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function downloadCsvFile(filename, headers, rows) {
  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((r) => headers.map((h) => escapeCsvCell(r[h] ?? "")).join(",")),
  ];
  const blob = new Blob([lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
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
  const defaultClassEl = document.getElementById("batchDefaultClass");
  const defaultYearEl = document.getElementById("batchDefaultAcademicYear");
  const defaultAdmDateEl = document.getElementById("batchDefaultAdmissionDate");
  const defaultStatusEl = document.getElementById("batchDefaultStatus");
  const passwordGroupEl = document.getElementById("batchPasswordGroup");
  const defaultPasswordEl = document.getElementById("batchDefaultPassword");
  const downloadTemplateBtn = document.getElementById("downloadStudentTemplateBtn");
  const csvFileInput = document.getElementById("batchCsvFileInput");
  const clearInputBtn = document.getElementById("clearBatchInputBtn");
  const pasteInputEl = document.getElementById("batchPasteInput");
  const previewSection = document.getElementById("batchPreviewSection");
  const summaryBar = document.getElementById("batchSummaryBar");
  const previewBody = document.getElementById("batchPreviewBody");
  const progressWrap = document.getElementById("batchProgressWrap");
  const progressText = document.getElementById("batchProgressText");
  const progressCounts = document.getElementById("batchProgressCounts");
  const progressBar = document.getElementById("batchProgressBar");
  const resultActions = document.getElementById("batchResultActions");
  const downloadFailedBtn = document.getElementById("downloadFailedBatchBtn");
  const startImportBtn = document.getElementById("startBatchImportBtn");

  if (!openBatchBtn || !batchModal) return;

  let existingStudentIds = new Set();
  let validatedRows = [];
  let failedImportRows = [];
  let isImporting = false;

  async function ensureBatchLookupsAndIds() {
    const authCtx =
      typeof window.getAuthContext === "function"
        ? await window.getAuthContext()
        : null;
    const schoolId = authCtx?.schoolId;

    if (!cachedClasses.length || !cachedAcademicYears.length) {
      const [classesRes, yearsRes] = await Promise.all([
        supabaseClient
          .from("classes")
          .select("id, name")
          .eq("school_id", schoolId)
          .eq("status", "active")
          .order("name", { ascending: true }),
        supabaseClient
          .from("academic_years")
          .select("id, year_label, status")
          .eq("status", "Active")
          .order("year_label", { ascending: false }),
      ]);
      if (!classesRes.error) cachedClasses = classesRes.data || [];
      if (!yearsRes.error) cachedAcademicYears = yearsRes.data || [];
    }

    if (defaultClassEl) {
      const prev = defaultClassEl.value;
      defaultClassEl.innerHTML = `<option value="">Select class (or use class_name column)</option>`;
      cachedClasses.forEach((c) => {
        const opt = document.createElement("option");
        opt.value = c.id;
        opt.textContent = c.name;
        defaultClassEl.appendChild(opt);
      });
      if (prev) defaultClassEl.value = prev;
    }

    if (defaultYearEl) {
      const prev = defaultYearEl.value;
      defaultYearEl.innerHTML = `<option value="">Select academic year</option>`;
      cachedAcademicYears.forEach((yr) => {
        const opt = document.createElement("option");
        opt.value = yr.id;
        opt.textContent = yr.year_label;
        defaultYearEl.appendChild(opt);
      });
      if (prev) {
        defaultYearEl.value = prev;
      } else if (cachedAcademicYears.length > 0) {
        defaultYearEl.value = cachedAcademicYears[0].id;
      }
    }

    if (defaultAdmDateEl && !defaultAdmDateEl.value) {
      defaultAdmDateEl.value = new Date().toISOString().slice(0, 10);
    }

    if (schoolId) {
      const { data: idRows } = await supabaseClient
        .from("students")
        .select("student_id")
        .eq("school_id", schoolId);
      existingStudentIds = new Set(
        (idRows || [])
          .map((r) => String(r.student_id || "").trim().toLowerCase())
          .filter(Boolean),
      );
    }
  }

  function buildAndRenderPreview() {
    const rawText = pasteInputEl?.value || "";
    const parsed = parseDelimitedText(rawText);

    if (!parsed.length) {
      validatedRows = [];
      if (previewSection) previewSection.style.display = "none";
      if (passwordGroupEl) {
        const defaultEligible = isEligibleClass(defaultClassEl?.value || "");
        passwordGroupEl.style.display = defaultEligible ? "flex" : "none";
      }
      if (startImportBtn) {
        startImportBtn.disabled = true;
        startImportBtn.textContent = "Import Ready Students";
      }
      return;
    }

    const firstRowKeys = parsed[0].map(normalizeBatchHeaderKey);
    const hasHeaderRow = firstRowKeys.filter(Boolean).length >= 2;
    const headers = hasHeaderRow
      ? firstRowKeys.map((k, idx) => k || `col_${idx}`)
      : BATCH_DEFAULT_HEADERS;
    const dataRows = hasHeaderRow ? parsed.slice(1) : parsed;

    const classByName = new Map(
      cachedClasses.map((c) => [String(c.name || "").trim().toLowerCase(), c]),
    );
    const classById = new Map(cachedClasses.map((c) => [c.id, c]));
    const yearByLabel = new Map(
      cachedAcademicYears.map((y) => [String(y.year_label || "").trim().toLowerCase(), y.id]),
    );

    const seenInBatch = new Set();
    let anySeniorClass = isEligibleClass(defaultClassEl?.value || "");

    validatedRows = dataRows.map((cells, idx) => {
      const rawObj = {};
      headers.forEach((h, colIdx) => {
        rawObj[h] = (cells[colIdx] || "").trim();
      });

      const errors = [];
      const studentId = rawObj.student_id || "";
      const firstName = rawObj.first_name || "";
      const lastName = rawObj.last_name || "";
      const gender = normalizeBatchGender(rawObj.gender);
      const dob = normalizeBatchDate(rawObj.date_of_birth);

      if (!studentId) errors.push("Missing student_id");
      if (!firstName) errors.push("Missing first_name");
      if (!lastName) errors.push("Missing last_name");
      if (!gender) errors.push("Invalid gender (Male/Female)");
      if (!dob) errors.push("Invalid date_of_birth");

      const idKey = studentId.toLowerCase();
      if (studentId) {
        if (seenInBatch.has(idKey)) errors.push("Duplicate student_id in batch");
        if (existingStudentIds.has(idKey)) errors.push("student_id already exists");
        seenInBatch.add(idKey);
      }

      let resolvedClass = null;
      if (rawObj.class_name) {
        resolvedClass = classByName.get(rawObj.class_name.toLowerCase()) || null;
        if (!resolvedClass) errors.push(`Unknown class "${rawObj.class_name}"`);
      } else if (defaultClassEl?.value) {
        resolvedClass = classById.get(defaultClassEl.value) || null;
      } else {
        errors.push("Missing class");
      }

      let resolvedYearId = defaultYearEl?.value || "";
      if (rawObj.academic_year) {
        const matchedYearId = yearByLabel.get(rawObj.academic_year.toLowerCase());
        if (!matchedYearId) errors.push(`Unknown academic year "${rawObj.academic_year}"`);
        else resolvedYearId = matchedYearId;
      }
      if (!resolvedYearId) errors.push("Missing academic year");

      const rawAdmDate = rawObj.admission_date || defaultAdmDateEl?.value || "";
      const admissionDate = normalizeBatchDate(rawAdmDate);
      if (!admissionDate) errors.push("Invalid admission_date");

      const rawStatus = rawObj.status || defaultStatusEl?.value || "Active";
      const status =
        rawStatus.charAt(0).toUpperCase() + rawStatus.slice(1).toLowerCase();
      if (status !== "Active" && status !== "Inactive") {
        errors.push("Status must be Active or Inactive");
      }

      const isSenior = resolvedClass ? isEligibleClass(resolvedClass.id) : false;
      if (isSenior) anySeniorClass = true;

      const email = rawObj.email || "";
      const password = rawObj.password || defaultPasswordEl?.value || "";
      if (isSenior) {
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          errors.push("Valid email required (Grades 10–12)");
        }
        if (!password) {
          errors.push("Password required (Grades 10–12)");
        }
      }

      const payload = {
        student_id: studentId,
        first_name: firstName,
        last_name: lastName,
        full_name: `${firstName} ${lastName}`.trim(),
        class_id: resolvedClass ? resolvedClass.id : "",
        academic_year_id: resolvedYearId,
        date_of_birth: dob || "",
        gender,
        admission_date: admissionDate || "",
        status,
        phone_number: rawObj.phone_number || "",
        address: rawObj.address || "",
        medical_notes: rawObj.medical_notes || "",
        photo: null,
      };

      if (isSenior) {
        payload.email = email;
        payload.role = "student";
        payload.password = password;
      }

      return {
        rowNumber: idx + 1,
        raw: rawObj,
        className: resolvedClass ? resolvedClass.name : rawObj.class_name || "—",
        payload,
        errors,
        valid: errors.length === 0,
      };
    });

    if (passwordGroupEl) {
      passwordGroupEl.style.display = anySeniorClass ? "flex" : "none";
    }

    const readyCount = validatedRows.filter((r) => r.valid).length;
    const errorCount = validatedRows.length - readyCount;

    if (summaryBar) {
      summaryBar.innerHTML = `
        <span class="batch-pill">Total: ${validatedRows.length}</span>
        <span class="batch-pill batch-pill--ok">Ready: ${readyCount}</span>
        ${errorCount > 0 ? `<span class="batch-pill batch-pill--err">Errors: ${errorCount}</span>` : ""}
      `;
    }

    if (previewBody) {
      previewBody.innerHTML = validatedRows
        .map(
          (row) => `
          <tr>
            <td>${row.rowNumber}</td>
            <td>${escapeHTML(row.payload.student_id || "—")}</td>
            <td>${escapeHTML(row.payload.full_name || "—")}</td>
            <td>${escapeHTML(row.payload.gender || "—")}</td>
            <td>${escapeHTML(row.payload.date_of_birth || "—")}</td>
            <td>${escapeHTML(row.className)}</td>
            <td>${escapeHTML(row.payload.admission_date || "—")}</td>
            <td>${escapeHTML(row.payload.status || "—")}</td>
            <td>${escapeHTML(row.payload.phone_number || "—")}</td>
            <td>${escapeHTML(row.payload.email || "—")}</td>
            <td>${escapeHTML(row.payload.password || "—")}</td>
            <td>${escapeHTML(row.payload.address || "—")}</td>
            <td>${escapeHTML(row.payload.medical_notes || "—")}</td>
            <td>
              ${
                row.valid
                  ? `<span class="batch-status-badge batch-status-badge--ok">Ready</span>`
                  : `<span class="batch-status-badge batch-status-badge--err">${escapeHTML(row.errors.join("; "))}</span>`
              }
            </td>
          </tr>
        `,
        )
        .join("");
    }

    if (previewSection) previewSection.style.display = "block";
    if (startImportBtn) {
      startImportBtn.disabled = readyCount === 0 || isImporting;
      startImportBtn.textContent =
        readyCount > 0
          ? `Import ${readyCount} Ready Student${readyCount === 1 ? "" : "s"}`
          : "Import Ready Students";
    }
  }

  function closeBatchModal() {
    if (isImporting) return;
    batchModal.style.display = "none";
    batchModal.setAttribute("aria-hidden", "true");
  }

  openBatchBtn.addEventListener("click", async () => {
    batchModal.style.display = "flex";
    batchModal.setAttribute("aria-hidden", "false");
    if (progressWrap) progressWrap.style.display = "none";
    if (resultActions) resultActions.style.display = "none";
    failedImportRows = [];
    await ensureBatchLookupsAndIds();
    buildAndRenderPreview();
  });

  if (closeBatchBtn) closeBatchBtn.addEventListener("click", closeBatchModal);
  if (cancelBatchBtn) cancelBatchBtn.addEventListener("click", closeBatchModal);
  batchModal.addEventListener("click", (e) => {
    if (e.target === batchModal) closeBatchModal();
  });

  [
    defaultClassEl,
    defaultYearEl,
    defaultAdmDateEl,
    defaultStatusEl,
    defaultPasswordEl,
    pasteInputEl,
  ].forEach((el) => {
    if (el) {
      el.addEventListener("input", buildAndRenderPreview);
      el.addEventListener("change", buildAndRenderPreview);
    }
  });

  if (csvFileInput) {
    csvFileInput.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const text = await file.text();
      if (pasteInputEl) pasteInputEl.value = text;
      buildAndRenderPreview();
      csvFileInput.value = "";
    });
  }

  if (clearInputBtn) {
    clearInputBtn.addEventListener("click", () => {
      if (pasteInputEl) pasteInputEl.value = "";
      if (progressWrap) progressWrap.style.display = "none";
      if (resultActions) resultActions.style.display = "none";
      failedImportRows = [];
      buildAndRenderPreview();
    });
  }

  if (downloadTemplateBtn) {
    downloadTemplateBtn.addEventListener("click", () => {
      const sampleClass = cachedClasses[0]?.name || "Grade 7";
      downloadCsvFile("students-import-template.csv", BATCH_DEFAULT_HEADERS, [
        {
          student_id: "ST-101",
          first_name: "Martha",
          last_name: "Kollie",
          gender: "Female",
          date_of_birth: "2011-04-15",
          class_name: sampleClass,
          admission_date: new Date().toISOString().slice(0, 10),
          status: "Active",
          phone_number: "",
          email: "",
          password: "",
          address: "Monrovia",
          medical_notes: "",
        },
      ]);
    });
  }

  if (downloadFailedBtn) {
    downloadFailedBtn.addEventListener("click", () => {
      if (!failedImportRows.length) return;
      downloadCsvFile(
        "students-import-failed.csv",
        [...BATCH_DEFAULT_HEADERS, "error"],
        failedImportRows,
      );
    });
  }

  if (startImportBtn) {
    startImportBtn.addEventListener("click", async () => {
      const readyRows = validatedRows.filter((r) => r.valid);
      if (!readyRows.length || isImporting) return;

      isImporting = true;
      failedImportRows = [];
      startImportBtn.disabled = true;
      startImportBtn.textContent = "Importing...";
      if (progressWrap) progressWrap.style.display = "block";
      if (resultActions) resultActions.style.display = "none";

      try {
        const { data: sessionData, error: sessionError } =
          await supabaseClient.auth.getSession();
        if (sessionError || !sessionData.session) {
          throw new Error("User session expired. Please log in again.");
        }

        const accessToken = sessionData.session.access_token;
        let completed = 0;
        let succeeded = 0;

        for (const row of readyRows) {
          if (progressText) {
            progressText.textContent = `Importing ${row.payload.full_name} (${row.payload.student_id})...`;
          }
          if (progressCounts) {
            progressCounts.textContent = `${completed} / ${readyRows.length}`;
          }

          try {
            await invokeCreateStudentApi(row.payload, accessToken);
            succeeded += 1;
            existingStudentIds.add(row.payload.student_id.toLowerCase());
          } catch (err) {
            failedImportRows.push({
              ...row.raw,
              student_id: row.payload.student_id,
              first_name: row.payload.first_name,
              last_name: row.payload.last_name,
              gender: row.payload.gender,
              date_of_birth: row.payload.date_of_birth,
              class_name: row.className,
              admission_date: row.payload.admission_date,
              status: row.payload.status,
              error: err.message || "Failed to create student",
            });
          }

          completed += 1;
          const pct = Math.round((completed / readyRows.length) * 100);
          if (progressBar) progressBar.style.width = `${pct}%`;
          if (progressCounts) {
            progressCounts.textContent = `${completed} / ${readyRows.length}`;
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
              : `Imported ${succeeded} students. ${failedImportRows.length} failed (download CSV to retry).`,
            failedImportRows.length === 0 ? "success" : "warning",
          );
        }
      } catch (err) {
        showStudentError(err, "batch");
      } finally {
        isImporting = false;
        buildAndRenderPreview();
      }
    });
  }
});
