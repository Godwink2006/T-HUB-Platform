import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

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

Deno.serve(async (request: Request) => {
  const corsHeaders = getCorsHeaders(request);
  if (!corsHeaders) {
    return request.method === "OPTIONS"
      ? new Response(null, { status: 403, headers: { Vary: "Origin" } })
      : Response.json(
          { error: "Origin not allowed." },
          { status: 403, headers: { Vary: "Origin" } },
        );
  }
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const respond = (status: number, payload: Record<string, unknown>) =>
    new Response(JSON.stringify(payload), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  if (request.method !== "POST") return respond(405, { error: "Method not allowed." });

  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return respond(401, { error: "Authentication required." });

  const projectUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!projectUrl || !serviceRoleKey) {
    console.error("Missing Supabase Edge Function environment configuration.");
    return respond(500, { error: "Admin account service is not configured." });
  }

  const supabase = createClient(projectUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const accessToken = authorization.slice("Bearer ".length);
  const { data: authData, error: authError } = await supabase.auth.getUser(accessToken);
  if (authError || !authData.user) return respond(401, { error: "Session is invalid or expired." });

  const { data: caller, error: callerError } = await supabase
    .from("cp_admins")
    .select("id, role, status")
    .eq("id", authData.user.id)
    .maybeSingle();
  if (callerError) {
    console.error("Could not verify control panel administrator:", callerError);
    return respond(500, { error: "Could not verify administrator permissions." });
  }
  if (
    !caller ||
    caller.status !== "active" ||
    String(caller.role || "").toLowerCase().replaceAll("_", "-") !== "super-admin"
  ) {
    return respond(403, { error: "Active super-admin access is required." });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return respond(400, { error: "Request body must be valid JSON." });
  }

  if (body.action === "update-own-profile") {
    const fullName = typeof body.full_name === "string" ? body.full_name.trim() : "";
    const phoneNumber = typeof body.phone_number === "string" ? body.phone_number.trim() : "";
    const avatarChanged = body.avatar_changed === true;
    const avatarDataUrl = body.avatar_data_url;

    if (!fullName || fullName.length > 160) {
      return respond(400, { error: "Enter a name between 1 and 160 characters." });
    }
    if (phoneNumber.length > 40) {
      return respond(400, { error: "Phone number must be 40 characters or fewer." });
    }
    if (avatarChanged && avatarDataUrl !== null && (
      typeof avatarDataUrl !== "string" ||
      avatarDataUrl.length > 700_000 ||
      !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(avatarDataUrl)
    )) {
      return respond(400, { error: "Profile photo must be a valid image smaller than 500 KB." });
    }

    const { data: updatedAuth, error: authUpdateError } = await supabase.auth.admin.updateUserById(
      authData.user.id,
      { user_metadata: { ...authData.user.user_metadata, full_name: fullName } },
    );
    if (authUpdateError) {
      console.error("Could not update super-admin auth metadata:", authUpdateError);
      return respond(400, {
        error: "Your sign-in account details could not be updated.",
        code: authUpdateError.status ? `AUTH_${authUpdateError.status}` : "AUTH_UPDATE_FAILED",
      });
    }

    const profileUpdate: Record<string, unknown> = {
      full_name: fullName,
      phone_number: phoneNumber || null,
    };
    if (avatarChanged) profileUpdate.avatar_url = avatarDataUrl;

    const { error: profileUpdateError } = await supabase
      .from("cp_admins")
      .update(profileUpdate)
      .eq("id", authData.user.id);
    if (profileUpdateError) {
      console.error("Could not update super-admin profile:", profileUpdateError);
      // Keep auth metadata consistent with the database when the profile write fails.
      const { error: rollbackError } = await supabase.auth.admin.updateUserById(
        authData.user.id,
        { user_metadata: authData.user.user_metadata || {} },
      );
      if (rollbackError) console.error("Could not restore super-admin auth metadata:", rollbackError);
      return respond(400, {
        error: profileUpdateError.code === "PGRST204"
          ? "Supabase's API schema cache does not include the cp_admins profile columns yet. Reload the schema cache and retry."
          : "Your profile row could not be saved. Check the reported database error code.",
        code: profileUpdateError.code || "PROFILE_UPDATE_FAILED",
      });
    }

    return respond(200, {
      success: true,
      user_id: updatedAuth.user.id,
      full_name: fullName,
      phone_number: phoneNumber || null,
      avatar_url: avatarChanged ? avatarDataUrl : undefined,
    });
  }

  if (body.action === "reset-password") {
    const userId = typeof body.user_id === "string" ? body.user_id : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!userId || password.length < 8) {
      return respond(400, { error: "A user ID and password of at least 8 characters are required." });
    }

    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("id")
      .eq("id", userId)
      .maybeSingle();
    if (profileError) {
      console.error("Could not look up profile for password reset:", profileError);
      return respond(500, { error: "Could not verify the target account." });
    }
  if (!profile) return respond(404, { error: "User profile was not found." });

    const { error } = await supabase.auth.admin.updateUserById(userId, { password });
    if (error) {
      console.error("Could not reset admin password:", error);
      return respond(400, { error: "Password could not be updated." });
    }
    return respond(200, { success: true });
  }

  const fullName = typeof body.full_name === "string" ? body.full_name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const phoneNumber = typeof body.phone_number === "string" ? body.phone_number.trim() : "";
  const role = typeof body.role === "string" ? body.role : "";
  const schoolId = typeof body.school_id === "string" && body.school_id ? body.school_id : null;
  const validRoles = ["admin", "accountant", "librarian", "super_admin"];

  if (!fullName || fullName.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return respond(400, { error: "Enter a valid full name and email address." });
  }
  if (password.length < 8) return respond(400, { error: "Password must be at least 8 characters." });
  if (!validRoles.includes(role)) return respond(400, { error: "Selected admin role is not supported." });
  if (role !== "super_admin" && !schoolId) {
    return respond(400, { error: "Select a school for school-level admin accounts." });
  }
  if (schoolId) {
    const { data: school, error: schoolError } = await supabase
      .from("schools").select("id").eq("id", schoolId).maybeSingle();
    if (schoolError) {
      console.error("Could not verify selected school:", schoolError);
      return respond(500, { error: "Could not verify the selected school." });
    }
    if (!school) return respond(400, { error: "Selected school does not exist." });
  }

  const { data: created, error: createError } = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (createError || !created.user) {
    console.error("Could not create admin auth account:", createError);
    return respond(400, { error: createError?.message || "Account creation failed." });
  }

  const profilePayload = {
    id: created.user.id,
    full_name: fullName,
    email,
    phone_number: phoneNumber || null,
    role,
    status: "active",
    school_id: role === "super_admin" ? null : schoolId,
  };
  const { error: profileError } = await supabase
    .from("profiles")
    .upsert(profilePayload, { onConflict: "id" });
  if (profileError) {
    console.error("Profile creation failed; removing new auth account:", profileError);
    const { error: rollbackError } = await supabase.auth.admin.deleteUser(created.user.id);
    if (rollbackError) console.error("Could not roll back auth account:", rollbackError);
    return respond(400, {
      error: `Profile creation failed (${profileError.code || "unknown"}): ${profileError.message}`,
    });
  }

  if (role === "admin" && schoolId) {
    const { error: transferAdminError } = await supabase
      .from("student_transfer_admins")
      .insert({
        user_id: created.user.id,
        school_id: schoolId,
        created_at: new Date().toISOString(),
      });
    if (transferAdminError) {
      console.error("Student transfer admin assignment failed; rolling back account:", transferAdminError);
      const { error: profileRollbackError } = await supabase
        .from("profiles")
        .delete()
        .eq("id", created.user.id);
      if (profileRollbackError) console.error("Could not roll back profile:", profileRollbackError);
      const { error: authRollbackError } = await supabase.auth.admin.deleteUser(created.user.id);
      if (authRollbackError) console.error("Could not roll back auth account:", authRollbackError);
      return respond(400, {
        error: `Student transfer admin assignment failed (${transferAdminError.code || "unknown"}): ${transferAdminError.message}`,
      });
    }
  }

  if (role === "super_admin") {
    const { error: controlAdminError } = await supabase.from("cp_admins").insert({
      id: created.user.id,
      full_name: fullName,
      email,
      role: "super-admin",
      status: "active",
    });
    if (controlAdminError) {
      console.error("Super-admin record creation failed; rolling back account:", controlAdminError);
      const { error: profileRollbackError } = await supabase.from("profiles").delete().eq("id", created.user.id);
      if (profileRollbackError) console.error("Could not roll back profile:", profileRollbackError);
      const { error: authRollbackError } = await supabase.auth.admin.deleteUser(created.user.id);
      if (authRollbackError) console.error("Could not roll back auth account:", authRollbackError);
      return respond(400, { error: "Super-admin record creation failed. No account was retained." });
    }
  }

  return respond(200, { success: true, user_id: created.user.id });
});
