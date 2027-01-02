-- Librarian workflow notifications:
--   1. library_daily_due_digest          : Daily overdue & due-today books digest per school
--   2. library_leaving_student_unreturned: Alert when a student is marked transferred/graduated/withdrawn while holding borrowed books
--   3. library_out_of_stock              : Alert when a book title reaches 0 available copies on borrow or inventory update

BEGIN;

CREATE SCHEMA IF NOT EXISTS private;

-- Shared deduplication store across scheduled workflow jobs and trigger guards.
CREATE TABLE IF NOT EXISTS private.notification_dispatch_log (
  dedup_key text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE private.notification_dispatch_log FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.claim_librarian_notification(p_dedup_key text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
BEGIN
  IF p_dedup_key IS NULL OR pg_catalog.btrim(p_dedup_key) = '' THEN
    RETURN false;
  END IF;

  INSERT INTO private.notification_dispatch_log (dedup_key)
  VALUES (p_dedup_key)
  ON CONFLICT (dedup_key) DO NOTHING;

  RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION private.claim_librarian_notification(text)
  FROM PUBLIC, anon, authenticated;

-- Supporting indexes for library overdue digests, active book borrow counts, and librarian lookup.
CREATE INDEX IF NOT EXISTS profiles_school_role_status_idx
  ON public.profiles (school_id, role, status);

CREATE INDEX IF NOT EXISTS book_borrowings_borrowed_due_date_idx
  ON public.book_borrowings (school_id, status, due_date)
  WHERE status = 'borrowed' AND due_date IS NOT NULL;

CREATE INDEX IF NOT EXISTS book_borrowings_book_borrower_status_idx
  ON public.book_borrowings (book_id, borrower_id, status);

-- Shared active-librarian notifier with optional per-user deduplication prefix.
CREATE OR REPLACE FUNCTION private.notify_active_school_librarians(
  p_school_id uuid,
  p_title text,
  p_message text,
  p_type text,
  p_exclude_user_id uuid DEFAULT NULL,
  p_dedup_prefix text DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_librarian record;
  v_inserted integer := 0;
  v_dedup_key text;
BEGIN
  IF p_school_id IS NULL THEN
    RETURN 0;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.schools AS school
    WHERE school.id = p_school_id
      AND lower(pg_catalog.btrim(coalesce(school.status, ''))) = 'active'
  ) THEN
    RETURN 0;
  END IF;

  FOR v_librarian IN
    SELECT lib.id
    FROM public.profiles AS lib
    WHERE lib.school_id = p_school_id
      AND lower(pg_catalog.btrim(coalesce(lib.role, ''))) = 'librarian'
      AND lower(pg_catalog.btrim(coalesce(lib.status, ''))) = 'active'
      AND coalesce(lib.is_archived, false) = false
      AND (p_exclude_user_id IS NULL OR lib.id IS DISTINCT FROM p_exclude_user_id)
  LOOP
    IF p_dedup_prefix IS NOT NULL AND pg_catalog.btrim(p_dedup_prefix) <> '' THEN
      v_dedup_key := p_dedup_prefix || ':' || v_librarian.id::text;
      IF NOT private.claim_librarian_notification(v_dedup_key) THEN
        CONTINUE;
      END IF;
    END IF;

    INSERT INTO public.notifications (
      school_id, user_id, title, message, type, is_read
    ) VALUES (
      p_school_id,
      v_librarian.id,
      p_title,
      pg_catalog.left(p_message, 240),
      p_type,
      false
    );
    v_inserted := v_inserted + 1;
  END LOOP;

  RETURN v_inserted;
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_active_school_librarians(uuid, text, text, text, uuid, text)
  FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 1. Out of Stock / Last Copy Borrowed (`library_out_of_stock`)
-- ============================================================================
CREATE OR REPLACE FUNCTION private.notify_librarians_out_of_stock_borrowing()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_school_id uuid;
  v_book_title text;
  v_total_copies integer := 0;
  v_active_borrowed integer := 0;
  v_remaining integer := 0;
  v_borrower_name text;
BEGIN
  IF NEW.book_id IS NULL
     OR lower(pg_catalog.btrim(coalesce(NEW.status, ''))) <> 'borrowed' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND lower(pg_catalog.btrim(coalesce(OLD.status, ''))) = 'borrowed' THEN
    RETURN NEW;
  END IF;

  SELECT
    b.school_id,
    coalesce(nullif(pg_catalog.btrim(b.title), ''), 'Library Book'),
    coalesce(b.total_copies, 0)::integer
  INTO v_school_id, v_book_title, v_total_copies
  FROM public.books AS b
  WHERE b.id = NEW.book_id;

  IF NOT FOUND OR v_school_id IS NULL OR v_total_copies <= 0 THEN
    RETURN NEW;
  END IF;

  SELECT count(*)::integer
  INTO v_active_borrowed
  FROM public.book_borrowings AS bb
  WHERE bb.book_id = NEW.book_id
    AND bb.school_id = v_school_id
    AND lower(pg_catalog.btrim(coalesce(bb.status, ''))) = 'borrowed';

  v_remaining := v_total_copies - coalesce(v_active_borrowed, 0);
  IF v_remaining > 0 THEN
    RETURN NEW;
  END IF;

  SELECT nullif(pg_catalog.btrim(p.full_name), '')
  INTO v_borrower_name
  FROM public.profiles AS p
  WHERE p.id = NEW.borrower_id
  LIMIT 1;

  PERFORM private.notify_active_school_librarians(
    v_school_id,
    'Out of Stock: Last Copy Borrowed',
    '"' || v_book_title || '" now has 0 available copies (' || v_total_copies::text
      || ' total' || CASE WHEN v_borrower_name IS NOT NULL THEN ', last checked out by ' || v_borrower_name ELSE '' END
      || ').',
    'library_out_of_stock',
    NULL,
    'lib_out:' || v_school_id::text || ':' || NEW.book_id::text || ':xact:' || pg_catalog.pg_current_xact_id()::text
  );

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION private.notify_librarians_out_of_stock_book_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_active_borrowed integer := 0;
  v_old_remaining integer := 0;
  v_new_remaining integer := 0;
  v_book_title text;
BEGIN
  IF NEW.school_id IS NULL
     OR lower(pg_catalog.btrim(coalesce(NEW.status, 'active'))) <> 'active' THEN
    RETURN NEW;
  END IF;

  IF OLD.total_copies IS NOT DISTINCT FROM NEW.total_copies
     AND OLD.available_copies IS NOT DISTINCT FROM NEW.available_copies THEN
    RETURN NEW;
  END IF;

  SELECT count(*)::integer
  INTO v_active_borrowed
  FROM public.book_borrowings AS bb
  WHERE bb.book_id = NEW.id
    AND bb.school_id = NEW.school_id
    AND lower(pg_catalog.btrim(coalesce(bb.status, ''))) = 'borrowed';

  v_old_remaining := least(
    coalesce(OLD.available_copies, OLD.total_copies, 0)::integer,
    greatest(0, coalesce(OLD.total_copies, 0)::integer - coalesce(v_active_borrowed, 0))
  );
  v_new_remaining := least(
    coalesce(NEW.available_copies, NEW.total_copies, 0)::integer,
    greatest(0, coalesce(NEW.total_copies, 0)::integer - coalesce(v_active_borrowed, 0))
  );

  IF v_old_remaining <= 0 OR v_new_remaining > 0 THEN
    RETURN NEW;
  END IF;

  v_book_title := coalesce(nullif(pg_catalog.btrim(NEW.title), ''), 'Library Book');

  PERFORM private.notify_active_school_librarians(
    NEW.school_id,
    'Book Out of Stock',
    '"' || v_book_title || '" now has 0 available copies ('
      || coalesce(NEW.total_copies, 0)::text || ' total, '
      || coalesce(v_active_borrowed, 0)::text || ' currently borrowed).',
    'library_out_of_stock',
    NULL,
    'lib_out:' || NEW.school_id::text || ':' || NEW.id::text || ':xact:' || pg_catalog.pg_current_xact_id()::text
  );

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_librarians_out_of_stock_borrowing() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.notify_librarians_out_of_stock_book_update() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS book_borrowings_notify_librarians_out_of_stock ON public.book_borrowings;
CREATE TRIGGER book_borrowings_notify_librarians_out_of_stock
  AFTER INSERT OR UPDATE OF status ON public.book_borrowings
  FOR EACH ROW
  EXECUTE FUNCTION private.notify_librarians_out_of_stock_borrowing();

DROP TRIGGER IF EXISTS books_notify_librarians_out_of_stock ON public.books;
CREATE TRIGGER books_notify_librarians_out_of_stock
  AFTER UPDATE OF total_copies, available_copies ON public.books
  FOR EACH ROW
  EXECUTE FUNCTION private.notify_librarians_out_of_stock_book_update();

-- ============================================================================
-- 2. Leaving / Transferring Student Has Unreturned Books (`library_leaving_student_unreturned`)
-- ============================================================================
CREATE OR REPLACE FUNCTION private.notify_librarians_leaving_students_stmt()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_row record;
  v_reason_label text;
  v_message text;
BEGIN
  FOR v_row IN
    WITH leaving_students AS (
      SELECT DISTINCT
        n.school_id,
        n.student_id,
        CASE
          WHEN lower(pg_catalog.btrim(coalesce(n.enrollment_status, ''))) IN ('transferred', 'transfered') THEN 'transferred'
          WHEN lower(pg_catalog.btrim(coalesce(n.enrollment_status, ''))) = 'graduated' THEN 'graduated'
          WHEN lower(pg_catalog.btrim(coalesce(n.enrollment_status, ''))) = 'withdrawn' THEN 'withdrawn'
          ELSE 'dropped'
        END AS reason_key
      FROM new_rows AS n
      LEFT JOIN old_rows AS o ON o.id = n.id
      WHERE n.school_id IS NOT NULL
        AND n.student_id IS NOT NULL
        AND lower(pg_catalog.btrim(coalesce(n.enrollment_status, '')))
            IN ('transferred', 'transfered', 'graduated', 'withdrawn', 'dropped')
        AND (
          o.id IS NULL
          OR lower(pg_catalog.btrim(coalesce(o.enrollment_status, 'normal')))
             NOT IN ('transferred', 'transfered', 'graduated', 'withdrawn', 'dropped')
        )
    )
    SELECT
      ls.school_id,
      ls.student_id,
      ls.reason_key,
      coalesce(
        nullif(pg_catalog.btrim(p.full_name), ''),
        nullif(pg_catalog.btrim(st.student_id), ''),
        'A student'
      ) AS student_name,
      nullif(pg_catalog.btrim(st.student_id), '') AS student_code,
      count(bb.id)::integer AS unreturned_count,
      min(coalesce(nullif(pg_catalog.btrim(b.title), ''), 'Library Book')) AS sample_book_title,
      min(bb.due_date::date) AS earliest_due_date
    FROM leaving_students AS ls
    JOIN public.book_borrowings AS bb
      ON bb.borrower_id = ls.student_id
     AND bb.school_id = ls.school_id
     AND lower(pg_catalog.btrim(coalesce(bb.status, ''))) = 'borrowed'
    LEFT JOIN public.students AS st
      ON st.id = ls.student_id
     AND st.school_id = ls.school_id
    LEFT JOIN public.profiles AS p
      ON p.id = ls.student_id
    LEFT JOIN public.books AS b
      ON b.id = bb.book_id
     AND b.school_id = bb.school_id
    GROUP BY ls.school_id, ls.student_id, ls.reason_key, p.full_name, st.student_id
  LOOP
    v_reason_label := initcap(v_row.reason_key);
    v_message := v_row.student_name
      || CASE WHEN v_row.student_code IS NOT NULL THEN ' (' || v_row.student_code || ')' ELSE '' END
      || ' was marked ' || v_reason_label
      || ' while holding ' || v_row.unreturned_count::text
      || ' unreturned library '
      || CASE WHEN v_row.unreturned_count = 1 THEN 'book' ELSE 'books' END
      || ' (' || CASE WHEN v_row.unreturned_count = 1 THEN '' ELSE 'including ' END
      || '"' || v_row.sample_book_title || '").'
      || CASE
           WHEN v_row.earliest_due_date IS NOT NULL
             THEN ' Earliest due ' || v_row.earliest_due_date::text || '.'
           ELSE ' Collect before final clearance.'
         END;

    PERFORM private.notify_active_school_librarians(
      v_row.school_id,
      'Unreturned Books: Leaving Student',
      v_message,
      'library_leaving_student_unreturned',
      NULL,
      'lib_leaving:' || v_row.school_id::text || ':' || v_row.student_id::text
        || ':' || v_row.reason_key || ':' || CURRENT_DATE::text
    );
  END LOOP;

  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION private.notify_librarians_leaving_students_insert_stmt()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_row record;
  v_reason_label text;
  v_message text;
BEGIN
  FOR v_row IN
    WITH leaving_students AS (
      SELECT DISTINCT
        n.school_id,
        n.student_id,
        CASE
          WHEN lower(pg_catalog.btrim(coalesce(n.enrollment_status, ''))) IN ('transferred', 'transfered') THEN 'transferred'
          WHEN lower(pg_catalog.btrim(coalesce(n.enrollment_status, ''))) = 'graduated' THEN 'graduated'
          WHEN lower(pg_catalog.btrim(coalesce(n.enrollment_status, ''))) = 'withdrawn' THEN 'withdrawn'
          ELSE 'dropped'
        END AS reason_key
      FROM inserted_rows AS n
      WHERE n.school_id IS NOT NULL
        AND n.student_id IS NOT NULL
        AND lower(pg_catalog.btrim(coalesce(n.enrollment_status, '')))
            IN ('transferred', 'transfered', 'graduated', 'withdrawn', 'dropped')
    )
    SELECT
      ls.school_id,
      ls.student_id,
      ls.reason_key,
      coalesce(
        nullif(pg_catalog.btrim(p.full_name), ''),
        nullif(pg_catalog.btrim(st.student_id), ''),
        'A student'
      ) AS student_name,
      nullif(pg_catalog.btrim(st.student_id), '') AS student_code,
      count(bb.id)::integer AS unreturned_count,
      min(coalesce(nullif(pg_catalog.btrim(b.title), ''), 'Library Book')) AS sample_book_title,
      min(bb.due_date::date) AS earliest_due_date
    FROM leaving_students AS ls
    JOIN public.book_borrowings AS bb
      ON bb.borrower_id = ls.student_id
     AND bb.school_id = ls.school_id
     AND lower(pg_catalog.btrim(coalesce(bb.status, ''))) = 'borrowed'
    LEFT JOIN public.students AS st
      ON st.id = ls.student_id
     AND st.school_id = ls.school_id
    LEFT JOIN public.profiles AS p
      ON p.id = ls.student_id
    LEFT JOIN public.books AS b
      ON b.id = bb.book_id
     AND b.school_id = bb.school_id
    GROUP BY ls.school_id, ls.student_id, ls.reason_key, p.full_name, st.student_id
  LOOP
    v_reason_label := initcap(v_row.reason_key);
    v_message := v_row.student_name
      || CASE WHEN v_row.student_code IS NOT NULL THEN ' (' || v_row.student_code || ')' ELSE '' END
      || ' was marked ' || v_reason_label
      || ' while holding ' || v_row.unreturned_count::text
      || ' unreturned library '
      || CASE WHEN v_row.unreturned_count = 1 THEN 'book' ELSE 'books' END
      || ' (' || CASE WHEN v_row.unreturned_count = 1 THEN '' ELSE 'including ' END
      || '"' || v_row.sample_book_title || '").'
      || CASE
           WHEN v_row.earliest_due_date IS NOT NULL
             THEN ' Earliest due ' || v_row.earliest_due_date::text || '.'
           ELSE ' Collect before final clearance.'
         END;

    PERFORM private.notify_active_school_librarians(
      v_row.school_id,
      'Unreturned Books: Leaving Student',
      v_message,
      'library_leaving_student_unreturned',
      NULL,
      'lib_leaving:' || v_row.school_id::text || ':' || v_row.student_id::text
        || ':' || v_row.reason_key || ':' || CURRENT_DATE::text
    );
  END LOOP;

  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_librarians_leaving_students_stmt() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.notify_librarians_leaving_students_insert_stmt() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS student_enrollments_notify_librarians_leaving_insert_stmt ON public.student_enrollments;
CREATE TRIGGER student_enrollments_notify_librarians_leaving_insert_stmt
  AFTER INSERT ON public.student_enrollments
  REFERENCING NEW TABLE AS inserted_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION private.notify_librarians_leaving_students_insert_stmt();

DROP TRIGGER IF EXISTS student_enrollments_notify_librarians_leaving_update_stmt ON public.student_enrollments;
CREATE TRIGGER student_enrollments_notify_librarians_leaving_update_stmt
  AFTER UPDATE ON public.student_enrollments
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION private.notify_librarians_leaving_students_stmt();

-- ============================================================================
-- 3. Daily Overdue & Due-Today Books Digest (`library_daily_due_digest`)
-- ============================================================================
CREATE OR REPLACE FUNCTION private.process_librarian_workflow_notifications()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_total_inserted integer := 0;
  v_school record;
  v_title text;
  v_message text;
BEGIN
  DELETE FROM private.notification_dispatch_log
  WHERE created_at < now() - interval '45 days';

  FOR v_school IN
    SELECT
      bb.school_id,
      count(*) FILTER (WHERE bb.due_date::date = CURRENT_DATE)::integer AS due_today_count,
      count(*) FILTER (WHERE bb.due_date::date < CURRENT_DATE)::integer AS overdue_count,
      min(bb.due_date::date) FILTER (WHERE bb.due_date::date < CURRENT_DATE) AS oldest_overdue_date
    FROM public.book_borrowings AS bb
    JOIN public.schools AS s
      ON s.id = bb.school_id
     AND lower(pg_catalog.btrim(coalesce(s.status, ''))) = 'active'
    WHERE lower(pg_catalog.btrim(coalesce(bb.status, ''))) = 'borrowed'
      AND bb.due_date IS NOT NULL
      AND bb.due_date::date <= CURRENT_DATE
    GROUP BY bb.school_id
    HAVING count(*) > 0
  LOOP
    IF v_school.due_today_count > 0 AND v_school.overdue_count > 0 THEN
      v_title := 'Daily Library Due & Overdue Digest';
      v_message := v_school.due_today_count::text
        || CASE WHEN v_school.due_today_count = 1 THEN ' book is due today' ELSE ' books are due today' END
        || ' and ' || v_school.overdue_count::text
        || CASE WHEN v_school.overdue_count = 1 THEN ' book is overdue' ELSE ' books are overdue' END
        || CASE WHEN v_school.oldest_overdue_date IS NOT NULL THEN ' (oldest due ' || v_school.oldest_overdue_date::text || ')' ELSE '' END
        || '. Open Inventory & Circulation to follow up.';
    ELSIF v_school.overdue_count > 0 THEN
      v_title := 'Overdue Library Books Digest';
      v_message := v_school.overdue_count::text
        || CASE WHEN v_school.overdue_count = 1 THEN ' borrowed book is overdue' ELSE ' borrowed books are overdue' END
        || CASE WHEN v_school.oldest_overdue_date IS NOT NULL THEN ' (oldest due ' || v_school.oldest_overdue_date::text || ')' ELSE '' END
        || '. Open Inventory & Circulation to follow up.';
    ELSE
      v_title := 'Books Due Today Digest';
      v_message := v_school.due_today_count::text
        || CASE WHEN v_school.due_today_count = 1 THEN ' borrowed book is due today' ELSE ' borrowed books are due today' END
        || '. Check Inventory & Circulation for expected returns.';
    END IF;

    v_total_inserted := v_total_inserted + private.notify_active_school_librarians(
      v_school.school_id,
      v_title,
      v_message,
      'library_daily_due_digest',
      NULL,
      'lib_due_digest:' || v_school.school_id::text || ':' || CURRENT_DATE::text
    );
  END LOOP;

  RETURN v_total_inserted;
END;
$function$;

REVOKE ALL ON FUNCTION private.process_librarian_workflow_notifications()
  FROM PUBLIC, anon, authenticated;

-- Schedule execution every 15 minutes via pg_cron when already enabled (daily dedup prevents repeats).
DO $cron$
DECLARE
  v_job_id bigint;
BEGIN
  IF to_regclass('cron.job') IS NOT NULL THEN
    FOR v_job_id IN
      SELECT j.jobid
      FROM cron.job AS j
      WHERE j.jobname = 'notify-librarian-daily-due-digest'
    LOOP
      PERFORM cron.unschedule(v_job_id);
    END LOOP;

    PERFORM cron.schedule(
      'notify-librarian-daily-due-digest',
      '*/15 * * * *',
      'SELECT private.process_librarian_workflow_notifications();'
    );
  END IF;
END
$cron$;

-- Prevent spoofed client inserts for Librarian workflow notification types.
DROP POLICY IF EXISTS "Only database events create librarian workflow notices"
  ON public.notifications;
CREATE POLICY "Only database events create librarian workflow notices"
  ON public.notifications
  AS RESTRICTIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (
    lower(pg_catalog.btrim(coalesce(type, ''))) NOT IN (
      'library_daily_due_digest',
      'library_leaving_student_unreturned',
      'library_out_of_stock'
    )
    OR pg_catalog.pg_trigger_depth() > 0
  );

COMMIT;
