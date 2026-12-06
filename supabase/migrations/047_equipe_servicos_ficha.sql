-- 047: schema das fases 2, 3 e 4. Rode depois da 046.
--
-- Fase 2 (profissional na agenda): dias de trabalho por profissional, se ela
--   aparece no site, e bloqueio de horário de uma profissional só.
-- Fase 3 (vários serviços e preço variável): serviço ativo/oculto, preço máximo
--   ("a partir de"), e a tabela appointment_services com os itens do atendimento.
-- Fase 4: pausa dentro do serviço (coloração agindo), comissão por serviço e
--   ficha técnica da cliente.
--
-- Tudo é ADD COLUMN IF NOT EXISTS / CREATE TABLE IF NOT EXISTS: rodar de novo não quebra.

-- ===== Fase 2: equipe =====
ALTER TABLE staff_members ADD COLUMN IF NOT EXISTS work_days smallint[] NOT NULL DEFAULT '{0,1,2,3,4,5,6}';
ALTER TABLE staff_members ADD COLUMN IF NOT EXISTS accepts_online boolean NOT NULL DEFAULT true;

-- Bloqueio sem staff_id continua valendo para o salão inteiro.
ALTER TABLE blocked_slots ADD COLUMN IF NOT EXISTS staff_id uuid REFERENCES staff_members(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS blocked_slots_user_staff_idx ON blocked_slots (user_id, staff_id, start_time);
CREATE INDEX IF NOT EXISTS appointments_user_start_idx ON appointments (user_id, start_time);

-- ===== Fase 3: serviços =====
ALTER TABLE services ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;
ALTER TABLE services ADD COLUMN IF NOT EXISTS price_max numeric(10,2);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_price_max_check') THEN
    ALTER TABLE services ADD CONSTRAINT services_price_max_check
      CHECK (price_max IS NULL OR price_max >= COALESCE(default_price, 0));
  END IF;
END $$;

-- Itens do atendimento. appointments.service_id continua sendo o PRIMEIRO serviço
-- (lembretes, retorno, lista de espera e relatórios antigos seguem funcionando);
-- agreed_price e duration_minutes do agendamento são a soma dos itens.
DO $$
DECLARE
  service_type text;
BEGIN
  SELECT format_type(a.atttypid, a.atttypmod) INTO service_type
  FROM pg_attribute a
  WHERE a.attrelid = 'public.services'::regclass AND a.attname = 'id' AND NOT a.attisdropped;

  EXECUTE format($sql$
    CREATE TABLE IF NOT EXISTS appointment_services (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
      appointment_id bigint NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
      service_id %s REFERENCES services(id) ON DELETE SET NULL,
      service_name text NOT NULL,
      price numeric(12,2) NOT NULL DEFAULT 0 CHECK (price >= 0),
      duration_minutes integer NOT NULL DEFAULT 60 CHECK (duration_minutes BETWEEN 5 AND 720),
      position smallint NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  $sql$, service_type);
END $$;

CREATE INDEX IF NOT EXISTS appointment_services_apt_idx ON appointment_services (appointment_id, position);

ALTER TABLE appointment_services ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS appointment_services_workspace ON appointment_services;
CREATE POLICY appointment_services_workspace ON appointment_services
  FOR ALL USING (user_id = public.workspace_id()) WITH CHECK (user_id = public.workspace_id());
REVOKE ALL ON TABLE appointment_services FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE appointment_services TO authenticated;

-- ===== Fase 4: pausa e comissão por serviço =====
-- Pausa: depois de pause_after_minutes, a profissional fica livre por
-- pause_minutes (ex.: coloração agindo) e volta para terminar.
ALTER TABLE services ADD COLUMN IF NOT EXISTS pause_after_minutes integer;
ALTER TABLE services ADD COLUMN IF NOT EXISTS pause_minutes integer;
ALTER TABLE services ADD COLUMN IF NOT EXISTS commission_percent numeric(5,2);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_pause_check') THEN
    ALTER TABLE services ADD CONSTRAINT services_pause_check CHECK (
      (pause_minutes IS NULL OR pause_minutes = 0)
      OR (pause_after_minutes IS NOT NULL AND pause_after_minutes > 0 AND pause_minutes > 0
          AND pause_after_minutes + pause_minutes < COALESCE(duration_minutes, 60))
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_commission_check') THEN
    ALTER TABLE services ADD CONSTRAINT services_commission_check
      CHECK (commission_percent IS NULL OR commission_percent BETWEEN 0 AND 100);
  END IF;
END $$;

-- Pausa copiada para o agendamento (minutos a partir do início).
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS pause_start_minutes integer;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS pause_minutes integer;

-- ===== Fase 4: ficha técnica =====
DO $$
DECLARE
  client_type text;
BEGIN
  SELECT format_type(a.atttypid, a.atttypmod) INTO client_type
  FROM pg_attribute a
  WHERE a.attrelid = 'public.clients'::regclass AND a.attname = 'id' AND NOT a.attisdropped;

  EXECUTE format($sql$
    CREATE TABLE IF NOT EXISTS client_technical_notes (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
      client_id %s NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      appointment_id bigint REFERENCES appointments(id) ON DELETE SET NULL,
      kind text NOT NULL DEFAULT 'observacao'
        CHECK (kind IN ('formula', 'tipo', 'alergia', 'teste', 'observacao')),
      content text NOT NULL CHECK (length(content) BETWEEN 1 AND 2000),
      created_by uuid DEFAULT auth.uid(),
      created_at timestamptz NOT NULL DEFAULT now()
    )
  $sql$, client_type);
END $$;

CREATE INDEX IF NOT EXISTS client_technical_notes_client_idx ON client_technical_notes (client_id, created_at DESC);

ALTER TABLE client_technical_notes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS client_technical_notes_workspace ON client_technical_notes;
CREATE POLICY client_technical_notes_workspace ON client_technical_notes
  FOR ALL USING (user_id = public.workspace_id()) WITH CHECK (user_id = public.workspace_id());
REVOKE ALL ON TABLE client_technical_notes FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE client_technical_notes TO authenticated;

NOTIFY pgrst, 'reload schema';
