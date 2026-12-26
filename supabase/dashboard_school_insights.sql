-- Read-only dashboard aggregation. The third argument is retained for
-- compatibility with the existing dashboard call. It is no longer used.
create or replace function public.get_dashboard_school_insights(
  p_school_id uuid,
  p_academic_year_id uuid,
  p_include_finance boolean default false
)
returns jsonb
language sql
stable
as $$
with
selected_term as (
  select id, name from public.terms
  where school_id = p_school_id and academic_year_id = p_academic_year_id
    and coalesce(is_archived, false) = false
  order by (lower(status) = 'active') desc nulls last,
    (start_date <= current_date) desc nulls last, start_date desc nulls last
  limit 1
),
grade_cells as (
  select r.student_id, g.class_id, g.term_id, g.subject_id, g.assessment_id,
    sum(r.score::numeric) as score,
    coalesce(nullif(max(a.maximum_marks::numeric), 0),
      nullif(sum(greatest(coalesce(ac.marks::numeric, 0), 0)), 0)) as maximum
  from public.grade_records r
  join public.grades g on g.id = r.grade_id and g.school_id = p_school_id
  left join public.assessments a on a.id = g.assessment_id
  left join public.assessment_categories ac on ac.id = g.category_id
  where r.school_id = p_school_id and g.academic_year_id = p_academic_year_id
    and lower(g.status) = 'submitted' and r.score is not null
  group by r.student_id, g.class_id, g.term_id, g.subject_id, g.assessment_id
),
grade_percentages as (
  select *, score * 100 / maximum as percentage from grade_cells where maximum > 0
),
student_grades as (
  select student_id, avg(percentage) as percentage, count(*) as marks
  from grade_percentages group by student_id
),
student_attendance as (
  select r.student_id, count(*) as marks,
    count(*) filter (where lower(r.status) = 'present') as present,
    count(*) filter (where lower(r.status) = 'present') * 100.0 / count(*) as percentage
  from public.attendance_records r
  join public.attendance s on s.id = r.attendance_id and s.school_id = p_school_id
  where r.school_id = p_school_id and s.academic_year_id = p_academic_year_id
    and lower(s.status) = 'submitted'
    and lower(r.status) in ('present', 'absent')
  group by r.student_id
),
grade_rank as (
  select g.student_id, coalesce(nullif(p.full_name, ''), s.student_id, 'Student') as name,
    s.student_id as student_code, p.photo_url, round(g.percentage, 1) as percentage, g.marks
  from student_grades g
  left join public.students s on s.id = g.student_id and s.school_id = p_school_id
  left join public.profiles p on p.id = s.id
),
attendance_rank as (
  select a.student_id, coalesce(nullif(p.full_name, ''), s.student_id, 'Student') as name,
    s.student_id as student_code, p.photo_url, round(a.percentage, 1) as percentage, a.marks
  from student_attendance a
  left join public.students s on s.id = a.student_id and s.school_id = p_school_id
  left join public.profiles p on p.id = s.id
),
class_performance as (
  select c.name as class_name, t.name as term_name, t.start_date,
    round(avg(p.percentage), 1) as percentage
  from grade_percentages p
  left join public.classes c on c.id = p.class_id
  left join public.terms t on t.id = p.term_id
  group by c.name, t.id, t.name, t.start_date
),
class_seats as (
  select c.id, c.name, c.capacity,
    count(distinct e.student_id) as enrolled
  from public.classes c
  left join public.student_enrollments e on e.class_id = c.id
    and e.school_id = p_school_id and e.academic_year_id = p_academic_year_id
    and e.term_id = (select id from selected_term)
    and lower(btrim(coalesce(e.enrollment_status, 'normal')))
      not in ('graduated', 'transferred', 'withdrawn', 'cancelled')
  where c.school_id = p_school_id and lower(c.status) = 'active'
    and coalesce(c.is_archived, false) = false
  group by c.id, c.name, c.capacity
)
select jsonb_build_object(
  'term', (select name from selected_term),
  'pending_grades', (select count(*) from public.grades where school_id = p_school_id
    and academic_year_id = p_academic_year_id and lower(status) = 'drafted'),
  'pending_attendance', (select count(*) from public.attendance where school_id = p_school_id
    and academic_year_id = p_academic_year_id and lower(status) = 'drafted'),
  'performance', coalesce((select jsonb_agg(to_jsonb(x) order by x.start_date, x.class_name)
    from class_performance x), '[]'::jsonb),
  'capacity', case when exists(select 1 from selected_term) then
    (select jsonb_build_object(
      'available', coalesce(sum(greatest(capacity - enrolled, 0)) filter (where capacity > 0), 0),
      'classes', count(*) filter (where capacity > 0)
    ) from class_seats) else null end,
  'grades_high', (select to_jsonb(x) from (select * from grade_rank order by percentage desc, name, student_id limit 1) x),
  'grades_low', (select to_jsonb(x) from (select * from grade_rank order by percentage asc, name, student_id limit 1) x),
  'attendance_high', (select to_jsonb(x) from (select * from attendance_rank order by percentage desc, name, student_id limit 1) x),
  'attendance_low', (select to_jsonb(x) from (select * from attendance_rank order by percentage asc, name, student_id limit 1) x)
);
$$;
