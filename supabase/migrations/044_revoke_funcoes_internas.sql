-- 044: fecha funções internas que o anon (e o authenticated) ainda conseguem chamar.
--
-- Por quê: no Supabase o schema public tem ALTER DEFAULT PRIVILEGES que dá
-- EXECUTE explícito para anon, authenticated e service_role em toda função nova.
-- "REVOKE ... FROM PUBLIC" NÃO remove esses grants explícitos. Então funções como
-- _inserir_pagamento e enqueue_notification (SECURITY DEFINER, recebem p_user_id
-- e não conferem quem chama) ficam abertas em POST /rest/v1/rpc/<nome> só com a
-- chave anon que está no bundle.
--
-- ANTES de rodar, confira no banco hospedado (SQL Editor):
--
--   select p.oid::regprocedure as funcao,
--          has_function_privilege('anon', p.oid, 'execute')          as anon,
--          has_function_privilege('authenticated', p.oid, 'execute') as authenticated
--   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--   where n.nspname = 'public' and p.prosecdef
--   order by 1;
--
-- Toda linha com anon = true que não seja RPC pública da agenda/convite é um furo.
-- Nenhuma das funções abaixo é chamada pelo front (conferido em src/ e
-- supabase/functions/): só por triggers, por outras funções SECURITY DEFINER
-- (que rodam com o dono, não com o anon) ou pela service role.

-- Internas do financeiro (040): só outras funções chamam.
REVOKE ALL ON FUNCTION public._inserir_pagamento(uuid, uuid, numeric, text, text, date, text, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._aplicar_conclusao(bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._vincular_receitas(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.recalcular_status_cobranca(uuid) FROM PUBLIC, anon, authenticated;

-- Fila de notificações: enqueue aceita qualquer p_user_id e p_phone.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure::text AS sig
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'enqueue_notification'
  LOOP
    EXECUTE 'REVOKE ALL ON FUNCTION ' || r.sig || ' FROM PUBLIC, anon, authenticated';
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.notify_waitlist(uuid, bigint) FROM PUBLIC, anon, authenticated;

-- sync_appointment_notifications só confere o workspace quando auth.uid() não é nulo,
-- ou seja, o anon passa direto. O painel (authenticated) continua com acesso.
REVOKE ALL ON FUNCTION public.sync_appointment_notifications(bigint, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_appointment_notifications(bigint, boolean) TO authenticated;

-- Assistente do WhatsApp: só a edge function (service role) chama.
REVOKE ALL ON FUNCTION public.assistente_cancelar(uuid, text, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.assistente_remarcar(uuid, text, bigint, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assistente_cancelar(uuid, text, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.assistente_remarcar(uuid, text, bigint, timestamptz) TO service_role;

-- Rate limit da agenda pública: chamado por dentro de marcar_horario_site.
REVOKE ALL ON FUNCTION public.limite_pedido_publico(uuid, text) FROM PUBLIC, anon, authenticated;

-- Opcional (recomendado): parar de dar EXECUTE automático em função nova.
-- Todas as RPCs públicas do projeto já têm GRANT explícito, então isso não
-- quebra nada existente; só obriga a próxima função a declarar quem pode chamar.
-- ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
--   REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
