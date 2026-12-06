/**
 * Termos e sugestões por tipo de negócio (profiles.business_type, migration 046).
 * Onde não precisa diferenciar, o texto do app é neutro ("a profissional").
 */
export const SEGMENTOS = {
  manicure: {
    label: 'Manicure / nail designer',
    profissional: 'a manicure',
    fotoTrabalho: 'Unhas',
    exemploNome: 'Ex: Carla Nails',
    exemploBio: 'Ex: Especialista em alongamento em gel',
    servicos: [
      { name: 'Pé e mão', default_price: 50, duration_minutes: 60 },
      { name: 'Mão', default_price: 30, duration_minutes: 45 },
      { name: 'Alongamento em gel', default_price: 150, duration_minutes: 120, maintenance_days: 21 },
    ],
  },
  cabeleireiro: {
    label: 'Cabeleireiro(a) / salão',
    profissional: 'o salão',
    fotoTrabalho: 'Cabelo',
    exemploNome: 'Ex: Studio Bia Hair',
    exemploBio: 'Ex: Cortes, coloração e mechas',
    servicos: [
      { name: 'Corte feminino', default_price: 80, duration_minutes: 60, maintenance_days: 45 },
      { name: 'Escova', default_price: 50, duration_minutes: 45 },
      { name: 'Coloração', default_price: 150, price_max: 300, duration_minutes: 150, pause_after_minutes: 40, pause_minutes: 40, maintenance_days: 45 },
      { name: 'Hidratação', default_price: 70, duration_minutes: 45 },
    ],
  },
  barbearia: {
    label: 'Barbearia',
    profissional: 'a barbearia',
    fotoTrabalho: 'Cortes',
    exemploNome: 'Ex: Barbearia do Léo',
    exemploBio: 'Ex: Corte, barba e acabamento',
    servicos: [
      { name: 'Corte masculino', default_price: 45, duration_minutes: 30, maintenance_days: 21 },
      { name: 'Barba', default_price: 35, duration_minutes: 30 },
      { name: 'Corte + barba', default_price: 70, duration_minutes: 60, maintenance_days: 21 },
    ],
  },
  estetica: {
    label: 'Estética / sobrancelha / cílios',
    profissional: 'a profissional',
    fotoTrabalho: 'Trabalhos',
    exemploNome: 'Ex: Espaço Bella',
    exemploBio: 'Ex: Design de sobrancelha e extensão de cílios',
    servicos: [
      { name: 'Design de sobrancelha', default_price: 45, duration_minutes: 30, maintenance_days: 21 },
      { name: 'Extensão de cílios', default_price: 150, duration_minutes: 120, maintenance_days: 21 },
    ],
  },
  outro: {
    label: 'Outro',
    profissional: 'a profissional',
    fotoTrabalho: 'Trabalhos',
    exemploNome: 'Ex: Studio Beleza',
    exemploBio: 'Ex: Conte em uma frase o que você faz',
    servicos: [{ name: 'Atendimento', default_price: 50, duration_minutes: 60 }],
  },
}

export function segmento(tipo) {
  return SEGMENTOS[tipo] || SEGMENTOS.manicure
}

export const OPCOES_SEGMENTO = Object.entries(SEGMENTOS).map(([value, s]) => ({ value, label: s.label }))
