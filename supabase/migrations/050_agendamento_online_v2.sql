-- 050: agendamento online v2.
-- Regras da dona para o link (antecedência, até quantos dias, intervalo, política),
-- a cliente gerencia o próprio horário pelo link do cartão (sem conta),
-- ocupação de vários dias numa chamada só e correções:
--   * atendimento CONCLUIDO volta a ocupar no SQL (o JS já contava);
--   * perfil público não mostra serviço oculto;
--   * resumo mostra todos os serviços do horário.
-- Gerada a partir das definições da 048 e da 039 (scripts no PR).

-- ===== Configuração do link =====
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS booking_min_notice_minutes integer NOT NULL DEFAULT 60;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS booking_max_days integer NOT NULL DEFAULT 60;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS booking_slot_step smallint NOT NULL DEFAULT 30;
-- Nulo: a cliente não cancela nem remarca pelo link.
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS client_cancel_min_hours integer DEFAULT 2;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS booking_policy text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profiles_booking_min_notice_chk') THEN
    ALTER TABLE profiles ADD CONSTRAINT profiles_booking_min_notice_chk
      CHECK (booking_min_notice_minutes BETWEEN 0 AND 10080);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profiles_booking_max_days_chk') THEN
    ALTER TABLE profiles ADD CONSTRAINT profiles_booking_max_days_chk
      CHECK (booking_max_days BETWEEN 1 AND 365);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profiles_booking_slot_step_chk') THEN
    ALTER TABLE profiles ADD CONSTRAINT profiles_booking_slot_step_chk
      CHECK (booking_slot_step IN (10, 15, 20, 30, 60));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profiles_client_cancel_hours_chk') THEN
    ALTER TABLE profiles ADD CONSTRAINT profiles_client_cancel_hours_chk
      CHECK (client_cancel_min_hours IS NULL OR client_cancel_min_hours BETWEEN 0 AND 168);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profiles_booking_policy_chk') THEN
    ALTER TABLE profiles ADD CONSTRAINT profiles_booking_policy_chk
      CHECK (booking_policy IS NULL OR length(booking_policy) <= 600);
  END IF;
END $$;

-- Quantas vezes a cliente mexeu no horário pelo link (limite contra abuso).
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS client_changes smallint NOT NULL DEFAULT 0;

-- ===== Conflito: CONCLUIDO também ocupa =====
CREATE OR REPLACE FUNCTION public._conflito_agenda(
  p_salon uuid,
  p_staff uuid,
  p_faixa tstzmultirange,
  p_exclude bigint DEFAULT NULL
) RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ini timestamptz := lower(p_faixa);
  v_fim timestamptz := upper(p_faixa);
BEGIN
  IF EXISTS (
    SELECT 1
    FROM appointments a
    LEFT JOIN services s ON s.id::text = a.service_id::text
    WHERE a.user_id = p_salon
      AND a.status IN ('AGENDADO', 'PENDENTE', 'CONCLUIDO')
      AND (p_exclude IS NULL OR a.id <> p_exclude)
      AND a.start_time < v_fim
      AND a.start_time > v_ini - interval '12 hours'
      AND (p_staff IS NULL OR a.staff_id IS NULL OR a.staff_id = p_staff)
      AND public._faixa_ocupada(
            a.start_time,
            COALESCE(a.duration_minutes, s.duration_minutes, 60),
            a.pause_start_minutes,
            a.pause_minutes
          ) && p_faixa
  ) THEN
    RETURN 'Horário ocupado';
  END IF;

  IF EXISTS (
    SELECT 1 FROM blocked_slots b
    WHERE b.user_id = p_salon
      AND (b.staff_id IS NULL OR b.staff_id = p_staff)
      AND tstzrange(b.start_time, b.end_time, '[)') && p_faixa
  ) THEN
    RETURN 'Horário bloqueado';
  END IF;

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public._conflito_agenda(uuid, uuid, tstzmultirange, bigint) FROM PUBLIC, anon, authenticated;

-- ===== Agenda pública de um dia (com as regras do link) =====
CREATE OR REPLACE FUNCTION public.get_agenda_publica(p_user_id uuid, p_day date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile jsonb;
  v_start timestamptz;
  v_end timestamptz;
BEGIN
  SELECT jsonb_build_object(
    'business_name', business_name,
    'business_type', COALESCE(business_type, 'manicure'),
    'whatsapp', whatsapp,
    'booking_active', COALESCE(booking_active, true),
    'deposit_mode', COALESCE(deposit_mode, 'off'),
    'deposit_value', COALESCE(deposit_value, 0),
    'pix_key', pix_key,
    'address', address,
    'logo_url', logo_url,
    'booking_policy', booking_policy,
    'booking_min_notice_minutes', COALESCE(booking_min_notice_minutes, 60),
    'booking_max_days', COALESCE(booking_max_days, 60),
    'booking_slot_step', COALESCE(booking_slot_step, 30),
    'client_cancel_min_hours', client_cancel_min_hours
  )
  INTO v_profile
  FROM profiles
  WHERE id = p_user_id;

  IF v_profile IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Perfil não encontrado');
  END IF;

  v_start := (p_day::text || ' 00:00:00')::timestamp AT TIME ZONE 'America/Sao_Paulo';
  v_end := v_start + interval '1 day';

  RETURN jsonb_build_object(
    'ok', true,
    'profile', v_profile,
    'services', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', s.id,
        'name', s.name,
        'default_price', s.default_price,
        'price_max', s.price_max,
        'duration_minutes', COALESCE(s.duration_minutes, 60),
        'pause_after_minutes', s.pause_after_minutes,
        'pause_minutes', s.pause_minutes
      ) ORDER BY s.name)
      FROM services s
      WHERE s.user_id = p_user_id AND COALESCE(s.active, true)
    ), '[]'::jsonb),
    'staff', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', sm.id,
        'name', sm.name,
        'work_days', to_jsonb(COALESCE(sm.work_days, '{0,1,2,3,4,5,6}'::smallint[]))
      ) ORDER BY sm.name)
      FROM staff_members sm
      WHERE sm.user_id = p_user_id
        AND COALESCE(sm.active, true)
        AND COALESCE(sm.accepts_online, true)
    ), '[]'::jsonb),
    'business_hours', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'day_of_week', b.day_of_week,
        'open_time', b.open_time,
        'close_time', b.close_time,
        'is_closed', b.is_closed,
        'break_start', b.break_start,
        'break_end', b.break_end
      ) ORDER BY b.day_of_week)
      FROM business_hours b WHERE b.user_id = p_user_id
    ), '[]'::jsonb),
    -- Cada pedaço ocupado (a pausa já sai como buraco), com a profissional.
    'busy', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'start', lower(r),
        'end', upper(r),
        'staff_id', x.staff_id
      ))
      FROM (
        SELECT a.staff_id,
               public._faixa_ocupada(
                 a.start_time,
                 COALESCE(a.duration_minutes, s.duration_minutes, 60),
                 a.pause_start_minutes,
                 a.pause_minutes
               ) AS faixa
        FROM appointments a
        LEFT JOIN services s ON s.id::text = a.service_id::text
        WHERE a.user_id = p_user_id
          AND a.status IN ('AGENDADO', 'PENDENTE', 'CONCLUIDO')
          AND a.start_time >= v_start - interval '12 hours'
          AND a.start_time < v_end
      ) x
      CROSS JOIN LATERAL unnest(x.faixa) AS r
      WHERE lower(r) < v_end AND upper(r) > v_start
    ), '[]'::jsonb),
    'blocked', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('start', bs.start_time, 'end', bs.end_time, 'staff_id', bs.staff_id))
      FROM blocked_slots bs
      WHERE bs.user_id = p_user_id
        AND bs.start_time < v_end AND bs.end_time > v_start
    ), '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_agenda_publica(uuid, date) TO anon, authenticated;

-- ===== Ocupação de vários dias (faixa de dias da página pública) =====
CREATE OR REPLACE FUNCTION public.get_ocupacao_publica(p_user_id uuid, p_from date, p_days integer DEFAULT 21)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_start timestamptz;
  v_end timestamptz;
  v_days integer := LEAST(GREATEST(COALESCE(p_days, 21), 1), 62);
BEGIN
  IF p_user_id IS NULL OR p_from IS NULL
     OR NOT EXISTS (SELECT 1 FROM profiles WHERE id = p_user_id) THEN
    RETURN jsonb_build_object('ok', false);
  END IF;

  v_start := (p_from::text || ' 00:00:00')::timestamp AT TIME ZONE 'America/Sao_Paulo';
  v_end := v_start + make_interval(days => v_days);

  RETURN jsonb_build_object(
    'ok', true,
    'busy', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('start', lower(r), 'end', upper(r), 'staff_id', x.staff_id))
      FROM (
        SELECT a.staff_id,
               public._faixa_ocupada(
                 a.start_time,
                 COALESCE(a.duration_minutes, s.duration_minutes, 60),
                 a.pause_start_minutes,
                 a.pause_minutes
               ) AS faixa
        FROM appointments a
        LEFT JOIN services s ON s.id::text = a.service_id::text
        WHERE a.user_id = p_user_id
          AND a.status IN ('AGENDADO', 'PENDENTE', 'CONCLUIDO')
          AND a.start_time >= v_start - interval '12 hours'
          AND a.start_time < v_end
      ) x
      CROSS JOIN LATERAL unnest(x.faixa) AS r
      WHERE lower(r) < v_end AND upper(r) > v_start
    ), '[]'::jsonb),
    'blocked', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('start', bs.start_time, 'end', bs.end_time, 'staff_id', bs.staff_id))
      FROM blocked_slots bs
      WHERE bs.user_id = p_user_id
        AND bs.start_time < v_end AND bs.end_time > v_start
    ), '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_ocupacao_publica(uuid, date, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_ocupacao_publica(uuid, date, integer) TO anon, authenticated;

-- ===== Marcação pelo site e pelo assistente (devolve o token do cartão) =====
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
BEGIN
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
      AND regexp_replace(c.phone, '\D', '', 'g') = v_phone_digits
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
    discount_applied, staff_id, duration_minutes, pause_start_minutes, pause_minutes
  ) VALUES (
    v_client_id, v_first_service, p_quando, v_preco, v_status, p_salon, v_coupon_id,
    v_desconto, v_staff_id, v_total_dur, v_pause_start, v_pause
  )
  RETURNING id, public_token INTO v_apt_id, v_token;

  FOR v_item IN SELECT * FROM jsonb_array_elements(v_itens) LOOP
    INSERT INTO appointment_services (user_id, appointment_id, service_id, service_name, price, duration_minutes, position)
    SELECT p_salon, v_apt_id, s.id, v_item->>'name', (v_item->>'price')::numeric,
           (v_item->>'dur')::integer, (v_item->>'pos')::smallint
    FROM services s
    WHERE s.user_id = p_salon AND s.id::text = v_item->>'service_id';
  END LOOP;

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
GRANT EXECUTE ON FUNCTION public.marcar_horario_site(uuid, text, timestamptz, text, text, text, text, text[]) TO anon, authenticated;

-- ===== Prazo para a cliente mexer no horário =====
-- Motivo se a cliente NÃO pode cancelar/remarcar agora, senão NULL.
CREATE OR REPLACE FUNCTION public._cliente_nao_pode_mudar(
  p_status text,
  p_start timestamptz,
  p_changes smallint,
  p_cancel_hours integer
) RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_status NOT IN ('PENDENTE', 'AGENDADO') THEN 'Este horário não pode mais ser alterado.'
    WHEN p_cancel_hours IS NULL THEN 'Para mudar este horário, fale com o salão.'
    WHEN p_start < now() + make_interval(hours => p_cancel_hours) THEN
      'O prazo para mudar pelo link acabou. Fale com o salão.'
    WHEN COALESCE(p_changes, 0) >= 3 THEN 'Este horário já foi alterado muitas vezes. Fale com o salão.'
    ELSE NULL
  END;
$$;

REVOKE ALL ON FUNCTION public._cliente_nao_pode_mudar(text, timestamptz, smallint, integer) FROM PUBLIC, anon, authenticated;

-- ===== Cartão do horário (link /resumo/:token) =====
CREATE OR REPLACE FUNCTION public.get_resumo_publico(p_token uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row record;
  v_nomes text;
  v_ids jsonb;
  v_motivo text;
BEGIN
  IF p_token IS NULL THEN
    RETURN jsonb_build_object('ok', false);
  END IF;

  SELECT a.id, a.user_id, a.start_time, a.status, a.agreed_price, a.service_id, a.staff_id,
         a.client_changes, a.pause_start_minutes, a.pause_minutes,
         COALESCE(a.duration_minutes, s.duration_minutes, 60) AS duration_minutes,
         split_part(COALESCE(c.name, ''), ' ', 1) AS client_first_name,
         s.name AS service_name,
         sm.name AS staff_name,
         p.business_name, p.address, p.whatsapp, p.logo_url, p.booking_policy,
         p.client_cancel_min_hours, COALESCE(p.booking_active, true) AS booking_active
  INTO v_row
  FROM appointments a
  LEFT JOIN clients c ON c.id = a.client_id
  LEFT JOIN services s ON s.id::text = a.service_id::text
  LEFT JOIN staff_members sm ON sm.id = a.staff_id
  LEFT JOIN profiles p ON p.id = a.user_id
  WHERE a.public_token = p_token;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false);
  END IF;

  SELECT string_agg(i.service_name, ' + ' ORDER BY i.position),
         jsonb_agg(i.service_id::text ORDER BY i.position)
  INTO v_nomes, v_ids
  FROM appointment_services i
  WHERE i.appointment_id = v_row.id;

  v_motivo := public._cliente_nao_pode_mudar(v_row.status, v_row.start_time, v_row.client_changes, v_row.client_cancel_min_hours);

  RETURN jsonb_build_object(
    'ok', true,
    'salon_id', v_row.user_id,
    'start_time', v_row.start_time,
    'status', v_row.status,
    'agreed_price', v_row.agreed_price,
    'business_name', v_row.business_name,
    'address', v_row.address,
    'whatsapp', v_row.whatsapp,
    'logo_url', v_row.logo_url,
    'booking_policy', v_row.booking_policy,
    'staff_id', v_row.staff_id,
    'staff_name', v_row.staff_name,
    'service_ids', COALESCE(v_ids, jsonb_build_array(v_row.service_id::text)),
    'pause_start_minutes', v_row.pause_start_minutes,
    'pause_minutes', v_row.pause_minutes,
    'can_change', v_motivo IS NULL,
    'can_reschedule', v_motivo IS NULL AND v_row.booking_active,
    'change_reason', v_motivo,
    'change_deadline', CASE WHEN v_row.client_cancel_min_hours IS NULL THEN NULL
                            ELSE v_row.start_time - make_interval(hours => v_row.client_cancel_min_hours) END,
    'clients', jsonb_build_object('name', v_row.client_first_name),
    'services', jsonb_build_object(
      'name', COALESCE(v_nomes, v_row.service_name),
      'duration_minutes', v_row.duration_minutes
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_resumo_publico(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_resumo_publico(uuid) TO anon, authenticated;

-- ===== A cliente cancela pelo link =====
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

REVOKE ALL ON FUNCTION public.cancelar_pelo_cliente(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cancelar_pelo_cliente(uuid, text) TO anon, authenticated;

-- ===== A cliente remarca pelo link =====
-- Mantém serviços, duração e pausa. Com profissional definida, só ela; sem, a
-- primeira livre que atende online no dia. Se o salão não confirma sozinho,
-- volta para PENDENTE.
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

REVOKE ALL ON FUNCTION public.remarcar_pelo_cliente(uuid, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.remarcar_pelo_cliente(uuid, timestamptz) TO anon, authenticated;

-- ===== Perfil público: sem serviço oculto, com "a partir de" =====
CREATE OR REPLACE FUNCTION public.get_perfil_publico(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_p profiles%ROWTYPE;
  v_services jsonb;
  v_fotos jsonb;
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
    'kind', f.kind
  ) ORDER BY f.created_at DESC), '[]'::jsonb)
  INTO v_fotos
  FROM portfolio_photos f
  WHERE f.user_id = p_user_id;

  RETURN jsonb_build_object(
    'ok', true,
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

NOTIFY pgrst, 'reload schema';
