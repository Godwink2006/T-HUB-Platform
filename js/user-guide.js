(function () {
  "use strict";

  const ROLE_LABELS = {
    admin: "Administrator",
    accountant: "Accountant",
    teacher: "Teacher",
    receptionist: "Receptionist",
    all: "All Staff Roles",
  };

  const CATEGORIES = [
    { id: "getting-started", label: "Getting Started & Mid-Year Onboarding" },
    { id: "students-parents", label: "Students, Parents & Enrollment" },
    { id: "academics", label: "Academics, Attendance & Grades" },
    { id: "finance-library", label: "Finance & Library" },
    { id: "reports", label: "Reports & Student Report Cards" },
    { id: "settings", label: "Settings & Troubleshooting" },
  ];

  const GUIDE_SECTIONS = [
    {
      id: "first-time-setup",
      category: "getting-started",
      title: "First-Time School Setup Order & Role Access",
      path: "Settings → School Setup Guide",
      href: "school-onboarding-guide.html",
      icon: "fa-list-check",
      roles: ["admin"],
      summary:
        "Follow the setup sequence once before adding students so every module (Fees, Timetables, Attendance, Grades, and Report Cards) connects without errors.",
      prerequisites:
        "Active School Admin login. Keep exactly one Academic Year Active and one current Semester Active at all times.",
      actions: [
        {
          name: "1. School Information & Calendar",
          desc: "Complete School Information (logo + motto), then create Academic Years (year_label locks permanently after creation) and Semesters (end_date > start_date; activating a semester automatically deactivates the other).",
        },
        {
          name: "2. Curriculum & Grading Structure",
          desc: "Create Departments, approved Classes (ABC / Kindergarten / Grade 1–12 with numeric capacity > 0), Subjects, Timetable Periods (start_time < end_time, no overlapping times per level), Assessment Periods (1st–6th Period, max marks 1–100), and Assessment Categories (Quiz, Classwork, Homework, Assignment, Test, Exam, Project, Participation).",
        },
        {
          name: "3. Staff, Assignments & Fees",
          desc: "Add Teachers and System Users (Accountant, Librarian, Receptionist), assign active Teachers to Classes & Subjects, create Active Fee Structures (LRD or USD), and build Timetables.",
        },
        {
          name: "4. Students & Parents",
          desc: "Register or Batch Import Students (requires a matching Active Fee Structure first), verify active-term Enrollments, and invite or record Parents.",
        },
      ],
      rules: [
        "Separate portals rule: This Staff platform serves Admin, Accountant, Teacher, and Receptionist accounts. Students, Parents, and Librarians use their dedicated portals (Librarians can also access Parent Messages for library inquiries).",
        "School active lock: If a school's status is Inactive or Suspended (or its latest subscription expired), database tenant guards block creating, editing, deleting, importing, fee reminders, transfers, historical saves, and sending report cards until reactivated.",
      ],
      tip: "Admin also has a compact A4 printable checklist under Settings → School Setup Guide.",
    },
    {
      id: "subscription-plans",
      category: "getting-started",
      title: "Subscription Plans, 30-Day Trial & Feature Access",
      path: "Settings → Subscription & Plan (Admin Page) · Portal Tiers",
      href: "subscription.html",
      icon: "fa-layer-group",
      roles: ["admin", "accountant", "teacher", "receptionist"],
      summary:
        "How T-HUB's 30-day automatic trial and three subscription tiers (Basic, Standard, Premium) control Parent, Student, and Library access at the database policy level.",
      prerequisites: "Schools start with an active subscription and a 30-day trial window measured from school creation.",
      actions: [
        {
          name: "30-Day Free Trial (Full Access)",
          desc: "When a school has no paid subscription or uses the Trial plan, check_school_access grants Basic, Standard, and Premium portal access automatically during the configured trial period. Switching to Basic or Standard enforces that tier immediately.",
        },
        {
          name: "Basic Plan (Core Staff Operations)",
          desc: "Covers Staff administration, Students Directory, Enrollments & Promotions, Fee Structures & Finance/Payments (staff side), Teacher Assignments, Timetables, Attendance, Grades, Report Card publishing/printing, Operational Reports, and Audit Logs.",
        },
        {
          name: "Standard Plan (+ Parent Portal & Messaging)",
          desc: "Unlocks everything in Basic plus active parent_student_links, Parent Portal viewing (linked student profiles, attendance, submitted grades, fee bills/receipts, published report cards, historical summaries, timetables, parent announcements) and two-way Parent Messages.",
        },
        {
          name: "Premium Plan (+ Student & Library Portals)",
          desc: "Unlocks everything in Standard plus Student Portal access (Grades 10–12 profiles, enrollments, timetables, attendance, grades, fees, receipts, report cards, historical records) and full Library Portal / Books & Book Borrowings access for Students and Librarians.",
        },
      ],
      rules: [
        "When the latest subscription row expires (status = 'expired' or end_date in the past), the school is marked Inactive automatically and write operations pause across all apps.",
        "Parents must also have an Active parent profile and an Active parent_student_links record in a Standard or Premium school (or active trial) to view any student records.",
      ],
      tip: "Parents without Standard/Premium portal access can still be stored under Students → Invite Parents → Offline Contacts so Bursar/Finance staff can print formal paper Fee Reminder letters.",
    },
    {
      id: "mid-year-onboarding",
      category: "getting-started",
      title: "Joining Mid-Year (2nd Semester or Later Assessment Period)",
      path: "Reports → Student Report Cards → Historical Records",
      href: "student-report-cards.html",
      icon: "fa-clock-rotate-left",
      roles: ["admin", "accountant"],
      summary:
        "How a school joins T-HUB after 1st Semester (or an earlier assessment period) has already finished on paper—without fake live classes or duplicate 1st Semester fee bills.",
      prerequisites:
        "Create the Active Academic Year, create both 1st Semester and 2nd Semester (mark 2nd Semester Active), and create Assessment Periods (past periods can stay Inactive as long as not deleted). Enroll students only in 2nd Semester.",
      actions: [
        {
          name: "Skip 1st Semester Enrollment & Fees",
          desc: "Do NOT enroll students into 1st Semester in T-HUB; enrollment in a term drives fee billing for that term.",
        },
        {
          name: "Create 2nd Semester Enrollments Only",
          desc: "Ensure students are enrolled for the Active Academic Year's 2nd Semester with matching 2nd Semester Fee Structures.",
        },
        {
          name: "Enter Past Scores in Historical Records",
          desc: "Open Reports → Student Report Cards → Historical Records, pick 1st Semester (and any finished paper period), choose the class and subjects, enter Present/Absent totals + subject scores, and Save records.",
        },
        {
          name: "Run Live T-HUB From Today Onward",
          desc: "Teachers enter normal live Attendance and Grades only starting from your active live assessment period forward.",
        },
      ],
      rules: [
        "Historical entry does NOT require old timetable periods, assessment categories, teacher assignments, or daily attendance sessions.",
        "Only active Administrators can save (up to 200 students per batch) or delete historical summaries, and ONLY within the Active Academic Year while the school is Active.",
        "Validation rules: present_count and absent_count must be whole numbers >= 0; subject maximum_marks > 0 and 0 <= score <= maximum_marks. Saving 0 present, 0 absent, and no subjects removes that student's historical summary for that period.",
        "Saving historical summaries logs directly to audit_logs and sends zero notifications or push alerts to students or parents.",
        "Students who joined brand-new in 2nd Semester should simply have their 1st Semester historical rows left blank.",
        "Two-way overlap protection: Database triggers prevent live Attendance or Grades from being saved into scopes that already hold historical records, and save_historical_academic_batch blocks saving over submitted live T-HUB data.",
      ],
      warn: "Currently, both Student Report Cards and the Historical Grid look up students from active-year Enrollments (2nd Semester counts). Enroll students in the active semester before entering historical records.",
    },
    {
      id: "dashboard",
      category: "getting-started",
      title: "Dashboard & Announcements",
      path: "Sidebar → Dashboard",
      href: "dashboard.html",
      icon: "fa-house",
      roles: ["admin", "accountant", "teacher", "receptionist"],
      summary:
        "Live school home screen showing announcements, recent activities, unread notifications bell, enrollment statistics, and executive School Insights.",
      prerequisites: "Any active staff sign-in.",
      actions: [
        {
          name: "Create / Edit / Delete Announcement (+)",
          desc: "Admins can publish announcements targeted to specific audiences (Teachers, Students, Parents, Accountants, Receptionists, Librarians, or Everyone) with an optional Expiry Date.",
        },
        {
          name: "Enrollment Stats Date Filter",
          desc: "Switch between Today, This Week, This Month, This Term, This Year, or Custom Date Range to count enrollments in that period.",
        },
        {
          name: "School Insights Cards",
          desc: "Shows active-year summaries and direct quick links into Attendance, Grades, Student Report Cards, Finance, and Classes depending on your role.",
        },
        {
          name: "Notification Bell",
          desc: "Click the bell icon to view recent unread notifications or open the full Notifications center.",
        },
      ],
      rules: [
        "Optional Expiry Date cannot be in the past (expiry_date >= current date).",
        "Announcements past their Expiry Date stop notifying parents and stop showing as active notices.",
        "Private fee reminders created from Finance populate both target_parent_user_id and target_student_id so only that specific linked parent can read them.",
      ],
    },
    {
      id: "front-desk",
      category: "getting-started",
      title: "Front Desk & Visitor Log",
      path: "Sidebar → Front Desk",
      href: "front-desk.html",
      icon: "fa-bell-concierge",
      roles: ["admin", "receptionist"],
      summary:
        "Check campus visitors in and out, link arrivals to a staff host, department, or student, monitor who is currently on campus, and print the daily visitor log.",
      prerequisites: "Signed-in Active Administrator or Receptionist account while the school is Active.",
      actions: [
        {
          name: "Check In Visitor",
          desc: "Record visitor full name (required, 1–150 chars), optional phone, quick purpose preset + visit purpose (required, 1–500 chars), optional staff host, department, optional student (listed with Student ID), and notes.",
        },
        {
          name: "Check Out",
          desc: "Marks an active visit Checked Out and records the departure timestamp (check-in details stay locked for audit integrity).",
        },
        {
          name: "View & Print Log / Print Pass",
          desc: "Search by visitor, host, department, student name, or Student ID, filter by Today, Last 7 Days, This Month, or Status (Checked In / Checked Out), inspect full visit records, or print a visitor pass / daily log sheet.",
        },
      ],
      rules: [
        "All check-ins start as checked_in with no checkout timestamp; checkout can only update status and checked_out_at.",
        "Assigning a different active Staff Host on check-in automatically sends them a host-arrival notification and Web Push (if enabled in Settings); students and parents are never auto-notified for walk-in front desk logs.",
        "Every check-in and check-out action writes automatically to audit_logs under the Front Desk module.",
      ],
    },
    {
      id: "notifications",
      category: "getting-started",
      title: "Notifications Center",
      path: "Dashboard Bell → View All",
      href: "notifications.html",
      icon: "fa-bell",
      roles: ["admin", "accountant", "teacher", "receptionist"],
      summary:
        "Real-time inbox for account, parent message, library, academic, or system notifications for your staff profile.",
      prerequisites: "Signed-in staff account.",
      actions: [
        {
          name: "Filter Tabs (All / Unread)",
          desc: "Switch tabs to focus on unread alerts or review earlier notifications.",
        },
        {
          name: "Mark all as read",
          desc: "Marks every unread notification on your account as read immediately (updates live across tabs via Supabase Realtime).",
        },
      ],
      rules: [
        "Parents receive portal & push alerts on the Parent app rather than this staff screen.",
      ],
    },
    {
      id: "my-profile",
      category: "getting-started",
      title: "My Profile & Password",
      path: "Settings → My Profile",
      href: "my-profile.html",
      icon: "fa-user",
      roles: ["admin", "accountant", "teacher", "receptionist"],
      summary:
        "Update your personal profile photo, name, contact phone number, or account password.",
      prerequisites: "Signed-in staff account.",
      actions: [
        {
          name: "Change Photo / Delete Photo",
          desc: "Upload and auto-resize a profile image or reset back to the default avatar.",
        },
        {
          name: "Save Changes / Reset",
          desc: "Saves profile name/phone updates (non-admins may see details as read-only if locked by school policy).",
        },
        {
          name: "Password Fields & Eye Toggles",
          desc: "Show/hide Current Password, New Password, and Confirm Password when changing your login password.",
        },
      ],
      rules: [
        "Phone numbers must match the 10-digit 077 or 088 format and be globally unique across all user profiles.",
        "Users cannot change their own role or school_id; password updates require an Active profile.",
      ],
    },
    {
      id: "students",
      category: "students-parents",
      title: "Students Directory & Batch CSV Import",
      path: "Sidebar → Students",
      href: "students.html",
      icon: "fa-user-graduate",
      roles: ["admin", "accountant"],
      summary:
        "Register individual students, upload or edit student details, generate Senior High student portal logins, or bulk-import entire classes with photos from CSV.",
      prerequisites:
        "Requires an Active Academic Year, Active Class (with open capacity), Active Semester, AND a matching Active Fee Structure (LRD or USD) for that class/year/term before saving.",
      actions: [
        {
          name: "Add Student",
          desc: "Creates a single student profile (automatically resized photo, unique Student ID, Class, Gender, DOB, Admission Date). Eligible Grades 10–12 create a portal login directly.",
        },
        {
          name: "Batch Import (CSV & Spreadsheet Preview)",
          desc: "Download Template, upload a CSV or use Paste / Raw CSV, set Shared Defaults + Fill Blank Cells with Defaults, filter Show Issues Only, Remove Invalid, Download Failed Rows CSV, or add rows manually before clicking Import Students.",
        },
        {
          name: "View & Create Login",
          desc: "Inspect full student profile and use Create Login for Grades 10–12 students whose accounts don't have a login yet.",
        },
        {
          name: "Edit Student",
          desc: "Updates name, status, gender, dates, address, medical notes, or photo via the update-student Edge Function.",
        },
        {
          name: "Delete Student (Admin Only)",
          desc: "Runs safety dependency checks (blocks if profile authored staff/transfer records for others), then permanently cascades attendance, grades, enrollments, fees, payments, parent links, library borrowings, transfers, and student login.",
        },
      ],
      rules: [
        "Automatic enrollment & fee trigger: Registering a student automatically enrolls them in the Active Semester and bills them from the active Fee Structure — if no active Fee Structure with LRD/USD exists for that class/year/term, registration is rejected.",
        "Portal account validation: Grades 10–12 (and ABC/is_portal_eligible classes) support student portal logins; email must end in @gmail.com, password must be 12–20 chars (uppercase, lowercase, special char, no spaces), phone (if provided) 077/088 10 digits.",
        "Student IDs must be unique per school; full names must be 2–4 words; classes at maximum capacity reject new student placements.",
      ],
    },
    {
      id: "parent-invitations",
      category: "students-parents",
      title: "Parent Invitations, Links & Offline Contacts",
      path: "Students → Invite Parents",
      href: "parent-invitations.html",
      icon: "fa-people-roof",
      roles: ["admin", "accountant"],
      summary:
        "Connect parents/guardians to their children's Student accounts for the Parent Portal, manage active links, and maintain offline phone contacts for families without portal access.",
      prerequisites: "Students must exist in the school directory. Viewing the Parent Portal requires a Standard or Premium plan (or active 30-day trial).",
      actions: [
        {
          name: "Invite a parent → Send invitation",
          desc: "Search student by name or Student ID, enter the parent's name (up to 120 chars), lowercase email, and relationship (Parent, Guardian, or Other), and invite or link their portal account.",
        },
        {
          name: "Add offline parent contact → Save contact",
          desc: "Stores parent full name (required), phone number (required), relationship (Parent, Guardian, or Other), and optional address/notes for printing offline Fee Reminder letters.",
        },
        {
          name: "Linked parents → Unlink",
          desc: "Search by parent, email, student name, or Student ID; clicking Unlink revokes the active link and sends a link-removal notification to the parent.",
        },
      ],
      rules: [
        "Unique link rule: Each student can only have one parent_student_links record per normalized lowercase parent email.",
        "Linking or unlinking triggers an automatic database parent_link notification and Web Push alert to that parent account.",
        "Parents only ever receive read-only portal access to linked students' records and cannot modify school data.",
      ],
    },
    {
      id: "parent-messages",
      category: "students-parents",
      title: "Parent Messages",
      path: "Sidebar → Parent Messages",
      href: "parent-messages.html",
      icon: "fa-comments",
      roles: ["admin", "accountant", "teacher"],
      summary:
        "Review and reply to inquiries sent by parents through the Parent Portal (also accessible to Librarians from their dedicated portal).",
      prerequisites: "School must be Active on a Standard or Premium plan (or 30-day trial); parent must hold an active student link and compose a message.",
      actions: [
        {
          name: "Automatic Role Routing",
          desc: "Every message routes to active Admin(s), PLUS: active Class Teacher (for attendance or grades categories), active Accountant (for fees), and active Librarian (for library).",
        },
        {
          name: "Status & Category Filters",
          desc: "Filter threads by status (open or resolved), category (attendance, grades, fees, library, other), and topic (general, absence, late_arrival, attendance_question, assessment_question, fee_question, library_question).",
        },
        {
          name: "Attachments, Reply & Mark Resolved",
          desc: "Inspect up to 5 private attachments (max 10 MB each: PDF, JPG, PNG, WEBP, TXT), post replies (1–5,000 chars), or mark threads Resolved — each action notifies the parent.",
        },
      ],
      rules: [
        "Only active Admin, Teacher, Accountant, and Librarian recipients can view, reply to, or resolve assigned threads (Receptionist accounts are excluded by database role constraints).",
        "Attendance-category parent messages require an event_date and an attendance topic (absence, late_arrival, or attendance_question); parents can only delete their own messages while status is open.",
      ],
    },
    {
      id: "enrollment",
      category: "students-parents",
      title: "Enrollments, Promotions & School Transfers",
      path: "Academics → Enrollment",
      href: "enrollment.html",
      icon: "fa-id-card",
      roles: ["admin", "accountant"],
      summary:
        "Manage student class placements across semesters and academic years, promote classes (including Grade 9 → Grade 10 login creation), update enrollment statuses, and transfer students between schools.",
      prerequisites: "Target Semester, Active Class (with open capacity), and a matching Active Fee Structure (LRD or USD) must exist before promoting, moving, or receiving transfers.",
      actions: [
        {
          name: "Move to 2nd Semester / 2nd Semester Promotion",
          desc: "Select 1st-semester students from ONE source class at a time to enroll them into 2nd Semester (same class or next target class) with an active 2nd-semester Fee Structure.",
        },
        {
          name: "New Year Movement / New Year Promotion",
          desc: "Enrolls existing students from ONE source class at a time into a new Academic Year's single First Term and assigns the new year's active First Term Fee Structure.",
        },
        {
          name: "Promote Grade 9 to 10 (2nd Semester / Yearly)",
          desc: "Single-student atomic promotion from Grade 9 into an active Grade 10 class that creates/activates the Senior High portal Auth account (password >= 12 chars), enrollment, and fee record together.",
        },
        {
          name: "Change Status",
          desc: "Sets enrollment status to Normal, Promoted, Repeating, Transferred, or Graduated and notifies affected students/parents.",
        },
        {
          name: "Generate Transfer Code & Receive Student Transfer",
          desc: "Authorized school admins (registered in student_transfer_admins) or accountants generate a SHA-256-hashed 32-char transfer code valid for 5 days. Receiving school previews the code, assigns a unique 1–64 char receiving Student ID + active class + active fee structure, and accepts.",
        },
      ],
      rules: [
        "One enrollment per (school, student, academic year, term) and one matching student_fees bill; class capacity is locked transactionally during promotions and transfers.",
        "On transfer acceptance, attendance, grade, fee, and payment history snapshots copy into immutable transfer history while preserving student_name/code/photo snapshots at the sending school.",
        "Marking a student Graduated or Transferred blocks future live attendance, live grades, fee payments, announcements, push subscriptions, and portal login/avatar changes at that school.",
      ],
    },
    {
      id: "teachers",
      category: "academics",
      title: "Teachers Directory",
      path: "Sidebar → Teachers",
      href: "teachers.html",
      icon: "fa-chalkboard-user",
      roles: ["admin"],
      summary:
        "Create, view, and update teacher accounts, Staff IDs, qualifications, departments, and photos.",
      prerequisites: "Create Departments first if assigning teachers to departments.",
      actions: [
        {
          name: "Add Teacher",
          desc: "Requires 2–4 word full name, unique @gmail.com email, 10-digit 077/088 phone number, unique Staff ID, valid DOB (not in future), and a 12–20 character strong password (uppercase, lowercase, special character, no spaces).",
        },
        {
          name: "Edit Teacher / View Details",
          desc: "Update contact info, department, qualification, address, active/inactive status, or profile photo preview.",
        },
      ],
      rules: [
        "Setting a teacher to Inactive suspends access and prevents new assignments.",
      ],
    },
    {
      id: "teacher-assignment",
      category: "academics",
      title: "Teacher Assignments & CSV Bulk Import",
      path: "Academics → Teacher Assignment",
      href: "teacher-assignment.html",
      icon: "fa-chalkboard",
      roles: ["admin"],
      summary:
        "Assign teachers to specific subjects and classes for an academic year, designate the Class Teacher, or import an entire staffing matrix via CSV.",
      prerequisites: "Create Teachers, Classes, Subjects, and Active Academic Year first.",
      actions: [
        {
          name: "Assign / Edit Assign Teacher",
          desc: "Pick Teacher, Class, Subject, Academic Year, Status, and whether the teacher is the Class Teacher for that class.",
        },
        {
          name: "Template & Import CSV",
          desc: "Download the CSV template, upload assignments, review conflicts or duplicates in the editable Review Teacher Assignment Import modal, add/edit rows, and click Import Assignments.",
        },
        {
          name: "Filters (Subject, Class, Year, Status)",
          desc: "Quickly inspect which subject or class lacks an assigned teacher.",
        },
      ],
      rules: [
        "Only active, non-archived Teachers, Subjects, Classes, and the Active Academic Year can be saved on new or edited assignments.",
        "Database unique indexes allow at most ONE active teacher per Subject + Class + Academic Year, and at most ONE Class Teacher per Class + Academic Year.",
        "Teachers only see classes and subjects they are actively assigned to when taking Attendance or entering Grades.",
      ],
    },
    {
      id: "timetable",
      category: "academics",
      title: "Class Timetables & CSV Import",
      path: "Academics → Timetable",
      href: "timetable.html",
      icon: "fa-calendar-days",
      roles: ["admin", "receptionist"],
      summary:
        "Build Monday–Friday class schedules combining Periods, Subjects, and assigned Teachers, view printable timetables, or bulk import schedules via CSV.",
      prerequisites: "Create Active Periods (Settings → Periods), Active Classes, Active Subjects, Active Academic Year, and Active Teacher Assignments first.",
      actions: [
        {
          name: "Create Timetable → Add Lesson",
          desc: "Select Class and Academic Year, then click Add Lesson to attach weekday (Monday–Sunday/All), period (not already conflicting), subject, and teacher (or Break).",
        },
        {
          name: "Edit Timetable / Edit Lesson / Set Status",
          desc: "Modify lessons inside a class's timetable or toggle Active / Inactive status via RPC.",
        },
        {
          name: "Copy to Active Academic Year",
          desc: "Clones a previous year's timetable and all its lessons atomically into the Active Academic Year, deactivating older active duplicates.",
        },
        {
          name: "View Timetable → Print & CSV Import",
          desc: "Opens the formatted grid ready for PDF/print, or uses Template & Import CSV (Review Timetable Import) to bulk-create class schedules.",
        },
      ],
      rules: [
        "One timetable is allowed per Class + Academic Year, and one lesson slot per Timetable + Day + Period.",
        "Lesson validation rules: Non-break lessons require the assigned teacher to hold an Active matching Teacher Assignment for that class and subject, and block scheduling the same teacher in two classes during the same Day + Period + Academic Year.",
        "Attendance requires an Active timetable with an active non-break lesson for the selected weekday, period, subject, and teacher.",
        "Receptionist accounts open Timetables in read-only mode (View and Print only; Create, Edit, Copy, and CSV Import are restricted to Admins).",
      ],
    },
    {
      id: "my-assignments",
      category: "academics",
      title: "My Assignments (Teacher View)",
      path: "Academics → My Assignments",
      href: "my-assignments.html",
      icon: "fa-clipboard-user",
      roles: ["teacher"],
      summary:
        "Personal card view showing every class, subject, and academic year assigned to the signed-in teacher, plus whether you are marked as Class Teacher.",
      prerequisites: "Administrator must create your Teacher Assignments first.",
      actions: [
        {
          name: "Year & Class Filters + Refresh",
          desc: "Filter your teaching assignments by academic year or class and click Refresh to fetch the latest assignments.",
        },
      ],
      rules: [
        "Only active assignments for your teacher account are listed here.",
      ],
    },
    {
      id: "my-timetable",
      category: "academics",
      title: "My Timetable (Teacher Schedule)",
      path: "Academics → My Timetable",
      href: "my-timetable.html",
      icon: "fa-table-cells",
      roles: ["teacher"],
      summary:
        "Displays your personal Monday–Friday teaching timetable across all assigned classes with day filtering and printing.",
      prerequisites: "Administrator must include your lessons inside Class Timetables.",
      actions: [
        {
          name: "Day Filter",
          desc: "Filter lessons by specific weekday (Monday–Friday) or view the full week.",
        },
        {
          name: "Print Timetable",
          desc: "Prints your personal weekly teaching schedule.",
        },
      ],
      rules: [
        "Updates automatically whenever an administrator edits class timetables.",
      ],
    },
    {
      id: "attendance",
      category: "academics",
      title: "Attendance (Draft & Submit Workflow)",
      path: "Academics → Attendance",
      href: "attendance.html",
      icon: "fa-calendar-check",
      roles: ["admin", "teacher"],
      summary:
        "Record per-period student attendance (Present or Absent), review the Student Attendance Summary, save drafts for review, or bulk-submit finalized sessions.",
      prerequisites: "Requires Active Academic Year, Active Semester, Active Class, Active Timetable Lesson (non-break on that weekday), Active Period/Subject, AND an Active Assessment Period whose Start–End Date covers the attendance date.",
      actions: [
        {
          name: "Take Attendance → Load Students",
          desc: "Choose Class, Period, Subject, Date, and Assessment Period, mark each student Present or Absent, and save as Drafted or Submitted.",
        },
        {
          name: "Drafted vs Submitted (Submit selected)",
          desc: "Drafted sessions remain editable and send zero notifications. Selecting up to 500 drafts and clicking Submit selected uses bulk_submit_attendance to mark them Submitted and send summary notifications instead of flooding alerts.",
        },
        {
          name: "Edit Drafted Attendance / Attendance Details",
          desc: "Inspect session marks and creator identity (name, photo, Staff ID). Once status is Submitted, teacher edits via update_attendance_records are locked.",
        },
        {
          name: "Student Attendance Summary & Filters",
          desc: "Filter by Class, Subject, Academic Year, Semester, Status, and exact Date; click a student in Summary to inspect their breakdown.",
        },
      ],
      rules: [
        "Database triggers enforce one session per (Class, Subject, Period, Date), block Break periods, require an active scheduled timetable lesson matching the weekday, and require today/attendance date to fall inside an Active Assessment Period's date range.",
        "Students marked Graduated or Transferred are blocked from attendance entry.",
        "Two-way historical guard: Live attendance cannot be saved for a student, academic year, semester, and assessment period that already has saved historical attendance counts.",
      ],
    },
    {
      id: "grades",
      category: "academics",
      title: "Grades & Class Gradebook",
      path: "Academics → Grades",
      href: "grades.html",
      icon: "fa-file-pen",
      roles: ["admin", "teacher"],
      summary:
        "Enter subject scores per Assessment Period & Category (e.g., Quiz, Exam), monitor cumulative period maximums, and bulk-submit finalized grades cleanly.",
      prerequisites: "Requires Active Academic Year, Active Semester, Active Assessment Period (with today inside its Start–End Date window), Active Assessment Category, Active Class/Subject, and active Teacher Assignment.",
      actions: [
        {
          name: "Enter Grades → Load Students",
          desc: "Choose Class, Subject, Assessment Period, and Assessment Category (unique combination per session), enter non-negative scores (>= 0), and Save Grades as Drafted or Submitted.",
        },
        {
          name: "Drafted vs Submitted (Submit selected)",
          desc: "Save work-in-progress as Drafted (invisible to students/parents); select up to 500 drafts and click Submit selected to finalize via bulk_submit_grades with summary notifications.",
        },
        {
          name: "Class Gradebook",
          desc: "Calculates per-student total percentages across categories in the selected class, subject, and period.",
        },
        {
          name: "View Grades / Edit Grades",
          desc: "Inspect or revise scores (with creator identity inside detail modals).",
        },
      ],
      rules: [
        "Dual score limits enforced by database triggers: Each entry cannot exceed the smaller of Assessment Period maximum_marks and Category marks, AND the sum of all categories for a student + subject + period cannot exceed the Assessment Period's maximum_marks.",
        "Only Submitted grades appear on Student/Parent Portals and Student Report Cards; parents receive a non-score 'Grade Update' push alert rather than raw marks.",
        "Students marked Graduated or Transferred are blocked from grade entry, and live grades cannot overwrite existing Historical Records.",
      ],
    },
    {
      id: "finance",
      category: "finance-library",
      title: "Payments, Receipts & Fee Reminders",
      path: "Sidebar → Finance",
      href: "finance.html",
      icon: "fa-money-bill-wave",
      roles: ["admin", "accountant"],
      summary:
        "Track student fee balances in LD and USD, record itemized payments across fee items, print official receipts, and send private online or printable offline fee reminders to parents.",
      prerequisites: "Fee Structures and Student Enrollments create student_fees automatically; Parent Links or Offline Parent Contacts enable reminders.",
      actions: [
        {
          name: "Filters & Refresh",
          desc: "Search student name/ID or filter by Semester, Class, Academic Year, and Status (Paid, Partial, Unpaid).",
        },
        {
          name: "Record Payment (Itemized & Historical)",
          desc: "Allocates payment amounts (> 0) across specific Fee Structure items atomically (validating remaining balance per fee item and total fee balance). Supports Historical Payment Mode with past original payment dates (<= today).",
        },
        {
          name: "View Details → Print Receipt",
          desc: "Displays payment history and opens the formatted Official Payment Receipt with school logo, transaction ID, itemized breakdown, current balance, and signature lines.",
        },
        {
          name: "Bell Icon → Send Private Fee Reminder",
          desc: "Loads active linked parents for portal notifications (dispatches a private announcement + push targeted only to that parent) OR lets you print a formal Offline Fee Reminder letter from saved Offline Parent Contacts.",
        },
      ],
      rules: [
        "Itemized validation rules: Payment amount must equal the sum of allocations, each item can appear once per transaction, total_paid can never exceed total_fees, and Graduated or Transferred students cannot have payments recorded.",
        "Historical payments (is_historical = true, payment_date <= current date) skip live fee payment push/in-app notifications; currencies (LRD/LD vs USD) remain strictly separated.",
        "Private online fee reminders require balance > 0 and an active School + parent_student_links record.",
      ],
    },
    {
      id: "structures",
      category: "finance-library",
      title: "Fee Structures & CSV Bulk Import",
      path: "Settings → Fee Structures (or Finance Header)",
      href: "structures.html",
      icon: "fa-money-check-dollar",
      roles: ["admin", "accountant"],
      summary:
        "Configure tuition and itemized fee schedules per class, semester, academic year, and currency (LRD or USD), copy structures across semesters/years, print schedules, or import from CSV.",
      prerequisites: "Create Classes, Academic Years, and Semesters first.",
      actions: [
        {
          name: "Create Fee Structure",
          desc: "Pick Class (or Apply to All Active Classes), Academic Year, Semester, Currency (LRD/LD or USD), add unique fee items (>= 0) via Add Fee Item, and click Save or Save & Print.",
        },
        {
          name: "Copy Structure / Copy to Active Year",
          desc: "Duplicate an existing fee structure and its items cleanly to another semester or the Active Academic Year without retyping.",
        },
        {
          name: "Print Selected / View → Print",
          desc: "Select multiple fee structures via checkboxes and print a combined fee schedule with your School Information header.",
        },
        {
          name: "Template & Import CSV",
          desc: "Smart Template pulls your active academic year, semesters, and active classes; Review Fee Structure Import validates fields and existing duplicates when you click Import Structures.",
        },
      ],
      rules: [
        "Unique & immutable keys: Only one Fee Structure is allowed per (Class, Academic Year, Term), with unique fee item names per structure; once created, Academic Year, Term, and Class cannot be edited.",
        "National exam fee guard: Fee items named WASSCE or WAEC are restricted exclusively to Grade 6, Grade 9 (9, 9A, 9B, 9C), or Grade 12 (12, 12A, 12B, 12C).",
        "Every term where you register, move, transfer, or promote students requires a matching Active Fee Structure with valid LRD or USD currency.",
      ],
    },
    {
      id: "library",
      category: "finance-library",
      title: "Library Management (Books, Borrow & Return)",
      path: "Sidebar → Library",
      href: "library.html",
      icon: "fa-book-open",
      roles: ["admin"],
      summary:
        "Manage the school's book inventory, check books out to same-school students and staff, track due dates and returns, and monitor available stock.",
      prerequisites: "Create Departments if categorizing books by department. Dedicated Student and Librarian Library Portal access requires a Premium plan (or active 30-day trial).",
      actions: [
        {
          name: "Add Book / Edit Book / Book Details",
          desc: "Add unique Book Code, Title & Author (unique pair per school), Department, Total Copies, Shelf Location, Description, and optional cover image.",
        },
        {
          name: "Borrow Book → Save",
          desc: "Select an active student or staff borrower (parents excluded), set Due Date (not in the past), and check out a copy; decrements available_copies automatically and notifies borrower + linked parents.",
        },
        {
          name: "Return Book → Confirm Return",
          desc: "Marks an active borrowing as returned, restores available_copies, and dispatches a return alert.",
        },
        {
          name: "Delete Book",
          desc: "Uses admin_delete_unborrowed_book RPC inside a confirmation modal; blocked if any copy is currently borrowed or overdue.",
        },
      ],
      rules: [
        "One active checkout per borrower: Unique database index enforces at most ONE active borrowed book per student/staff borrower per school at a time.",
        "Inventory safety rules: Out-of-stock books (available_copies <= 0) cannot be borrowed, and Total Copies cannot be lowered below currently active borrowings.",
      ],
    },
    {
      id: "books",
      category: "finance-library",
      title: "Library Catalog (Browse & Borrowing History)",
      path: "Sidebar → Books",
      href: "books.html",
      icon: "fa-book",
      roles: ["admin", "accountant", "teacher", "receptionist"],
      summary:
        "Read-only school catalog where staff (and students in their portal) browse available books and inspect their personal borrowing history.",
      prerequisites: "Books added under Library Management.",
      actions: [
        {
          name: "Search Catalog",
          desc: "Instant filter by book title, author, or department/category.",
        },
        {
          name: "View (Book Card)",
          desc: "Opens book details and your personal borrow/due/return history for that title.",
        },
      ],
      rules: [
        "Graduated or transferred students are blocked from opening active borrowing histories.",
      ],
    },
    {
      id: "student-report-cards",
      category: "reports",
      title: "Student Report Cards, Sending & Historical Records",
      path: "Reports → Student Report Cards",
      href: "student-report-cards.html",
      icon: "fa-file-lines",
      roles: ["admin"],
      summary:
        "Generate printable Semester Report Cards, single-period Grade Sheets, or full-year Annual Report Cards combining Historical Records and live T-HUB data, then publish snapshots directly to Students and Parents.",
      prerequisites: "Active Academic Year + students enrolled in the year (2nd Semester alone works for mid-year schools).",
      actions: [
        {
          name: "Filters (Year, Semester, Assessment Period, Class, Search)",
          desc: "Select Semester + All assessments for a Semester Report Card; pick a single Assessment Period for a Grade Sheet (no summary avg columns); pick All semesters + All assessments for an Annual Report Card (shows 1st Sem Avg, 2nd Sem Avg, Annual Avg).",
        },
        {
          name: "Preview & Print Report Card / Grade Sheet",
          desc: "Opens the printable report with school logo/details, attendance totals, per-subject scores, averages, and Class Teacher / Principal signature lines.",
        },
        {
          name: "Send report / Send selected (Bulk)",
          desc: "Confirms and saves an immutable snapshot in student_report_cards, publishing it to Student & Parent Portals and dispatching non-score availability alerts.",
        },
        {
          name: "Sent reports (Version History)",
          desc: "View every previously published version for a student; re-sending when nothing changed reuses the existing version without duplicate notifications.",
        },
        {
          name: "Historical Records (Modal)",
          desc: "Select Semester, Assessment Period, and Class; toggle subjects via Class Subjects / All Active / Clear; fill Present, Absent, and Subject Score / Max Marks; Clear clears one student's saved summary; Save records writes without notifications.",
        },
      ],
      rules: [
        "De-duplication & versioning: Publishing via publish_student_report_card compares snapshots inside each (school, student, year, scope) lock — identical re-sends return the existing version with zero duplicate notifications; changed data publishes Version N+1.",
        "Annual average weights each available semester average equally per subject without ever double-counting live and historical data for the same scope.",
        "Report Cards (full semester/year) cannot include an assessment filter, whereas Grade Sheets require >= 1 selected assessment.",
      ],
    },
    {
      id: "operational-reports",
      category: "reports",
      title: "Operational Reports Hub (7 Analytics & Export Pages)",
      path: "Reports → Teacher / Student / Class / Subject / Attendance / Financial / Library",
      href: "reports.html",
      icon: "fa-chart-line",
      roles: ["admin", "accountant"],
      summary:
        "Filterable summary and detailed school-wide tables for exporting to Excel (CSV) or printing clean PDF summaries.",
      prerequisites: "Admins can access all 7 report pages; Accountants can open Student Reports and Financial Reports.",
      actions: [
        {
          name: "Teacher Reports",
          desc: "Active/inactive faculty counts, assigned subjects/classes, and weekly timetable workload periods.",
        },
        {
          name: "Student & Class & Subject Reports",
          desc: "Gender/status demographics, class enrollment vs capacity, and assigned/unassigned curriculum coverage.",
        },
        {
          name: "Attendance Reports",
          desc: "Session rates (Excellent / Good / Fair / Needs Attention) with present/absent totals across filters.",
        },
        {
          name: "Financial Reports",
          desc: "Expected revenue, collected revenue, outstanding balances, and Paid/Partial/Unpaid counts grouped per currency (LD and USD kept separate).",
        },
        {
          name: "Library Reports",
          desc: "Total copies, borrowed, returned, overdue, and available stock per title.",
        },
        {
          name: "Print / PDF / Export Excel",
          desc: "Every report summary table includes Print, PDF print view, and UTF-8 Excel CSV download.",
        },
      ],
      rules: [
        "Financial Reports never combine LD and USD amounts into a single number; each currency renders its own summary row.",
      ],
    },
    {
      id: "school-information",
      category: "settings",
      title: "School Information",
      path: "Settings → School Information",
      href: "school-information.html",
      icon: "fa-school",
      roles: ["admin", "accountant", "teacher", "receptionist"],
      summary:
        "View school profile details (Admins can edit name, motto, code, address, city, country, contacts, principal info, and logo).",
      prerequisites: "Created during tenant provisioning.",
      actions: [
        {
          name: "Upload / Update School Logo (Admin)",
          desc: "Logo is compressed automatically and displayed in the sidebar header plus printable Fee Structures, Timetables, Fee Reminders, Receipts, and Report Cards.",
        },
        {
          name: "Save / Refresh",
          desc: "Admins can save updates; non-admin staff can view school contact details read-only.",
        },
      ],
      rules: [
        "Keep official school name and logo updated before sending Report Cards or printing receipts.",
      ],
    },
    {
      id: "calendar-curriculum",
      category: "settings",
      title: "Calendar & Curriculum Settings (Years, Semesters, Classes, Subjects, Periods, Assessments)",
      path: "Settings → Academic Year / Semesters / Departments / Classes / Subjects / Periods / Assessments",
      href: "settings.html",
      icon: "fa-sliders",
      roles: ["admin"],
      summary:
        "Core setup tables controlling school calendars, class lists, subject catalog, timetable time slots, and grading periods/categories.",
      prerequisites: "Admin role required.",
      actions: [
        {
          name: "Academic Years & Semesters",
          desc: "Year labels are unique per school and locked against renaming. Semesters require unique names per year, End Date > Start Date, 2nd Semester Start Date > 1st Semester End Date, and automatically allow only ONE Active Semester at a time.",
        },
        {
          name: "Departments & Classes",
          desc: "Approved Class names (ABC, K1/K2/Kindergarten, Grades 1–12 & 7A–12C) and school_level (nursery to senior_secondary) lock after creation; capacity (> 0) cannot be lowered below active student count.",
        },
        {
          name: "Subjects & Timetable Periods",
          desc: "Periods (Start Time < End Time, no overlapping times within a school_level) lock school_level immediately; once referenced in timetables, attendance, grades, or assignments, Subjects and Periods only permit Status (Active/Inactive) changes.",
        },
        {
          name: "Assessments (Periods & Categories)",
          desc: "Assessment Periods (1st–6th Period, Max Marks 1–100, only ONE Active per school) restrict live Grade & Attendance entry to dates inside Start Date–End Date; once used, only dates and status remain editable. Categories (Quiz, Classwork, Homework, Assignment, Test, Exam, Project, Participation; Marks 1–100) lock edits after first grade use.",
        },
      ],
      rules: [
        "Do not confuse Timetable Periods (Settings → Periods, e.g., 8:00–8:45 AM) with Assessment Periods (Settings → Assessments, e.g., 1st Period / 2nd Period grading cycles).",
      ],
    },
    {
      id: "system-users",
      category: "settings",
      title: "System Users (Accountant, Librarian & Receptionist)",
      path: "Settings → System Users",
      href: "system-users.html",
      icon: "fa-users",
      roles: ["admin"],
      summary:
        "Create and manage non-teaching staff accounts (Accountant, Librarian, Receptionist) and update their status, phone numbers, or photos.",
      prerequisites: "Admin role required.",
      actions: [
        {
          name: "Add User",
          desc: "Enter 2–4 word full name, @gmail.com email, 10-digit 077/088 phone number, role (librarian, receptionist, accountant), strong 12–20 character password, status, and optional photo.",
        },
        {
          name: "Edit User",
          desc: "Update name, phone number, role, status (Active/Inactive), or avatar preview.",
        },
      ],
      rules: [
        "Singleton active-role rule: Only ONE active Admin, Accountant, Librarian, or Receptionist can be active per school at a time. Deactivate the current holder before activating a replacement.",
        "System Users password rules: 12–20 chars, uppercase + lowercase + special char, no spaces; email must be globally unique @gmail.com; phone must be globally unique 077/088 10 digits.",
      ],
    },
    {
      id: "security-privacy",
      category: "settings",
      title: "Security Protections, Data Privacy & Pilot Terms",
      path: "Sign-In Footer · Settings → Pilot Terms & Privacy",
      href: "legal.html",
      icon: "fa-shield-halved",
      roles: ["admin", "accountant", "teacher", "receptionist"],
      summary:
        "Summary of the row-level security (RLS), input sanitization, draft privacy, and automated redaction safeguards protecting every school tenant.",
      prerequisites: "Applies automatically across every authenticated session on Staff, Student, Parent, and Library portals.",
      actions: [
        {
          name: "Tenant, Active User & Active School Guards",
          desc: "Every tenant table enforces active_user_guard and tenant_active_guard RLS policies so inactive staff or inactive schools cannot write, update, delete, or message across schools.",
        },
        {
          name: "Automatic PII Redaction in Audit Logs",
          desc: "audit_redact_json automatically strips passwords, tokens, secrets, email, phone numbers, home addresses, dates of birth, guardian fields, medical notes, and avatar URLs before storing change diffs in audit_logs.",
        },
        {
          name: "Draft Visibility & Notification Gates",
          desc: "Students and parents are blocked by restrictive RLS policies from seeing drafted attendance or drafted grades; database triggers prevent client code from forging academic, attendance, fee, parent-link, or report-card notifications directly.",
        },
        {
          name: "Private Storage & Content Security Policy (CSP)",
          desc: "Parent message attachments sit in a private 10 MB/file bucket accessible only to linked message participants; web pages enforce strict Content Security Policy with zero inline scripts.",
        },
      ],
      rules: [
        "Only super-admins or the school's own active Admin/Accountant transfer flow can ever move a student between schools; self-edits cannot alter profile role or school_id.",
        "Pilot schools can open or print the Pilot School Beta Agreement & Privacy Notice anytime from the sign-in screen, Settings, or Subscription & Plan.",
      ],
    },
    {
      id: "audit-logs",
      category: "settings",
      title: "Audit Logs",
      path: "Settings → Audit Logs",
      href: "audit-logs.html",
      icon: "fa-clipboard-list",
      roles: ["admin"],
      summary:
        "Read-only forensic log recording who created, updated, deleted, or published critical academic, enrollment, report-card, historical, and setting records.",
      prerequisites: "Admin role required.",
      actions: [
        {
          name: "Filters & Clear filters",
          desc: "Filter audit entries by action/table/actor/date and clear filters in one click.",
        },
        {
          name: "Previous / Next Pagination",
          desc: "Browse historical changes 25 records per page with resolved names and safe image previews.",
        },
      ],
      rules: [
        "Audit logs are append-only and cannot be edited or deleted by school staff.",
      ],
    },
    {
      id: "settings-hub",
      category: "settings",
      title: "Settings Hub, Push Notifications & Log Out",
      path: "Sidebar → Settings",
      href: "settings.html",
      icon: "fa-gear",
      roles: ["admin", "accountant", "teacher", "receptionist"],
      summary:
        "Central launcher for configuration screens, User Guide, device Push Notification registration, and clean device sign-out.",
      prerequisites: "Signed-in staff account.",
      actions: [
        {
          name: "Push Notifications → Enable / Disable on This Device",
          desc: "Registers your browser's Web Push subscription so you receive T-HUB alerts even when the tab is closed (requires HTTPS and browser notification permission). Recommended: disable notifications here before logging out of any shared device.",
        },
        {
          name: "Log Out",
          desc: "Opens confirmation dialog, turns off Web Push notifications on this device, signs out of Supabase Auth, and clears local site caches, storage, and service worker state on that device.",
        },
      ],
      rules: [
        "If the button says Blocked in Browser, click the site lock/info icon in your browser's address bar and set Notifications to Allow.",
        "Always turn off push notifications before logging out on a shared or borrowed device so alerts do not stay tied to that browser.",
      ],
    },
    {
      id: "feedback",
      category: "settings",
      title: "Platform Feedback & Support Inbox",
      path: "Settings → Platform Feedback",
      href: "feedback.html?from=guide",
      icon: "fa-comment-dots",
      roles: ["admin", "accountant", "teacher", "receptionist"],
      summary:
        "Always-open feedback composer allowing any signed-in staff user to send bug reports, feature requests, or workflow questions directly to the platform Super Admin team.",
      prerequisites: "Any signed-in account (stays accessible even if a school is inactive or its subscription/trial expired).",
      actions: [
        {
          name: "Category, Urgency & Rating",
          desc: "Tag submissions by topic (Bug Report, Feature Idea, Design & UX, Speed / Performance, Question, General), urgency, module, and optional 1–5 star rating.",
        },
        {
          name: "Attached School & Sender Context",
          desc: "Automatically attaches your name, email, role, and school snapshot so platform Super Admins can diagnose and follow up quickly.",
        },
      ],
      rules: [
        "Always open for submissions: Feedback inserts are never blocked by inactive school status or expired billing plans.",
        "Super Admin-only viewing: Database RLS strictly prevents staff, teachers, and school admins from viewing any submitted feedback rows—only verified Super Admins can read and triage the inbox.",
      ],
    },
    {
      id: "troubleshooting",
      category: "settings",
      title: "Common Messages & Troubleshooting Guide",
      path: "Reference Across All Pages",
      icon: "fa-circle-question",
      roles: ["admin", "accountant", "teacher", "receptionist"],
      summary:
        "Quick answers for common T-HUB validation messages and permission checks.",
      actions: [
        {
          name: "\"An active accountant/librarian/receptionist already exists\"",
          desc: "Go to Settings → System Users, edit the previous staff account and set its Status to Inactive before creating or activating the replacement.",
        },
        {
          name: "\"Submitted live T-HUB grades / attendance already exist\" or \"Historical record exists\"",
          desc: "Two-way overlap guard is active: past paper periods stay in Historical Records only, and live periods onward stay in Attendance/Grades only. Delete or use the right side so dates/periods don't overlap.",
        },
        {
          name: "\"No active students found\" when entering Grades/Attendance or Historical Records",
          desc: "Confirm students have an active enrollment in the Active Academic Year (and matching Class), and that teachers have an active Teacher Assignment for that class & subject.",
        },
        {
          name: "\"Fee structure does not match school, class, year, and term\"",
          desc: "Go to Settings → Fee Structures and create (or copy) an Active Fee Structure with LD or USD currency for that exact Class, Academic Year, and Target Semester before promoting/moving.",
        },
        {
          name: "\"Email / Phone / Student ID / Staff ID already exists\"",
          desc: "Search the relevant directory (Students, Teachers, System Users) for duplicates; emails and 077/088 phone numbers must be unique across user accounts.",
        },
        {
          name: "\"Assessment is not active for entry today\"",
          desc: "Go to Settings → Assessments, confirm ONE Assessment Period is Active AND that today's date (or selected attendance date) falls between its Start Date and End Date.",
        },
        {
          name: "\"WASSCE / WAEC can only be assigned to Grade 6, Grade 9, or Grade 12\"",
          desc: "Database trigger restricts WASSCE/WAEC fee items to Grade 6, Grade 9 (A/B/C), or Grade 12 (A/B/C). Use a general fee item name for other grades.",
        },
        {
          name: "\"This book is out of stock\" or \"single active borrow\"",
          desc: "Borrowers can hold at most 1 active checked-out book at a time per school, Due Date cannot be in the past, and available_copies must be > 0.",
        },
        {
          name: "\"Parent messages require a Standard or higher school plan\"",
          desc: "Parent Portal viewing, announcements, and Parent Messages require Standard or Premium tier (or active 30-day trial); Student and Library portals require Premium (or trial).",
        },
        {
          name: "\"This is the staff T-HUB app\"",
          desc: "Student, Parent, and Librarian accounts must sign in through their dedicated portals instead of the staff login page.",
        },
      ],
      tip: "Still stuck? Check Settings → Audit Logs (Admin) to see recent changes or verify Active Academic Year, Active Semester, Active Assessment dates, and Active School status first.",
    },
  ];

  const ADMIN_ONLY_PATHS = new Set([
    "school-onboarding-guide.html",
    "teachers.html",
    "teacher-assignment.html",
    "library.html",
    "student-report-cards.html",
    "reports.html",
    "school-information.html",
    "subscription.html",
    "academic-year.html",
    "semester.html",
    "system-users.html",
    "audit-logs.html",
  ]);
  const ADMIN_OR_ACCOUNTANT_PATHS = new Set([
    "students.html",
    "parent-invitations.html",
    "enrollment.html",
    "finance.html",
    "structures.html",
  ]);
  const ADMIN_OR_TEACHER_PATHS = new Set(["attendance.html", "grades.html"]);
  const TEACHER_ONLY_PATHS = new Set(["my-assignments.html", "my-timetable.html"]);
  const ADMIN_OR_RECEPTIONIST_PATHS = new Set(["front-desk.html", "timetable.html"]);

  function canAccessHref(href, role) {
    if (!href) return false;
    if (!role) return false;
    if (role === "admin") return !TEACHER_ONLY_PATHS.has(href);
    if (ADMIN_ONLY_PATHS.has(href)) return false;
    if (ADMIN_OR_ACCOUNTANT_PATHS.has(href)) return role === "accountant";
    if (ADMIN_OR_TEACHER_PATHS.has(href)) return role === "teacher";
    if (TEACHER_ONLY_PATHS.has(href)) return role === "teacher";
    if (ADMIN_OR_RECEPTIONIST_PATHS.has(href)) return role === "receptionist";
    if (href === "parent-messages.html") {
      return ["accountant", "teacher", "librarian"].includes(role);
    }
    return true;
  }

  function getGuideShortPlatformName() {
    return (
      (typeof window !== "undefined" &&
        typeof window.getPlatformBrandName === "function" &&
        window.getPlatformBrandName({ short: true })) ||
      "T-HUB"
    );
  }

  function formatGuideBrandText(value) {
    return String(value ?? "").replace(/\bT-HUB\b/g, getGuideShortPlatformName());
  }

  function escapeText(value) {
    const branded = formatGuideBrandText(value);
    if (typeof window.escapeHTML === "function") return window.escapeHTML(branded);
    return branded
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function formatRolePill(roleKey) {
    const label = ROLE_LABELS[roleKey] || roleKey;
    return `<span class="ug-role-pill ug-role-pill--${escapeText(roleKey)}">${escapeText(label)}</span>`;
  }

  function buildSearchHaystack(section) {
    const parts = [
      section.title,
      section.path,
      section.summary,
      section.prerequisites || "",
      section.tip || "",
      section.warn || "",
      ...(section.roles || []),
      ...(section.rules || []),
      ...(section.actions || []).flatMap((a) => [a.name, a.desc]),
    ];
    return formatGuideBrandText(parts.join(" ")).toLowerCase();
  }

  const state = {
    roleFilter: "all",
    categoryFilter: "all",
    query: "",
    currentUserRole: "",
    highlightedId: "",
    compactMode: false,
    expandedIds: new Set(),
  };

  function summarizeGuideLibrary(allSections = [], filteredSections = [], roleKey = "") {
    const all = Array.isArray(allSections) ? allSections : [];
    const filtered = Array.isArray(filteredSections) ? filteredSections : all;
    const normRole = String(roleKey || "").trim().toLowerCase();
    const categorySet = new Set();

    let actionCount = 0;
    let ruleCount = 0;
    filtered.forEach((sec) => {
      if (sec?.category) categorySet.add(sec.category);
      actionCount += Array.isArray(sec?.actions) ? sec.actions.length : 0;
      ruleCount += Array.isArray(sec?.rules) ? sec.rules.length : 0;
    });

    const roleCount = normRole
      ? all.filter((sec) => Array.isArray(sec?.roles) && sec.roles.includes(normRole)).length
      : all.length;

    return {
      total: all.length,
      matched: filtered.length,
      categoryCount: categorySet.size,
      roleCount,
      actionCount,
      ruleCount,
    };
  }

  function updateGuideDashboardStats(filtered) {
    const summary = summarizeGuideLibrary(
      GUIDE_SECTIONS,
      filtered,
      state.currentUserRole,
    );
    const hasFilter = Boolean(
      state.roleFilter !== "all" || state.categoryFilter !== "all" || state.query.trim(),
    );

    const kpiTotalEl = document.getElementById("ugKpiTotal");
    const kpiTotalSubEl = document.getElementById("ugKpiTotalSub");
    const kpiRoleCountEl = document.getElementById("ugKpiRoleCount");
    const kpiRoleSubEl = document.getElementById("ugKpiRoleSub");
    const kpiActionsEl = document.getElementById("ugKpiActions");
    const kpiActionsSubEl = document.getElementById("ugKpiActionsSub");
    const kpiMatchedEl = document.getElementById("ugKpiMatched");
    const kpiMatchedSubEl = document.getElementById("ugKpiMatchedSub");
    const resetFiltersBtn = document.getElementById("ugResetFiltersBtn");
    const clearSearchBtn = document.getElementById("guideClearSearchBtn");
    const kbdEl = document.querySelector(".ug-kbd");
    const myRoleBtn = document.getElementById("ugFilterMyRoleBtn");

    if (kpiTotalEl) kpiTotalEl.textContent = String(summary.total);
    if (kpiTotalSubEl) {
      kpiTotalSubEl.textContent = `${CATEGORIES.length} workflow categories`;
    }

    if (kpiRoleCountEl) kpiRoleCountEl.textContent = String(summary.roleCount);
    if (kpiRoleSubEl) {
      const roleLabel = ROLE_LABELS[state.currentUserRole];
      kpiRoleSubEl.textContent = roleLabel
        ? `Available to ${roleLabel}`
        : "Across all staff roles";
    }

    if (kpiActionsEl) kpiActionsEl.textContent = String(summary.actionCount);
    if (kpiActionsSubEl) {
      kpiActionsSubEl.textContent = `${summary.ruleCount} validation rules covered`;
    }

    if (kpiMatchedEl) kpiMatchedEl.textContent = String(summary.matched);
    if (kpiMatchedSubEl) {
      kpiMatchedSubEl.textContent = `Across ${summary.categoryCount} active categor${summary.categoryCount === 1 ? "y" : "ies"}`;
    }

    if (resetFiltersBtn) resetFiltersBtn.hidden = !hasFilter;
    if (clearSearchBtn) clearSearchBtn.hidden = !state.query.trim();
    if (kbdEl) kbdEl.hidden = Boolean(state.query.trim());

    if (myRoleBtn && state.currentUserRole) {
      const isFocused = state.roleFilter === state.currentUserRole;
      myRoleBtn.classList.toggle("is-active", isFocused);
    }
  }

  function getFilteredSections() {
    const q = state.query.trim().toLowerCase();
    return GUIDE_SECTIONS.filter((section) => {
      if (state.roleFilter !== "all" && !section.roles.includes(state.roleFilter)) {
        return false;
      }
      if (state.categoryFilter !== "all" && section.category !== state.categoryFilter) {
        return false;
      }
      if (q && !buildSearchHaystack(section).includes(q)) {
        return false;
      }
      return true;
    });
  }

  function renderToc(filtered) {
    const tocEl = document.getElementById("guideToc");
    if (!tocEl) return;

    if (!filtered.length) {
      tocEl.innerHTML = `<p class="ug-card-path">No matching topics.</p>`;
      return;
    }

    const html = [];
    for (const category of CATEGORIES) {
      const items = filtered.filter((item) => item.category === category.id);
      if (!items.length) continue;
      html.push(`<div class="ug-toc-group-title">${escapeText(category.label)}</div>`);
      for (const item of items) {
        const activeClass = state.highlightedId === item.id ? " is-active" : "";
        html.push(
          `<a class="ug-toc-link${activeClass}" href="#section-${escapeText(item.id)}" data-toc-id="${escapeText(item.id)}">${escapeText(item.title)}</a>`,
        );
      }
    }
    tocEl.innerHTML = html.join("");
  }

  function renderContent(filtered) {
    const contentEl = document.getElementById("guideContent");
    const countEl = document.getElementById("guideResultCount");
    updateGuideDashboardStats(filtered);
    if (!contentEl) return;

    contentEl.classList.toggle("is-compact", state.compactMode);

    if (countEl) {
      countEl.textContent = `${filtered.length} of ${GUIDE_SECTIONS.length} guide sections`;
    }

    if (!filtered.length) {
      contentEl.innerHTML = `
        <div class="ug-empty">
          <h3>No matching documentation found</h3>
          <p>Try clearing the role or module filters, or search another keyword like <strong>historical</strong>, <strong>CSV</strong>, <strong>receipt</strong>, or <strong>enrollment</strong>.</p>
          <button type="button" id="resetGuideFiltersBtn" class="ug-btn ug-btn--primary">Show All Documentation</button>
        </div>
      `;
      return;
    }

    const html = [];
    for (const category of CATEGORIES) {
      const items = filtered.filter((item) => item.category === category.id);
      if (!items.length) continue;
      html.push(`
        <div class="ug-category-header">
          <h2>${escapeText(category.label)}</h2>
          <span>${items.length} guide${items.length === 1 ? "" : "s"}</span>
        </div>
      `);

      for (const section of items) {
        const isHighlighted = state.highlightedId === section.id;
        const isExpanded =
          !state.compactMode || isHighlighted || state.expandedIds.has(section.id);
        const highlighted = isHighlighted ? " is-highlighted" : "";
        const expandedClass = isExpanded ? " is-expanded" : "";
        const roleBadges = section.roles.map(formatRolePill).join("");
        const openBtn =
          section.href && canAccessHref(section.href, state.currentUserRole)
            ? `<a class="ug-open-link" href="${escapeText(section.href)}">Open Page <i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i></a>`
            : "";

        const actionsHtml = (section.actions || [])
          .map(
            (action) => `
              <div class="ug-action-item">
                <span class="ug-action-name">${escapeText(action.name)}</span>
                <p class="ug-action-desc">${escapeText(action.desc)}</p>
              </div>
            `,
          )
          .join("");

        const rulesHtml = (section.rules || []).length
          ? `
            <div class="ug-section-label">Important Rules &amp; Behavior</div>
            <ul class="ug-rules-list">
              ${section.rules.map((rule) => `<li>${escapeText(rule)}</li>`).join("")}
            </ul>
          `
          : "";

        const prereqHtml = section.prerequisites
          ? `<div class="ug-prereq"><strong>Before you start:</strong> ${escapeText(section.prerequisites)}</div>`
          : "";

        const tipHtml = section.tip
          ? `<div class="ug-callout ug-callout--tip"><strong>Tip:</strong> ${escapeText(section.tip)}</div>`
          : "";

        const warnHtml = section.warn
          ? `<div class="ug-callout ug-callout--warn"><strong>Heads up:</strong> ${escapeText(section.warn)}</div>`
          : "";

        html.push(`
          <article id="section-${escapeText(section.id)}" class="ug-card${highlighted}${expandedClass}">
            <div class="ug-card-head">
              <div class="ug-card-title-wrap">
                <span class="ug-card-icon"><i class="fa-solid ${escapeText(section.icon)}" aria-hidden="true"></i></span>
                <div>
                  <h3>${escapeText(section.title)}</h3>
                  <p class="ug-card-path">${escapeText(section.path)}</p>
                </div>
              </div>
              <div class="ug-card-meta">
                ${roleBadges}
                ${openBtn}
                <button
                  type="button"
                  class="ug-copy-link"
                  data-copy-section="${escapeText(section.id)}"
                  title="Copy direct link to ${escapeText(section.title)}"
                  aria-label="Copy direct link to ${escapeText(section.title)}"
                >
                  <i class="fa-solid fa-link" aria-hidden="true"></i>
                </button>
                <button
                  type="button"
                  class="ug-card-expand-btn"
                  data-toggle-section="${escapeText(section.id)}"
                  aria-expanded="${isExpanded ? "true" : "false"}"
                >
                  Details <i class="fa-solid fa-chevron-down" aria-hidden="true"></i>
                </button>
              </div>
            </div>
            <p class="ug-summary">${escapeText(section.summary)}</p>
            <div class="ug-card-details">
              ${prereqHtml}
              <div class="ug-section-label">Buttons &amp; Actions</div>
              <div class="ug-actions-grid">${actionsHtml}</div>
              ${rulesHtml}
              ${tipHtml}
              ${warnHtml}
            </div>
          </article>
        `);
      }
    }

    contentEl.innerHTML = html.join("");
  }

  function renderAll() {
    const filtered = getFilteredSections();
    renderToc(filtered);
    renderContent(filtered);
  }

  function syncFilterChipState() {
    document.querySelectorAll("[data-role-filter]").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.roleFilter === state.roleFilter);
    });
    document.querySelectorAll("[data-cat-filter]").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.catFilter === state.categoryFilter);
    });
  }

  function resetAllGuideFilters() {
    const searchInput = document.getElementById("guideSearchInput");
    state.roleFilter = "all";
    state.categoryFilter = "all";
    state.query = "";
    if (searchInput) searchInput.value = "";
    syncFilterChipState();
    renderAll();
  }

  function resolveInitialSectionId() {
    const params = new URLSearchParams(window.location.search);
    const pageParam = (params.get("page") || params.get("topic") || "").trim().toLowerCase();
    const hash = window.location.hash.replace(/^#(?:section-)?/i, "").trim().toLowerCase();
    const candidate = pageParam || hash;
    if (!candidate) return "";

    const normalized = candidate.replace(/\.html$/i, "");
    const direct = GUIDE_SECTIONS.find((s) => s.id === normalized);
    if (direct) return direct.id;

    const aliasMap = {
      "academic-year": "calendar-curriculum",
      semester: "calendar-curriculum",
      department: "calendar-curriculum",
      classes: "calendar-curriculum",
      subjects: "calendar-curriculum",
      periods: "calendar-curriculum",
      assessments: "calendar-curriculum",
      "teacher-reports": "operational-reports",
      "student-reports": "operational-reports",
      "class-report": "operational-reports",
      "subject-report": "operational-reports",
      "attendance-report": "operational-reports",
      "financial-report": "operational-reports",
      "library-reports": "operational-reports",
      reports: "operational-reports",
      settings: "settings-hub",
      profile: "my-profile",
      plans: "subscription-plans",
      subscription: "subscription-plans",
      subscriptions: "subscription-plans",
      security: "security-privacy",
      legal: "security-privacy",
      privacy: "security-privacy",
      terms: "security-privacy",
      "school-onboarding-guide": "first-time-setup",
    };
    return aliasMap[normalized] || "";
  }

  async function initUserGuide() {
    const roleLabel = document.getElementById("guideCurrentRoleLabel");
    const schoolLabel = document.getElementById("guideSchoolLabel");
    const setupLink = document.getElementById("openSetupChecklistLink");
    const searchInput = document.getElementById("guideSearchInput");
    const compactBtn = document.getElementById("ugToggleCompactBtn");
    const clearSearchBtn = document.getElementById("guideClearSearchBtn");
    const resetFiltersBtn = document.getElementById("ugResetFiltersBtn");
    const myRoleBtn = document.getElementById("ugFilterMyRoleBtn");
    const tocTopBtn = document.getElementById("ugTocTopBtn");
    const backToTopBtn = document.getElementById("ugBackToTopBtn");

    state.highlightedId = resolveInitialSectionId();
    if (state.highlightedId) {
      state.expandedIds.add(state.highlightedId);
    }
    renderAll();

    document.querySelectorAll("[data-role-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.roleFilter = btn.dataset.roleFilter || "all";
        syncFilterChipState();
        renderAll();
      });
    });

    document.querySelectorAll("[data-cat-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.categoryFilter = btn.dataset.catFilter || "all";
        syncFilterChipState();
        renderAll();
      });
    });

    searchInput?.addEventListener("input", () => {
      state.query = searchInput.value || "";
      renderAll();
    });

    clearSearchBtn?.addEventListener("click", () => {
      state.query = "";
      if (searchInput) {
        searchInput.value = "";
        searchInput.focus();
      }
      renderAll();
    });

    resetFiltersBtn?.addEventListener("click", resetAllGuideFilters);

    compactBtn?.addEventListener("click", () => {
      state.compactMode = !state.compactMode;
      compactBtn.setAttribute("aria-pressed", state.compactMode ? "true" : "false");
      compactBtn.innerHTML = state.compactMode
        ? '<i class="fa-solid fa-expand" aria-hidden="true"></i> Full Details'
        : '<i class="fa-solid fa-compress" aria-hidden="true"></i> Compact View';
      renderAll();
    });

    myRoleBtn?.addEventListener("click", () => {
      if (!state.currentUserRole) return;
      state.roleFilter =
        state.roleFilter === state.currentUserRole ? "all" : state.currentUserRole;
      syncFilterChipState();
      renderAll();
    });

    document.getElementById("guideContent")?.addEventListener("click", async (event) => {
      if (event.target.closest("#resetGuideFiltersBtn")) {
        resetAllGuideFilters();
        return;
      }

      const toggleBtn = event.target.closest("[data-toggle-section]");
      if (toggleBtn) {
        const id = toggleBtn.dataset.toggleSection;
        const card = toggleBtn.closest(".ug-card");
        if (!id || !card) return;
        const nextExpanded = !card.classList.contains("is-expanded");
        if (nextExpanded) state.expandedIds.add(id);
        else state.expandedIds.delete(id);
        card.classList.toggle("is-expanded", nextExpanded);
        toggleBtn.setAttribute("aria-expanded", nextExpanded ? "true" : "false");
        return;
      }

      const copyBtn = event.target.closest("[data-copy-section]");
      if (copyBtn) {
        const id = copyBtn.dataset.copySection;
        if (!id) return;
        const url = `${window.location.origin}${window.location.pathname}#section-${id}`;
        try {
          if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
            await navigator.clipboard.writeText(url);
            window.showToast?.("Direct link copied to clipboard.", "success");
          } else {
            window.showToast?.(`Section anchor: #section-${id}`, "info");
          }
        } catch {
          window.showToast?.(`Section anchor: #section-${id}`, "info");
        }
      }
    });

    document.getElementById("guideToc")?.addEventListener("click", (event) => {
      const link = event.target.closest("[data-toc-id]");
      if (!link) return;
      state.highlightedId = link.dataset.tocId || "";
      if (state.highlightedId) {
        state.expandedIds.add(state.highlightedId);
      }
      renderAll();
      const targetEl = document.getElementById(`section-${state.highlightedId}`);
      targetEl?.scrollIntoView({ behavior: "smooth", block: "start" });
      event.preventDefault();
    });

    const scrollTop = () => window.scrollTo({ top: 0, behavior: "smooth" });
    tocTopBtn?.addEventListener("click", scrollTop);
    backToTopBtn?.addEventListener("click", scrollTop);

    window.addEventListener(
      "scroll",
      () => {
        if (backToTopBtn) {
          backToTopBtn.hidden = window.scrollY < 380;
        }
      },
      { passive: true },
    );

    document.addEventListener("keydown", (event) => {
      const activeTag = document.activeElement?.tagName || "";
      if (
        event.key === "/" &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !["INPUT", "TEXTAREA", "SELECT"].includes(activeTag)
      ) {
        event.preventDefault();
        searchInput?.focus();
        return;
      }

      if (event.key === "Escape" && document.activeElement === searchInput) {
        if (searchInput.value) {
          state.query = "";
          searchInput.value = "";
          renderAll();
        } else {
          searchInput.blur();
        }
      }
    });

    try {
      await window.getPlatformRuntimeConfig?.();
      window.applyPlatformBrandingToDocument?.();
      const authCtx = await window.getAuthContext?.();
      const role = String(authCtx?.profile?.role || "").trim().toLowerCase();
      state.currentUserRole = role;
      if (roleLabel) {
        roleLabel.textContent = ROLE_LABELS[role] || (role ? role : "Staff Member");
      }
      if (myRoleBtn && ROLE_LABELS[role]) {
        myRoleBtn.hidden = false;
        myRoleBtn.innerHTML = `<i class="fa-solid fa-filter" aria-hidden="true"></i> Focus on ${ROLE_LABELS[role]}`;
      }
      if (setupLink && role === "admin") {
        setupLink.hidden = false;
      }

      const schoolId = authCtx?.profile?.school_id;
      if (schoolId && window.supabaseClient && schoolLabel) {
        const { data: school } = await window.supabaseClient
          .from("schools")
          .select("school_name")
          .eq("id", schoolId)
          .maybeSingle();
        if (school?.school_name) {
          schoolLabel.textContent = school.school_name;
        }
      }
    } catch (error) {
      console.warn("Could not resolve signed-in guide context:", error);
      if (roleLabel) roleLabel.textContent = "Staff Reference";
    }

    renderAll();

    if (state.highlightedId) {
      const el = document.getElementById(`section-${state.highlightedId}`);
      el?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  if (typeof document !== "undefined") {
    document.addEventListener("DOMContentLoaded", initUserGuide);
  }
})();
