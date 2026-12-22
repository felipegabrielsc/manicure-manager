-- 051: conta da cliente com e-mail confirmado, avisos por e-mail, auditoria legível,
-- avaliações de quem foi atendida e site personalizado.
-- Rode DEPOIS da 050. Pode rodar de novo sem perder dados.
--
-- ATENÇÃO, antes de publicar:
--   * o link passa a exigir e-mail confirmado. O Supabase precisa de um SMTP próprio
--     (Authentication -> SMTP), senão os códigos não chegam às clientes;
--   * publique whatsapp-webhook junto: o assistente passa a marcar com a service role.
-- Passo a passo em docs/07-instalacao-deploy.md.
--
-- marcar_horario_site, cancelar/remarcar_pelo_cliente e get_perfil_publico partem da 050;
-- sync_appointment_notifications da 046; os guardas de perfil e workspace da 037.

-- ===== 1. Conta da cliente =====
CREATE TABLE IF NOT EXISTS client_accounts (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  phone text CHECK (phone IS NULL OR char_length(phone) <= 20),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE client_accounts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS client_accounts_own ON client_accounts;
CREATE POLICY client_accounts_own ON client_accounts FOR SELECT USING (user_id = auth.uid());
REVOKE ALL ON TABLE client_accounts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE client_accounts TO authenticated;
GRANT ALL ON TABLE client_accounts TO service_role;

ALTER TABLE appointments ADD COLUMN IF NOT EXISTS client_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS appointments_client_user_idx ON appointments (client_user_id, start_time DESC) WHERE client_user_id IS NOT NULL;

-- Quem está logado, só se o e-mail foi confirmado.
CREATE OR REPLACE FUNCTION public._conta_confirmada()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT u.id FROM auth.users u
  WHERE u.id = auth.uid() AND u.email IS NOT NULL AND u.email_confirmed_at IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION public._conta_confirmada() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.salvar_conta_cliente(p_nome text, p_whatsapp text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public._conta_confirmada();
  v_fone text := regexp_replace(COALESCE(p_whatsapp, ''), '\D', '', 'g');
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'conta', 'reason', 'Confirme seu e-mail primeiro.');
  END IF;
  IF length(btrim(COALESCE(p_nome, ''))) < 2 OR length(v_fone) NOT IN (10, 11) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Nome ou WhatsApp inválido');
  END IF;
  INSERT INTO client_accounts (user_id, name, phone)
  VALUES (v_uid, left(btrim(p_nome), 80), v_fone)
  ON CONFLICT (user_id) DO UPDATE SET name = EXCLUDED.name, phone = EXCLUDED.phone, updated_at = now();
  RETURN jsonb_build_object('ok', true);
END;
$$;
REVOKE ALL ON FUNCTION public.salvar_conta_cliente(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.salvar_conta_cliente(text, text) TO authenticated;

-- LGPD: a cliente apaga a própria conta. Os horários ficam no salão, sem o vínculo.
CREATE OR REPLACE FUNCTION public.excluir_minha_conta()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Entre na sua conta primeiro.');
  END IF;
  IF EXISTS (SELECT 1 FROM profiles WHERE id = v_uid) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Esta conta também é de um salão. Peça a exclusão em Configurações.');
  END IF;
  -- O SET NULL da FK é um UPDATE em appointments: não pode trocar o dono da linha.
  PERFORM set_config('app.rpc_publica', 'on', true);
  DELETE FROM auth.users WHERE id = v_uid;
  RETURN jsonb_build_object('ok', true);
END;
$$;
REVOKE ALL ON FUNCTION public.excluir_minha_conta() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.excluir_minha_conta() TO authenticated;

-- ===== 2. Guardas: conta de cliente não vira salão, horário não muda de dono =====
CREATE OR REPLACE FUNCTION public.protect_profile_sensitive_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF current_setting('app.bypass_profile_guard', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF coalesce(auth.role(), '') = 'service_role' THEN
    RETURN NEW;
  END IF;

  -- Conta de cliente final (051) não é salão: não ganha perfil nem período de
  -- teste, mesmo que exista um trigger em auth.users criando perfil sozinho.
  IF TG_OP = 'INSERT' AND EXISTS (
    SELECT 1 FROM auth.users u
    WHERE u.id = COALESCE(auth.uid(), NEW.id)
      AND u.raw_user_meta_data->>'account_type' = 'cliente'
  ) THEN
    RETURN NULL;
  END IF;

  -- SQL Editor / jobs sem JWT: recuperação manual continua possível.
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.id := auth.uid();
    NEW.is_admin := false;
    NEW.salon_owner_id := NULL;
    -- Só o convite (consumir_convite) libera a conta e o período de teste.
    NEW.is_blocked := true;
    NEW.plan_id := NULL;
    NEW.subscription_status := 'trial';
    NEW.subscription_expires_at := NULL;
    NEW.trial_ends_at := now();
    RETURN NEW;
  END IF;

  -- Nem a dona do salão nem o admin via API PostgREST alteram is_admin / vínculo de equipe.
  IF NEW.is_admin IS DISTINCT FROM OLD.is_admin THEN
    NEW.is_admin := OLD.is_admin;
  END IF;
  IF NEW.salon_owner_id IS DISTINCT FROM OLD.salon_owner_id THEN
    NEW.salon_owner_id := OLD.salon_owner_id;
  END IF;

  IF NOT public.current_user_is_admin() THEN
    IF NEW.is_blocked IS DISTINCT FROM OLD.is_blocked THEN
      NEW.is_blocked := OLD.is_blocked;
    END IF;
    IF NEW.plan_id IS DISTINCT FROM OLD.plan_id THEN
      NEW.plan_id := OLD.plan_id;
    END IF;
    IF NEW.subscription_status IS DISTINCT FROM OLD.subscription_status THEN
      NEW.subscription_status := OLD.subscription_status;
    END IF;
    IF NEW.subscription_expires_at IS DISTINCT FROM OLD.subscription_expires_at THEN
      NEW.subscription_expires_at := OLD.subscription_expires_at;
    END IF;
    IF NEW.trial_ends_at IS DISTINCT FROM OLD.trial_ends_at THEN
      NEW.trial_ends_at := OLD.trial_ends_at;
    END IF;
    IF NEW.id IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'Sem permissão para alterar este perfil';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.force_workspace_user_id()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF coalesce(auth.role(), '') = 'service_role' THEN
    RETURN NEW;
  END IF;
  -- RPC pública (marcar, remarcar, cancelar, lista de espera): a função já gravou o
  -- user_id do salão. Sem isto o horário iria para a conta de quem está logado.
  IF COALESCE(current_setting('app.rpc_publica', true), '') = 'on' AND NEW.user_id IS NOT NULL THEN
    RETURN NEW;
  END IF;
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  NEW.user_id := public.workspace_id();
  RETURN NEW;
END;
$$;

-- ===== 3. Convite só libera a conta depois do e-mail confirmado =====
-- Também cria o perfil quando ele não existe e passa pelo guarda: antes o UPDATE era
-- desfeito por protect_profile_sensitive_fields (is_blocked e trial_ends_at voltavam).
CREATE OR REPLACE FUNCTION public.consumir_convite(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Faça login para usar o convite');
  END IF;
  IF public._conta_confirmada() IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'confirmar_email', 'reason', 'Confirme seu e-mail antes de usar o convite.');
  END IF;

  UPDATE invites
  SET used_at = now(), used_by = v_uid
  WHERE token = trim(p_token) AND used_at IS NULL AND expires_at >= now()
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Convite inválido, expirado ou já usado');
  END IF;

  PERFORM set_config('app.bypass_profile_guard', 'on', true);
  INSERT INTO profiles (id, is_blocked, subscription_status, trial_ends_at, onboarding_done, is_admin)
  VALUES (v_uid, false, 'trial', now() + interval '14 days', false, false)
  ON CONFLICT (id) DO UPDATE
    SET is_blocked = false,
        subscription_status = COALESCE(profiles.subscription_status, 'trial'),
        trial_ends_at = COALESCE(profiles.trial_ends_at, now() + interval '14 days');
  PERFORM set_config('app.bypass_profile_guard', '', true);

  RETURN jsonb_build_object('ok', true, 'kind', 'owner');
END;
$$;
REVOKE ALL ON FUNCTION public.consumir_convite(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.consumir_convite(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.consumir_convite_staff(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v staff_invites%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Faça login para usar o convite');
  END IF;

  IF public._conta_confirmada() IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'confirmar_email', 'reason', 'Confirme seu e-mail antes de usar o convite.');
  END IF;

  SELECT * INTO v FROM staff_invites
  WHERE token = trim(p_token) AND used_at IS NULL AND expires_at >= now();

  IF v.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Convite inválido, expirado ou já usado');
  END IF;

  PERFORM set_config('app.bypass_profile_guard', 'on', true);

  UPDATE staff_invites SET used_at = now(), used_by = v_uid WHERE id = v.id;
  UPDATE staff_members SET auth_user_id = v_uid WHERE id = v.staff_id AND user_id = v.owner_id;

  INSERT INTO profiles (id, salon_owner_id, onboarding_done, is_blocked, subscription_status, is_admin)
  VALUES (v_uid, v.owner_id, true, false, 'active', false)
  ON CONFLICT (id) DO UPDATE
    SET salon_owner_id = EXCLUDED.salon_owner_id,
        onboarding_done = true,
        is_blocked = false,
        is_admin = false;

  RETURN jsonb_build_object('ok', true, 'kind', 'staff');
END;
$$;
REVOKE ALL ON FUNCTION public.consumir_convite_staff(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.consumir_convite_staff(text) TO authenticated;

-- ===== 4. Marcar, cancelar, remarcar e lista de espera =====
CREATE OR REPLACE FUNCTION public.marcar_horario_site(
  p_salon uuid,
  p_servico text,
  p_quando timestamptz,
  p_nome text,
  p_whatsapp text,
  p_cupom text DEFAULT NULL,
  p_staff text DEFAULT NULL,
  p_servicos text[] DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_perfil profiles%ROWTYPE;
  v_ids text[];
  v_id text;
  v_svc record;
  v_pos integer := 0;
  v_first_service appointments.service_id%TYPE;
  v_total_preco numeric := 0;
  v_total_dur integer := 0;
  v_pause_start integer;
  v_pause integer;
  v_itens jsonb := '[]'::jsonb;
  v_item jsonb;
  v_faixa tstzmultirange;
  v_end timestamptz;
  v_dow integer;
  v_staff_id uuid;
  v_staff_name text;
  v_tem_equipe boolean;
  v_cand record;
  v_motivo text;
  v_cupom jsonb;
  v_client_id clients.id%TYPE;
  v_phone_digits text;
  v_preco numeric;
  v_desconto numeric := 0;
  v_apt_id appointments.id%TYPE;
  v_coupon_id uuid;
  v_status text := 'PENDENTE';
  v_prior integer;
  v_limite text;
  v_token uuid;
  v_uid uuid;
BEGIN
  PERFORM set_config('app.rpc_publica', 'on', true);

  -- Quem marca pelo site precisa de conta com e-mail confirmado (051).
  -- O assistente do WhatsApp chama com a service role e fica de fora.
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    v_uid := public._conta_confirmada();
    IF v_uid IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'code', 'conta', 'reason', 'Confirme seu e-mail para marcar o horário.');
    END IF;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_salon::text));

  SELECT * INTO v_perfil FROM profiles WHERE id = p_salon;
  IF v_perfil IS NULL OR v_perfil.booking_active = false THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Agenda fechada');
  END IF;

  IF p_quando IS NULL OR p_quando < now() - interval '1 minute' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Esse horário já passou');
  END IF;

  -- Antecedência mínima e horizonte da agenda (050), configurados pela dona.
  IF p_quando < now() + make_interval(mins => GREATEST(COALESCE(v_perfil.booking_min_notice_minutes, 60), 0)) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Esse horário está muito em cima. Escolha um mais tarde.');
  END IF;
  IF (p_quando AT TIME ZONE 'America/Sao_Paulo')::date
     > (now() AT TIME ZONE 'America/Sao_Paulo')::date + COALESCE(v_perfil.booking_max_days, 60) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'A agenda ainda não abriu para essa data.');
  END IF;

  -- Serviços: lista nova ou o serviço único de sempre. Sem repetição, no máximo 5.
  SELECT array_agg(x ORDER BY ord) INTO v_ids
  FROM (
    SELECT DISTINCT ON (btrim(x)) btrim(x) AS x, ord
    FROM unnest(COALESCE(p_servicos, ARRAY[p_servico])) WITH ORDINALITY AS t(x, ord)
    WHERE btrim(COALESCE(x, '')) <> ''
    ORDER BY btrim(x), ord
  ) d;

  IF v_ids IS NULL OR array_length(v_ids, 1) IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Escolha um serviço');
  END IF;
  IF array_length(v_ids, 1) > 5 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Escolha no máximo 5 serviços');
  END IF;

  FOREACH v_id IN ARRAY v_ids LOOP
    SELECT s.id, s.name, COALESCE(s.default_price, 0) AS price,
           COALESCE(s.duration_minutes, 60) AS dur,
           s.pause_after_minutes, s.pause_minutes
    INTO v_svc
    FROM services s
    WHERE s.user_id = p_salon AND COALESCE(s.active, true) AND s.id::text = v_id;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'Serviço inválido');
    END IF;

    IF v_pos = 0 THEN
      v_first_service := v_svc.id;
    END IF;
    IF v_pause IS NULL AND COALESCE(v_svc.pause_minutes, 0) > 0 AND COALESCE(v_svc.pause_after_minutes, 0) > 0 THEN
      v_pause_start := v_total_dur + v_svc.pause_after_minutes;
      v_pause := v_svc.pause_minutes;
    END IF;

    v_itens := v_itens || jsonb_build_object(
      'service_id', v_svc.id::text, 'name', v_svc.name,
      'price', v_svc.price, 'dur', v_svc.dur, 'pos', v_pos
    );
    v_total_preco := v_total_preco + v_svc.price;
    v_total_dur := v_total_dur + v_svc.dur;
    v_pos := v_pos + 1;
  END LOOP;

  IF v_total_dur > 720 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Atendimento longo demais para um horário só');
  END IF;

  v_phone_digits := regexp_replace(COALESCE(p_whatsapp, ''), '\D', '', 'g');
  IF length(v_phone_digits) < 10 OR length(trim(COALESCE(p_nome, ''))) < 2 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Nome ou WhatsApp inválido');
  END IF;

  v_limite := public.limite_pedido_publico(p_salon, v_phone_digits);
  IF v_limite IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', v_limite);
  END IF;

  IF EXISTS (
    SELECT 1 FROM appointments a
    JOIN clients c ON c.id = a.client_id
    WHERE a.user_id = p_salon
      AND a.status = 'PENDENTE'
      AND (regexp_replace(c.phone, '\D', '', 'g') = v_phone_digits OR a.client_user_id = v_uid)
  ) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Você já tem um agendamento pendente.');
  END IF;

  v_end := p_quando + make_interval(mins => v_total_dur);
  v_faixa := public._faixa_ocupada(p_quando, v_total_dur, v_pause_start, v_pause);
  v_dow := EXTRACT(DOW FROM p_quando AT TIME ZONE 'America/Sao_Paulo');

  v_motivo := public._fora_do_expediente(p_salon, p_quando, v_end);
  IF v_motivo IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', v_motivo);
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM staff_members
    WHERE user_id = p_salon AND COALESCE(active, true) AND COALESCE(accepts_online, true)
  ) INTO v_tem_equipe;

  IF NULLIF(btrim(COALESCE(p_staff, '')), '') IS NOT NULL THEN
    SELECT sm.id, sm.name INTO v_staff_id, v_staff_name
    FROM staff_members sm
    WHERE sm.user_id = p_salon AND sm.id::text = btrim(p_staff)
      AND COALESCE(sm.active, true) AND COALESCE(sm.accepts_online, true)
      AND v_dow = ANY (COALESCE(sm.work_days, '{0,1,2,3,4,5,6}'::smallint[]));
    IF v_staff_id IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'Essa profissional não atende neste dia');
    END IF;
    v_motivo := public._conflito_agenda(p_salon, v_staff_id, v_faixa);
    IF v_motivo IS NOT NULL THEN
      RETURN jsonb_build_object('ok', false, 'reason', v_motivo);
    END IF;
  ELSIF v_tem_equipe THEN
    -- "Qualquer uma": a livre com menos atendimentos no dia.
    FOR v_cand IN
      SELECT sm.id, sm.name
      FROM staff_members sm
      WHERE sm.user_id = p_salon
        AND COALESCE(sm.active, true) AND COALESCE(sm.accepts_online, true)
        AND v_dow = ANY (COALESCE(sm.work_days, '{0,1,2,3,4,5,6}'::smallint[]))
      ORDER BY (
        SELECT COUNT(*) FROM appointments a
        WHERE a.user_id = p_salon AND a.staff_id = sm.id
          AND a.status IN ('AGENDADO', 'PENDENTE')
          AND (a.start_time AT TIME ZONE 'America/Sao_Paulo')::date = (p_quando AT TIME ZONE 'America/Sao_Paulo')::date
      ), sm.name
    LOOP
      IF public._conflito_agenda(p_salon, v_cand.id, v_faixa) IS NULL THEN
        v_staff_id := v_cand.id;
        v_staff_name := v_cand.name;
        EXIT;
      END IF;
    END LOOP;
    IF v_staff_id IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'Horário ocupado');
    END IF;
  ELSE
    v_motivo := public._conflito_agenda(p_salon, NULL, v_faixa);
    IF v_motivo IS NOT NULL THEN
      RETURN jsonb_build_object('ok', false, 'reason', v_motivo);
    END IF;
  END IF;

  v_preco := v_total_preco;

  IF p_cupom IS NOT NULL AND length(trim(p_cupom)) > 0 THEN
    v_cupom := public.validar_cupom(p_salon, p_cupom);
    IF COALESCE(v_cupom->>'valid', 'false') <> 'true' THEN
      RETURN jsonb_build_object('ok', false, 'reason', COALESCE(v_cupom->>'reason', 'Cupom inválido'));
    END IF;
    BEGIN
      v_coupon_id := NULLIF(trim(v_cupom->>'coupon_id'), '')::uuid;
    EXCEPTION WHEN others THEN
      v_coupon_id := NULL;
    END;
    IF v_cupom->>'discount_type' = 'percent' THEN
      v_desconto := LEAST(v_preco, v_preco * (COALESCE((v_cupom->>'discount_value')::numeric, 0) / 100));
    ELSE
      v_desconto := LEAST(v_preco, COALESCE((v_cupom->>'discount_value')::numeric, 0));
    END IF;
    v_desconto := round(v_desconto, 2);
    v_preco := GREATEST(0, v_preco - v_desconto);

    UPDATE coupons
    SET uses_count = COALESCE(uses_count, 0) + 1
    WHERE id = v_coupon_id
      AND (max_uses IS NULL OR COALESCE(uses_count, 0) < max_uses);

    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'Cupom esgotado');
    END IF;
  END IF;

  SELECT id INTO v_client_id FROM clients
  WHERE user_id = p_salon
    AND regexp_replace(phone, '\D', '', 'g') = v_phone_digits
  LIMIT 1;

  IF v_client_id IS NULL THEN
    INSERT INTO clients (name, phone, type, user_id)
    VALUES (trim(p_nome), p_whatsapp, 'AVULSO', p_salon)
    RETURNING id INTO v_client_id;
  END IF;

  IF COALESCE(v_perfil.auto_confirm_public, false) THEN
    IF COALESCE(v_perfil.review_first_visit, true) THEN
      SELECT COUNT(*) INTO v_prior FROM appointments
      WHERE user_id = p_salon AND client_id = v_client_id AND status = 'CONCLUIDO';
      IF v_prior > 0 THEN
        v_status := 'AGENDADO';
      END IF;
    ELSE
      v_status := 'AGENDADO';
    END IF;
  END IF;

  INSERT INTO appointments (
    client_id, service_id, start_time, agreed_price, status, user_id, coupon_id,
    discount_applied, staff_id, duration_minutes, pause_start_minutes, pause_minutes, client_user_id
  ) VALUES (
    v_client_id, v_first_service, p_quando, v_preco, v_status, p_salon, v_coupon_id,
    v_desconto, v_staff_id, v_total_dur, v_pause_start, v_pause, v_uid
  )
  RETURNING id, public_token INTO v_apt_id, v_token;

  FOR v_item IN SELECT * FROM jsonb_array_elements(v_itens) LOOP
    INSERT INTO appointment_services (user_id, appointment_id, service_id, service_name, price, duration_minutes, position)
    SELECT p_salon, v_apt_id, s.id, v_item->>'name', (v_item->>'price')::numeric,
           (v_item->>'dur')::integer, (v_item->>'pos')::smallint
    FROM services s
    WHERE s.user_id = p_salon AND s.id::text = v_item->>'service_id';
  END LOOP;

  IF v_uid IS NOT NULL THEN
    INSERT INTO client_accounts (user_id, name, phone)
    VALUES (v_uid, left(btrim(p_nome), 80), v_phone_digits)
    ON CONFLICT (user_id) DO UPDATE SET name = EXCLUDED.name, phone = EXCLUDED.phone, updated_at = now();
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'appointment_id', v_apt_id,
    'whatsapp', v_perfil.whatsapp,
    'price', v_preco,
    'status', v_status,
    'staff_name', v_staff_name,
    'public_token', v_token
  );
EXCEPTION
  WHEN others THEN
    RAISE LOG 'marcar_horario_site falhou: % (%)', SQLERRM, SQLSTATE;
    RETURN jsonb_build_object('ok', false, 'reason', 'Não foi possível agendar agora. Tente de novo em instantes.');
END;
$$;
REVOKE ALL ON FUNCTION public.marcar_horario_site(uuid, text, timestamptz, text, text, text, text, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.marcar_horario_site(uuid, text, timestamptz, text, text, text, text, text[]) TO anon, authenticated, service_role;

-- RPCs antigas de pedido, sem uso no site: aceitavam visitante sem conta.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure::text AS sig
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN ('solicitar_horario_publico', 'pedir_horario')
  LOOP
    EXECUTE 'REVOKE ALL ON FUNCTION ' || r.sig || ' FROM PUBLIC, anon, authenticated';
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.cancelar_pelo_cliente(p_token uuid, p_motivo text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_apt record;
  v_motivo text;
BEGIN
  -- A linha é do salão, não de quem está logado (ver force_workspace_user_id).
  PERFORM set_config('app.rpc_publica', 'on', true);

  IF p_token IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Link inválido');
  END IF;

  SELECT a.id, a.user_id, a.status, a.start_time, a.client_changes, p.client_cancel_min_hours
  INTO v_apt
  FROM appointments a
  JOIN profiles p ON p.id = a.user_id
  WHERE a.public_token = p_token
  FOR UPDATE OF a;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Link inválido');
  END IF;

  v_motivo := public._cliente_nao_pode_mudar(v_apt.status, v_apt.start_time, 0::smallint, v_apt.client_cancel_min_hours);
  IF v_motivo IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', v_motivo);
  END IF;

  UPDATE appointments
  SET status = 'CANCELADO',
      cancellation_reason = left('Cancelado pela cliente' ||
        COALESCE(': ' || NULLIF(btrim(p_motivo), ''), ''), 300),
      client_changes = client_changes + 1
  WHERE id = v_apt.id;

  RETURN jsonb_build_object('ok', true);
EXCEPTION
  WHEN others THEN
    RAISE LOG 'cancelar_pelo_cliente falhou: % (%)', SQLERRM, SQLSTATE;
    RETURN jsonb_build_object('ok', false, 'reason', 'Não foi possível cancelar agora. Tente de novo.');
END;
$$;

CREATE OR REPLACE FUNCTION public.remarcar_pelo_cliente(p_token uuid, p_quando timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_apt record;
  v_salon uuid;
  v_perfil profiles%ROWTYPE;
  v_motivo text;
  v_dur integer;
  v_faixa tstzmultirange;
  v_dow integer;
  v_staff uuid;
  v_staff_name text;
  v_cand record;
  v_tem_equipe boolean;
  v_status text;
BEGIN
  -- A linha é do salão, não de quem está logado (ver force_workspace_user_id).
  PERFORM set_config('app.rpc_publica', 'on', true);

  IF p_token IS NULL OR p_quando IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Link inválido');
  END IF;

  SELECT user_id INTO v_salon FROM appointments WHERE public_token = p_token;
  IF v_salon IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Link inválido');
  END IF;

  -- Mesmo lock da marcação pelo site: duas pessoas não pegam o mesmo horário.
  PERFORM pg_advisory_xact_lock(hashtext(v_salon::text));

  SELECT a.*, COALESCE(a.duration_minutes, s.duration_minutes, 60) AS dur
  INTO v_apt
  FROM appointments a
  LEFT JOIN services s ON s.id::text = a.service_id::text
  WHERE a.public_token = p_token
  FOR UPDATE OF a;

  SELECT * INTO v_perfil FROM profiles WHERE id = v_apt.user_id;
  IF v_perfil IS NULL OR COALESCE(v_perfil.booking_active, true) = false THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'A agenda online está fechada. Fale com o salão.');
  END IF;

  v_motivo := public._cliente_nao_pode_mudar(v_apt.status, v_apt.start_time, v_apt.client_changes, v_perfil.client_cancel_min_hours);
  IF v_motivo IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', v_motivo);
  END IF;

  IF p_quando < now() + make_interval(mins => GREATEST(COALESCE(v_perfil.booking_min_notice_minutes, 60), 0)) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Esse horário está muito em cima. Escolha um mais tarde.');
  END IF;
  IF (p_quando AT TIME ZONE 'America/Sao_Paulo')::date
     > (now() AT TIME ZONE 'America/Sao_Paulo')::date + COALESCE(v_perfil.booking_max_days, 60) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'A agenda ainda não abriu para essa data.');
  END IF;

  v_dur := v_apt.dur;
  v_faixa := public._faixa_ocupada(p_quando, v_dur, v_apt.pause_start_minutes, v_apt.pause_minutes);
  v_dow := EXTRACT(DOW FROM p_quando AT TIME ZONE 'America/Sao_Paulo');

  v_motivo := public._fora_do_expediente(v_apt.user_id, p_quando, p_quando + make_interval(mins => v_dur));
  IF v_motivo IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', v_motivo);
  END IF;

  IF v_apt.staff_id IS NOT NULL THEN
    SELECT sm.id, sm.name INTO v_staff, v_staff_name
    FROM staff_members sm
    WHERE sm.id = v_apt.staff_id AND COALESCE(sm.active, true)
      AND v_dow = ANY (COALESCE(sm.work_days, '{0,1,2,3,4,5,6}'::smallint[]));
    IF v_staff IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'A profissional não atende neste dia.');
    END IF;
    v_motivo := public._conflito_agenda(v_apt.user_id, v_staff, v_faixa, v_apt.id);
    IF v_motivo IS NOT NULL THEN
      RETURN jsonb_build_object('ok', false, 'reason', v_motivo);
    END IF;
  ELSE
    SELECT EXISTS (
      SELECT 1 FROM staff_members
      WHERE user_id = v_apt.user_id AND COALESCE(active, true) AND COALESCE(accepts_online, true)
    ) INTO v_tem_equipe;

    IF v_tem_equipe THEN
      FOR v_cand IN
        SELECT sm.id, sm.name FROM staff_members sm
        WHERE sm.user_id = v_apt.user_id
          AND COALESCE(sm.active, true) AND COALESCE(sm.accepts_online, true)
          AND v_dow = ANY (COALESCE(sm.work_days, '{0,1,2,3,4,5,6}'::smallint[]))
        ORDER BY sm.name
      LOOP
        IF public._conflito_agenda(v_apt.user_id, v_cand.id, v_faixa, v_apt.id) IS NULL THEN
          v_staff := v_cand.id;
          v_staff_name := v_cand.name;
          EXIT;
        END IF;
      END LOOP;
      IF v_staff IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'Horário ocupado');
      END IF;
    ELSE
      v_motivo := public._conflito_agenda(v_apt.user_id, NULL, v_faixa, v_apt.id);
      IF v_motivo IS NOT NULL THEN
        RETURN jsonb_build_object('ok', false, 'reason', v_motivo);
      END IF;
    END IF;
  END IF;

  v_status := CASE
    WHEN v_apt.status = 'AGENDADO' AND COALESCE(v_perfil.auto_confirm_public, false) THEN 'AGENDADO'
    ELSE 'PENDENTE'
  END;

  UPDATE appointments
  SET start_time = p_quando,
      staff_id = v_staff,
      status = v_status,
      client_changes = client_changes + 1
  WHERE id = v_apt.id;

  RETURN jsonb_build_object('ok', true, 'status', v_status, 'start_time', p_quando, 'staff_name', v_staff_name);
EXCEPTION
  WHEN others THEN
    RAISE LOG 'remarcar_pelo_cliente falhou: % (%)', SQLERRM, SQLSTATE;
    RETURN jsonb_build_object('ok', false, 'reason', 'Não foi possível remarcar agora. Tente de novo.');
END;
$$;

CREATE OR REPLACE FUNCTION public.entrar_lista_espera(
  p_user_id uuid,
  p_name text,
  p_phone text,
  p_service_id bigint DEFAULT NULL,
  p_preferred_date date DEFAULT NULL,
  p_note text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- A linha é do salão, não de quem está logado (ver force_workspace_user_id).
  PERFORM set_config('app.rpc_publica', 'on', true);

  IF p_user_id IS NULL OR length(trim(p_name)) < 2 OR length(regexp_replace(p_phone, '\D', '', 'g')) < 10 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Preencha nome e WhatsApp');
  END IF;

  INSERT INTO waitlist (user_id, name, phone, service_id, preferred_date, note, status)
  VALUES (p_user_id, trim(p_name), regexp_replace(p_phone, '\D', '', 'g'), p_service_id, p_preferred_date, NULLIF(trim(p_note), ''), 'ABERTA');

  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_appointment_notifications(
  p_appointment_id bigint,
  p_rescheduled boolean DEFAULT false
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  apt appointments%ROWTYPE;
  v_nome text := 'Cliente';
  v_phone text;
  v_bot boolean := true;
  v_servico text := 'Serviço';
  v_manutencao integer;
  v_data text;
  v_hora text;
  v_horas integer := 24;
  v_reminders boolean := true;
  v_now timestamptz := now();
  v_far timestamptz;
  v_near timestamptz;
  v_status_far text;
  v_status_near text;
  v_key text;
  v_keep text[] := ARRAY[]::text[];
  v_valor text;
  v_zap text;
  v_lembrete text;
  v_motivo text;
BEGIN
  SELECT * INTO apt FROM appointments WHERE id = p_appointment_id;
  IF apt.id IS NULL THEN
    RETURN;
  END IF;

  -- Pedido da cliente logada (051): quem marcou não é do salão, mas o aviso é.
  IF auth.uid() IS NOT NULL
     AND COALESCE(current_setting('app.rpc_publica', true), '') <> 'on'
     AND apt.user_id IS DISTINCT FROM public.workspace_id()
     AND NOT COALESCE(public.current_user_is_admin(), false) THEN
    RETURN;
  END IF;

  v_bot := true;
  IF apt.client_id IS NOT NULL THEN
    SELECT COALESCE(c.name, 'Cliente'), c.phone, COALESCE(c.bot_messages_enabled, true)
      INTO v_nome, v_phone, v_bot
    FROM clients c WHERE c.id = apt.client_id;
  END IF;
  v_nome := COALESCE(v_nome, 'Cliente');
  v_bot := COALESCE(v_bot, true);

  IF NOT v_bot THEN
    UPDATE notifications
      SET status = 'cancelled', updated_at = now()
      WHERE appointment_id = apt.id
        AND channel <> 'email'
        AND status = 'pending';
    IF apt.status IN ('CANCELADO', 'FALTOU') OR p_rescheduled THEN
      PERFORM public.notify_waitlist(apt.user_id, apt.service_id);
    END IF;
    RETURN;
  END IF;

  SELECT COALESCE(s.name, 'Serviço'), s.maintenance_days INTO v_servico, v_manutencao
    FROM services s WHERE s.id = apt.service_id;
  v_servico := COALESCE(v_servico, 'Serviço');
  v_data := to_char(apt.start_time AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY');
  v_hora := to_char(apt.start_time AT TIME ZONE 'America/Sao_Paulo', 'HH24:MI');
  v_valor := CASE
    WHEN apt.agreed_price IS NOT NULL AND apt.agreed_price > 0
      THEN 'R$ ' || to_char(apt.agreed_price, 'FM999999990.00')
    ELSE NULL
  END;

  SELECT COALESCE(p.reminder_hours_before, 24), COALESCE(p.reminders_enabled, true)
    INTO v_horas, v_reminders
  FROM profiles p WHERE p.id = apt.user_id;
  v_horas := COALESCE(v_horas, 24);
  IF v_horas < 1 THEN v_horas := 24; END IF;
  v_reminders := COALESCE(v_reminders, true);

  IF apt.status IN ('CANCELADO', 'FALTOU') THEN
    v_motivo := NULLIF(btrim(COALESCE(apt.cancellation_reason, '')), '');
    v_zap := 'Oi ' || v_nome || ', seu horário foi '
      || CASE WHEN apt.status = 'FALTOU' THEN 'marcado como falta' ELSE 'cancelado' END
      || CASE WHEN v_motivo IS NOT NULL THEN ': ' || v_motivo ELSE '' END
      || '.';
    v_keep := v_keep || public.enqueue_notification(apt.user_id, apt.id, apt.client_id, 'push', 'appointment_cancelled', v_now, 'pending', 'Horário cancelado', v_nome || ' às ' || v_hora || '.', NULL, v_phone, NULL);
    v_keep := v_keep || public.enqueue_notification(apt.user_id, apt.id, apt.client_id, 'whatsapp', 'appointment_cancelled', v_now, 'pending', 'Horário cancelado', v_nome || ' às ' || v_hora || '.', v_zap, v_phone, NULL);
  ELSIF apt.status = 'CONCLUIDO' THEN
    v_zap := 'Oi ' || v_nome || '! Obrigada pelo atendimento de ' || v_servico || '. Se puder, me conta como ficou 💜';
    v_keep := v_keep || public.enqueue_notification(apt.user_id, apt.id, apt.client_id, 'push', 'appointment_completed', v_now, 'pending', 'Atendimento concluído', v_nome || ' às ' || v_hora || '.', NULL, v_phone, NULL);
    v_keep := v_keep || public.enqueue_notification(apt.user_id, apt.id, apt.client_id, 'whatsapp', 'appointment_completed', v_now, 'pending', 'Atendimento concluído', v_nome || ' às ' || v_hora || '.', v_zap, v_phone, NULL);
    IF v_manutencao BETWEEN 7 AND 180 THEN
      v_zap := 'Oi ' || v_nome || '! Já está na hora do retorno de ' || v_servico || '. Quando quiser, é só marcar pelo link ou me chamar aqui 💜';
      v_keep := v_keep || public.enqueue_notification(
        apt.user_id, apt.id, apt.client_id, 'whatsapp', 'client_return_reminder',
        v_now + make_interval(days => v_manutencao), 'pending',
        'Retorno', v_nome || ' em ' || v_manutencao || ' dias.', v_zap, v_phone, NULL
      );
    END IF;
  ELSIF apt.status = 'PENDENTE' THEN
    v_zap := 'Oi ' || v_nome || '! Recebi seu pedido para ' || v_data || ' às ' || v_hora || ' (' || v_servico || '). Já te confirmo por aqui.';
    v_keep := v_keep || public.enqueue_notification(apt.user_id, apt.id, apt.client_id, 'push', 'appointment_created', v_now, 'pending', 'Nova solicitação', v_nome || ' pediu um horário.', NULL, v_phone, NULL);
    v_keep := v_keep || public.enqueue_notification(apt.user_id, apt.id, apt.client_id, 'whatsapp', 'appointment_created', v_now, 'pending', 'Nova solicitação', v_nome || ' pediu um horário.', v_zap, v_phone, NULL);
  ELSE
    v_far := apt.start_time - make_interval(hours => v_horas);
    v_near := apt.start_time - interval '2 hours';
    v_status_far := CASE WHEN v_reminders AND v_far >= v_now THEN 'pending' ELSE 'cancelled' END;
    v_status_near := CASE WHEN v_reminders AND v_near >= v_now THEN 'pending' ELSE 'cancelled' END;
    v_lembrete := 'Olá ' || v_nome || '! Lembrete do seu horário: ' || v_data || ' às ' || v_hora || '.' || E'\n' || 'Serviço: ' || v_servico
      || CASE WHEN v_valor IS NOT NULL THEN E'\n' || 'Valor: ' || v_valor ELSE '' END;

    IF p_rescheduled THEN
      v_zap := 'Oi ' || v_nome || '! Seu horário foi remarcado para ' || v_data || ' às ' || v_hora || ' (' || v_servico || ').';
      v_keep := v_keep || public.enqueue_notification(apt.user_id, apt.id, apt.client_id, 'push', 'appointment_rescheduled', v_now, 'pending', 'Horário remarcado', v_nome || ' às ' || v_hora || '.', NULL, v_phone, NULL);
      v_keep := v_keep || public.enqueue_notification(apt.user_id, apt.id, apt.client_id, 'whatsapp', 'appointment_rescheduled', v_now, 'pending', 'Horário remarcado', v_nome || ' às ' || v_hora || '.', v_zap, v_phone, NULL);
    ELSE
      v_zap := 'Olá ' || v_nome || '!' || E'\n' || 'Seu horário está *confirmado*.' || E'\n'
        || '📅 ' || v_data || ' às ' || v_hora || E'\n' || '✨ ' || v_servico
        || CASE WHEN v_valor IS NOT NULL THEN E'\n' || '💰 ' || v_valor ELSE '' END
        || E'\n' || 'Te espero!';
      v_keep := v_keep || public.enqueue_notification(apt.user_id, apt.id, apt.client_id, 'push', 'appointment_confirmed', v_now, 'pending', 'Horário confirmado', v_nome || ' às ' || v_hora || '.', NULL, v_phone, NULL);
      v_keep := v_keep || public.enqueue_notification(apt.user_id, apt.id, apt.client_id, 'whatsapp', 'appointment_confirmed', v_now, 'pending', 'Horário confirmado', v_nome || ' às ' || v_hora || '.', v_zap, v_phone, NULL);
    END IF;

    v_key := public.enqueue_notification(apt.user_id, apt.id, apt.client_id, 'push', 'appointment_reminder_24h', v_far, v_status_far, 'Lembrete de horário', v_nome || ' às ' || v_hora || '.', NULL, v_phone, NULL);
    IF v_status_far = 'pending' THEN v_keep := v_keep || v_key; END IF;
    v_key := public.enqueue_notification(apt.user_id, apt.id, apt.client_id, 'whatsapp', 'appointment_reminder_24h', v_far, v_status_far, 'Lembrete de horário', v_nome || ' às ' || v_hora || '.', v_lembrete, v_phone, NULL);
    IF v_status_far = 'pending' THEN v_keep := v_keep || v_key; END IF;
    v_key := public.enqueue_notification(apt.user_id, apt.id, apt.client_id, 'push', 'appointment_reminder_2h', v_near, v_status_near, 'Lembrete de horário', v_nome || ' às ' || v_hora || '.', NULL, v_phone, NULL);
    IF v_status_near = 'pending' THEN v_keep := v_keep || v_key; END IF;
    v_key := public.enqueue_notification(apt.user_id, apt.id, apt.client_id, 'whatsapp', 'appointment_reminder_2h', v_near, v_status_near, 'Lembrete de horário', v_nome || ' às ' || v_hora || '.', v_lembrete, v_phone, NULL);
    IF v_status_near = 'pending' THEN v_keep := v_keep || v_key; END IF;
  END IF;

  UPDATE notifications
    SET status = 'cancelled', updated_at = now()
    WHERE appointment_id = apt.id
      AND status = 'pending'
      AND channel <> 'email'
      AND NOT (idempotency_key = ANY (v_keep));

  IF apt.status IN ('CANCELADO', 'FALTOU') OR p_rescheduled THEN
    PERFORM public.notify_waitlist(apt.user_id, apt.service_id);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.sync_appointment_notifications(bigint, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_appointment_notifications(bigint, boolean) TO authenticated;

-- ===== 5. E-mails para a cliente com conta =====
-- Fila própria (channel = 'email'), separada do WhatsApp: sai mesmo com o robô desligado
-- para a cliente. O endereço não entra no payload, que o salão consegue ler; quem envia
-- busca o e-mail pelo client_user_id.
CREATE OR REPLACE FUNCTION public._dados_email_horario(p_apt appointments)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'client_user_id', p_apt.client_user_id,
    'name', (SELECT split_part(btrim(c.name), ' ', 1) FROM clients c WHERE c.id = p_apt.client_id),
    'business_name', p.business_name,
    'business_whatsapp', p.whatsapp,
    'address', p.address,
    'service', COALESCE(
      (SELECT string_agg(i.service_name, ' + ' ORDER BY i.position) FROM appointment_services i WHERE i.appointment_id = p_apt.id),
      (SELECT s.name FROM services s WHERE s.id::text = p_apt.service_id::text)),
    'staff', (SELECT sm.name FROM staff_members sm WHERE sm.id = p_apt.staff_id),
    'start_time', p_apt.start_time,
    'price', p_apt.agreed_price,
    'status', p_apt.status,
    'token', p_apt.public_token,
    'salon_id', p_apt.user_id
  )
  FROM profiles p WHERE p.id = p_apt.user_id;
$$;
REVOKE ALL ON FUNCTION public._dados_email_horario(appointments) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.trg_appointment_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tipo text;
  v_extra jsonb := '{}'::jsonb;
  v_lembrar boolean;
  v_horas integer;
  v_quando timestamptz;
BEGIN
  BEGIN
    IF TG_OP = 'DELETE' THEN
      -- Horário futuro apagado no painel: a cliente precisa saber.
      IF OLD.client_user_id IS NOT NULL AND OLD.status IN ('PENDENTE', 'AGENDADO') AND OLD.start_time > now()
         AND EXISTS (SELECT 1 FROM auth.users WHERE id = OLD.user_id) THEN
        INSERT INTO notifications (user_id, channel, type, scheduled_for, next_attempt_at, status, idempotency_key, payload)
        VALUES (OLD.user_id, 'email', 'appointment_cancelled', now(), now(), 'pending',
                'email:' || OLD.id || ':apagado',
                public._dados_email_horario(OLD) || '{"status":"CANCELADO","token":null,"title":"Horário cancelado"}'::jsonb)
        ON CONFLICT (idempotency_key) DO NOTHING;
      END IF;
      RETURN NULL;
    END IF;

    IF NEW.client_user_id IS NULL THEN
      RETURN NULL;
    END IF;

    IF TG_OP = 'INSERT' THEN
      v_tipo := CASE NEW.status WHEN 'PENDENTE' THEN 'appointment_created' WHEN 'AGENDADO' THEN 'appointment_confirmed' END;
    ELSIF NEW.status = 'CANCELADO' AND OLD.status <> 'CANCELADO' THEN
      v_tipo := 'appointment_cancelled';
      v_extra := jsonb_build_object(
        'reason', NULLIF(btrim(COALESCE(NEW.cancellation_reason, '')), ''),
        'by_client', COALESCE(current_setting('app.rpc_publica', true), '') = 'on');
    ELSIF NEW.start_time IS DISTINCT FROM OLD.start_time AND NEW.status IN ('PENDENTE', 'AGENDADO') THEN
      v_tipo := 'appointment_rescheduled';
      v_extra := jsonb_build_object('previous_start', OLD.start_time);
    ELSIF NEW.status = 'AGENDADO' AND OLD.status = 'PENDENTE' THEN
      v_tipo := 'appointment_confirmed';
    ELSIF NEW.status = 'CONCLUIDO' AND OLD.status IN ('PENDENTE', 'AGENDADO') THEN
      v_tipo := 'appointment_completed';
    ELSIF NEW.status IS NOT DISTINCT FROM OLD.status AND NEW.start_time IS NOT DISTINCT FROM OLD.start_time THEN
      RETURN NULL;
    END IF;

    -- O aviso mais novo substitui o que ainda não saiu.
    UPDATE notifications SET status = 'cancelled', updated_at = now()
    WHERE appointment_id = NEW.id AND channel = 'email' AND status = 'pending';

    IF v_tipo IS NOT NULL THEN
      INSERT INTO notifications (user_id, appointment_id, client_id, channel, type, scheduled_for, next_attempt_at, status, idempotency_key, payload)
      VALUES (NEW.user_id, NEW.id, NEW.client_id, 'email', v_tipo, now(), now(), 'pending',
              'email:' || NEW.id || ':' || v_tipo || ':' || extract(epoch FROM clock_timestamp())::text,
              public._dados_email_horario(NEW) || v_extra || jsonb_build_object('title', 'E-mail para a cliente'));
    END IF;

    IF NEW.status = 'AGENDADO' THEN
      SELECT COALESCE(p.reminders_enabled, true), GREATEST(COALESCE(p.reminder_hours_before, 24), 1)
      INTO v_lembrar, v_horas FROM profiles p WHERE p.id = NEW.user_id;
      v_quando := NEW.start_time - make_interval(hours => v_horas);
      IF v_lembrar AND v_quando > now() THEN
        INSERT INTO notifications (user_id, appointment_id, client_id, channel, type, scheduled_for, next_attempt_at, status, idempotency_key, payload)
        VALUES (NEW.user_id, NEW.id, NEW.client_id, 'email', 'appointment_reminder_24h', v_quando, v_quando, 'pending',
                'email:' || NEW.id || ':lembrete:' || extract(epoch FROM NEW.start_time)::text,
                public._dados_email_horario(NEW) || jsonb_build_object('title', 'Lembrete por e-mail'))
        -- Remarcou e voltou para a hora original: reaproveita o lembrete cancelado.
        ON CONFLICT (idempotency_key) DO UPDATE
          SET status = 'pending', scheduled_for = EXCLUDED.scheduled_for, next_attempt_at = EXCLUDED.next_attempt_at,
              payload = EXCLUDED.payload, updated_at = now()
          WHERE notifications.status = 'cancelled';
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    -- Aviso nunca impede marcar, remarcar ou cancelar.
    RAISE WARNING 'fila de e-mail ignorada: %', SQLERRM;
  END;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.trg_appointment_email() FROM PUBLIC, anon, authenticated;

-- Nome depois de trg_appointment_notifications de propósito: os triggers rodam em ordem alfabética.
DROP TRIGGER IF EXISTS trg_appointment_zz_email ON appointments;
CREATE TRIGGER trg_appointment_zz_email
  AFTER INSERT OR UPDATE OF status, start_time OR DELETE ON appointments
  FOR EACH ROW EXECUTE PROCEDURE public.trg_appointment_email();

-- ===== 6. Avaliações: só quem tem conta e foi atendida =====
CREATE TABLE IF NOT EXISTS salon_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  client_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  appointment_id bigint NOT NULL UNIQUE REFERENCES appointments(id) ON DELETE CASCADE,
  author_name text NOT NULL,
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment text CHECK (comment IS NULL OR char_length(comment) <= 600),
  service_name text,
  reply text CHECK (reply IS NULL OR char_length(reply) <= 400),
  replied_at timestamptz,
  hidden boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS salon_reviews_user_idx ON salon_reviews (user_id, created_at DESC);
ALTER TABLE salon_reviews ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS salon_reviews_salao ON salon_reviews;
CREATE POLICY salon_reviews_salao ON salon_reviews FOR SELECT USING (user_id = public.workspace_id());
-- Sem escrita direta: o salão responde ou oculta por RPC e nunca muda a nota ou o texto.
REVOKE ALL ON TABLE salon_reviews FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE salon_reviews TO authenticated;
GRANT ALL ON TABLE salon_reviews TO service_role;

CREATE OR REPLACE FUNCTION public.avaliar_atendimento(p_token uuid, p_nota integer, p_comentario text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public._conta_confirmada();
  v_apt record;
  v_nome text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'conta', 'reason', 'Entre na sua conta para avaliar.');
  END IF;
  IF p_nota IS NULL OR p_nota NOT BETWEEN 1 AND 5 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Escolha de 1 a 5 estrelas.');
  END IF;

  SELECT a.id, a.user_id, a.status, a.start_time, a.client_id,
         COALESCE((SELECT string_agg(i.service_name, ' + ' ORDER BY i.position) FROM appointment_services i WHERE i.appointment_id = a.id), s.name) AS servico
  INTO v_apt
  FROM appointments a
  LEFT JOIN services s ON s.id::text = a.service_id::text
  WHERE a.public_token = p_token AND a.client_user_id = v_uid;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Este atendimento não está na sua conta.');
  END IF;
  IF v_apt.status <> 'CONCLUIDO' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Dá para avaliar depois que o salão concluir o atendimento.');
  END IF;
  IF v_apt.start_time < now() - interval '180 days' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Já passou o prazo para avaliar este atendimento.');
  END IF;
  IF v_uid = v_apt.user_id OR EXISTS (SELECT 1 FROM profiles WHERE id = v_uid AND salon_owner_id = v_apt.user_id) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Quem trabalha no salão não pode avaliar.');
  END IF;

  SELECT COALESCE(ca.name, c.name, 'Cliente') INTO v_nome
  FROM (SELECT 1) x
  LEFT JOIN client_accounts ca ON ca.user_id = v_uid
  LEFT JOIN clients c ON c.id = v_apt.client_id;
  v_nome := btrim(regexp_replace(v_nome, '\s+', ' ', 'g'));
  -- No site aparece "Maria S.", não o nome completo.
  IF position(' ' IN v_nome) > 0 THEN
    v_nome := split_part(v_nome, ' ', 1) || ' ' || left(regexp_replace(v_nome, '^.* ', ''), 1) || '.';
  END IF;

  INSERT INTO salon_reviews (user_id, client_user_id, appointment_id, author_name, rating, comment, service_name)
  VALUES (v_apt.user_id, v_uid, v_apt.id, left(v_nome, 60), p_nota, NULLIF(left(btrim(COALESCE(p_comentario, '')), 600), ''), v_apt.servico)
  ON CONFLICT (appointment_id) DO UPDATE
    SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, updated_at = now();
  RETURN jsonb_build_object('ok', true);
END;
$$;
REVOKE ALL ON FUNCTION public.avaliar_atendimento(uuid, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.avaliar_atendimento(uuid, integer, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.moderar_avaliacao(p_id uuid, p_resposta text, p_oculta boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_resp text := NULLIF(left(btrim(COALESCE(p_resposta, '')), 400), '');
BEGIN
  -- auth.uid() (não workspace_id): só a dona modera, a profissional não.
  UPDATE salon_reviews
  SET reply = v_resp,
      replied_at = CASE WHEN v_resp IS NULL THEN NULL WHEN v_resp IS DISTINCT FROM reply THEN now() ELSE replied_at END,
      hidden = COALESCE(p_oculta, hidden)
  WHERE id = p_id AND user_id = auth.uid();
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Avaliação não encontrada.');
  END IF;
  RETURN jsonb_build_object('ok', true);
END;
$$;
REVOKE ALL ON FUNCTION public.moderar_avaliacao(uuid, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.moderar_avaliacao(uuid, text, boolean) TO authenticated;

-- ===== 7. Área da cliente =====
CREATE OR REPLACE FUNCTION public.meus_horarios()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.start_time DESC), '[]'::jsonb)
  FROM (
    SELECT a.public_token AS token, a.user_id AS salon_id, a.start_time, a.status, a.agreed_price,
           p.business_name, p.logo_url,
           COALESCE((SELECT string_agg(i.service_name, ' + ' ORDER BY i.position) FROM appointment_services i WHERE i.appointment_id = a.id), s.name) AS service,
           sm.name AS staff,
           r.rating, r.comment, r.reply,
           (a.status = 'CONCLUIDO' AND a.start_time > now() - interval '180 days') AS can_review
    FROM appointments a
    LEFT JOIN profiles p ON p.id = a.user_id
    LEFT JOIN services s ON s.id::text = a.service_id::text
    LEFT JOIN staff_members sm ON sm.id = a.staff_id
    LEFT JOIN salon_reviews r ON r.appointment_id = a.id
    WHERE a.client_user_id = public._conta_confirmada()
    ORDER BY a.start_time DESC
    LIMIT 100
  ) x;
$$;
REVOKE ALL ON FUNCTION public.meus_horarios() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.meus_horarios() TO authenticated;

-- Horário marcado pelo salão ou pelo WhatsApp: quem tem o link guarda na conta.
CREATE OR REPLACE FUNCTION public.vincular_horario(p_token uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := public._conta_confirmada();
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'conta', 'reason', 'Confirme seu e-mail primeiro.');
  END IF;
  PERFORM set_config('app.rpc_publica', 'on', true);
  UPDATE appointments SET client_user_id = v_uid
  WHERE public_token = p_token AND client_user_id IS NULL;
  IF NOT FOUND AND NOT EXISTS (SELECT 1 FROM appointments WHERE public_token = p_token AND client_user_id = v_uid) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Este horário já está em outra conta.');
  END IF;
  RETURN jsonb_build_object('ok', true);
END;
$$;
REVOKE ALL ON FUNCTION public.vincular_horario(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vincular_horario(uuid) TO authenticated;

-- ===== 8. Site personalizado =====
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS site_config jsonb NOT NULL DEFAULT '{}'::jsonb;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profiles_site_config_chk') THEN
    ALTER TABLE profiles ADD CONSTRAINT profiles_site_config_chk
      CHECK (jsonb_typeof(site_config) = 'object' AND pg_column_size(site_config) <= 8192);
  END IF;
END $$;

ALTER TABLE portfolio_photos ADD COLUMN IF NOT EXISTS caption text;
ALTER TABLE portfolio_photos ADD COLUMN IF NOT EXISTS position integer NOT NULL DEFAULT 0;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'portfolio_photos_caption_chk') THEN
    ALTER TABLE portfolio_photos ADD CONSTRAINT portfolio_photos_caption_chk CHECK (caption IS NULL OR char_length(caption) <= 80);
  END IF;
END $$;

UPDATE subscription_plans
SET features = features || '["Site personalizado"]'::jsonb
WHERE name IN ('Pro', 'Pro Anual') AND NOT (features ? 'Site personalizado');

-- Mesma regra de hasFeature (src/utils/entitlements.js), agora também no servidor.
CREATE OR REPLACE FUNCTION public._salao_tem_recurso(p_user_id uuid, p_recurso text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((
    SELECT COALESCE(p.is_admin, false) OR (
      COALESCE(sp.features ? p_recurso, false)
      AND CASE COALESCE(p.subscription_status, 'trial')
        WHEN 'active' THEN p.subscription_expires_at IS NULL OR p.subscription_expires_at >= now()
        WHEN 'trial' THEN COALESCE(p.trial_ends_at, p.subscription_expires_at, now()) >= now()
        ELSE false
      END)
    FROM profiles p LEFT JOIN subscription_plans sp ON sp.id = p.plan_id
    WHERE p.id = p_user_id
  ), false);
$$;
REVOKE ALL ON FUNCTION public._salao_tem_recurso(uuid, text) FROM PUBLIC, anon, authenticated;

-- O filtro é na leitura: sem o plano, o site volta à paleta pronta sem apagar o que foi montado.
CREATE OR REPLACE FUNCTION public._site_do_salao(p_user_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((
    SELECT CASE
      WHEN public._salao_tem_recurso(p.id, 'Site personalizado') THEN p.site_config || '{"pro": true}'::jsonb
      ELSE jsonb_strip_nulls(jsonb_build_object('paleta', p.site_config->'paleta'))
    END
    FROM profiles p WHERE p.id = p_user_id
  ), '{}'::jsonb);
$$;
REVOKE ALL ON FUNCTION public._site_do_salao(uuid) FROM PUBLIC, anon, authenticated;

-- Cores e logo para o agendamento e o "Meu horário".
CREATE OR REPLACE FUNCTION public.get_marca_publica(p_user_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object('ok', true, 'site', public._site_do_salao(p.id), 'business_name', p.business_name, 'logo_url', p.logo_url)
  FROM profiles p WHERE p.id = p_user_id;
$$;
REVOKE ALL ON FUNCTION public.get_marca_publica(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_marca_publica(uuid) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_perfil_publico(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_p profiles%ROWTYPE;
  v_services jsonb;
  v_fotos jsonb;
  v_aval jsonb;
BEGIN
  SELECT * INTO v_p FROM profiles WHERE id = p_user_id;
  IF v_p IS NULL OR v_p.public_profile_active = false THEN
    RETURN jsonb_build_object('ok', false);
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'name', s.name,
    'default_price', s.default_price,
    'price_max', s.price_max,
    'duration_minutes', COALESCE(s.duration_minutes, 60)
  ) ORDER BY s.name), '[]'::jsonb)
  INTO v_services
  FROM services s WHERE s.user_id = p_user_id AND COALESCE(s.active, true);

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', f.id,
    'url', f.public_url,
    'extra_url', f.extra_url,
    'kind', f.kind,
    'caption', f.caption
  ) ORDER BY f.position, f.created_at DESC), '[]'::jsonb)
  INTO v_fotos
  FROM portfolio_photos f
  WHERE f.user_id = p_user_id;

  -- A média conta todas, inclusive as ocultas: ocultar tira o texto do site, não melhora a nota.
  SELECT jsonb_build_object(
    'total', count(*),
    'average', round(avg(r.rating), 1),
    'items', COALESCE((
      SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC)
      FROM (
        SELECT a.id, a.author_name, a.rating, a.comment, a.service_name, a.reply, a.created_at
        FROM salon_reviews a
        WHERE a.user_id = p_user_id AND NOT a.hidden
        ORDER BY a.created_at DESC
        LIMIT 20
      ) x
    ), '[]'::jsonb)
  )
  INTO v_aval
  FROM salon_reviews r
  WHERE r.user_id = p_user_id;

  RETURN jsonb_build_object(
    'ok', true,
    'site', public._site_do_salao(p_user_id),
    'reviews', v_aval,
    'profile', jsonb_build_object(
      'business_name', v_p.business_name,
      'whatsapp', v_p.whatsapp,
      'bio', v_p.bio,
      'address', v_p.address,
      'instagram', v_p.instagram,
      'cover_url', v_p.cover_url,
      'logo_url', v_p.logo_url,
      'booking_active', COALESCE(v_p.booking_active, true),
      'public_profile_active', true,
      'deposit_mode', COALESCE(v_p.deposit_mode, 'off'),
      'deposit_value', COALESCE(v_p.deposit_value, 0),
      'pix_key', v_p.pix_key
    ),
    'services', v_services,
    'photos', v_fotos
  );
END;
$$;
GRANT EXECUTE ON FUNCTION public.get_perfil_publico(uuid) TO anon, authenticated;

-- ===== 9. Auditoria: o que mudou e quem mudou =====
ALTER TABLE financial_audit_log ADD COLUMN IF NOT EXISTS actor_kind text;

-- Argumentos do trigger: colunas vigiadas e colunas de contexto, separadas por vírgula.
CREATE OR REPLACE FUNCTION public.audit_salon_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_vigia text[] := string_to_array(TG_ARGV[0], ',');
  v_ctx text[] := string_to_array(TG_ARGV[1], ',');
  v_old jsonb;
  v_new jsonb;
  v_user uuid;
  v_id text;
BEGIN
  BEGIN
    IF TG_OP <> 'INSERT' THEN v_old := to_jsonb(OLD); END IF;
    IF TG_OP <> 'DELETE' THEN v_new := to_jsonb(NEW); END IF;
    v_user := (COALESCE(v_new, v_old)->>'user_id')::uuid;
    v_id := COALESCE(v_new, v_old)->>'id';

    -- Lançamento criado por recebimento, estorno ou comissão já tem a própria linha.
    IF TG_TABLE_NAME = 'transactions' AND (
      COALESCE(v_new, v_old)->>'payment_id' IS NOT NULL OR
      COALESCE(v_new, v_old)->>'commission_entry_id' IS NOT NULL OR
      COALESCE(v_new, v_old)->>'charge_id' IS NOT NULL
    ) THEN
      RETURN NULL;
    END IF;

    IF TG_OP = 'UPDATE' AND NOT EXISTS (
      SELECT 1 FROM unnest(v_vigia) k WHERE v_old->k IS DISTINCT FROM v_new->k
    ) THEN
      RETURN NULL;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = v_user) THEN
      RETURN NULL; -- exclusão da conta inteira
    END IF;

    INSERT INTO financial_audit_log (user_id, actor_id, actor_kind, entity, entity_id, action, before_data, after_data)
    VALUES (
      v_user, auth.uid(),
      CASE WHEN COALESCE(current_setting('app.rpc_publica', true), '') = 'on' THEN 'cliente'
           WHEN auth.uid() IS NULL THEN 'sistema' ELSE 'usuario' END,
      TG_TABLE_NAME, v_id, TG_OP,
      (SELECT jsonb_object_agg(k, v_old->k) FROM unnest(v_vigia || v_ctx) k WHERE v_old ? k),
      (SELECT jsonb_object_agg(k, v_new->k) FROM unnest(v_vigia || v_ctx) k WHERE v_new ? k)
    );
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'auditoria ignorada em %: %', TG_TABLE_NAME, SQLERRM;
  END;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.audit_salon_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_audit_appointments ON appointments;
CREATE TRIGGER trg_audit_appointments AFTER UPDATE OR DELETE ON appointments
  FOR EACH ROW EXECUTE PROCEDURE public.audit_salon_change('start_time,status,agreed_price,staff_id,service_id', 'client_id');
DROP TRIGGER IF EXISTS trg_audit_services ON services;
CREATE TRIGGER trg_audit_services AFTER INSERT OR UPDATE OR DELETE ON services
  FOR EACH ROW EXECUTE PROCEDURE public.audit_salon_change('name,default_price,price_max,duration_minutes,commission_percent,active', 'id');
DROP TRIGGER IF EXISTS trg_audit_staff ON staff_members;
CREATE TRIGGER trg_audit_staff AFTER INSERT OR UPDATE OR DELETE ON staff_members
  FOR EACH ROW EXECUTE PROCEDURE public.audit_salon_change('name,commission_percent,active,accepts_online,work_days', 'id');
DROP TRIGGER IF EXISTS trg_audit_transactions ON transactions;
CREATE TRIGGER trg_audit_transactions AFTER INSERT OR UPDATE OR DELETE ON transactions
  FOR EACH ROW EXECUTE PROCEDURE public.audit_salon_change('type,amount,description,date', 'client_id');

-- Devolve o registro com os nomes já resolvidos. Só a dona, como a policy da 043.
CREATE OR REPLACE FUNCTION public.listar_auditoria(p_limite integer DEFAULT 80, p_antes timestamptz DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR v_uid IS DISTINCT FROM public.workspace_id() THEN
    RETURN '[]'::jsonb;
  END IF;
  RETURN (
    SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC), '[]'::jsonb)
    FROM (
      SELECT l.id, l.created_at, l.entity, l.entity_id, l.action, l.before_data, l.after_data,
        COALESCE(l.actor_kind, CASE WHEN l.actor_id IS NULL THEN 'sistema' ELSE 'usuario' END) AS actor_kind,
        CASE WHEN l.actor_id = l.user_id THEN COALESCE((SELECT p.business_name FROM profiles p WHERE p.id = l.user_id), 'Dona')
             ELSE COALESCE((SELECT sm.name FROM staff_members sm WHERE sm.auth_user_id = l.actor_id AND sm.user_id = l.user_id LIMIT 1),
                           (SELECT c.name FROM client_accounts c WHERE c.user_id = l.actor_id)) END AS actor_name,
        (l.actor_id = l.user_id) AS actor_is_owner,
        cli.name AS client_name,
        (SELECT sm.name FROM staff_members sm WHERE sm.user_id = l.user_id AND sm.id::text = l.after_data->>'staff_id') AS staff_name,
        (SELECT sm.name FROM staff_members sm WHERE sm.user_id = l.user_id AND sm.id::text = l.before_data->>'staff_id') AS staff_name_before,
        (SELECT s.name FROM services s WHERE s.user_id = l.user_id AND s.id::text = l.after_data->>'service_id') AS service_name,
        (SELECT s.name FROM services s WHERE s.user_id = l.user_id AND s.id::text = l.before_data->>'service_id') AS service_name_before
      FROM (
        SELECT * FROM financial_audit_log
        WHERE user_id = v_uid AND (p_antes IS NULL OR created_at < p_antes)
        ORDER BY created_at DESC
        LIMIT LEAST(GREATEST(COALESCE(p_limite, 80), 1), 300)
      ) l
      LEFT JOIN LATERAL (
        SELECT c.name FROM clients c
        WHERE c.user_id = l.user_id AND c.id::text = COALESCE(
          l.after_data->>'client_id', l.before_data->>'client_id',
          (SELECT f.client_id::text FROM financial_charges f WHERE f.id::text = COALESCE(l.after_data->>'charge_id', l.before_data->>'charge_id')),
          (SELECT a.client_id::text FROM appointments a WHERE a.id::text = COALESCE(l.after_data->>'appointment_id', l.before_data->>'appointment_id')))
        LIMIT 1
      ) cli ON true
    ) x
  );
END;
$$;
REVOKE ALL ON FUNCTION public.listar_auditoria(integer, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.listar_auditoria(integer, timestamptz) TO authenticated;

NOTIFY pgrst, 'reload schema';
