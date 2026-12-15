-- Create borrower notifications from the borrowing record so every authorized
-- client (admin or librarian) produces the same alert exactly once.
-- This function runs with the caller's privileges; notification RLS still
-- checks that the actor is staff in the borrower's school.
CREATE OR REPLACE FUNCTION public.notify_book_borrowing_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
DECLARE
  v_school_id uuid;
  v_book_title text;
  v_title text;
  v_message text;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.status = 'borrowed' THEN
    v_title := 'Book Borrowed';
  ELSIF TG_OP = 'UPDATE'
    AND OLD.status IS DISTINCT FROM NEW.status
    AND NEW.status = 'returned' THEN
    v_title := 'Book Returned';
  ELSE
    RETURN NEW;
  END IF;

  SELECT COALESCE(NEW.school_id, profile.school_id)
    INTO v_school_id
  FROM public.profiles AS profile
  WHERE profile.id = NEW.borrower_id;

  IF v_school_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT book.title
    INTO v_book_title
  FROM public.books AS book
  WHERE book.id = NEW.book_id
    AND book.school_id = v_school_id;

  v_book_title := COALESCE(NULLIF(btrim(v_book_title), ''), 'Library Book');

  IF v_title = 'Book Borrowed' THEN
    v_message := 'The book "' || v_book_title || '" has been checked out to you.';
    IF NEW.due_date IS NOT NULL THEN
      v_message := v_message || ' Due date: ' || NEW.due_date::text || '.';
    END IF;
  ELSE
    v_message := 'The book "' || v_book_title || '" has been marked as returned.';
    IF NEW.return_date IS NOT NULL THEN
      v_message := 'The book "' || v_book_title || '" has been marked as returned on '
        || NEW.return_date::text || '.';
    END IF;
  END IF;

  INSERT INTO public.notifications (school_id, user_id, title, message, type, is_read)
  VALUES (v_school_id, NEW.borrower_id, v_title, v_message, 'library', false);

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS book_borrowing_notify_on_insert
  ON public.book_borrowings;
CREATE TRIGGER book_borrowing_notify_on_insert
  AFTER INSERT ON public.book_borrowings
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_book_borrowing_change();

DROP TRIGGER IF EXISTS book_borrowing_notify_on_return
  ON public.book_borrowings;
CREATE TRIGGER book_borrowing_notify_on_return
  AFTER UPDATE OF status ON public.book_borrowings
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_book_borrowing_change();
