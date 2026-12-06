-- 049: financeiro com vários serviços e comissão por serviço (fases 3 e 4). Rode depois da 048.
--
-- _aplicar_conclusao é a cópia da versão da 042 com duas mudanças:
--   * o nome do serviço na cobrança junta todos os itens ("Corte + Escova");
--   * a comissão usa services.commission_percent de cada item quando existe,
--     e o percentual da profissional quando não existe. O desconto do
--     atendimento é repartido proporcionalmente entre os itens.
-- Comissão já gravada continua sem mudar de valor (ON CONFLICT só reabre status).

CREATE OR REPLACE FUNCTION public._comissao_atendimento(
  p_appointment_id bigint,
  p_service_id text,
  p_price numeric,
  p_staff_percent numeric
) RETURNS numeric
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_base numeric;
  v_total numeric;
  v_pct numeric;
BEGIN
  IF COALESCE(p_price, 0) <= 0 THEN
    RETURN 0;
  END IF;

  SELECT SUM(i.price) INTO v_base
  FROM appointment_services i WHERE i.appointment_id = p_appointment_id;

  IF v_base IS NOT NULL AND v_base > 0 THEN
    SELECT SUM((i.price / v_base) * p_price * COALESCE(s.commission_percent, p_staff_percent, 0) / 100)
      INTO v_total
    FROM appointment_services i
    LEFT JOIN services s ON s.id::text = i.service_id::text
    WHERE i.appointment_id = p_appointment_id;
    RETURN round(GREATEST(COALESCE(v_total, 0), 0), 2);
  END IF;

  SELECT commission_percent INTO v_pct FROM services WHERE id::text = p_service_id;
  RETURN round(GREATEST(p_price * COALESCE(v_pct, p_staff_percent, 0) / 100, 0), 2);
END;
$$;

REVOKE ALL ON FUNCTION public._comissao_atendimento(bigint, text, numeric, numeric) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._aplicar_conclusao(p_appointment_id bigint)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_apt appointments%ROWTYPE;
  v_client clients%ROWTYPE;
  v_staff_name text;
  v_percent numeric(8,2);
  v_service text;
  v_catalog numeric(12,2) := 0;
  v_price numeric(12,2);
  v_deposit numeric(12,2);
  v_rest numeric(12,2);
  v_when date;
  v_method text;
  v_charge_id uuid;
  v_existing financial_charges%ROWTYPE;
  v_key text;
  v_revenue boolean;
  v_competence date;
  v_due date;
  v_offset integer;
  v_due_month date;
  v_last date;
  v_day integer;
  v_fee numeric(12,2);
  v_visits integer;
  v_itens_nomes text;
  v_itens_total numeric(12,2);
  v_comissao numeric(12,2);
BEGIN
  SELECT * INTO v_apt FROM appointments WHERE id = p_appointment_id FOR UPDATE;
  IF NOT FOUND OR v_apt.status <> 'CONCLUIDO' THEN
    RETURN NULL;
  END IF;

  v_method := COALESCE(NULLIF(trim(v_apt.payment_method), ''), 'PENDENTE');
  v_when := (v_apt.start_time AT TIME ZONE 'America/Sao_Paulo')::date;
  v_price := round(COALESCE(v_apt.agreed_price, 0), 2);
  SELECT name, COALESCE(default_price, 0) INTO v_service, v_catalog
    FROM services WHERE id::text = v_apt.service_id::text;
  -- Atendimento com vários serviços (048): nome junta todos, catálogo soma os itens.
  SELECT string_agg(i.service_name, ' + ' ORDER BY i.position), SUM(i.price)
    INTO v_itens_nomes, v_itens_total
  FROM appointment_services i WHERE i.appointment_id = v_apt.id;
  IF v_itens_nomes IS NOT NULL THEN
    v_service := v_itens_nomes;
    v_catalog := COALESCE(v_itens_total, v_catalog);
  END IF;
  v_catalog := COALESCE(v_catalog, 0);
  IF v_price <= 0 AND v_method IN ('MENSALIDADE', 'PENDENTE') THEN
    v_price := round(v_catalog, 2);
  END IF;
  SELECT * INTO v_client FROM clients WHERE id = v_apt.client_id;
  SELECT name, COALESCE(commission_percent, 0)
    INTO v_staff_name, v_percent
  FROM staff_members WHERE id = v_apt.staff_id;

  IF v_method = 'MENSALIDADE' AND v_apt.client_id IS NOT NULL THEN
    v_competence := date_trunc('month', v_apt.start_time AT TIME ZONE 'America/Sao_Paulo')::date;
    v_key := 'mensalidade:' || v_apt.client_id::text || ':' || to_char(v_competence, 'YYYY-MM');
    v_offset := COALESCE(v_client.monthly_due_offset, 1);
    v_due_month := (v_competence + make_interval(months => v_offset))::date;
    v_last := (date_trunc('month', v_due_month) + interval '1 month - 1 day')::date;
    v_day := LEAST(GREATEST(COALESCE(v_client.monthly_due_day, 10), 1), EXTRACT(day FROM v_last)::int);
    v_due := make_date(EXTRACT(year FROM v_due_month)::int, EXTRACT(month FROM v_due_month)::int, v_day);

    SELECT * INTO v_existing FROM financial_charges
    WHERE user_id = v_apt.user_id AND source_key = v_key;
    IF v_existing.cancelled_manually THEN
      RETURN v_existing.id;
    END IF;

    INSERT INTO financial_charges (
      user_id, kind, client_id, description, competence_date, due_date,
      original_amount, source_key, status, recognizes_revenue
    ) VALUES (
      v_apt.user_id, 'MENSALIDADE', v_apt.client_id,
      'Mensalidade — ' || to_char(v_competence, 'MM/YYYY'),
      v_competence, v_due, 0, v_key, 'PENDENTE', true
    )
    ON CONFLICT (user_id, source_key) DO UPDATE
      SET due_date = EXCLUDED.due_date,
          recognizes_revenue = true,
          cancelled_at = NULL,
          updated_at = now()
    RETURNING id INTO v_charge_id;

    INSERT INTO financial_charge_items (charge_id, appointment_id, amount, description)
    VALUES (v_charge_id, v_apt.id, v_price, COALESCE(v_service, 'Visita'))
    ON CONFLICT (appointment_id) DO UPDATE
      SET charge_id = EXCLUDED.charge_id,
          amount = EXCLUDED.amount,
          description = EXCLUDED.description;

    SELECT COUNT(*), COALESCE(SUM(amount), 0)
      INTO v_visits, v_fee
    FROM financial_charge_items WHERE charge_id = v_charge_id;

    IF COALESCE(v_client.monthly_fee, 0) > 0 THEN
      v_fee := round(v_client.monthly_fee, 2);
    ELSE
      v_fee := round(v_fee, 2);
    END IF;

    UPDATE financial_charges
    SET original_amount = v_fee,
        visit_count = v_visits,
        cancelled_at = NULL,
        recognizes_revenue = true,
        status = CASE WHEN status IN ('CANCELADO', 'PAGO') THEN 'PENDENTE' ELSE status END,
        updated_at = now()
    WHERE id = v_charge_id AND NOT cancelled_manually;

    PERFORM public.recalcular_status_cobranca(v_charge_id);
    RETURN v_charge_id;
  END IF;

  v_key := 'atendimento:' || v_apt.id::text;
  v_revenue := v_method <> 'PACOTE';
  v_deposit := 0;
  IF v_apt.deposit_status IN ('paid', 'applied') THEN
    v_deposit := round(LEAST(COALESCE(v_apt.deposit_amount, 0), v_price), 2);
  END IF;

  SELECT * INTO v_existing FROM financial_charges
  WHERE user_id = v_apt.user_id AND source_key = v_key;
  IF v_existing.cancelled_manually THEN
    RETURN v_existing.id;
  END IF;

  INSERT INTO financial_charges (
    user_id, kind, appointment_id, client_id, staff_id, service_name, description,
    competence_date, due_date, original_amount, recognizes_revenue, source_key, status
  ) VALUES (
    v_apt.user_id, 'ATENDIMENTO', v_apt.id, v_apt.client_id, v_apt.staff_id, v_service,
    COALESCE(v_client.name, 'Cliente') || ' — ' || COALESCE(v_service, 'Serviço'),
    v_when, v_when, v_price, v_revenue, v_key, 'PENDENTE'
  )
  ON CONFLICT (user_id, source_key) DO UPDATE SET
    original_amount = EXCLUDED.original_amount,
    recognizes_revenue = EXCLUDED.recognizes_revenue,
    staff_id = EXCLUDED.staff_id,
    service_name = EXCLUDED.service_name,
    description = EXCLUDED.description,
    competence_date = EXCLUDED.competence_date,
    due_date = EXCLUDED.due_date,
    cancelled_at = NULL,
    updated_at = now()
  RETURNING id INTO v_charge_id;

  IF v_deposit > 0 THEN
    PERFORM public._inserir_pagamento(
      v_apt.user_id, v_charge_id, v_deposit, 'PIX', 'Sinal', v_when,
      'deposito:' || v_apt.id::text, NULL
    );
  END IF;

  IF v_revenue AND v_method IN ('PIX', 'DINHEIRO', 'CARTAO', 'OUTRO') THEN
    IF NOT EXISTS (
      SELECT 1 FROM financial_payments
      WHERE charge_id = v_charge_id
        AND entry_type = 'RECEBIMENTO'
        AND idempotency_key IS DISTINCT FROM ('deposito:' || v_apt.id::text)
        AND reversal_of IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM financial_payments e WHERE e.reversal_of = financial_payments.id
        )
    ) THEN
      v_rest := round(v_price - v_deposit, 2);
      IF v_rest > 0 THEN
        PERFORM public._inserir_pagamento(
          v_apt.user_id, v_charge_id, v_rest, v_method, NULL, v_when,
          'quitacao:' || v_apt.id::text || ':' || (
            SELECT COUNT(*) + 1 FROM financial_payments
            WHERE charge_id = v_charge_id AND idempotency_key LIKE 'quitacao:' || v_apt.id::text || ':%'
          ),
          NULL
        );
      END IF;
    END IF;
  END IF;

  IF v_revenue AND v_apt.staff_id IS NOT NULL THEN
    v_comissao := public._comissao_atendimento(v_apt.id, v_apt.service_id::text, v_price, COALESCE(v_percent, 0));
  END IF;

  IF v_revenue AND v_apt.staff_id IS NOT NULL AND COALESCE(v_comissao, 0) > 0 THEN
    INSERT INTO commission_entries (
      user_id, appointment_id, staff_id, staff_name, percent_applied,
      base_amount, amount_due, status, recognized_at
    ) VALUES (
      v_apt.user_id, v_apt.id, v_apt.staff_id, v_staff_name,
      CASE WHEN v_price > 0 THEN round(v_comissao / v_price * 100, 2) ELSE 0 END,
      v_price, v_comissao, 'PENDENTE', v_when
    )
    ON CONFLICT (appointment_id) DO UPDATE
      SET status = CASE
        WHEN commission_entries.status = 'CANCELADO' THEN 'PENDENTE'
        ELSE commission_entries.status
      END,
      updated_at = now();
  END IF;

  PERFORM public.recalcular_status_cobranca(v_charge_id);
  RETURN v_charge_id;
END;
$$;

REVOKE ALL ON FUNCTION public._aplicar_conclusao(bigint) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
