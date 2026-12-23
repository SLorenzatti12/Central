/** Ficha de alta o edición: misma línea que "Cargar pedido", con el aviso y el botón siempre en la barra de abajo. */
export function Card({ title, action, disabled, hint, msg, error, extra, onSubmit, onEdit, children }: {
  title: string; action: string; disabled?: boolean; hint?: string; msg?: string; error?: string; extra?: React.ReactNode;
  onSubmit: (e: React.FormEvent) => void; onEdit?: () => void; children: React.ReactNode;
}) {
  return (
    <form className="card" autoComplete="off" onSubmit={onSubmit} onChange={onEdit}>
      <h3>{title}</h3>
      <div className="card-body">{children}</div>
      <div className="meter">
        <div className="meter-read">
          {error ? <p role="alert">{error}</p> : msg ? <p role="status">{msg}</p> : <p className="hint">{hint}</p>}
        </div>
        {extra}
        <button type="submit" disabled={disabled}>{action}</button>
      </div>
    </form>
  );
}
