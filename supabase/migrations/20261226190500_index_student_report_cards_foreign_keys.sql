-- Cover the remaining foreign keys on public.student_report_cards so
-- parent/target table deletes and joins do not fall back to sequential scans.

CREATE INDEX IF NOT EXISTS student_report_cards_class_id_idx
  ON public.student_report_cards (class_id);

CREATE INDEX IF NOT EXISTS student_report_cards_academic_year_id_idx
  ON public.student_report_cards (academic_year_id);

CREATE INDEX IF NOT EXISTS student_report_cards_term_id_idx
  ON public.student_report_cards (term_id);

CREATE INDEX IF NOT EXISTS student_report_cards_sent_by_idx
  ON public.student_report_cards (sent_by);
