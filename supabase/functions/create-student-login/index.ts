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

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;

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
  if (request.method !== "POST") {
    return respond({ success: false, message: "POST is required." }, 405);
  }

  const authorization = request.headers.get("Authorization");
  if (!authorization) {
    return respond({ success: false, message: "Missing authorization header." }, 401);
  }

  const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const adminClient = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: authData, error: authError } = await authClient.auth.getUser();
  if (authError || !authData.user) {
    return respond({ success: false, message: "Invalid session." }, 401);
  }

  const { data: adminProfile, error: adminProfileError } = await adminClient
    .from("profiles")
    .select("role, status, school_id")
    .eq("id", authData.user.id)
    .maybeSingle();

  if (
    adminProfileError ||
    !adminProfile ||
    !["admin", "accountant"].includes(String(adminProfile.role).toLowerCase()) ||
    String(adminProfile.status).toLowerCase() !== "active"
  ) {
    return respond({ success: false, message: "Permission denied." }, 403);
  }
  if (!adminProfile.school_id) {
    return respond({ success: false, message: "User is not associated with a school." }, 400);
  }

  const checkSchoolIsActive = async () => {
    const { data, error } = await authClient.rpc("is_school_active", {
      target_school_id: adminProfile.school_id,
    });
    if (error) throw new Error(`Could not verify the school's status: ${error.message}`);
    return data === true;
  };

  try {
    if (!(await checkSchoolIsActive())) {
      return respond({
        success: false,
        message: "This school is inactive. Student login creation is unavailable until it is reactivated.",
      }, 403);
    }
  } catch (error) {
    const message = error instanceof Error
      ? error.message
      : "Could not verify the school's status.";
    console.error("Student login school check failed:", message);
    return respond({ success: false, message }, 503);
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch (_error) {
    return respond({ success: false, message: "Invalid or empty JSON body." }, 400);
  }

  const studentRecordId = typeof body.student_record_id === "string"
    ? body.student_record_id.trim()
    : "";
  const action = body.action === "status" ? "status" : "create";
  const email = typeof body.email === "string"
    ? body.email.trim().toLowerCase()
    : "";
  const phoneNumber = typeof body.phone_number === "string"
    ? body.phone_number.trim()
    : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!studentRecordId) {
    return respond({ success: false, message: "Student record is required." }, 400);
  }
  const { data: student, error: studentError } = await adminClient
    .from("students")
    .select("id, school_id, class_id")
    .eq("id", studentRecordId)
    .eq("school_id", adminProfile.school_id)
    .maybeSingle();

  if (studentError) {
    console.error("Student login lookup failed:", studentError.message);
    return respond({ success: false, message: "Could not verify the student record." }, 500);
  }
  if (!student) {
    return respond({ success: false, message: "Student was not found in your school." }, 404);
  }

  const { data: targetClass, error: classError } = await adminClient
    .from("classes")
    .select("name, school_id")
    .eq("id", student.class_id)
    .maybeSingle();
  if (classError || !targetClass || targetClass.school_id !== adminProfile.school_id) {
    return respond({ success: false, message: "Could not verify the student's class." }, 400);
  }
  if (!/(?:^|\D)(?:10|11|12)(?:\D|$)/.test(targetClass.name || "")) {
    return respond({ success: false, message: "Student logins are only available for Grades 10–12." }, 400);
  }

  const { data: studentProfile, error: studentProfileError } = await adminClient
    .from("profiles")
    .select("id, school_id, role")
    .eq("id", student.id)
    .maybeSingle();
  if (
    studentProfileError ||
    !studentProfile ||
    studentProfile.school_id !== adminProfile.school_id ||
    String(studentProfile.role).toLowerCase() !== "student"
  ) {
    return respond({ success: false, message: "Could not verify the student's profile." }, 400);
  }

  const { data: existingAuth, error: authLookupError } =
    await adminClient.auth.admin.getUserById(student.id);
  if (
    authLookupError &&
    authLookupError.status !== 404 &&
    !/not found|user not found/i.test(authLookupError.message)
  ) {
    console.error("Student Auth lookup failed:", authLookupError.message);
    return respond({ success: false, message: "Could not check whether this student already has a login." }, 500);
  }
  if (action === "status") {
    return respond({ success: true, has_login: Boolean(existingAuth.user) });
  }
  if (existingAuth.user) {
    return respond({ success: false, message: "This student already has a login." }, 409);
  }

  if (!/^(077|088)\d{7}$/.test(phoneNumber)) {
    return respond({
      success: false,
      message: "Phone number must be exactly 10 digits and start with 077 or 088.",
    }, 400);
  }
  if (!/^[a-zA-Z0-9._-]+@gmail\.com$/i.test(email)) {
    return respond({ success: false, message: "Email must be a valid @gmail.com address." }, 400);
  }
  const passwordRegex =
    /^(?=.*[a-z])(?=.*[A-Z])(?=.*[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]).{12,20}$/;
  if (!password || /\s/.test(password) || !passwordRegex.test(password)) {
    return respond({
      success: false,
      message: "Password must be 12–20 characters and include uppercase, lowercase, and a special character, with no spaces.",
    }, 400);
  }

  const { data: existingEmail, error: emailLookupError } = await adminClient
    .from("profiles")
    .select("id")
    .eq("email", email)
    .neq("id", student.id)
    .limit(1)
    .maybeSingle();
  if (emailLookupError) {
    return respond({ success: false, message: "Could not check whether this email is already in use." }, 500);
  }
  if (existingEmail) {
    return respond({ success: false, message: "Email is already in use by another account." }, 409);
  }

  const { data: existingPhone, error: phoneLookupError } = await adminClient
    .from("profiles")
    .select("id")
    .eq("phone_number", phoneNumber)
    .neq("id", student.id)
    .limit(1)
    .maybeSingle();
  if (phoneLookupError) {
    return respond({ success: false, message: "Could not check whether this phone number is already in use." }, 500);
  }
  if (existingPhone) {
    return respond({ success: false, message: "Phone number is already in use by another account." }, 409);
  }

  const { data: createdAuth, error: createAuthError } =
    await adminClient.auth.admin.createUser({
      id: student.id,
      email,
      password,
      email_confirm: true,
      user_metadata: { school_id: adminProfile.school_id, role: "student" },
    });
  if (createAuthError || !createdAuth.user) {
    return respond({
      success: false,
      message: createAuthError?.message || "Student login could not be created.",
    }, 400);
  }

  try {
    if (!(await checkSchoolIsActive())) {
      await adminClient.auth.admin.deleteUser(student.id);
      return respond({
        success: false,
        message: "This school became inactive. Student login creation was cancelled.",
      }, 403);
    }
  } catch (error) {
    await adminClient.auth.admin.deleteUser(student.id);
    const message = error instanceof Error
      ? error.message
      : "Could not verify the school's status.";
    return respond({ success: false, message }, 503);
  }

  const { data: updatedProfile, error: profileUpdateError } = await adminClient
    .from("profiles")
    .update({ email, phone_number: phoneNumber })
    .eq("id", student.id)
    .eq("school_id", adminProfile.school_id)
    .select("id")
    .maybeSingle();

  if (profileUpdateError || !updatedProfile) {
    const { error: cleanupError } = await adminClient.auth.admin.deleteUser(student.id);
    if (cleanupError) {
      console.error("Student login rollback failed:", cleanupError.message);
    }
    return respond({
      success: false,
      message: profileUpdateError?.message || "Student profile could not be updated for login.",
    }, 500);
  }

  return respond({
    success: true,
    message: "Student login created successfully.",
    user_id: student.id,
  });
});
