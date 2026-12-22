/**
 * Banco sem a migration de um recurso. Quem usa o salão não roda SQL: vê para
 * quem pedir ajuda. O número da migration fica no console para o suporte.
 */
export function precisaAtualizar(migration) {
  console.error(`Migration pendente no Supabase: ${migration}`)
  return 'Este recurso ainda não foi ativado no sistema. Fale com o suporte.'
}
