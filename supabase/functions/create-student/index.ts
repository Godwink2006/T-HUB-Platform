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
const SCHOOL_DOMAIN = "gmail.com";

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

  try {
    const authorization = request.headers.get("Authorization");

    if (!authorization) {
      return Response.json(
        { success: false, message: "Missing authorization header." },
        { status: 401, headers: corsHeaders }
      );
    }

    const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authorization } },
    });

    const adminClient = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // 1. Verify Requesting User's Admin Privileges
    const {
      data: { user },
      error: authError,
    } = await authClient.auth.getUser();

    if (authError || !user) {
      return Response.json(
        { success: false, message: "Invalid session." },
        { status: 401, headers: corsHeaders }
      );
    }

 const { data: adminProfile, error: adminError } = await adminClient
      .from("profiles")
      .select("role, status, school_id")
      .eq("id", user.id)
      .single();

    const allowedRoles = ["admin", "accountant"];

    if (
      adminError ||
      !adminProfile ||
      !allowedRoles.includes(adminProfile.role) ||
      adminProfile.status !== "active"
    ) {
      return Response.json(
        { success: false, message: "Permission denied." },
        { status: 403, headers: corsHeaders }
      );
    }

    if (!adminProfile.school_id) {
      return Response.json(
        { success: false, message: "User is not associated with a school." },
        { status: 400, headers: corsHeaders }
      );
    }

    const { data: schoolIsActive, error: schoolStatusError } =
  await authClient.rpc("is_school_active", {
    target_school_id: adminProfile.school_id,
  });

if (schoolStatusError) {
  console.error("Could not verify school status:", schoolStatusError.message);
  return Response.json(
    { success: false, message: "Could not verify the school's status. Try again." },
    { status: 503, headers: corsHeaders }
  );
}

if (schoolIsActive !== true) {
  return Response.json(
    { success: false, message: "This school is inactive. Student creation is unavailable until it is reactivated." },
    { status: 403, headers: corsHeaders }
  );
}

    let body;
    try {
      body = await request.json();
    } catch (_err) {
      return Response.json(
        { success: false, message: "Invalid or empty JSON body." },
        { status: 400, headers: corsHeaders }
      );
    }

    const {
      student_id,
      email,
      phone_number,
      first_name,
      last_name,
      full_name,
      gender,
      date_of_birth,
      class_id,
      academic_year_id,
      admission_date,
      status,
      address,
      medical_notes,
      photo,
      password,
      create_portal_account,
    } = body;

    const firstName = (first_name ?? "").trim();
    const lastName = (last_name ?? "").trim();
    const fullName = (full_name ?? `${firstName} ${lastName}`).trim();
    const emailAddress = (email ?? "").trim().toLowerCase();
    const studentCustomId = (student_id ?? "").trim();
    const phoneNumber = (phone_number ?? "").trim();

    // 2. Base Validations
    if (!fullName || !studentCustomId || !class_id || !academic_year_id) {
      return Response.json(
        { success: false, message: "Missing required student details." },
        { status: 400, headers: corsHeaders }
      );
    }

// Edge Function Validation Step
    const { data: targetClass, error: classError } = await adminClient
      .from("classes")
      .select("id, name, school_id")
      .eq("id", class_id)
      .maybeSingle();

    if (classError) {
      console.error("Class lookup query error:", classError);
      return Response.json(
        { success: false, message: `Database error looking up class: ${classError.message}` },
        { status: 500, headers: corsHeaders }
      );
    }

    if (!targetClass) {
      return Response.json(
        { success: false, message: `Class ID (${class_id}) not found in classes table.` },
        { status: 400, headers: corsHeaders }
      );
    }

    if (targetClass.school_id !== adminProfile.school_id) {
      console.error(
        `School ID mismatch! Admin School: ${adminProfile.school_id} | Class School: ${targetClass.school_id}`
      );
      return Response.json(
        {
          success: false,
          message: `Class belong to school (${targetClass.school_id}), but admin belongs to (${adminProfile.school_id}).`,
        },
        { status: 400, headers: corsHeaders }
      );
    }
    const className = targetClass.name || "";
    const isPortalEligible = /(?:10|11|12|Grade\s*(?:10|11|12))/i.test(className);
    // Keep existing callers (including batch imports) on the current account
    // path unless they explicitly request a student record without a login.
    const createPortalAccount =
      isPortalEligible && create_portal_account !== false;

    // Email is the supported Auth login method. A portal account also requires
    // the student's phone number as contact information.
    if (createPortalAccount) {
      const phoneRegex = /^(077|088)\d{7}$/;
      if (!phoneNumber || !phoneRegex.test(phoneNumber)) {
        return Response.json(
          {
            success: false,
            message: "Phone number must be exactly 10 digits and start with 077 or 088.",
          },
          { status: 400, headers: corsHeaders }
        );
      }
      
      if (!emailAddress) {
        return Response.json(
          { success: false, message: "Email is required for Grades 10, 11, and 12." },
          { status: 400, headers: corsHeaders }
        );
      }

      const emailRegex = new RegExp(
        `^[a-zA-Z0-9._-]+@${SCHOOL_DOMAIN.replace(".", "\\.")}$`
      );
      if (!emailRegex.test(emailAddress)) {
        return Response.json(
          { success: false, message: `Email must end with @${SCHOOL_DOMAIN}.` },
          { status: 400, headers: corsHeaders }
        );
      }

      const passwordRegex =
        /^(?=.*[a-z])(?=.*[A-Z])(?=.*[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]).{12,20}$/;
      if (!password || /\s/.test(password) || !passwordRegex.test(password)) {
        return Response.json(
          {
            success: false,
            message:
              "Password must be 12-20 characters long and include at least one uppercase letter, one lowercase letter, and one special character with no spaces.",
          },
          { status: 400, headers: corsHeaders }
        );
      }
    }

    // Date of Birth Validation
    if (!date_of_birth || typeof date_of_birth !== "string") {
      return Response.json(
        { success: false, message: "Date of birth is required." },
        { status: 400, headers: corsHeaders }
      );
    }

    const parsedDob = new Date(date_of_birth);
    if (isNaN(parsedDob.getTime()) || parsedDob > new Date()) {
      return Response.json(
        { success: false, message: "Invalid date of birth." },
        { status: 400, headers: corsHeaders }
      );
    }

    // Duplicate Check: Student ID in school
    const { data: existingStudent } = await adminClient
      .from("students")
      .select("student_id")
      .eq("school_id", adminProfile.school_id)
      .eq("student_id", studentCustomId)
      .maybeSingle();

    if (existingStudent) {
      return Response.json(
        { success: false, message: "Student ID already exists." },
        { status: 409, headers: corsHeaders }
      );
    }

    // Duplicate Check: Email in Profiles (if provided)
    if (emailAddress) {
      const { data: existingEmail } = await adminClient
        .from("profiles")
        .select("email")
        .eq("email", emailAddress)
        .maybeSingle();

      if (existingEmail) {
        return Response.json(
          { success: false, message: "Email already exists." },
          { status: 409, headers: corsHeaders }
        );
      }
    }

    // Duplicate Check: Phone in Profiles
    if (phoneNumber) {
      const { data: existingPhone } = await adminClient
        .from("profiles")
        .select("phone_number")
        .eq("phone_number", phoneNumber)
        .maybeSingle();

      if (existingPhone) {
        return Response.json(
          { success: false, message: "Phone number already exists." },
          { status: 409, headers: corsHeaders }
        );
      }
    }

if (schoolStatusError) {
  console.error("Could not verify school status:", schoolStatusError.message);
  return Response.json(
    { success: false, message: "Could not verify the school's status. Try again." },
    { status: 503, headers: corsHeaders }
  );
}

if (schoolIsActive !== true) {
  return Response.json(
    { success: false, message: "This school is inactive. Student creation is unavailable until it is reactivated." },
    { status: 403, headers: corsHeaders }
  );
}

    // 3. Conditional Auth Account Creation
    let userId: string;

    if (createPortalAccount) {
      const { data: authData, error: createAuthError } =
        await adminClient.auth.admin.createUser({
          email: emailAddress,
          password: password!,
          email_confirm: true,
          user_metadata: { school_id: adminProfile.school_id, role: "student" },
        });

      if (createAuthError || !authData.user) {
        return Response.json(
          { success: false, message: createAuthError?.message ?? "Auth account creation failed." },
          { status: 400, headers: corsHeaders }
        );
      }
      userId = authData.user.id;
    } else {
      userId = crypto.randomUUID();
    }

    // 4. Handle Base64 Avatar Upload
    let photoUrl: string | null = null;
    if (photo && typeof photo === "string" && photo.startsWith("data:image")) {
      try {
        const base64Data = photo.split(",")[1];
        const mimeType = photo.split(";")[0].split(":")[1];
        const fileExt = mimeType.split("/")[1] || "jpeg";
        const fileName = `student-${userId}-${Date.now()}.${fileExt}`;
        const binaryData = Uint8Array.from(atob(base64Data), (c) => c.charCodeAt(0));

        const { error: uploadError } = await adminClient.storage
          .from("avatars")
          .upload(fileName, binaryData, { contentType: mimeType, upsert: true });

        if (!uploadError) {
          photoUrl = adminClient.storage.from("avatars").getPublicUrl(fileName).data.publicUrl;
        }
      } catch (err) {
        console.error("Photo upload failed:", err);
      }
    }

    const cleanupStorage = async () => {
      if (photoUrl) {
        const fileName = photoUrl.split("/").pop()?.split("?")[0];
        if (fileName) {
          await adminClient.storage.from("avatars").remove([fileName]);
        }
      }
    };

    // 5. Step A: Insert into `profiles` table
    const { error: profileInsertError } = await adminClient
      .from("profiles")
      .insert({
        id: userId,
        school_id: adminProfile.school_id,
        full_name: fullName,
        email: emailAddress || null,
        role: "student",
        status: (status ?? "active").toLowerCase(),
        photo_url: photoUrl || null,
        phone_number: phoneNumber || null,
      });

    if (profileInsertError) {
      await cleanupStorage();
      if (createPortalAccount) await adminClient.auth.admin.deleteUser(userId);
      return Response.json(
        { success: false, message: `Profile insert error: ${profileInsertError.message}` },
        { status: 500, headers: corsHeaders }
      );
    }

    // 6. Step B: Insert into `students` table
    const { error: studentInsertError } = await adminClient
      .from("students")
      .insert({
        id: userId,
        student_id: studentCustomId,
        school_id: adminProfile.school_id,
        gender: gender || null,
        date_of_birth: date_of_birth,
        class_id: class_id,
        academic_year_id: academic_year_id,
        admission_date: admission_date || null,
        address: address || null,
        medical_notes: medical_notes || null,
      });

    if (studentInsertError) {
      await cleanupStorage();
      await adminClient.from("profiles").delete().eq("id", userId);
      if (createPortalAccount) await adminClient.auth.admin.deleteUser(userId);

      return Response.json(
        { success: false, message: `Student record insert error: ${studentInsertError.message}` },
        { status: 500, headers: corsHeaders }
      );
    }

    return Response.json(
      { success: true, message: "Student created successfully.", user_id: userId },
      { status: 201, headers: corsHeaders }
    );
  } catch (error) {
    return Response.json(
      { success: false, message: error instanceof Error ? error.message : "Internal server error." },
      { status: 500, headers: corsHeaders }
    );
  }
});
