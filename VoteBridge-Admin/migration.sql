-- VoteBridge admin dashboard: additive migration (Phase 1)
-- Run in the Supabase SQL editor. Safe to re-run.
-- It does NOT enable RLS on existing tables (see PART 5), so your public site and WhatsApp bot keep working.

-- =========================================================
-- PART 1: missing columns / wider status sets
-- =========================================================

-- Priority + assignee on reports
ALTER TABLE public.barrier_reports
  ADD COLUMN IF NOT EXISTS priority text NOT NULL DEFAULT 'normal',
  ADD COLUMN IF NOT EXISTS assigned_to uuid REFERENCES public.profiles(id);

ALTER TABLE public.barrier_reports DROP CONSTRAINT IF EXISTS barrier_reports_priority_check;
ALTER TABLE public.barrier_reports
  ADD CONSTRAINT barrier_reports_priority_check CHECK (priority IN ('normal','urgent'));

-- Report statuses: add evidence_needed + inconclusive (old values kept, so the bot is unaffected)
ALTER TABLE public.barrier_reports DROP CONSTRAINT IF EXISTS barrier_reports_status_check;
ALTER TABLE public.barrier_reports
  ADD CONSTRAINT barrier_reports_status_check CHECK (status IN
    ('submitted','under_review','evidence_needed','verified','rejected','inconclusive','resolved'));

-- Review decisions: add inconclusive
ALTER TABLE public.review_decisions DROP CONSTRAINT IF EXISTS review_decisions_decision_check;
ALTER TABLE public.review_decisions
  ADD CONSTRAINT review_decisions_decision_check CHECK (decision IN
    ('verified','rejected','inconclusive','needs_more_evidence','escalated'));

-- Cases: owner
ALTER TABLE public.barrier_cases
  ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES public.profiles(id);

-- Assistance requests: assignee, follow-up notes, wider statuses
ALTER TABLE public.assistance_requests
  ADD COLUMN IF NOT EXISTS assigned_to uuid REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS follow_up_notes text;

ALTER TABLE public.assistance_requests DROP CONSTRAINT IF EXISTS assistance_requests_status_check;
ALTER TABLE public.assistance_requests
  ADD CONSTRAINT assistance_requests_status_check CHECK (status IN
    ('received','reviewing','contact_needed','info_provided','in_progress','fulfilled','closed'));

-- Observations: record who reviewed and when
ALTER TABLE public.accessibility_observations
  ADD COLUMN IF NOT EXISTS reviewed_by uuid REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_reports_status   ON public.barrier_reports(status);
CREATE INDEX IF NOT EXISTS idx_reports_created  ON public.barrier_reports(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_pu       ON public.barrier_reports(polling_unit_id);
CREATE INDEX IF NOT EXISTS idx_evidence_report  ON public.evidence(report_id);
CREATE INDEX IF NOT EXISTS idx_ai_report        ON public.ai_analyses(report_id);
CREATE INDEX IF NOT EXISTS idx_decisions_report ON public.review_decisions(report_id);
CREATE INDEX IF NOT EXISTS idx_events_case      ON public.case_events(case_id);
CREATE INDEX IF NOT EXISTS idx_obs_assessment   ON public.accessibility_observations(assessment_id);

-- =========================================================
-- PART 2: staff check + audit log
-- =========================================================

CREATE OR REPLACE FUNCTION public.is_staff()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role IN ('reviewer','admin')
  );
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin'
  );
$$;

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES public.profiles(id),
  action text NOT NULL,            -- INSERT / UPDATE / DELETE
  entity_type text NOT NULL,       -- table name
  entity_id uuid,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_entity  ON public.audit_logs(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_created ON public.audit_logs(created_at DESC);

-- Generic trigger: logs only actions done by signed-in staff (bot/service-role writes are skipped)
CREATE OR REPLACE FUNCTION public.log_audit()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  rec jsonb;
  old_rec jsonb;
  rid uuid;
BEGIN
  IF NOT public.is_staff() THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP = 'DELETE' THEN
    rec := to_jsonb(OLD);
    rid := (rec->>'id')::uuid;
    INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, details)
    VALUES (auth.uid(), TG_OP, TG_TABLE_NAME, rid, jsonb_build_object('old', rec));
    RETURN OLD;
  ELSIF TG_OP = 'UPDATE' THEN
    rec := to_jsonb(NEW);
    old_rec := to_jsonb(OLD);
    rid := (rec->>'id')::uuid;
    -- store only changed fields
    INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, details)
    VALUES (auth.uid(), TG_OP, TG_TABLE_NAME, rid, jsonb_build_object(
      'changed', (SELECT COALESCE(jsonb_object_agg(k, jsonb_build_object('from', old_rec->k, 'to', rec->k)), '{}'::jsonb)
                  FROM jsonb_object_keys(rec) k WHERE rec->k IS DISTINCT FROM old_rec->k)
    ));
    RETURN NEW;
  ELSE
    rec := to_jsonb(NEW);
    rid := (rec->>'id')::uuid;
    INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, details)
    VALUES (auth.uid(), TG_OP, TG_TABLE_NAME, rid, jsonb_build_object('new', rec));
    RETURN NEW;
  END IF;
END;
$$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'barrier_reports','review_decisions','barrier_cases','case_events',
    'assistance_requests','accessibility_assessments','accessibility_observations','polling_units'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_audit_%1$s ON public.%1$s', t);
    EXECUTE format('CREATE TRIGGER trg_audit_%1$s AFTER INSERT OR UPDATE OR DELETE ON public.%1$s FOR EACH ROW EXECUTE FUNCTION public.log_audit()', t);
  END LOOP;
END $$;

-- =========================================================
-- PART 3: workflow functions (atomic, staff-only)
-- =========================================================

-- Human review decision -> updates report status. The AI never calls this.
CREATE OR REPLACE FUNCTION public.record_review_decision(
  p_report_id uuid, p_decision text, p_notes text
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  new_id uuid;
  new_status text;
BEGIN
  IF NOT public.is_staff() THEN RAISE EXCEPTION 'Not authorised'; END IF;
  IF p_decision NOT IN ('verified','rejected','inconclusive','needs_more_evidence','escalated') THEN
    RAISE EXCEPTION 'Invalid decision';
  END IF;
  IF p_decision IN ('rejected','inconclusive','escalated') AND COALESCE(btrim(p_notes),'') = '' THEN
    RAISE EXCEPTION 'A reason is required for this decision';
  END IF;

  INSERT INTO public.review_decisions(report_id, reviewer_id, decision, notes)
  VALUES (p_report_id, auth.uid(), p_decision, NULLIF(btrim(p_notes),''))
  RETURNING id INTO new_id;

  new_status := CASE p_decision
    WHEN 'verified' THEN 'verified'
    WHEN 'rejected' THEN 'rejected'
    WHEN 'inconclusive' THEN 'inconclusive'
    WHEN 'needs_more_evidence' THEN 'evidence_needed'
    WHEN 'escalated' THEN 'under_review'
  END;

  UPDATE public.barrier_reports
  SET status = new_status,
      priority = CASE WHEN p_decision = 'escalated' THEN 'urgent' ELSE priority END
  WHERE id = p_report_id;

  RETURN new_id;
END;
$$;

-- Assign a report (also moves "submitted" to "under_review")
CREATE OR REPLACE FUNCTION public.assign_report(p_report_id uuid, p_assignee uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.is_staff() THEN RAISE EXCEPTION 'Not authorised'; END IF;
  UPDATE public.barrier_reports
  SET assigned_to = p_assignee,
      status = CASE WHEN status = 'submitted' AND p_assignee IS NOT NULL THEN 'under_review' ELSE status END
  WHERE id = p_report_id;
END;
$$;

CREATE SEQUENCE IF NOT EXISTS public.vb_case_seq START 1;

-- Create a case from a confirmed report
CREATE OR REPLACE FUNCTION public.create_case_from_report(p_report_id uuid, p_corrective_action text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  r public.barrier_reports%ROWTYPE;
  new_id uuid;
BEGIN
  IF NOT public.is_staff() THEN RAISE EXCEPTION 'Not authorised'; END IF;
  SELECT * INTO r FROM public.barrier_reports WHERE id = p_report_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Report not found'; END IF;
  IF r.status <> 'verified' THEN RAISE EXCEPTION 'Only a verified report can become a case'; END IF;
  IF EXISTS (SELECT 1 FROM public.barrier_cases WHERE report_id = p_report_id AND status IN ('open','in_progress')) THEN
    RAISE EXCEPTION 'An open case already exists for this report';
  END IF;

  INSERT INTO public.barrier_cases(case_reference, report_id, status, corrective_action, owner_id)
  VALUES ('VB-C-' || lpad(nextval('public.vb_case_seq')::text, 5, '0'), p_report_id, 'open',
          NULLIF(btrim(p_corrective_action),''), auth.uid())
  RETURNING id INTO new_id;

  INSERT INTO public.case_events(case_id, event_type, details, actor_id)
  VALUES (new_id, 'created', jsonb_build_object('report_reference', r.reference_code), auth.uid());

  RETURN new_id;
END;
$$;

-- Add a timeline event to a case.
-- event_type: note | action_taken | external_referral | followup_evidence_requested | resolution_verified | assigned
CREATE OR REPLACE FUNCTION public.case_add_event(p_case_id uuid, p_event_type text, p_details jsonb)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE new_id uuid;
BEGIN
  IF NOT public.is_staff() THEN RAISE EXCEPTION 'Not authorised'; END IF;
  IF p_event_type NOT IN ('note','action_taken','external_referral','followup_evidence_requested','resolution_verified','assigned') THEN
    RAISE EXCEPTION 'Invalid event type';
  END IF;
  IF p_event_type = 'external_referral'
     AND (COALESCE(btrim(p_details->>'organisation'),'') = '' OR COALESCE(btrim(p_details->>'how_contacted'),'') = '') THEN
    RAISE EXCEPTION 'External referral needs the organisation and how they were contacted';
  END IF;

  INSERT INTO public.case_events(case_id, event_type, details, actor_id)
  VALUES (p_case_id, p_event_type, COALESCE(p_details,'{}'::jsonb), auth.uid())
  RETURNING id INTO new_id;

  -- move an open case into progress once work is recorded
  IF p_event_type IN ('action_taken','external_referral','followup_evidence_requested') THEN
    UPDATE public.barrier_cases SET status = 'in_progress' WHERE id = p_case_id AND status = 'open';
  END IF;
  RETURN new_id;
END;
$$;

-- Change case status. Resolving/closing needs a written reason.
CREATE OR REPLACE FUNCTION public.case_set_status(p_case_id uuid, p_status text, p_reason text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE c public.barrier_cases%ROWTYPE;
BEGIN
  IF NOT public.is_staff() THEN RAISE EXCEPTION 'Not authorised'; END IF;
  IF p_status NOT IN ('open','in_progress','resolved','closed') THEN RAISE EXCEPTION 'Invalid status'; END IF;
  IF p_status IN ('resolved','closed') AND COALESCE(btrim(p_reason),'') = '' THEN
    RAISE EXCEPTION 'A reason is required to resolve or close a case';
  END IF;
  SELECT * INTO c FROM public.barrier_cases WHERE id = p_case_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Case not found'; END IF;

  UPDATE public.barrier_cases
  SET status = p_status,
      resolution = CASE WHEN p_status IN ('resolved','closed') THEN btrim(p_reason) ELSE resolution END,
      resolved_at = CASE WHEN p_status IN ('resolved','closed') THEN now() ELSE NULL END
  WHERE id = p_case_id;

  INSERT INTO public.case_events(case_id, event_type, details, actor_id)
  VALUES (p_case_id, 'status_changed',
          jsonb_build_object('from', c.status, 'to', p_status, 'reason', NULLIF(btrim(p_reason),'')), auth.uid());

  IF p_status = 'resolved' AND c.report_id IS NOT NULL THEN
    UPDATE public.barrier_reports SET status = 'resolved' WHERE id = c.report_id;
  END IF;
END;
$$;

-- Change who owns a case (logged on the case timeline)
CREATE OR REPLACE FUNCTION public.case_assign(p_case_id uuid, p_owner uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.is_staff() THEN RAISE EXCEPTION 'Not authorised'; END IF;
  UPDATE public.barrier_cases SET owner_id = p_owner WHERE id = p_case_id;
  INSERT INTO public.case_events(case_id, event_type, details, actor_id)
  VALUES (p_case_id, 'assigned', jsonb_build_object('owner_id', p_owner), auth.uid());
END;
$$;

GRANT EXECUTE ON FUNCTION
  public.case_assign(uuid, uuid),
  public.is_staff(), public.is_admin(),
  public.record_review_decision(uuid, text, text),
  public.assign_report(uuid, uuid),
  public.create_case_from_report(uuid, text),
  public.case_add_event(uuid, text, jsonb),
  public.case_set_status(uuid, text, text)
TO authenticated;


-- =========================================================
-- PART 3b: WhatsApp human-takeover flag
-- Your bot must check wa_conversations.human_takeover and skip auto-replies while it is true.
-- =========================================================
ALTER TABLE public.wa_conversations
  ADD COLUMN IF NOT EXISTS human_takeover boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS taken_over_by uuid REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS taken_over_at timestamptz;

CREATE OR REPLACE FUNCTION public.conversation_set_takeover(p_conversation_id uuid, p_on boolean)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE old_on boolean;
BEGIN
  IF NOT public.is_staff() THEN RAISE EXCEPTION 'Not authorised'; END IF;
  SELECT human_takeover INTO old_on FROM public.wa_conversations WHERE id = p_conversation_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conversation not found'; END IF;
  UPDATE public.wa_conversations
  SET human_takeover = p_on,
      taken_over_by = CASE WHEN p_on THEN auth.uid() ELSE NULL END,
      taken_over_at = CASE WHEN p_on THEN now() ELSE NULL END
  WHERE id = p_conversation_id;
  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, details)
  VALUES (auth.uid(), 'UPDATE', 'wa_conversations', p_conversation_id,
          jsonb_build_object('changed', jsonb_build_object('human_takeover', jsonb_build_object('from', old_on, 'to', p_on))));
END;
$$;
GRANT EXECUTE ON FUNCTION public.conversation_set_takeover(uuid, boolean) TO authenticated;

-- =========================================================
-- PART 3c: attribution for dashboard replies + realtime
-- =========================================================
ALTER TABLE public.wa_messages
  ADD COLUMN IF NOT EXISTS sent_by uuid REFERENCES public.profiles(id);

-- Live updates in the dashboard (Realtime respects the staff_select policies below)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wa_messages','wa_conversations','barrier_reports','assistance_requests'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    END IF;
  END LOOP;
END $$;

-- =========================================================
-- PART 4: staff policies (additive; they only grant access to reviewers/admins)
-- =========================================================

DO $$
DECLARE t text;
BEGIN
  -- read access for staff
  FOREACH t IN ARRAY ARRAY[
    'profiles','polling_units','accessibility_assessments','accessibility_observations',
    'barrier_reports','evidence','ai_analyses','review_decisions','barrier_cases','case_events',
    'assistance_requests','wa_conversations','wa_messages','wa_jobs','audit_logs'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS staff_select ON public.%I', t);
    EXECUTE format('CREATE POLICY staff_select ON public.%I FOR SELECT TO authenticated USING (public.is_staff())', t);
  END LOOP;

  -- write access for staff on records they maintain directly
  FOREACH t IN ARRAY ARRAY[
    'polling_units','accessibility_assessments','accessibility_observations','assistance_requests','barrier_reports'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS staff_update ON public.%I', t);
    EXECUTE format('CREATE POLICY staff_update ON public.%I FOR UPDATE TO authenticated USING (public.is_staff()) WITH CHECK (public.is_staff())', t);
  END LOOP;

  FOREACH t IN ARRAY ARRAY['polling_units','accessibility_assessments','accessibility_observations'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS staff_insert ON public.%I', t);
    EXECUTE format('CREATE POLICY staff_insert ON public.%I FOR INSERT TO authenticated WITH CHECK (public.is_staff())', t);
  END LOOP;
END $$;

-- Only admins may change roles
DROP POLICY IF EXISTS admin_update_profiles ON public.profiles;
CREATE POLICY admin_update_profiles ON public.profiles FOR UPDATE TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

-- =========================================================
-- PART 5: lock down private data (READ BEFORE RUNNING)
-- =========================================================
-- Your bot and Edge Functions use the service-role key, which bypasses RLS, so enabling RLS does not break them.
-- Your PUBLIC website (anon/citizen key) may rely on tables having no RLS. Check it first, then run these.
-- Without RLS, anyone with the anon key can read these tables:
--
-- ALTER TABLE public.wa_conversations          ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE public.wa_messages               ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE public.wa_jobs                   ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE public.review_decisions          ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE public.barrier_cases             ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE public.case_events               ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE public.audit_logs                ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE public.evidence                  ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE public.ai_analyses               ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE public.barrier_reports           ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE public.assistance_requests       ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE public.profiles                  ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE public.accessibility_assessments ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE public.accessibility_observations ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE public.polling_units             ENABLE ROW LEVEL SECURITY;
--
-- Also make sure the evidence storage bucket is PRIVATE; the dashboard reads it with signed URLs.
-- Make yourself an admin (replace the email):
-- UPDATE public.profiles SET role = 'admin' WHERE id = (SELECT id FROM auth.users WHERE email = 'you@example.com');


-- =========================================================
-- PART 3d (v4): takeover expires after 1 minute of admin inactivity, team roles, profile name
-- Bot rule: skip auto-replies ONLY while  human_takeover = true AND takeover_expires_at > now().
-- =========================================================
ALTER TABLE public.wa_conversations ADD COLUMN IF NOT EXISTS takeover_expires_at timestamptz;

DROP FUNCTION IF EXISTS public.conversation_set_takeover(uuid, boolean);
CREATE OR REPLACE FUNCTION public.conversation_set_takeover(p_conversation_id uuid, p_on boolean, p_seconds int DEFAULT 60)
RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE old_on boolean; exp timestamptz;
BEGIN
  IF NOT public.is_staff() THEN RAISE EXCEPTION 'Not authorised'; END IF;
  SELECT human_takeover INTO old_on FROM public.wa_conversations WHERE id = p_conversation_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conversation not found'; END IF;
  exp := CASE WHEN p_on THEN now() + make_interval(secs => GREATEST(p_seconds, 10)) ELSE NULL END;
  UPDATE public.wa_conversations
  SET human_takeover = p_on,
      takeover_expires_at = exp,
      taken_over_by = CASE WHEN p_on THEN auth.uid() ELSE NULL END,
      taken_over_at = CASE WHEN p_on THEN now() ELSE NULL END
  WHERE id = p_conversation_id;
  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, details)
  VALUES (auth.uid(), 'UPDATE', 'wa_conversations', p_conversation_id,
          jsonb_build_object('changed', jsonb_build_object('human_takeover', jsonb_build_object('from', old_on, 'to', p_on))));
  RETURN exp;
END;
$$;
GRANT EXECUTE ON FUNCTION public.conversation_set_takeover(uuid, boolean, int) TO authenticated;

-- Called while the admin is active (typing, sending). Pushes the expiry forward.
CREATE OR REPLACE FUNCTION public.conversation_takeover_touch(p_conversation_id uuid, p_seconds int DEFAULT 60)
RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE exp timestamptz;
BEGIN
  IF NOT public.is_staff() THEN RAISE EXCEPTION 'Not authorised'; END IF;
  exp := now() + make_interval(secs => GREATEST(p_seconds, 10));
  UPDATE public.wa_conversations SET takeover_expires_at = exp
  WHERE id = p_conversation_id AND human_takeover AND takeover_expires_at > now();
  RETURN exp;
END;
$$;
GRANT EXECUTE ON FUNCTION public.conversation_takeover_touch(uuid, int) TO authenticated;

-- Hands expired chats back to the bot. The dashboard calls it; you can also schedule it (below).
CREATE OR REPLACE FUNCTION public.expire_takeovers()
RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE n int;
BEGIN
  UPDATE public.wa_conversations
  SET human_takeover = false, takeover_expires_at = NULL, taken_over_by = NULL, taken_over_at = NULL
  WHERE human_takeover AND (takeover_expires_at IS NULL OR takeover_expires_at <= now());
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;
GRANT EXECUTE ON FUNCTION public.expire_takeovers() TO authenticated;

-- Optional: run every minute (needs the pg_cron extension; skipped quietly if unavailable)
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_cron;
  PERFORM cron.schedule('vb-expire-takeovers', '* * * * *', 'SELECT public.expire_takeovers()');
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron not enabled. The bot should check takeover_expires_at itself (see SETUP.md).';
END $$;

-- Team page: admins change roles (cannot change their own); anyone staff can rename themselves
CREATE OR REPLACE FUNCTION public.set_staff_role(p_user uuid, p_role text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Only administrators can change roles'; END IF;
  IF p_user = auth.uid() THEN RAISE EXCEPTION 'You cannot change your own role'; END IF;
  IF p_role NOT IN ('reviewer','admin','citizen') THEN RAISE EXCEPTION 'Invalid role'; END IF;
  UPDATE public.profiles SET role = p_role WHERE id = p_user;
  IF NOT FOUND THEN RAISE EXCEPTION 'Account not found'; END IF;
END;
$$;
GRANT EXECUTE ON FUNCTION public.set_staff_role(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_my_profile(p_name text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.is_staff() THEN RAISE EXCEPTION 'Not authorised'; END IF;
  IF COALESCE(btrim(p_name), '') = '' THEN RAISE EXCEPTION 'Enter a name'; END IF;
  UPDATE public.profiles SET full_name = btrim(p_name) WHERE id = auth.uid();
END;
$$;
GRANT EXECUTE ON FUNCTION public.update_my_profile(text) TO authenticated;
