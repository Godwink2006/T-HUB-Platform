import { createClient } from "jsr:@supabase/supabase-js@2";

function getCorsHeaders(request: Request): Record<string, string> | null {
  const allowlist = new Set<string>();
  for (const part of (Deno.env.get("ALLOWED_ORIGINS") ?? "").split(",")) {
    const raw = part.trim();
    if (!raw || raw === "*") continue;
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        allowlist.add(parsed.origin.toLowerCase());
      }
    } catch {
      // Ignore malformed origin entries.
    }
  }
  const base = {
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
  if (allowlist.size === 0) {
    return { ...base, "Access-Control-Allow-Origin": "*" };
  }
  const requestOrigin = request.headers.get("Origin");
  if (!requestOrigin) return { Vary: "Origin" };
  try {
    const parsed = new URL(requestOrigin);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    const normalized = parsed.origin.toLowerCase();
    return allowlist.has(normalized)
      ? { ...base, "Access-Control-Allow-Origin": normalized, Vary: "Origin" }
      : null;
  } catch {
    return null;
  }
}

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const serviceRoleKey = Deno.env.get("SERVICE_ROLE_KEY")!;
const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
const adminClient = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

type ParentProfileRow = {
  id: string;
  full_name: string | null;
};

type ParentStudentLinkRow = {
  parent_user_id: string;
  parent_email: string;
  relationship: string | null;
};

type ReminderParent = {
  id: string;
  full_name: string;
  email: string;
  relationship: string;
};

function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function relationOne<T>(relation: T | T[] | null | undefined): T | null {
  return Array.isArray(relation) ? relation[0] ?? null : relation ?? null;
}

function feeReminderFailureMessage(error: unknown) {
  const databaseError = error as { code?: string; message?: string } | null;
  const code = String(databaseError?.code || "");
  const message = String(databaseError?.message || "");
  if (
    ["42703", "PGRST204"].includes(code) &&
    /target_parent_user_id|target_student_id/i.test(message)
  ) {
    return "The fee reminder database update is missing. Apply 20261215133000_private_parent_fee_reminders.sql, then try again.";
  }
  if (code === "42501") {
    return "The database is missing permission for fee reminders. Apply 20261215140000_fee_reminder_insert_privilege.sql, then try again.";
  }
  return "Could not send the fee reminder. Try again or contact the school administrator.";
}

Deno.serve(async (request) => {
  const corsHeaders = getCorsHeaders(request);
  if (!corsHeaders) {
    return request.method === "OPTIONS"
      ? new Response(null, { status: 403, headers: { Vary: "Origin" } })
      : Response.json(
          { success: false, message: "Origin not allowed." },
          { status: 403, headers: { Vary: "Origin" } },
        );
  }
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  const respond = (body: unknown, status = 200) =>
    Response.json(body, { status, headers: corsHeaders });
  if (request.method !== "POST") return respond({ success: false, message: "POST is required." }, 405);

  const authorization = request.headers.get("Authorization");
  if (!authorization) return respond({ success: false, message: "Sign in to send a fee reminder." }, 401);

  const authClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await authClient.auth.getUser();
  if (authError || !authData.user) {
    return respond({ success: false, message: "Your session is invalid or expired." }, 401);
  }

  const { data: staff, error: staffError } = await adminClient
    .from("profiles")
    .select("role, status, school_id")
    .eq("id", authData.user.id)
    .single();
  if (
    staffError || !staff || !["admin", "accountant"].includes(staff.role) ||
    String(staff.status).toLowerCase() !== "active"
  ) {
    return respond({ success: false, message: "Only active administrators and accountants can send fee reminders." }, 403);
  }
  if (!staff.school_id) {
    return respond({ success: false, message: "Your account is not linked to a school." }, 400);
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return respond({ success: false, message: "The request body is invalid." }, 400);
  }

  const { data: schoolIsActive, error: schoolStatusError } = await authClient.rpc(
    "is_school_active",
    { target_school_id: staff.school_id },
  );
  if (schoolStatusError) {
    console.error("Could not verify school status before fee reminder:", schoolStatusError.message);
    return respond({ success: false, message: "The school's status could not be verified. Try again or contact the system administrator." }, 503);
  }
  if (schoolIsActive !== true) {
    return respond({ success: false, message: "This school is inactive. Fee reminders cannot be sent right now." }, 403);
  }

  try {
    if (body.action === "list_recipients") {
      if (!isUuid(body.student_id)) {
        return respond({ success: false, message: "Choose a valid student." }, 400);
      }
      const { data: student, error: studentError } = await adminClient
        .from("students")
        .select("id, school_id")
        .eq("id", body.student_id)
        .eq("school_id", staff.school_id)
        .maybeSingle();
      if (studentError) throw studentError;
      if (!student) return respond({ success: false, message: "That student is not in your school." }, 404);

      const { data: links, error: linksError } = await adminClient
        .from("parent_student_links")
        .select("parent_user_id, parent_email, relationship")
        .eq("student_id", student.id)
        .eq("school_id", staff.school_id)
        .eq("status", "active");
      if (linksError) throw linksError;

      const { data: offlineParents, error: offlineParentsError } = await adminClient
        .from("parent_contacts")
        .select("id, full_name, phone, relationship")
        .eq("student_id", student.id)
        .eq("school_id", staff.school_id)
        .order("full_name", { ascending: true });
      if (offlineParentsError) throw offlineParentsError;

      const parentIds = [...new Set((links || []).map((link) => link.parent_user_id))];
      if (!parentIds.length) {
        return respond({ success: true, parents: [], offline_parents: offlineParents || [] });
      }

      const { data: profiles, error: profilesError } = await adminClient
        .from("profiles")
        .select("id, full_name, role, status")
        .in("id", parentIds)
        .ilike("role", "parent")
        .ilike("status", "active");
      if (profilesError) throw profilesError;

      const profileRows = (profiles || []) as ParentProfileRow[];
      const linkRows = (links || []) as ParentStudentLinkRow[];
      const profileById = new Map<string, ParentProfileRow>(
        profileRows.map((profile) => [profile.id, profile] as const),
      );
      const parentsById = new Map<string, ReminderParent>();
      linkRows.forEach((link) => {
        const profile = profileById.get(link.parent_user_id);
        if (profile && !parentsById.has(profile.id)) {
          parentsById.set(profile.id, {
            id: profile.id,
            full_name: profile.full_name || "Parent",
            email: link.parent_email,
            relationship: link.relationship || "Parent",
          });
        }
      });
      return respond({
        success: true,
        parents: [...parentsById.values()],
        offline_parents: offlineParents || [],
      });
    }

    if (body.action !== "send") {
      return respond({ success: false, message: "Choose a valid action." }, 400);
    }
    if (!isUuid(body.fee_id) || !isUuid(body.parent_user_id)) {
      return respond({ success: false, message: "Choose a valid fee record and parent." }, 400);
    }

    const { data: fee, error: feeError } = await adminClient
      .from("student_fees")
      .select("id, school_id, student_id, balance, currency_code")
      .eq("id", body.fee_id)
      .eq("school_id", staff.school_id)
      .maybeSingle();
    if (feeError) throw feeError;
    if (!fee) return respond({ success: false, message: "That fee record is not in your school." }, 404);
    const balance = Number(fee.balance);
    if (!Number.isFinite(balance) || balance <= 0) {
      return respond({ success: false, message: "This fee record has no outstanding balance." }, 409);
    }

    const { data: student, error: studentError } = await adminClient
      .from("students")
      .select("id, student_id, school_id, profiles(full_name)")
      .eq("id", fee.student_id)
      .eq("school_id", staff.school_id)
      .maybeSingle();
    if (studentError) throw studentError;
    if (!student) return respond({ success: false, message: "The student for this fee could not be found." }, 404);

    const { data: link, error: linkError } = await adminClient
      .from("parent_student_links")
      .select("parent_user_id")
      .eq("parent_user_id", body.parent_user_id)
      .eq("student_id", student.id)
      .eq("school_id", staff.school_id)
      .eq("status", "active")
      .limit(1)
      .maybeSingle();
    if (linkError) throw linkError;
    if (!link) return respond({ success: false, message: "That parent is no longer actively linked to this student." }, 409);

    const { data: parent, error: parentError } = await adminClient
      .from("profiles")
      .select("id, role, status")
      .eq("id", link.parent_user_id)
      .ilike("role", "parent")
      .ilike("status", "active")
      .maybeSingle();
    if (parentError) throw parentError;
    if (!parent) return respond({ success: false, message: "That parent account is not active." }, 409);

    const profile = relationOne(student.profiles as Record<string, unknown> | Record<string, unknown>[] | null);
    const studentName = String(profile?.full_name || "the student").trim();
    const currencyCode = String(fee.currency_code || "RWF").trim().toUpperCase();
    let formattedBalance = `${balance.toLocaleString("en")} ${currencyCode}`;
    try {
      formattedBalance = new Intl.NumberFormat("en", {
        style: "currency",
        currency: currencyCode,
      }).format(balance);
    } catch {
      // Keep the numeric value and stored currency code if Intl lacks this currency.
    }

    const { data: announcement, error: insertError } = await adminClient
      .from("announcements")
      .insert({
        school_id: staff.school_id,
        title: `Fee reminder for ${studentName}`.slice(0, 160),
        message: `Our records show an outstanding balance of ${formattedBalance} for ${studentName}. You can review the fee details here in the parent portal. If you have already paid, contact the school finance office.`,
        status: "Important",
        target_audience: "Parents",
        target_parent_user_id: parent.id,
        target_student_id: student.id,
        expiry_date: null,
        created_by: authData.user.id,
      })
      .select("id")
      .single();
    if (insertError) throw insertError;

    return respond({ success: true, announcement_id: announcement.id });
  } catch (error) {
    console.error("Fee reminder request failed:", error);
    return respond({ success: false, message: feeReminderFailureMessage(error) }, 500);
  }
});
