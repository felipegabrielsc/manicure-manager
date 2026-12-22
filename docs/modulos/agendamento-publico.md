# Agendamento público

## A. Objetivo

A cliente marca sozinha: escolhe serviços, profissional, dia e hora, confirma o e-mail com um código (conta sem senha, `051`) e recebe um link para ver, pôr na agenda do celular, remarcar ou cancelar. O salão aceita ou recusa na Agenda.

## B. Arquitetura interna

`AgendamentoPublico.jsx` é um assistente por etapas: serviços → profissional (só se houver equipe) → horário → dados → revisão → pronto. Cada etapa entra no histórico do navegador, então o voltar do celular volta uma etapa. Uma barra fixa embaixo mostra o resumo e o botão da etapa. `PerfilPublico.jsx` é `/perfil/:userId`. `ResumoAgendamento.jsx` é `/resumo/:token` ("Meu horário"). Nenhuma das três usa `AppLayout`.

## C. Arquivos

As três páginas; `src/utils/publicBooking.js` (regras, horários livres, textos, `.ics`, Google Agenda, memória da cliente no aparelho); `src/components/booking/` (`DayStrip`, `SlotPicker`, `useDisponibilidade`, `booking.css`); `src/utils/scheduling.js` (`fetchPublicOccupation`, `mapPublicBusy`); `src/utils/bookingMessages.js`; `src/utils/deposit.js`. Versão vigente das RPCs na `050`.

## D. Fluxo

A página lê `get_agenda_publica` (serviços, equipe, expediente, regras) e `get_ocupacao_publica` (ocupação de vários dias de uma vez, para marcar na faixa de dias quais têm vaga e achar o "Primeiro horário livre"). Sem a `050`, cai para `get_agenda_publica` dia a dia. Não faz `insert` anônimo em `appointments`. Atalhos: "Repetir o último" (só no aparelho, `localStorage` `agendar:<salão>`, apagável) e "Primeiro horário livre". Dia sem vaga oferece `entrar_lista_espera`. Link com id inválido mostra "Link não encontrado"; agenda com `booking_active = false` mostra Agenda fechada com botão de WhatsApp. O sucesso tem Google Agenda, arquivo `.ics` e o link "Ver ou mudar meu horário".

O salão copia o link em Configurações: `/agendar/` + id do workspace.

## E. Banco

`marcar_horario_site`, `get_agenda_publica`, `get_ocupacao_publica`, `get_resumo_publico`, `cancelar_pelo_cliente`, `remarcar_pelo_cliente`, `get_perfil_publico`, `limite_pedido_publico`, `public_booking_hits`, `waitlist`. A `004` fecha o acesso anônimo direto às tabelas. Front e SQL precisam estar alinhados.

## F. Regras

Lock por salão na transação. Conflito com expediente, almoço, bloqueio e horário ocupado (inclui `CONCLUIDO`). Antecedência mínima e dias abertos (regras do link, ver `05-regras-de-negocio.md`). Cancelar/remarcar pelo link segue o prazo do salão e o limite de 3 mudanças. Cupom opcional. Sinal PIX é texto com a chave, não um pagamento liquidado. O status inicial padrão no trecho lido é `PENDENTE`, e a função pode trocar se a confirmação automática estiver ligada. Ler o restante da `036` antes de mudar o status.

## G. Dependências

Serviços, expediente, configurações, agenda (aceitar/recusar), notificações e lista de espera.

## H. Segurança

Anon não deve ter policy de insert em `appointments`. A RPC é `SECURITY DEFINER` e por isso ignora RLS por dentro. Ela precisa checar `booking_active` e o limite. Não acrescentar select de telefone de outras clientes no retorno.

A policy `"blocked_slots_public_read"` da `001` não é removida em migration posterior. Se ainda estiver no banco, um select anônimo em `blocked_slots` lê motivo e horário. A página atual usa RPC. A policy sobra é risco, não fluxo.

## I. Erros

Agenda fechada, nenhum horário livre, limite de pedido. Textos da página estão em `AgendamentoPublico.jsx`.

## J. Testes

`bookingMessages.test.js`, `publicBooking.test.js`. As RPCs da `050` foram testadas em PGlite antes do PR; o roteiro não está no repositório. Sem teste automatizado da página.

## K. Impacto

Alterar a assinatura de `marcar_horario_site` quebra o front na hora. Manter os parâmetros `p_salon`, `p_servico`, `p_quando`, `p_nome`, `p_whatsapp`, `p_cupom` ou versionar a chamada dos dois lados.

## Multissegmento e auditoria (045–049)

A cliente pode escolher até 5 serviços e a profissional, ou "Qualquer profissional". Serviço com preço variável aparece como "a partir de". Pausa do serviço (ex.: tempo de ação da tinta) libera o meio do horário para outro atendimento. Precisa das migrations 045–048.

## Comparação com outros sistemas (dez/2026)

Sistemas grandes do mercado pedem conta (e-mail e senha) para fechar o horário. Aqui a conta também é obrigatória desde a `051`, mas sem senha: um código por e-mail no meio do fluxo, uma vez por aparelho. O link do horário continua abrindo sem login. Diferenciais: barra de resumo fixa, "Primeiro horário livre", "Repetir o último" sem cadastro, regras do link configuráveis pelo salão e remarcação pela própria cliente.

Limitação: horários calculados no fuso America/Sao_Paulo.

## Página do salão e área da cliente (051)

`SiteSalao.jsx` desenha `/perfil/:userId` e a prévia do editor. Tema em `src/utils/siteTema.js`; animações só em CSS (`FundoAnimado.jsx`, `site.css`), paradas com `prefers-reduced-motion`. As cores valem no agendamento por `useMarca`. `MinhaConta.jsx` é `/minha-conta`.
