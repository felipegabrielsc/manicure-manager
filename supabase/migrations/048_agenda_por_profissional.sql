-- 048: agenda por profissional, vários serviços e pausa (fases 2, 3 e 4). Rode depois da 047.
-- Precisa de Postgres 14+ (tstzmultirange). Projetos Supabase atuais usam 15.
--
-- Regras:
-- * Cada agendamento ocupa a própria duração (appointments.duration_minutes), menos
--   a pausa (pause_start_minutes / pause_minutes), quando houver.
-- * Agendamento sem profissional conflita com todas; com profissional, só com ela
--   e com os sem profissional (mesma regra de staffSlotsConflict no front).
-- * Bloqueio sem staff_id fecha o salão; com staff_id, só aquela profissional.
-- * No site, a cliente escolhe a profissional ou "qualquer uma". Em "qualquer uma",
--   o servidor escolhe a profissional livre com menos atendimentos no dia.
--   Salão sem profissional cadastrada continua como antes (agenda única).
-- * Erro interno não vai mais para a cliente (antes devolvia SQLERRM).

-- ===== Helpers =====
CREATE OR REPLACE FUNCTION public._faixa_ocupada(
  p_start timestamptz,
  p_duration integer,
  p_pause_start integer,
  p_pause integer
) RETURNS tstzmultirange
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN COALESCE(p_pause, 0) > 0
     AND COALESCE(p_pause_start, 0) > 0
     AND p_pause_start + p_pause < COALESCE(p_duration, 60)
    THEN tstzmultirange(
      tstzrange(p_start, p_start + make_interval(mins => p_pause_start), '[)'),
      tstzrange(p_start + make_interval(mins => p_pause_start + p_pause),
                p_start + make_interval(mins => COALESCE(p_duration, 60)), '[)')
    )
    ELSE tstzmultirange(
      tstzrange(p_start, p_start + make_interval(mins => GREATEST(COALESCE(p_duration, 60), 1)), '[)')
    )
  END;
$$;

-- Motivo do conflito, ou NULL se o horário está livre para essa profissional.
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
      AND a.status IN ('AGENDADO', 'PENDENTE')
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

-- Motivo se o intervalo cai fora do expediente do salão (ou no almoço), senão NULL.
CREATE OR REPLACE FUNCTION public._fora_do_expediente(
  p_salon uuid,
  p_start timestamptz,
  p_end timestamptz
) RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_bh record;
  v_ini_local timestamp := p_start AT TIME ZONE 'America/Sao_Paulo';
  v_fim_local timestamp := p_end AT TIME ZONE 'America/Sao_Paulo';
BEGIN
  IF v_fim_local::date <> v_ini_local::date AND v_fim_local::time <> '00:00' THEN
    RETURN 'Fora do expediente';
  END IF;

  SELECT * INTO v_bh FROM business_hours
  WHERE user_id = p_salon AND day_of_week = EXTRACT(DOW FROM v_ini_local);

  IF v_bh IS NULL OR v_bh.is_closed THEN
    RETURN 'Dia fechado';
  END IF;

  IF v_ini_local::time < v_bh.open_time
     OR (v_fim_local::date = v_ini_local::date AND v_fim_local::time > v_bh.close_time)
     OR (v_fim_local::date <> v_ini_local::date) THEN
    RETURN 'Fora do expediente';
  END IF;

  IF v_bh.break_start IS NOT NULL AND v_bh.break_end IS NOT NULL
     AND v_ini_local::time < v_bh.break_end AND v_fim_local::time > v_bh.break_start THEN
    RETURN 'Horário de almoço';
  END IF;

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public._conflito_agenda(uuid, uuid, tstzmultirange, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._fora_do_expediente(uuid, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;

-- ===== Validação usada pelo painel =====
CREATE OR REPLACE FUNCTION public.validar_horario_agendamento(
  p_user_id uuid,
  p_start_time timestamptz,
  p_duration_minutes integer DEFAULT 60,
  p_staff_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_dur integer := GREATEST(COALESCE(p_duration_minutes, 60), 5);
  v_end timestamptz := p_start_time + make_interval(mins => GREATEST(COALESCE(p_duration_minutes, 60), 5));
  v_motivo text;
BEGIN
  v_motivo := public._fora_do_expediente(p_user_id, p_start_time, v_end);
  IF v_motivo IS NULL THEN
    v_motivo := public._conflito_agenda(p_user_id, p_staff_id, public._faixa_ocupada(p_start_time, v_dur, NULL, NULL));
  END IF;
  IF v_motivo IS NOT NULL THEN
    RETURN jsonb_build_object('valid', false, 'reason', v_motivo);
  END IF;
  RETURN jsonb_build_object('valid', true);
END;
$$;

GRANT EXECUTE ON FUNCTION public.validar_horario_agendamento(uuid, timestamptz, integer, uuid) TO anon, authenticated;

-- ===== Agenda pública =====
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
    'pix_key', pix_key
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
          AND a.status IN ('AGENDADO', 'PENDENTE')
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

-- ===== Marcação pelo site e pelo assistente =====
-- Assinatura nova (p_staff, p_servicos). A antiga sai para o PostgREST não
-- ficar em dúvida entre duas versões com parâmetros opcionais.
DROP FUNCTION IF EXISTS public.marcar_horario_site(uuid, text, timestamptz, text, text, text);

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
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(p_salon::text));

  SELECT * INTO v_perfil FROM profiles WHERE id = p_salon;
  IF v_perfil IS NULL OR v_perfil.booking_active = false THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Agenda fechada');
  END IF;

  IF p_quando IS NULL OR p_quando < now() - interval '1 minute' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'Esse horário já passou');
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
  RETURNING id INTO v_apt_id;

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
    'staff_name', v_staff_name
  );
EXCEPTION
  WHEN others THEN
    RAISE LOG 'marcar_horario_site falhou: % (%)', SQLERRM, SQLSTATE;
    RETURN jsonb_build_object('ok', false, 'reason', 'Não foi possível agendar agora. Tente de novo em instantes.');
END;
$$;

REVOKE ALL ON FUNCTION public.marcar_horario_site(uuid, text, timestamptz, text, text, text, text, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.marcar_horario_site(uuid, text, timestamptz, text, text, text, text, text[]) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
