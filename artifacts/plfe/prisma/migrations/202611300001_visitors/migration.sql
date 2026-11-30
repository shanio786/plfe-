-- Visitors: who registered for an expo, and whether they came through the gate.
-- The ticket is scanned at the door; the phone number is how somebody who
-- arrives without their ticket is found, which is why one phone registers once
-- per expo and the number is stored in one form.

CREATE TABLE visitors (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  event_id uuid NOT NULL,
  ticket text NOT NULL,
  name text NOT NULL,
  phone text NOT NULL,
  email text,
  city text,
  answers jsonb,
  source text NOT NULL DEFAULT 'WEB' CHECK (source IN ('WEB','GATE','IMPORT')),
  registered_at timestamptz NOT NULL DEFAULT now(),
  checked_in_at timestamptz,
  checked_in_by uuid,
  checked_in_outlet_id uuid,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  UNIQUE(id,company_id),
  UNIQUE(company_id,ticket),
  -- One person, one registration per expo. Without this the gate queue argues.
  UNIQUE(company_id,event_id,phone),
  CHECK (name <> '' AND btrim(name) <> ''),
  -- Stored in E.164 so the gate, the website and a staff member all agree.
  CONSTRAINT visitor_phone_is_e164 CHECK (phone ~ '^\+[1-9][0-9]{7,14}$'),
  CONSTRAINT visitor_ticket_shape CHECK (ticket ~ '^[A-Z0-9-]{6,32}$'),
  -- There is no record of who admitted somebody, or at which gate, without the
  -- time they were admitted.
  CONSTRAINT visitor_checkin_has_a_time
    CHECK (checked_in_at IS NOT NULL OR (checked_in_by IS NULL AND checked_in_outlet_id IS NULL))
);
ALTER TABLE visitors ADD CONSTRAINT visitors_event_company
  FOREIGN KEY(event_id,company_id) REFERENCES events(id,company_id) ON DELETE RESTRICT;
ALTER TABLE visitors ADD CONSTRAINT visitors_outlet_company
  FOREIGN KEY(checked_in_outlet_id,company_id) REFERENCES outlets(id,company_id) ON DELETE RESTRICT;
ALTER TABLE visitors ADD CONSTRAINT visitors_checked_in_by_user
  FOREIGN KEY(checked_in_by) REFERENCES users(id) ON DELETE RESTRICT;
CREATE INDEX visitors_company_event_checkin ON visitors(company_id,event_id,checked_in_at);
CREATE INDEX visitors_company_event_registered ON visitors(company_id,event_id,registered_at);
CREATE INDEX visitors_company_phone ON visitors(company_id,phone);

-- A visitor record is evidence of who was let in. It is never deleted, the
-- ticket never changes hands, and an arrival is recorded once: a second scan
-- reports the first one rather than overwriting it.
CREATE FUNCTION protect_visitors() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Visitor records are kept; they are the record of who came'; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.company_id IS DISTINCT FROM OLD.company_id
     OR NEW.event_id IS DISTINCT FROM OLD.event_id OR NEW.ticket IS DISTINCT FROM OLD.ticket THEN
    RAISE EXCEPTION 'A visitor keeps their expo and their ticket';
  END IF;
  IF OLD.checked_in_at IS NOT NULL AND NEW.checked_in_at IS DISTINCT FROM OLD.checked_in_at THEN
    RAISE EXCEPTION 'This visitor has already been admitted; an arrival is recorded once';
  END IF;
  RETURN NEW;
END $fn$;
CREATE TRIGGER protect_visitors BEFORE UPDATE OR DELETE ON visitors
FOR EACH ROW EXECUTE FUNCTION protect_visitors();

INSERT INTO permissions(code,description) VALUES
  ('accounts.visitor.read','Read expo visitors'),
  ('accounts.visitor.create','Register expo visitors'),
  ('accounts.visitor.checkin','Admit visitors at the gate')
  ON CONFLICT DO NOTHING;
INSERT INTO role_permissions(id,company_id,role_id,permission_code,updated_at)
SELECT gen_random_uuid(),r.company_id,r.id,p.code,now() FROM roles r CROSS JOIN permissions p
WHERE r.is_system AND r.deleted_at IS NULL AND
  ((r.name IN ('Owner','Admin','Accountant') AND p.code IN
      ('accounts.visitor.read','accounts.visitor.create','accounts.visitor.checkin')) OR
   (r.name='Viewer' AND p.code='accounts.visitor.read'))
ON CONFLICT DO NOTHING;
