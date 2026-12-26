-- Run as the schema owner in a dedicated practice database. The runtime
-- login must be a separate non-owner without elevated privileges.
BEGIN;
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='holdfast_mirror_writer') THEN
    CREATE ROLE holdfast_mirror_writer NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='holdfast_mirror_reader') THEN
    CREATE ROLE holdfast_mirror_reader NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;
-- Set holdfast.partition_mirror = 'on' in this session only for a fresh, large mirror.
DO $$
BEGIN
  IF current_setting('holdfast.partition_mirror',true)='on' AND
     to_regclass('public.holdfast_practice_postings') IS NULL THEN
    CREATE TABLE public.holdfast_practice_postings (
      tx text NOT NULL, leg smallint CHECK (leg IN (0,1)), account text NOT NULL,
      amount bigint NOT NULL, at_ms bigint NOT NULL, PRIMARY KEY(tx,leg)
    ) PARTITION BY HASH (tx);
    FOR i IN 0..3 LOOP
      EXECUTE format('CREATE TABLE public.holdfast_leg_%s PARTITION OF public.holdfast_practice_postings FOR VALUES WITH (MODULUS 4, REMAINDER %s)',i,i);
      EXECUTE format('REVOKE ALL ON public.holdfast_leg_%s FROM PUBLIC, holdfast_mirror_reader, holdfast_mirror_writer',i);
      EXECUTE format('ALTER TABLE public.holdfast_leg_%s ENABLE ROW LEVEL SECURITY',i);
    END LOOP;
  END IF;
END $$;
CREATE TABLE IF NOT EXISTS public.holdfast_practice_postings (
  tx text NOT NULL, leg smallint CHECK (leg IN (0,1)), account text NOT NULL,
  amount bigint NOT NULL, at_ms bigint NOT NULL, PRIMARY KEY(tx,leg)
);
REVOKE ALL ON public.holdfast_practice_postings FROM PUBLIC, holdfast_mirror_writer, holdfast_mirror_reader;
GRANT USAGE ON SCHEMA public TO holdfast_mirror_writer, holdfast_mirror_reader;
GRANT SELECT ON public.holdfast_practice_postings TO holdfast_mirror_reader;
GRANT SELECT, INSERT ON public.holdfast_practice_postings TO holdfast_mirror_writer;
ALTER TABLE public.holdfast_practice_postings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.holdfast_practice_postings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS reconcile_all ON public.holdfast_practice_postings;
DROP POLICY IF EXISTS append_postings ON public.holdfast_practice_postings;
-- The reconciler must see every existing row to detect discrepancies.
CREATE POLICY reconcile_all ON public.holdfast_practice_postings
  FOR SELECT TO holdfast_mirror_writer, holdfast_mirror_reader USING (true);
CREATE POLICY append_postings ON public.holdfast_practice_postings
  FOR INSERT TO holdfast_mirror_writer WITH CHECK (
    (leg=0 AND account LIKE 'wallet:_%') OR
    (leg=1 AND (account LIKE 'contract:_%' OR account='practice:issuance'))
  );
COMMIT;
