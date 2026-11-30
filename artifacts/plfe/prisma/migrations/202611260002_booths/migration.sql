-- Booths and their bookings. A sold booth that nobody invoiced is the single
-- failure this module exists to prevent, so the invoice is raised from the
-- booking and the database refuses a second live booking on the same stand.

CREATE TABLE booth_types (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  event_id uuid NOT NULL,
  code text NOT NULL,
  name text NOT NULL,
  area_sqm numeric(18,4),
  rate numeric(18,4) NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  deleted_at timestamptz,
  UNIQUE(id,company_id),
  UNIQUE(company_id,event_id,code),
  CHECK (code <> '' AND name <> ''),
  CHECK (rate >= 0),
  CHECK (area_sqm IS NULL OR area_sqm > 0)
);
ALTER TABLE booth_types ADD CONSTRAINT booth_types_event_company
  FOREIGN KEY(event_id,company_id) REFERENCES events(id,company_id) ON DELETE RESTRICT;

CREATE TABLE booths (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  event_id uuid NOT NULL,
  booth_type_id uuid,
  number text NOT NULL,
  hall text,
  area_sqm numeric(18,4),
  rate numeric(18,4) NOT NULL,
  notes text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  deleted_at timestamptz,
  UNIQUE(id,company_id),
  UNIQUE(company_id,event_id,number),
  CHECK (number <> ''),
  CHECK (rate >= 0),
  CHECK (area_sqm IS NULL OR area_sqm > 0)
);
ALTER TABLE booths ADD CONSTRAINT booths_event_company
  FOREIGN KEY(event_id,company_id) REFERENCES events(id,company_id) ON DELETE RESTRICT;
ALTER TABLE booths ADD CONSTRAINT booths_type_company
  FOREIGN KEY(booth_type_id,company_id) REFERENCES booth_types(id,company_id) ON DELETE RESTRICT;
CREATE INDEX booths_company_event ON booths(company_id,event_id);
CREATE UNIQUE INDEX booths_company_event_number_ci ON booths(company_id,event_id,lower(number));

CREATE TABLE booth_bookings (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  event_id uuid NOT NULL,
  booth_id uuid NOT NULL,
  party_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'RESERVED' CHECK (status IN ('RESERVED','INVOICED','CANCELLED')),
  rate numeric(18,4) NOT NULL CHECK (rate >= 0),
  discount numeric(18,4) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  agreed_total numeric(18,4) NOT NULL CHECK (agreed_total >= 0),
  reserved_until date,
  invoice_id uuid,
  cancel_reason text,
  notes text,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  deleted_at timestamptz,
  UNIQUE(id,company_id),
  UNIQUE(company_id,invoice_id),
  -- The discount can never exceed the rate, and the agreed total is derived.
  CONSTRAINT booking_total_is_derived CHECK (agreed_total = rate - discount),
  CONSTRAINT booking_discount_within_rate CHECK (discount <= rate),
  -- Invoiced means there is an invoice; reserved means there is not.
  CONSTRAINT booking_invoiced_has_invoice CHECK ((status = 'INVOICED') = (invoice_id IS NOT NULL)),
  CONSTRAINT booking_cancelled_explains_itself
    CHECK (status <> 'CANCELLED' OR (cancel_reason IS NOT NULL AND length(btrim(cancel_reason)) >= 5))
);
ALTER TABLE booth_bookings ADD CONSTRAINT booth_bookings_event_company
  FOREIGN KEY(event_id,company_id) REFERENCES events(id,company_id) ON DELETE RESTRICT;
ALTER TABLE booth_bookings ADD CONSTRAINT booth_bookings_booth_company
  FOREIGN KEY(booth_id,company_id) REFERENCES booths(id,company_id) ON DELETE RESTRICT;
ALTER TABLE booth_bookings ADD CONSTRAINT booth_bookings_party_company
  FOREIGN KEY(party_id,company_id) REFERENCES parties(id,company_id) ON DELETE RESTRICT;
ALTER TABLE booth_bookings ADD CONSTRAINT booth_bookings_invoice_company
  FOREIGN KEY(invoice_id,company_id) REFERENCES invoices(id,company_id) ON DELETE RESTRICT;
CREATE INDEX booth_bookings_company_event ON booth_bookings(company_id,event_id,status);
CREATE INDEX booth_bookings_company_booth ON booth_bookings(company_id,booth_id);

-- One stand, one live booking. Selling the same stand twice is the mistake that
-- costs an organiser its reputation on the morning the expo opens.
CREATE UNIQUE INDEX booth_one_live_booking ON booth_bookings(company_id,booth_id)
  WHERE status <> 'CANCELLED' AND deleted_at IS NULL;

CREATE FUNCTION protect_booth_bookings() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF TG_OP='DELETE' THEN
    IF OLD.status<>'RESERVED' THEN RAISE EXCEPTION 'An invoiced or cancelled booking is permanent'; END IF;
    RETURN OLD;
  END IF;
  IF OLD.status='CANCELLED' THEN RAISE EXCEPTION 'A cancelled booking is permanent; make a new one'; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.company_id IS DISTINCT FROM OLD.company_id
     OR NEW.event_id IS DISTINCT FROM OLD.event_id OR NEW.booth_id IS DISTINCT FROM OLD.booth_id THEN
    RAISE EXCEPTION 'A booking keeps its company, expo and stand';
  END IF;
  IF OLD.status='INVOICED' THEN
    IF NEW.status NOT IN ('INVOICED','CANCELLED') THEN RAISE EXCEPTION 'An invoiced booking is not un-invoiced'; END IF;
    IF NEW.party_id IS DISTINCT FROM OLD.party_id OR NEW.rate IS DISTINCT FROM OLD.rate
       OR NEW.discount IS DISTINCT FROM OLD.discount OR NEW.agreed_total IS DISTINCT FROM OLD.agreed_total
       OR NEW.invoice_id IS DISTINCT FROM OLD.invoice_id THEN
      RAISE EXCEPTION 'An invoiced booking matches its invoice and cannot be repriced';
    END IF;
  END IF;
  RETURN NEW;
END $fn$;
CREATE TRIGGER protect_booth_bookings BEFORE UPDATE OR DELETE ON booth_bookings
FOR EACH ROW EXECUTE FUNCTION protect_booth_bookings();

-- A stand that has ever been booked keeps its number: the invoice names it.
CREATE FUNCTION protect_booths() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF TG_OP='DELETE' THEN
    IF EXISTS(SELECT 1 FROM booth_bookings WHERE booth_id=OLD.id) THEN
      RAISE EXCEPTION 'This stand has been booked; deactivate it instead';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.company_id IS DISTINCT FROM OLD.company_id
     OR NEW.event_id IS DISTINCT FROM OLD.event_id THEN
    RAISE EXCEPTION 'A stand keeps its company and expo';
  END IF;
  IF NEW.number IS DISTINCT FROM OLD.number AND
     EXISTS(SELECT 1 FROM booth_bookings WHERE booth_id=OLD.id AND status<>'CANCELLED') THEN
    RAISE EXCEPTION 'This stand is booked under its number and keeps it';
  END IF;
  RETURN NEW;
END $fn$;
CREATE TRIGGER protect_booths BEFORE UPDATE OR DELETE ON booths
FOR EACH ROW EXECUTE FUNCTION protect_booths();

INSERT INTO permissions(code,description) VALUES
  ('accounts.booth.read','Read booths and bookings'),
  ('accounts.booth.create','Create booths and bookings'),
  ('accounts.booth.update','Update booths and bookings'),
  ('accounts.booth.invoice','Raise invoices from booth bookings'),
  ('accounts.booth.cancel','Cancel booth bookings')
  ON CONFLICT DO NOTHING;
INSERT INTO role_permissions(id,company_id,role_id,permission_code,updated_at)
SELECT gen_random_uuid(),r.company_id,r.id,p.code,now() FROM roles r CROSS JOIN permissions p
WHERE r.is_system AND r.deleted_at IS NULL AND
  ((r.name IN ('Owner','Admin','Accountant') AND p.code IN
      ('accounts.booth.read','accounts.booth.create','accounts.booth.update','accounts.booth.invoice','accounts.booth.cancel')) OR
   (r.name='Viewer' AND p.code='accounts.booth.read'))
ON CONFLICT DO NOTHING;
