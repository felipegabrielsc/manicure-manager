// Aparência da página do salão (profiles.site_config, 051). Tudo que vem do banco
// passa por normalizarSite: só entram valores desta lista e cor em #rrggbb.

export const PALETAS = {
  oceano: { nome: 'Oceano', cor: '#2563eb', cor2: '#1e3a8a' },
  rose: { nome: 'Rosé', cor: '#db2777', cor2: '#831843' },
  lavanda: { nome: 'Lavanda', cor: '#7c3aed', cor2: '#4c1d95' },
  vinho: { nome: 'Vinho', cor: '#9f1239', cor2: '#4c0519' },
  terracota: { nome: 'Terracota', cor: '#c2410c', cor2: '#7c2d12' },
  dourado: { nome: 'Dourado', cor: '#a16207', cor2: '#422006' },
  floresta: { nome: 'Floresta', cor: '#15803d', cor2: '#14532d' },
  grafite: { nome: 'Grafite', cor: '#334155', cor2: '#0f172a' },
}

export const FONTES = {
  moderna: { nome: 'Moderna', css: "Inter, system-ui, -apple-system, 'Segoe UI', sans-serif" },
  elegante: { nome: 'Elegante', css: "Georgia, 'Times New Roman', serif" },
  redonda: { nome: 'Arredondada', css: "ui-rounded, 'Arial Rounded MT Bold', 'Trebuchet MS', sans-serif" },
}
export const CAPAS = { cheia: 'Foto no fundo', dividida: 'Foto ao lado', simples: 'Só a logo' }
export const GALERIAS = { grade: 'Grade', mosaico: 'Mosaico', carrossel: 'Carrossel' }
export const ANIMACOES = { nenhuma: 'Nenhuma', bolhas: 'Bolhas', brilhos: 'Brilhos', petalas: 'Pétalas', aurora: 'Aurora', ondas: 'Ondas' }
export const INTENSIDADES = { suave: 'Suave', media: 'Média', forte: 'Forte' }
export const VELOCIDADES = { lenta: 'Lenta', normal: 'Normal', rapida: 'Rápida' }
export const SECOES = { fotos: 'Fotos dos trabalhos', servicos: 'Serviços e preços', avaliacoes: 'Avaliações', sobre: 'Sobre o salão', local: 'Endereço e contato' }

export const RECURSO_SITE = 'Site personalizado'
export const maxFotos = (pro) => (pro ? 24 : 8)

export const SITE_PADRAO = {
  paleta: 'oceano', cor: '', fonte: 'moderna', capa: 'cheia', animacao: 'nenhuma', intensidade: 'suave', velocidade: 'normal',
  frase: '', botao: '', galeria: 'grade', secoes: Object.keys(SECOES).map((id) => ({ id, on: true })),
}

const daLista = (valor, lista, padrao) => (typeof valor === 'string' && Object.hasOwn(lista, valor) ? valor : padrao)
const texto = (valor, max) => (typeof valor === 'string' ? valor.slice(0, max) : '')

/** Config completa e segura. Sem o plano, só a paleta vale (igual ao banco). */
export function normalizarSite(bruto, { pro = false } = {}) {
  const b = bruto && typeof bruto === 'object' && !Array.isArray(bruto) ? bruto : {}
  const paleta = daLista(b.paleta, PALETAS, SITE_PADRAO.paleta)
  if (!pro) return { ...SITE_PADRAO, secoes: SITE_PADRAO.secoes.map((s) => ({ ...s })), paleta }
  const vistas = new Set()
  const secoes = (Array.isArray(b.secoes) ? b.secoes : [])
    .filter((s) => s && typeof s.id === 'string' && Object.hasOwn(SECOES, s.id) && !vistas.has(s.id) && vistas.add(s.id))
    .map((s) => ({ id: s.id, on: s.on !== false }))
  // Seção nova do sistema aparece no fim, sem a pessoa refazer a ordem.
  for (const id of Object.keys(SECOES)) if (!vistas.has(id)) secoes.push({ id, on: true })
  return {
    paleta,
    cor: /^#[0-9a-f]{6}$/i.test(b.cor || '') ? b.cor.toLowerCase() : '',
    fonte: daLista(b.fonte, FONTES, SITE_PADRAO.fonte),
    capa: daLista(b.capa, CAPAS, SITE_PADRAO.capa),
    animacao: daLista(b.animacao, ANIMACOES, SITE_PADRAO.animacao),
    intensidade: daLista(b.intensidade, INTENSIDADES, SITE_PADRAO.intensidade),
    velocidade: daLista(b.velocidade, VELOCIDADES, SITE_PADRAO.velocidade),
    frase: texto(b.frase, 90),
    botao: texto(b.botao, 28),
    galeria: daLista(b.galeria, GALERIAS, SITE_PADRAO.galeria),
    secoes,
  }
}

const canais = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const emHex = (rgb) => `#${rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`
export const misturar = (a, b, peso) => {
  const x = canais(a)
  const y = canais(b)
  return emHex(x.map((v, i) => v * (1 - peso) + y[i] * peso))
}

function luminancia(hex) {
  const [r, g, b] = canais(hex).map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contraste(a, b) {
  const [x, y] = [luminancia(a), luminancia(b)].sort((m, n) => n - m)
  return (x + 0.05) / (y + 0.05)
}

/** Escurece até o texto branco ficar legível (4,5:1). Cor clara não some em botão nem link. */
export function corLegivel(hex) {
  let cor = hex
  for (let i = 0; i < 20 && contraste(cor, '#ffffff') < 4.5; i += 1) cor = misturar(cor, '#000000', 0.08)
  return cor
}

/** Variáveis de cor e fonte para a página do salão e o agendamento. */
export function variaveisDoSite(site) {
  const paleta = PALETAS[site.paleta] || PALETAS.oceano
  const cor = corLegivel(site.cor || paleta.cor)
  const cor2 = site.cor ? misturar(cor, '#000000', 0.45) : paleta.cor2
  const suave = misturar(cor, '#ffffff', 0.92)
  return {
    '--sp-cor': cor,
    '--sp-cor2': cor2,
    '--sp-suave': suave,
    '--sp-fonte': (FONTES[site.fonte] || FONTES.moderna).css,
    '--bk-accent': cor,
    '--bk-accent-soft': suave,
  }
}
