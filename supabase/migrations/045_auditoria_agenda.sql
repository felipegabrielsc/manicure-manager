-- 045: correções da auditoria da agenda. Rode depois da 044.
--
-- 1. Duração gravada no agendamento (appointments.duration_minutes).
--    Antes, a conferência de conflito do site (marcar_horario_site) usava a
--    duração do serviço NOVO para os horários JÁ marcados: um serviço de 3h às 9h,
--    visto por um pedido de 30 min às 11h, virava 9h–9h30 e aceitava encaixe duplo.
--    A duração passa a ficar no próprio agendamento (soma dos serviços, fase 3).
--
-- 2. Link público do resumo (/resumo/...) por token.
--    get_resumo_agendamento(uuid) recebia o id do agendamento, que é BIGINT desde a
--    026: o link do lembrete nunca abria. E aceitar o id sequencial deixaria qualquer
--    pessoa ler nome e serviço de todas as clientes. O link agora usa public_token.

ALTER TABLE appointments ADD COLUMN IF NOT EXISTS duration_minutes integer;

UPDATE appointments a
SET duration_minutes = COALESCE(s.duration_minutes, 60)
FROM services s
WHERE a.duration_minutes IS NULL
  AND s.id::text = a.service_id::text;

UPDATE appointments SET duration_minutes = 60 WHERE duration_minutes IS NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointments_duration_check') THEN
    ALTER TABLE appointments ADD CONSTRAINT appointments_duration_check
      CHECK (duration_minutes IS NULL OR duration_minutes BETWEEN 5 AND 720);
  END IF;
END $$;

-- Agendamento criado por caminho antigo (sem informar duração) pega a do serviço.
CREATE OR REPLACE FUNCTION public._preencher_duracao_agendamento()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.duration_minutes IS NULL THEN
    SELECT COALESCE(s.duration_minutes, 60) INTO NEW.duration_minutes
    FROM services s WHERE s.id::text = NEW.service_id::text;
    NEW.duration_minutes := COALESCE(NEW.duration_minutes, 60);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS appointments_preencher_duracao ON appointments;
CREATE TRIGGER appointments_preencher_duracao
BEFORE INSERT OR UPDATE OF service_id ON appointments
FOR EACH ROW EXECUTE FUNCTION public._preencher_duracao_agendamento();

REVOKE ALL ON FUNCTION public._preencher_duracao_agendamento() FROM PUBLIC, anon, authenticated;

-- Token público do resumo.
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS public_token uuid;
UPDATE appointments SET public_token = gen_random_uuid() WHERE public_token IS NULL;
ALTER TABLE appointments ALTER COLUMN public_token SET DEFAULT gen_random_uuid();
ALTER TABLE appointments ALTER COLUMN public_token SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS appointments_public_token_idx ON appointments (public_token);

CREATE OR REPLACE FUNCTION public.get_resumo_publico(p_token uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row record;
BEGIN
  IF p_token IS NULL THEN
    RETURN jsonb_build_object('ok', false);
  END IF;

  SELECT a.start_time, a.status, a.agreed_price,
         COALESCE(a.duration_minutes, s.duration_minutes, 60) AS duration_minutes,
         split_part(COALESCE(c.name, ''), ' ', 1) AS client_first_name,
         s.name AS service_name,
         p.business_name, p.address
  INTO v_row
  FROM appointments a
  LEFT JOIN clients c ON c.id = a.client_id
  LEFT JOIN services s ON s.id::text = a.service_id::text
  LEFT JOIN profiles p ON p.id = a.user_id
  WHERE a.public_token = p_token;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false);
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'start_time', v_row.start_time,
    'status', v_row.status,
    'agreed_price', v_row.agreed_price,
    'business_name', v_row.business_name,
    'address', v_row.address,
    'clients', jsonb_build_object('name', v_row.client_first_name),
    'services', jsonb_build_object('name', v_row.service_name, 'duration_minutes', v_row.duration_minutes)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_resumo_publico(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_resumo_publico(uuid) TO anon, authenticated;

-- A versão antiga (por id) nunca funcionou com id BIGINT; fecha para não virar
-- leitura por enumeração se alguém trocar o tipo no futuro.
DO $$
BEGIN
  IF to_regprocedure('public.get_resumo_agendamento(uuid)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.get_resumo_agendamento(uuid) FROM PUBLIC, anon, authenticated;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
