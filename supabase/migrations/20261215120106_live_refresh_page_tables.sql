-- Allow authorized school staff to observe the same-school parent links
-- already returned by the manage-parent-links function.
GRANT SELECT ON public.parent_student_links TO authenticated;

DROP POLICY IF EXISTS "Active school staff can read same-school parent links"
  ON public.parent_student_links;
CREATE POLICY "Active school staff can read same-school parent links"
  ON public.parent_student_links
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.profiles AS profile
      WHERE profile.id = (SELECT auth.uid())
        AND profile.school_id = parent_student_links.school_id
        AND lower(profile.role) IN ('admin', 'accountant')
        AND lower(COALESCE(profile.status, '')) = 'active'
    )
  );

-- Postgres Changes only delivers changes for tables in this publication.
-- Add the tables used by these live pages when they are not already present.
DO $migration$
DECLARE
  v_table_name text;
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_publication
    WHERE pubname = 'supabase_realtime'
  ) THEN
    FOREACH v_table_name IN ARRAY ARRAY[
      'books',
      'book_borrowings',
      'student_fees',
      'student_enrollments',
      'students',
      'profiles',
      'parent_student_links',
      'parent_contacts',
      'announcements'
    ]
    LOOP
      IF to_regclass(format('public.%I', v_table_name)) IS NOT NULL
        AND NOT EXISTS (
          SELECT 1
          FROM pg_catalog.pg_publication_tables AS publication_table
          WHERE publication_table.pubname = 'supabase_realtime'
            AND publication_table.schemaname = 'public'
            AND publication_table.tablename = v_table_name
        ) THEN
        EXECUTE format(
          'ALTER PUBLICATION %I ADD TABLE public.%I',
          'supabase_realtime',
          v_table_name
        );
      END IF;
    END LOOP;
  END IF;
END;
$migration$;
