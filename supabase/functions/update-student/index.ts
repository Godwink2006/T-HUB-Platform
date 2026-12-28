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

    // 1. Verify User Session and Privileges (Admin or Accountant)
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

    const { data: userProfile, error: profileFetchError } = await adminClient
      .from("profiles")
      .select("role, status, school_id")
      .eq("id", user.id)
      .single();

    const allowedRoles = ["admin", "accountant"];

    if (
      profileFetchError ||
      !userProfile ||
      !allowedRoles.includes(userProfile.role) ||
      userProfile.status !== "active"
    ) {
      return Response.json(
        { success: false, message: "Permission denied." },
        { status: 403, headers: corsHeaders }
      );
    }

    if (!userProfile.school_id) {
      return Response.json(
        { success: false, message: "User is not associated with a school." },
        { status: 400, headers: corsHeaders }
      );
    }

    const { data: schoolIsActive, error: schoolStatusError } =
  await authClient.rpc("is_school_active", {
    target_school_id: userProfile.school_id,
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
    { success: false, message: "This school is inactive. Student updates are unavailable until it is reactivated." },
    { status: 403, headers: corsHeaders }
  );
}

    let body;
    try {
      body = await request.json();
    } catch (_err) {
      return Response.json(
        { success: false, message: "Invalid JSON body." },
        { status: 400, headers: corsHeaders }
      );
    }

    const {
      student_id, // Profile / Student UUID
      first_name,
      last_name,
      full_name,
      gender,
      date_of_birth,
      admission_date,
      status,
      address,
      medical_notes,
      photo,
    } = body;

    if (!student_id) {
      return Response.json(
        { success: false, message: "Student ID is required for updating." },
        { status: 400, headers: corsHeaders }
      );
    }

    // 2. Verify target student exists and belongs to the user's school
    const { data: targetStudent, error: fetchError } = await adminClient
      .from("students")
      .select("id, school_id")
      .eq("id", student_id)
      .maybeSingle();

    if (fetchError || !targetStudent) {
      return Response.json(
        { success: false, message: "Student record not found." },
        { status: 404, headers: corsHeaders }
      );
    }

    if (targetStudent.school_id !== userProfile.school_id) {
      return Response.json(
        { success: false, message: "Access denied. Cross-tenant modification detected." },
        { status: 403, headers: corsHeaders }
      );
    }

    // 3. Handle Base64 Photo Upload (if provided)
    let photoUrl: string | null = null;
    if (photo && typeof photo === "string" && photo.startsWith("data:image")) {
      try {
        const base64Data = photo.split(",")[1];
        const mimeType = photo.split(";")[0].split(":")[1];
        const fileExt = mimeType.split("/")[1] || "jpeg";
        const fileName = `student-${student_id}-${Date.now()}.${fileExt}`;
        const binaryData = Uint8Array.from(atob(base64Data), (c) => c.charCodeAt(0));

        const { error: uploadError } = await adminClient.storage
          .from("avatars")
          .upload(fileName, binaryData, { contentType: mimeType, upsert: true });

        if (!uploadError) {
          photoUrl = adminClient.storage.from("avatars").getPublicUrl(fileName).data.publicUrl;
        }
      } catch (err) {
        console.error("Photo update failed:", err);
      }
    }

    // 4. Build and Exec Profile Updates
    const computedFullName = (full_name || `${first_name ?? ""} ${last_name ?? ""}`).trim();
    
    const profileUpdates: Record<string, any> = {
      updated_at: new Date().toISOString(),
    };

    if (computedFullName) profileUpdates.full_name = computedFullName;
    if (status) profileUpdates.status = status.toLowerCase();
    if (photoUrl) profileUpdates.photo_url = photoUrl;

    const { error: profileUpdateError } = await adminClient
      .from("profiles")
      .update(profileUpdates)
      .eq("id", student_id);

    if (profileUpdateError) {
      return Response.json(
        { success: false, message: `Profile update failed: ${profileUpdateError.message}` },
        { status: 500, headers: corsHeaders }
      );
    }

    // 5. Build and Exec Student Table Updates
    const studentUpdates: Record<string, any> = {
      updated_at: new Date().toISOString(),
    };

    if (gender !== undefined) studentUpdates.gender = gender || null;
    if (date_of_birth !== undefined) studentUpdates.date_of_birth = date_of_birth || null;
    if (admission_date !== undefined) studentUpdates.admission_date = admission_date || null;
    if (address !== undefined) studentUpdates.address = address || null;
    if (medical_notes !== undefined) studentUpdates.medical_notes = medical_notes || null;

    const { error: studentUpdateError } = await adminClient
      .from("students")
      .update(studentUpdates)
      .eq("id", student_id);

    if (studentUpdateError) {
      return Response.json(
        { success: false, message: `Student details update failed: ${studentUpdateError.message}` },
        { status: 500, headers: corsHeaders }
      );
    }

    return Response.json(
      { success: true, message: "Student updated successfully." },
      { status: 200, headers: corsHeaders }
    );
  } catch (error) {
    return Response.json(
      { success: false, message: error instanceof Error ? error.message : "Internal server error." },
      { status: 500, headers: corsHeaders }
    );
  }
});
