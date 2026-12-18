CREATE SCHEMA IF NOT EXISTS private;

-- New unpaid term bills are the common successful endpoint for promotions and
-- academic-year/semester moves. Insert one student notification in the same
-- transaction; the existing push webhook also sends it to linked parents.
CREATE OR REPLACE FUNCTION private.notify_new_enrollment_fee_bill()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_student_name text;
  v_class_name text;
  v_year_label text;
  v_term_name text;
  v_message text;
BEGIN
  IF NEW.student_id IS NULL
     OR NEW.school_id IS NULL
     OR lower(btrim(coalesce(NEW.status::text, ''))) <> 'unpaid'
     OR coalesce(NEW.total_paid, 0) <> 0 THEN
    RETURN NEW;
  END IF;

  -- Transfers create the target-school fee row before marking the transfer
  -- complete. The completion trigger below sends the single full transfer notice.
  IF EXISTS (
    SELECT 1
    FROM public.student_transfers AS transfer
    WHERE transfer.source_student_id = NEW.student_id
      AND transfer.source_school_id <> NEW.school_id
      AND transfer.status IN ('code_issued', 'accepted')
  ) THEN
    RETURN NEW;
  END IF;

  SELECT
    nullif(btrim(profile.full_name), ''),
    nullif(btrim(class.name), ''),
    nullif(btrim(year.year_label), ''),
    nullif(btrim(term.name), '')
  INTO v_student_name, v_class_name, v_year_label, v_term_name
  FROM public.students AS student
  LEFT JOIN public.profiles AS profile
    ON profile.id = student.id
  LEFT JOIN public.classes AS class
    ON class.id = NEW.class_id
   AND class.school_id = NEW.school_id
  LEFT JOIN public.academic_years AS year
    ON year.id = NEW.academic_year_id
   AND year.school_id = NEW.school_id
  LEFT JOIN public.terms AS term
    ON term.id = NEW.term_id
   AND term.school_id = NEW.school_id
  WHERE student.id = NEW.student_id
    AND student.school_id = NEW.school_id;

  v_message := pg_catalog.format(
    '%s has a confirmed placement in %s for %s, %s. A new term fee bill is available and is unpaid.',
    coalesce(v_student_name, 'The student'),
    coalesce(v_class_name, 'the assigned class'),
    coalesce(v_year_label, 'the selected academic year'),
    coalesce(v_term_name, 'the selected term')
  );

  INSERT INTO public.notifications (
    school_id, user_id, title, message, type, is_read
  ) VALUES (
    NEW.school_id,
    NEW.student_id,
    'Enrollment and fees updated',
    v_message,
    'enrollment',
    false
  );

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_new_enrollment_fee_bill()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS student_fee_notify_new_enrollment_bill
  ON public.student_fees;
CREATE TRIGGER student_fee_notify_new_enrollment_bill
  AFTER INSERT ON public.student_fees
  FOR EACH ROW
  EXECUTE FUNCTION private.notify_new_enrollment_fee_bill();

-- A transfer notice is sent only once the transfer transaction marks it
-- complete. It reaches the moved student (and linked parents through the
-- existing push webhook) plus the sending-school transfer staff.
CREATE OR REPLACE FUNCTION private.notify_completed_student_transfer()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_student_name text;
  v_target_school_name text;
  v_class_name text;
  v_year_label text;
  v_term_name text;
  v_student_code text;
  v_fee_status text;
  v_parent_message text;
  v_staff_message text;
BEGIN
  IF TG_OP <> 'UPDATE'
     OR lower(btrim(coalesce(NEW.status, ''))) <> 'completed'
     OR lower(btrim(coalesce(OLD.status, ''))) = 'completed'
     OR NEW.target_student_id IS NULL
     OR NEW.target_school_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT
    nullif(btrim(profile.full_name), ''),
    nullif(btrim(target_school.name), ''),
    nullif(btrim(student.student_id), '')
  INTO v_student_name, v_target_school_name, v_student_code
  FROM public.students AS student
  LEFT JOIN public.profiles AS profile
    ON profile.id = student.id
  LEFT JOIN public.schools AS target_school
    ON target_school.id = NEW.target_school_id
  WHERE student.id = NEW.target_student_id
    AND student.school_id = NEW.target_school_id;

  SELECT
    nullif(btrim(class.name), ''),
    nullif(btrim(year.year_label), ''),
    nullif(btrim(term.name), ''),
    nullif(btrim(fee.status::text), '')
  INTO v_class_name, v_year_label, v_term_name, v_fee_status
  FROM public.student_enrollments AS enrollment
  LEFT JOIN public.classes AS class
    ON class.id = enrollment.class_id
   AND class.school_id = enrollment.school_id
  LEFT JOIN public.academic_years AS year
    ON year.id = enrollment.academic_year_id
   AND year.school_id = enrollment.school_id
  LEFT JOIN public.terms AS term
    ON term.id = enrollment.term_id
   AND term.school_id = enrollment.school_id
  LEFT JOIN public.student_fees AS fee
    ON fee.student_id = enrollment.student_id
   AND fee.school_id = enrollment.school_id
   AND fee.class_id = enrollment.class_id
   AND fee.academic_year_id = enrollment.academic_year_id
   AND fee.term_id = enrollment.term_id
  WHERE enrollment.student_id = NEW.target_student_id
    AND enrollment.school_id = NEW.target_school_id
  ORDER BY enrollment.created_at DESC NULLS LAST
  LIMIT 1;

  v_parent_message := pg_catalog.format(
    '%s has completed the transfer to %s and is placed in %s for %s, %s. New student ID: %s. The term fee bill is %s.',
    coalesce(v_student_name, 'The student'),
    coalesce(v_target_school_name, 'the receiving school'),
    coalesce(v_class_name, 'the assigned class'),
    coalesce(v_year_label, 'the selected academic year'),
    coalesce(v_term_name, 'the selected term'),
    coalesce(v_student_code, 'not assigned'),
    CASE
      WHEN lower(coalesce(v_fee_status, '')) = 'unpaid' THEN 'active and unpaid'
      WHEN v_fee_status IS NOT NULL THEN lower(v_fee_status)
      ELSE 'available'
    END
  );

  INSERT INTO public.notifications (
    school_id, user_id, title, message, type, is_read
  ) VALUES (
    NEW.target_school_id,
    NEW.target_student_id,
    'Student transfer completed',
    v_parent_message,
    'enrollment',
    false
  );

  v_staff_message := pg_catalog.format(
    '%s has redeemed the transfer code and officially moved to %s.',
    coalesce(v_student_name, 'The student'),
    coalesce(v_target_school_name, 'the receiving school')
  );

  INSERT INTO public.notifications (
    school_id, user_id, title, message, type, is_read
  )
  SELECT
    NEW.source_school_id,
    recipient.user_id,
    'Student transfer completed',
    v_staff_message,
    'enrollment',
    false
  FROM (
    SELECT NEW.created_by AS user_id
    UNION
    SELECT transfer_admin.user_id
    FROM public.student_transfer_admins AS transfer_admin
    WHERE transfer_admin.school_id = NEW.source_school_id
  ) AS recipient
  JOIN public.profiles AS staff
    ON staff.id = recipient.user_id
   AND staff.school_id = NEW.source_school_id
   AND lower(btrim(coalesce(staff.status::text, ''))) = 'active'
  WHERE recipient.user_id IS NOT NULL;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_completed_student_transfer()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS student_transfer_notify_completion
  ON public.student_transfers;
CREATE TRIGGER student_transfer_notify_completion
  AFTER UPDATE OF status ON public.student_transfers
  FOR EACH ROW
  EXECUTE FUNCTION private.notify_completed_student_transfer();

-- The new enrollment category is intentionally distinct so parent push content
-- can use the full placement/transfer message instead of a generic grade alert.
-- Notify on real enrollment status changes, except Normal. Promotion inserts
-- are already announced by the fee-bill trigger; this trigger covers later
-- status updates such as graduation or withdrawal.
CREATE OR REPLACE FUNCTION private.notify_enrollment_status_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_student_name text;
  v_class_name text;
  v_year_label text;
  v_term_name text;
  v_status text;
  v_message text;
BEGIN
  v_status := btrim(coalesce(NEW.enrollment_status::text, ''));

  IF lower(v_status) IN ('', 'normal')
     OR lower(btrim(coalesce(OLD.enrollment_status::text, '')))
        = lower(v_status) THEN
    RETURN NEW;
  END IF;

  -- Transfer acceptance updates the source enrollment before marking the
  -- transfer complete. Its dedicated completion trigger sends the family notice.
  IF lower(v_status) = 'transferred'
     AND EXISTS (
       SELECT 1
       FROM public.student_transfers AS transfer
       WHERE transfer.source_enrollment_id = NEW.id
         AND transfer.source_student_id = NEW.student_id
         AND transfer.source_school_id = NEW.school_id
         AND transfer.status IN ('code_issued', 'accepted')
     ) THEN
    RETURN NEW;
  END IF;

  SELECT
    nullif(btrim(profile.full_name), ''),
    nullif(btrim(class.name), ''),
    nullif(btrim(year.year_label), ''),
    nullif(btrim(term.name), '')
  INTO v_student_name, v_class_name, v_year_label, v_term_name
  FROM public.profiles AS profile
  LEFT JOIN public.classes AS class
    ON class.id = NEW.class_id
   AND class.school_id = NEW.school_id
  LEFT JOIN public.academic_years AS year
    ON year.id = NEW.academic_year_id
   AND year.school_id = NEW.school_id
  LEFT JOIN public.terms AS term
    ON term.id = NEW.term_id
   AND term.school_id = NEW.school_id
  WHERE profile.id = NEW.student_id
    AND profile.school_id = NEW.school_id;

  v_message := pg_catalog.format(
    '%s enrollment status changed to %s for %s, %s, %s.',
    coalesce(v_student_name, 'The student''s'),
    v_status,
    coalesce(v_class_name, 'the assigned class'),
    coalesce(v_year_label, 'the selected academic year'),
    coalesce(v_term_name, 'the selected term')
  );

  INSERT INTO public.notifications (
    school_id, user_id, title, message, type, is_read
  ) VALUES (
    NEW.school_id,
    NEW.student_id,
    'Enrollment status updated',
    v_message,
    'enrollment',
    false
  );

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_enrollment_status_change()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS enrollment_status_notify_change
  ON public.student_enrollments;
CREATE TRIGGER enrollment_status_notify_change
  AFTER UPDATE OF enrollment_status ON public.student_enrollments
  FOR EACH ROW
  EXECUTE FUNCTION private.notify_enrollment_status_change();
