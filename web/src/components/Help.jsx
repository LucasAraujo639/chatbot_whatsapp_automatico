import { useState } from 'react'

// Botón circular "?" que despliega la ayuda detallada de una sección o campo.
export function HelpButton({ open, onToggle, label = 'Ver ayuda', size = 'sm' }) {
  return (
    <button
      type="button"
      className={'help-btn' + (size === 'md' ? ' md' : '') + (open ? ' on' : '')}
      aria-expanded={open}
      aria-label={open ? 'Ocultar ayuda' : label}
      title={open ? 'Ocultar ayuda' : label}
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
        onToggle()
      }}
    >
      ?
    </button>
  )
}

// Encabezado de sección/subsección con botón "?":
// cerrado muestra para qué sirve (`summary`); al tocar "?" muestra la explicación completa (`help`).
export function SectionHeader({ as: Tag = 'h2', title, summary, help, action, compact = false, style }) {
  const [open, setOpen] = useState(false)
  const size = Tag === 'h2' ? 'md' : 'sm'
  return (
    <div className={'section-help' + (compact ? ' compact' : '')} style={style}>
      <div className="section-help-head">
        <div className="section-help-title">
          <Tag>{title}</Tag>
          {help && <HelpButton open={open} onToggle={() => setOpen((v) => !v)} size={size} />}
        </div>
        {action && <div className="section-help-action">{action}</div>}
      </div>
      {open && help ? (
        <div className="help-panel">{help}</div>
      ) : (
        summary && <p className="hint section-summary">{summary}</p>
      )}
    </div>
  )
}

// Campo de formulario con botón "?":
// cerrado muestra una línea breve de para qué sirve (`summary`); al tocar "?" muestra el detalle (`help`).
export function HelpField({ label, summary, help, style, className = '', children }) {
  const [open, setOpen] = useState(false)
  return (
    <div className={'f' + (className ? ' ' + className : '')} style={style}>
      <div className="field-head">
        <span className="field-label">{label}</span>
        {help && <HelpButton open={open} onToggle={() => setOpen((v) => !v)} />}
      </div>
      {open && help ? (
        <div className="help-panel field-help">{help}</div>
      ) : (
        summary && <p className="field-summary">{summary}</p>
      )}
      {children}
    </div>
  )
}

// Bloque inline (ej. checkbox o switch con texto) que también tiene botón "?".
export function HelpInline({ label, summary, help, control, style }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="help-inline" style={style}>
      <div className="help-inline-row">
        {control}
        <div className="help-inline-body">
          <div className="field-head">
            <span className="help-inline-label">{label}</span>
            {help && <HelpButton open={open} onToggle={() => setOpen((v) => !v)} />}
          </div>
          {open && help ? (
            <div className="help-panel field-help">{help}</div>
          ) : (
            summary && <p className="field-summary">{summary}</p>
          )}
        </div>
      </div>
    </div>
  )
}
