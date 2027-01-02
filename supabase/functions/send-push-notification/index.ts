import { createClient } from "jsr:@supabase/supabase-js@2";
import * as webpush from "jsr:@negrel/webpush@0.5.0";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const configuredSecretKeys = JSON.parse(
  Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}",
);
const serviceRoleKey =
  Deno.env.get("SERVICE_ROLE_KEY") ??
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ??
  configuredSecretKeys.default;
const webhookSecret = Deno.env.get("PUSH_WEBHOOK_SECRET")!;
const vapidPublicKey = Deno.env.get("VAPID_PUBLIC_KEY")!;
const vapidPrivateKey = Deno.env.get("VAPID_PRIVATE_KEY")!;
const vapidSubject = Deno.env.get("VAPID_SUBJECT")!;

const adminClient = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

type PushWebhook = {
  type?: string;
  table?: string;
  schema?: string;
  record?: {
    id?: string;
    user_id?: string;
    school_id?: string;
    title?: string;
    message?: string;
    type?: string;
    status?: string;
    target_audience?: string;
    target_parent_user_id?: string;
    target_student_id?: string;
    expiry_date?: string | null;
    created_by?: string;
  };
};

function json(body: unknown, status = 200) {
  return Response.json(body, { status });
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return json({ error: "POST required" }, 405);
  if (
    !webhookSecret ||
    request.headers.get("x-webhook-secret") !== webhookSecret
  ) {
    return json({ error: "Unauthorized" }, 401);
  }
  if (!vapidPublicKey || !vapidPrivateKey || !vapidSubject) {
    console.error("Push sender is missing VAPID configuration.");
    return json({ error: "Push sender is not configured" }, 500);
  }

  let event: PushWebhook;
  try {
    event = await request.json();
  } catch {
    return json({ error: "Invalid JSON payload" }, 400);
  }

  if (event.type !== "INSERT" || event.schema !== "public") {
    return json({ skipped: true });
  }
  if (event.table === "announcements") {
    return await sendAnnouncementPush(event.record);
  }
  if (event.table !== "notifications") return json({ skipped: true });
  const notification = event.record;
  if (!notification?.user_id || !notification.title) {
    return json({
      skipped: true,
      reason: "Notification has no recipient or title",
    });
  }

  const normalizedType = String(notification.type || "")
    .trim()
    .toLowerCase();
  const isBulkStudentSummary = [
    "attendance_bulk_student_summary",
    "academic_bulk_student_summary",
  ].includes(normalizedType);
  const STAFF_ONLY_NOTIFICATION_TYPES = new Set([
    "teacher_assignment",
    "timetable_update",
    "deadline_reminder",
    "class_roster",
    "parent_message",
    "parent_message_sla",
      "parent_message_overdue_admin",
    "front_desk_visitor",
    "admin_submission_digest",
    "subscription_expiry_warning",
    "transfer_action_alert",
    "term_readiness_reminder",
    "accountant_unpaid_bills_digest",
    "overdue_fees_digest",
    "missing_fee_structure",
    "payment_audit_alert",
    "receptionist_late_arrival",
    "front_desk_closing_reminder",
    "front_desk_student_onboarding",
    "library_daily_due_digest",
    "library_leaving_student_unreturned",
    "library_out_of_stock",
  ]);
  const DIRECT_PARENT_NO_FANOUT_TYPES = new Set([
    "attendance_absence_streak",
    "library_due_alert",
    "parent_fee_due_reminder",
    "parent_front_desk_pickup",
  ]);
  const STUDENT_ONLY_NO_FANOUT_TYPES = new Set([
    "student_library_due_alert",
    "student_timetable_update",
    "student_fee_due_reminder",
  ]);

  // Bulk submissions create their own one-per-parent summary notification.
  // Staff workflow types target individual staff profiles, direct parent urgency
  // types target parent accounts directly, and targeted student reminders avoid
  // duplicate generic parent fan-out (parents receive dedicated alerts directly).
  let parentLinks: { parent_user_id: string }[] = [];
  if (
    !isBulkStudentSummary &&
    !STAFF_ONLY_NOTIFICATION_TYPES.has(normalizedType) &&
    !DIRECT_PARENT_NO_FANOUT_TYPES.has(normalizedType) &&
    !STUDENT_ONLY_NO_FANOUT_TYPES.has(normalizedType)
  ) {
    const { data, error: parentLinksError } = await adminClient
      .from("parent_student_links")
      .select("parent_user_id")
      .eq("student_id", notification.user_id)
      .eq("status", "active");
    if (parentLinksError) {
      console.error("Could not load linked parents:", parentLinksError.message);
      return json({ error: "Could not load linked parents" }, 500);
    }
    parentLinks = data || [];
  }

  const parentUserIds = [
    ...new Set((parentLinks || []).map((link) => link.parent_user_id)),
  ];
  const parentUserIdSet = new Set(parentUserIds);
  const recipientIds = [...new Set([notification.user_id, ...parentUserIds])];

  let recipientRole = "";
  if (parentUserIds.length === 0) {
    const { data: recipientProfile } = await adminClient
      .from("profiles")
      .select("role")
      .eq("id", notification.user_id)
      .maybeSingle();
    recipientRole = String(recipientProfile?.role || "")
      .trim()
      .toLowerCase();
  }

  let studentName = "your student";
  if (parentUserIds.length) {
    const { data: student, error: studentError } = await adminClient
      .from("students")
      .select("profiles(full_name)")
      .eq("id", notification.user_id)
      .maybeSingle();
    if (studentError) {
      console.warn(
        "Could not load student name for parent push:",
        studentError.message,
      );
    } else {
      const profile = Array.isArray(student?.profiles)
        ? student.profiles[0]
        : student?.profiles;
      const fullName =
        typeof profile?.full_name === "string" ? profile.full_name.trim() : "";
      if (fullName) studentName = fullName;
    }
  }

  const { data: subscriptions, error } = await adminClient
    .from("push_subscriptions")
    .select("id, user_id, endpoint, p256dh, auth_key")
    .in("user_id", recipientIds);
  if (error) {
    console.error("Could not load push subscriptions:", error.message);
    return json({ error: "Could not load push subscriptions" }, 500);
  }
  if (!subscriptions?.length) return json({ sent: 0, expired: 0 });

  const NOTIFICATION_TYPE_METADATA: Record<
    string,
    { category: string; parentTitle: string }
  > = {
    academic: { category: "grade", parentTitle: "Grade Update" },
    academic_bulk_student_summary: {
      category: "grade",
      parentTitle: "Grade Update",
    },
    enrollment: { category: "enrollment", parentTitle: "Enrollment Update" },
    attendance: { category: "attendance", parentTitle: "Attendance Update" },
    attendance_absent: { category: "attendance", parentTitle: "Absence Alert" },
    attendance_present: {
      category: "attendance",
      parentTitle: "Attendance: Present",
    },
    attendance_absence_streak: {
      category: "attendance",
      parentTitle: "Urgent: 3+ Consecutive Absences",
    },
    attendance_bulk_student_summary: {
      category: "attendance",
      parentTitle: "Attendance Update",
    },
    fee: { category: "fees", parentTitle: "Fees Update" },
    fees: { category: "fees", parentTitle: "Fees Update" },
    finance: { category: "fees", parentTitle: "Fees Update" },
    financial: { category: "fees", parentTitle: "Fees Update" },
    parent_fee_due_reminder: {
      category: "fees",
      parentTitle: "Scheduled Fee Reminder",
    },
    student_fee_due_reminder: {
      category: "fees",
      parentTitle: "Fee Due Reminder",
    },
    library: { category: "library", parentTitle: "Library Update" },
    book: { category: "library", parentTitle: "Library Update" },
    books: { category: "library", parentTitle: "Library Update" },
    library_due_alert: {
      category: "library",
      parentTitle: "Library Due Alert",
    },
    library_daily_due_digest: {
      category: "library",
      parentTitle: "Daily Library Digest",
    },
    library_leaving_student_unreturned: {
      category: "library",
      parentTitle: "Unreturned Books Alert",
    },
    library_out_of_stock: {
      category: "library",
      parentTitle: "Book Out of Stock",
    },
    student_library_due_alert: {
      category: "library",
      parentTitle: "Library Due Alert",
    },
    student_timetable_update: {
      category: "academics",
      parentTitle: "Timetable Updated",
    },
    parent_front_desk_pickup: {
      category: "front_desk",
      parentTitle: "Front Desk Visitor Alert",
    },
    report_card: {
      category: "report_card",
      parentTitle: "Report Card Available",
    },
    grade_sheet: {
      category: "grade_sheet",
      parentTitle: "Grade Sheet Available",
    },
  };
  const { category: notificationCategory, parentTitle } =
    NOTIFICATION_TYPE_METADATA[normalizedType] ?? {
      category: "student",
      parentTitle: "Student Update",
    };
  const attendancePush =
    notificationCategory === "attendance"
      ? buildParentAttendancePayload(
          studentName,
          notification.title,
          notification.message,
          normalizedType,
        )
      : null;
  const parentPayload = {
    title: attendancePush?.title || parentTitle,
    body:
      notificationCategory === "attendance"
        ? attendancePush!.body
        : notificationCategory === "enrollment"
        ? notification.message ||
          `There is an enrollment update for ${studentName}.`
        : notificationCategory === "library"
          ? buildParentLibraryBody(studentName, notification.message)
          : notificationCategory === "report_card" ||
              notificationCategory === "grade_sheet"
            ? buildParentReportBody(
                studentName,
                notificationCategory,
                notification.message,
              )
            : notificationCategory === "student"
              ? `There is a new update for ${studentName}. Sign in to T-HUB to view it.`
              : `There is a new ${notificationCategory} update for ${studentName}. Sign in to T-HUB to view it.`,
    url: "/html/parent-dashboard.html",
  };
  const studentPayload = {
    title: notification.title,
    body: notification.message || "You have a new notification.",
    url: "/html/notifications.html",
  };

  const isDirectParentNotification =
    normalizedType === "parent_link" ||
    normalizedType === "parent_message_reply" ||
    recipientRole === "parent";

  const isStudentRecipient =
    parentUserIds.length > 0 ||
    recipientRole === "student" ||
    STUDENT_ONLY_NO_FANOUT_TYPES.has(normalizedType);

  const staffUrl = resolveStaffNotificationUrl(
    normalizedType,
    notification.message,
    notification.title,
  );
  const studentTargetUrl = resolveStudentNotificationUrl(normalizedType);
  const recipientPayload = isDirectParentNotification
    ? {
        ...studentPayload,
        url: "/html/parent-dashboard.html",
      }
    : isStudentRecipient
      ? {
          ...studentPayload,
          url: studentTargetUrl,
        }
      : {
          ...studentPayload,
          url: staffUrl,
        };

  return await deliverPushes(subscriptions || [], (subscription) =>
    parentUserIdSet.has(subscription.user_id)
      ? parentPayload
      : recipientPayload,
  );
});

async function sendAnnouncementPush(announcement: PushWebhook["record"]) {
  if (!announcement?.school_id || !announcement.title) {
    return json({
      skipped: true,
      reason: "Announcement has no school or title",
    });
  }
  if (
    announcement.expiry_date &&
    announcement.expiry_date < new Date().toISOString().slice(0, 10)
  ) {
    return json({ skipped: true, reason: "Announcement is already expired" });
  }

  if (announcement.target_parent_user_id) {
    return await sendPrivateFeeReminderPush(announcement);
  }

  const audiences = new Set(
    String(announcement.target_audience || "")
      .split(",")
      .map((audience) => audience.trim().toLowerCase().replace(/s$/, ""))
      .filter(Boolean),
  );
  const everyone = audiences.has("all") || audiences.has("everyone");
  const audienceRoles = new Set<string>();
  if (everyone) {
    [
      "admin",
      "teacher",
      "receptionist",
      "accountant",
      "librarian",
      "student",
    ].forEach((role) => audienceRoles.add(role));
  } else {
    ["teacher", "receptionist", "accountant", "librarian", "student"].forEach(
      (role) => {
        if (audiences.has(role)) audienceRoles.add(role);
      },
    );
  }

  // Parents can see announcements aimed at parents or students in the portal.
  const shouldNotifyParents =
    everyone || audiences.has("parent") || audiences.has("student");
  const recipientIds = new Set<string>();
  if (audienceRoles.size) {
    const { data: profiles, error } = await adminClient
      .from("profiles")
      .select("id")
      .eq("school_id", announcement.school_id)
      .eq("status", "active")
      .in("role", [...audienceRoles]);
    if (error) {
      console.error("Could not load announcement recipients:", error.message);
      return json({ error: "Could not load announcement recipients" }, 500);
    }
    (profiles || []).forEach((profile) => {
      if (profile.id && profile.id !== announcement.created_by) {
        recipientIds.add(profile.id);
      }
    });
  }

  const parentUserIds = new Set<string>();
  if (shouldNotifyParents) {
    const { data: links, error } = await adminClient
      .from("parent_student_links")
      .select("parent_user_id")
      .eq("school_id", announcement.school_id)
      .eq("status", "active");
    if (error) {
      console.error("Could not load announcement parent links:", error.message);
      return json({ error: "Could not load announcement parent links" }, 500);
    }
    const linkedParentIds = [
      ...new Set(
        (links || [])
          .map((link) => link.parent_user_id)
          .filter((id) => id && id !== announcement.created_by),
      ),
    ];
    if (linkedParentIds.length) {
      const { data: activeParents, error: parentsError } = await adminClient
        .from("profiles")
        .select("id")
        .in("id", linkedParentIds)
        .eq("role", "parent")
        .eq("status", "active");
      if (parentsError) {
        console.error(
          "Could not verify active announcement parents:",
          parentsError.message,
        );
        return json(
          { error: "Could not verify active announcement parents" },
          500,
        );
      }
      (activeParents || []).forEach((parent) => {
        parentUserIds.add(parent.id);
        recipientIds.add(parent.id);
      });
    }
  }

  if (!recipientIds.size) return json({ sent: 0, expired: 0, recipients: 0 });
  const { data: subscriptions, error } = await adminClient
    .from("push_subscriptions")
    .select("id, user_id, endpoint, p256dh, auth_key")
    .in("user_id", [...recipientIds]);
  if (error) {
    console.error(
      "Could not load announcement push subscriptions:",
      error.message,
    );
    return json(
      { error: "Could not load announcement push subscriptions" },
      500,
    );
  }

  let schoolName = "";
  if (subscriptions?.length) {
    const { data: school, error: schoolError } = await adminClient
      .from("schools")
      .select("school_name")
      .eq("id", announcement.school_id)
      .maybeSingle();
    if (schoolError) {
      console.warn(
        "Could not load school name for announcement push:",
        schoolError.message,
      );
    } else if (typeof school?.school_name === "string") {
      schoolName = school.school_name.trim();
    }
  }

  const urgency = String(announcement.status || "").toLowerCase();
  const baseTitle =
    urgency === "urgent"
      ? "Urgent Announcement"
      : urgency === "important"
        ? "Important Announcement"
        : "School Announcement";
  const title = schoolName ? `${schoolName} — ${baseTitle}` : baseTitle;
  const messagePreview = String(announcement.message || "")
    .trim()
    .replace(/\s+/g, " ");
  const rawBody = messagePreview
    ? `${announcement.title}: ${messagePreview}`
    : announcement.title;
  const body = (schoolName ? `${schoolName} • ${rawBody}` : rawBody).slice(
    0,
    180,
  );

  return await deliverPushes(subscriptions || [], (subscription) => {
    const isParent = parentUserIds.has(subscription.user_id);
    return {
      title,
      body,
      url: isParent ? "/html/parent-dashboard.html" : "/html/dashboard.html",
    };
  });
}

async function sendPrivateFeeReminderPush(
  announcement: NonNullable<PushWebhook["record"]>,
) {
  const parentUserId = announcement.target_parent_user_id;
  const studentId = announcement.target_student_id;
  if (!parentUserId || !studentId || !announcement.school_id) {
    return json({
      skipped: true,
      reason: "Private reminder target is incomplete",
    });
  }

  const [linkResult, parentResult, studentResult] = await Promise.all([
    adminClient
      .from("parent_student_links")
      .select("parent_user_id")
      .eq("parent_user_id", parentUserId)
      .eq("student_id", studentId)
      .eq("school_id", announcement.school_id)
      .eq("status", "active")
      .limit(1)
      .maybeSingle(),
    adminClient
      .from("profiles")
      .select("id")
      .eq("id", parentUserId)
      .ilike("role", "parent")
      .ilike("status", "active")
      .maybeSingle(),
    adminClient
      .from("students")
      .select("profiles(full_name)")
      .eq("id", studentId)
      .eq("school_id", announcement.school_id)
      .maybeSingle(),
  ]);
  if (linkResult.error || parentResult.error || studentResult.error) {
    console.error(
      "Could not verify private fee reminder recipient:",
      linkResult.error?.message ||
        parentResult.error?.message ||
        studentResult.error?.message,
    );
    return json({ error: "Could not verify private reminder recipient" }, 500);
  }
  if (!linkResult.data || !parentResult.data || !studentResult.data) {
    return json({
      skipped: true,
      reason: "Private reminder recipient is no longer eligible",
    });
  }

  const { data: subscriptions, error } = await adminClient
    .from("push_subscriptions")
    .select("id, user_id, endpoint, p256dh, auth_key")
    .eq("user_id", parentUserId);
  if (error) {
    console.error(
      "Could not load private reminder push subscription:",
      error.message,
    );
    return json(
      { error: "Could not load private reminder push subscription" },
      500,
    );
  }

  let schoolName = "";
  const { data: school, error: schoolError } = await adminClient
    .from("schools")
    .select("school_name")
    .eq("id", announcement.school_id)
    .maybeSingle();
  if (schoolError) {
    console.warn(
      "Could not load school name for private fee reminder:",
      schoolError.message,
    );
  } else if (typeof school?.school_name === "string") {
    schoolName = school.school_name.trim();
  }

  const profile = Array.isArray(studentResult.data.profiles)
    ? studentResult.data.profiles[0]
    : studentResult.data.profiles;
  const studentName =
    typeof profile?.full_name === "string" && profile.full_name.trim()
      ? profile.full_name.trim()
      : "your student";
  const title = schoolName ? `${schoolName} — Fee Reminder` : "Fee Reminder";
  return await deliverPushes(subscriptions || [], () => ({
    title,
    body: `A fee reminder for ${studentName} is available in your parent portal. Open T-HUB to review it.`,
    url: "/html/parent-dashboard.html",
  }));
}

async function deliverPushes(
  subscriptions: Array<{
    id: string;
    user_id: string;
    endpoint: string;
    p256dh: string;
    auth_key: string;
  }>,
  payloadFor: (subscription: { user_id: string }) => Record<string, string>,
) {
  if (!subscriptions.length) return json({ sent: 0, expired: 0 });

  const publicKeyBytes = base64UrlToBytes(vapidPublicKey);
  if (publicKeyBytes.length !== 65 || publicKeyBytes[0] !== 4) {
    return json({ error: "VAPID public key is invalid" }, 500);
  }
  const exportedKeys = {
    publicKey: {
      kty: "EC",
      crv: "P-256",
      x: bytesToBase64Url(publicKeyBytes.slice(1, 33)),
      y: bytesToBase64Url(publicKeyBytes.slice(33, 65)),
      ext: true,
    },
    privateKey: {
      kty: "EC",
      crv: "P-256",
      x: bytesToBase64Url(publicKeyBytes.slice(1, 33)),
      y: bytesToBase64Url(publicKeyBytes.slice(33, 65)),
      d: vapidPrivateKey,
      ext: true,
      key_ops: ["sign"],
    },
  };
  const vapidKeys = await webpush.importVapidKeys(exportedKeys);
  const applicationServer = await webpush.ApplicationServer.new({
    contactInformation: vapidSubject,
    vapidKeys,
  });

  const results = await Promise.all(
    subscriptions.map(async (subscription) => {
      try {
        const subscriber = applicationServer.subscribe({
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.p256dh, auth: subscription.auth_key },
        });
        await subscriber.pushTextMessage(
          JSON.stringify(payloadFor(subscription)),
          { ttl: 60 * 60 },
        );
        return { id: subscription.id, sent: true };
      } catch (pushError) {
        const expired =
          pushError instanceof webpush.PushMessageError && pushError.isGone();
        if (expired) {
          const { error } = await adminClient
            .from("push_subscriptions")
            .delete()
            .eq("id", subscription.id);
          if (error)
            console.error(
              "Could not remove expired push subscription:",
              error.message,
            );
          return { id: subscription.id, sent: false, expired: true };
        }
        console.error(
          "Push delivery failed:",
          pushError instanceof Error ? pushError.message : "unknown error",
        );
        return { id: subscription.id, sent: false, expired: false };
      }
    }),
  );

  return json({
    sent: results.filter((result) => result.sent).length,
    expired: results.filter((result) => result.expired).length,
  });
}

function buildParentLibraryBody(studentName: string, message?: string): string {
  const cleanMessage = String(message || "")
    .trim()
    .replace(/\s+/g, " ");
  if (!cleanMessage) {
    return `There is a new library update for ${studentName}.`;
  }

  const borrowMatch = cleanMessage.match(
    /^The book "(.+)" has been checked out to you(?:\.\s*Due date:\s*(.+?))?\.?$/i,
  );
  if (borrowMatch) {
    const bookTitle = borrowMatch[1].trim();
    const dueDate = borrowMatch[2]?.trim();
    return dueDate
      ? `The book "${bookTitle}" was checked out to ${studentName}. Due date: ${dueDate}.`
      : `The book "${bookTitle}" was checked out to ${studentName}.`;
  }

  const returnMatch = cleanMessage.match(
    /^The book "(.+)" has been marked as returned(?:\s+on\s+(.+?))?\.?$/i,
  );
  if (returnMatch) {
    const bookTitle = returnMatch[1].trim();
    const returnDate = returnMatch[2]?.trim();
    return returnDate
      ? `The book "${bookTitle}" borrowed by ${studentName} was marked as returned on ${returnDate}.`
      : `The book "${bookTitle}" borrowed by ${studentName} was marked as returned.`;
  }

  const withoutPrompt = cleanMessage
    .replace(/\s*Sign in to T-HUB to view it\.?/gi, "")
    .trim();
  if (!withoutPrompt) {
    return `There is a new library update for ${studentName}.`;
  }
  if (/\bto you\b/i.test(withoutPrompt)) {
    return withoutPrompt.replace(/\bto you\b/gi, `to ${studentName}`);
  }
  return `${studentName}: ${withoutPrompt}`;
}

function buildParentAttendancePayload(
  studentName: string,
  title?: string,
  message?: string,
  normalizedType?: string,
): { title: string; body: string } {
  const cleanTitle = String(title || "").trim();
  const cleanMessage = String(message || "")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/\s*Sign in to T-HUB to view it\.?/i, "")
    .trim();
  const combined = `${cleanTitle} ${cleanMessage}`.toLowerCase();
  const hasAbsent = /\babsent\b|\babsence\b/.test(combined);
  const hasPresent = /\bpresent\b/.test(combined);

  if (normalizedType === "attendance_absence_streak" || /\bconsecutive\b/.test(combined)) {
    return {
      title: cleanTitle || "Urgent: 3+ Consecutive Absences",
      body: cleanMessage
        ? cleanMessage.toLowerCase().startsWith(studentName.toLowerCase())
          ? cleanMessage
          : `${studentName}: ${cleanMessage}`
        : `${studentName} has 3+ consecutive absences recorded.`,
    };
  }

  if (normalizedType === "attendance_absent" || (hasAbsent && !hasPresent)) {
    let body = `${studentName} was marked Absent.`;
    if (/^Marked Absent/i.test(cleanMessage)) {
      body = `${studentName} was m${cleanMessage.slice(1)}`;
    } else if (cleanMessage) {
      body = cleanMessage.toLowerCase().startsWith(studentName.toLowerCase())
        ? cleanMessage
        : cleanMessage.toLowerCase().startsWith("your attendance")
          ? `${studentName}'s${cleanMessage.slice(4)}`
          : `${studentName}: ${cleanMessage}`;
    }
    return { title: "Absence Alert", body };
  }

  if (normalizedType === "attendance_present" || (hasPresent && !hasAbsent)) {
    let body = `${studentName} was marked Present.`;
    if (/^Marked Present/i.test(cleanMessage)) {
      body = `${studentName} was m${cleanMessage.slice(1)}`;
    } else if (cleanMessage) {
      body = cleanMessage.toLowerCase().startsWith(studentName.toLowerCase())
        ? cleanMessage
        : cleanMessage.toLowerCase().startsWith("your attendance")
          ? `${studentName}'s${cleanMessage.slice(4)}`
          : `${studentName}: ${cleanMessage}`;
    }
    return { title: "Attendance: Present", body };
  }

  if (cleanMessage && !/^Your attendance has been recorded\.?$/i.test(cleanMessage)) {
    const resolvedTitle = hasAbsent ? "Absence Alert" : "Attendance Update";
    const resolvedBody = cleanMessage.toLowerCase().startsWith(studentName.toLowerCase())
      ? cleanMessage
      : cleanMessage.toLowerCase().startsWith("your attendance")
        ? `${studentName}'s${cleanMessage.slice(4)}`
        : `${studentName}: ${cleanMessage}`;
    return { title: resolvedTitle, body: resolvedBody };
  }

  return {
    title: "Attendance Update",
    body: `There is a new attendance update for ${studentName}.`,
  };
}

function buildParentReportBody(
  studentName: string,
  category: string,
  message?: string,
): string {
  const reportLabel =
    category === "grade_sheet" ? "grade sheet" : "report card";
  const cleanMessage = String(message || "")
    .trim()
    .replace(/\s+/g, " ");
  const periodMatch = cleanMessage.match(
    /^Your (?:Report Card|Grade Sheet) for (.+?) is now available\.?$/i,
  );
  if (periodMatch?.[1]) {
    return `${studentName}'s ${reportLabel} for ${periodMatch[1].trim()} is available in T-HUB.`;
  }
  return `${studentName}'s new ${reportLabel} is available in T-HUB.`;
}

function base64UrlToBytes(value: string): Uint8Array {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const binary = atob((value + padding).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function resolveStaffNotificationUrl(
  normalizedType: string,
  message?: string,
  title?: string,
): string {
  switch (normalizedType) {
    case "teacher_assignment":
      return "/html/my-assignments.html";
    case "timetable_update":
      return "/html/my-timetable.html";
    case "class_roster":
      return "/html/my-assignments.html";
    case "deadline_reminder": {
      const text = `${title || ""} ${message || ""}`.toLowerCase();
      if (text.includes("grade")) return "/html/grades.html";
      if (text.includes("attendance")) return "/html/attendance.html";
      return "/html/academics.html";
    }
    case "parent_message":
    case "parent_message_sla":
    case "parent_message_overdue_admin":
      return "/html/parent-messages.html";
    case "front_desk_visitor":
      return "/html/front-desk.html";
    case "admin_submission_digest": {
      const text = `${title || ""} ${message || ""}`.toLowerCase();
      if (text.includes("attendance")) return "/html/attendance.html";
      return "/html/grades.html";
    }
    case "subscription_expiry_warning":
      return "/html/subscription.html";
    case "transfer_action_alert":
      return "/html/enrollment.html";
    case "term_readiness_reminder":
      return "/html/grades.html";
    case "accountant_unpaid_bills_digest":
    case "overdue_fees_digest":
    case "payment_audit_alert":
      return "/html/finance.html";
    case "missing_fee_structure":
      return "/html/structures.html";
    case "receptionist_late_arrival":
    case "front_desk_closing_reminder":
    case "front_desk_student_onboarding":
      return "/html/front-desk.html";
    case "library_daily_due_digest":
    case "library_leaving_student_unreturned":
    case "library_out_of_stock":
      return "/html/library.html";
    default:
      return "/html/notifications.html";
  }
}

function resolveStudentNotificationUrl(normalizedType: string): string {
  switch (normalizedType) {
    case "student_timetable_update":
      return "/html/my-timetable.html?refresh=1";
    case "student_library_due_alert":
    case "library":
    case "book":
    case "books":
      return "/html/books.html";
    case "student_fee_due_reminder":
    case "fee":
    case "fees":
    case "finance":
    case "financial":
      return "/html/my-fees.html";
    case "report_card":
    case "grade_sheet":
      return `/html/my-report-cards.html?type=${normalizedType}`;
    case "academic":
    case "academic_bulk_student_summary":
      return "/html/my-grades.html";
    case "attendance":
    case "attendance_absent":
    case "attendance_present":
    case "attendance_bulk_student_summary":
      return "/html/my-attendance.html";
    default:
      return "/html/notifications.html";
  }
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  bytes.forEach((byte) => (binary += String.fromCharCode(byte)));
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}
