/** Texto curto de ajuda abaixo de um campo ou título. */
export default function Ajuda({ id, children, style }) {
  return <p id={id} style={{ margin: '4px 0 0', fontSize: 13, lineHeight: 1.45, color: '#64748b', ...style }}>{children}</p>
}
