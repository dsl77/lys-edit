import { Folder, FolderOpen, FolderPlus, Images, Pencil, Play, Plus, Trash2, Workflow as WorkflowIcon } from 'lucide-react'
import { useState } from 'react'
import { relatedFolders, shortDir, themeById, WORKFLOW_THEMES } from '../core/projects'
import type { AssetMeta, Preset, Project, Workflow } from '../core/types'
import { Slider } from './controls'

export type LibScope = { kind: 'todas' } | { kind: 'projeto'; id: string } | { kind: 'pasta'; dir: string }

/** Coluna da Biblioteca: todas as fotos, projetos, pastas de origem e workflows. */
export function LibrarySidebar({
  assets,
  scope,
  setScope,
  projects,
  workflows,
  presets,
  selectedCount,
  onCreateProject,
  onRenameProject,
  onDeleteProject,
  onSetProjectWorkflow,
  onDropToProject,
  onSaveWorkflow,
  onDeleteWorkflow,
  onApplyWorkflow,
  onOpenFolder,
}: {
  assets: AssetMeta[]
  scope: LibScope
  setScope: (s: LibScope) => void
  projects: Project[]
  workflows: Workflow[]
  presets: Preset[]
  selectedCount: number
  onCreateProject: (name: string, workflowId: string | undefined, withSelection: boolean) => void
  onRenameProject: (id: string, name: string) => void
  onDeleteProject: (id: string) => void
  onSetProjectWorkflow: (id: string, workflowId: string | undefined) => void
  onDropToProject: (id: string, assetIds: string[]) => void
  onSaveWorkflow: (w: Workflow) => void
  onDeleteWorkflow: (id: string) => void
  onApplyWorkflow: (id: string) => void
  onOpenFolder?: (dir: string) => void
}) {
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [wf, setWf] = useState('')
  const [withSel, setWithSel] = useState(true)
  const [renaming, setRenaming] = useState<string>()
  const [rename, setRename] = useState('')
  const [editing, setEditing] = useState<Workflow>()
  const [dropOn, setDropOn] = useState<string>()
  const folders = relatedFolders(assets)
  const current = scope.kind === 'projeto' ? projects.find((p) => p.id === scope.id) : undefined

  const newWorkflow = (): Workflow => ({ id: crypto.randomUUID(), name: '', theme: WORKFLOW_THEMES[0].id, strength: 100, createdAt: Date.now() })

  return (
    <aside className="glass panel side lib-side" aria-label="Biblioteca e projetos">
      <h3>
        <Images size={13} /> Biblioteca
      </h3>
      <div className="list">
        <button className={scope.kind === 'todas' ? 'current' : ''} aria-label="Todas as fotos" onClick={() => setScope({ kind: 'todas' })}>
          <span>Todas as fotos</span>
          <span className="quiet">{assets.length}</span>
        </button>
      </div>

      <div className="divider" />
      <div className="row lib-head">
        <h3>
          <FolderOpen size={13} /> Projetos
        </h3>
        <span className="spacer" />
        <button className="btn small" aria-label="Criar projeto" onClick={() => setCreating((v) => !v)}>
          <Plus size={13} /> Criar
        </button>
      </div>
      {creating && (
        <form
          className="lib-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (!name.trim()) return
            onCreateProject(name.trim(), wf || undefined, withSel && selectedCount > 0)
            setName('')
            setCreating(false)
          }}
        >
          <input aria-label="Nome do projeto" placeholder="Ex.: Casamento Ana e Leo" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          <select aria-label="Workflow do projeto" value={wf} onChange={(e) => setWf(e.target.value)}>
            <option value="">Sem workflow</option>
            {workflows.map((w) => (
              <option key={w.id} value={w.id} data-no-tr>
                {w.name}
              </option>
            ))}
          </select>
          {selectedCount > 0 && (
            <label className="row quiet">
              <input type="checkbox" checked={withSel} onChange={(e) => setWithSel(e.target.checked)} /> {`Incluir as ${selectedCount} fotos selecionadas`}
            </label>
          )}
          <div className="row">
            <button className="btn small primary" type="submit" disabled={!name.trim()}>
              Criar projeto
            </button>
            <button className="btn small" type="button" aria-label="Cancelar novo projeto" onClick={() => setCreating(false)}>
              Cancelar
            </button>
          </div>
        </form>
      )}
      <div className="list">
        {projects.map((p) =>
          renaming === p.id ? (
            <form
              key={p.id}
              className="lib-form"
              onSubmit={(e) => {
                e.preventDefault()
                if (rename.trim()) onRenameProject(p.id, rename.trim())
                setRenaming(undefined)
              }}
            >
              <input aria-label="Novo nome do projeto" value={rename} onChange={(e) => setRename(e.target.value)} autoFocus onBlur={() => setRenaming(undefined)} />
            </form>
          ) : (
            <button
              key={p.id}
              className={`${current?.id === p.id ? 'current' : ''}${dropOn === p.id ? ' drop-on' : ''}`}
              aria-label={`Projeto ${p.name}`}
              data-no-tr
              onClick={() => setScope({ kind: 'projeto', id: p.id })}
              onDoubleClick={() => {
                setRenaming(p.id)
                setRename(p.name)
              }}
              onDragOver={(e) => {
                if (!e.dataTransfer.types.includes('application/x-norva-fotos')) return
                e.preventDefault()
                setDropOn(p.id)
              }}
              onDragLeave={() => setDropOn(undefined)}
              onDrop={(e) => {
                e.preventDefault()
                setDropOn(undefined)
                const ids = (e.dataTransfer.getData('application/x-norva-fotos') || '').split(',').filter(Boolean)
                if (ids.length) onDropToProject(p.id, ids)
              }}
            >
              <span>{p.name}</span>
              <span className="quiet">{p.assetIds.length}</span>
            </button>
          ),
        )}
        {!projects.length && !creating && <span className="quiet">Nenhum projeto. Crie um para cada trabalho (ensaio, casamento, evento) e arraste as fotos para ele.</span>}
      </div>
      {current && (
        <div className="lib-project">
          <select aria-label="Workflow do projeto" value={current.workflowId ?? ''} onChange={(e) => onSetProjectWorkflow(current.id, e.target.value || undefined)}>
            <option value="">Sem workflow</option>
            {workflows.map((w) => (
              <option key={w.id} value={w.id} data-no-tr>
                {w.name}
              </option>
            ))}
          </select>
          <div className="row">
            <button
              className="btn small"
              aria-label="Renomear projeto"
              onClick={() => {
                setRenaming(current.id)
                setRename(current.name)
              }}
            >
              <Pencil size={13} />
            </button>
            <button className="btn small" aria-label="Apagar projeto" onClick={() => onDeleteProject(current.id)}>
              <Trash2 size={13} />
            </button>
          </div>
        </div>
      )}

      {folders.length > 0 && (
        <>
          <div className="divider" />
          <h3>
            <Folder size={13} /> Pastas relacionadas
          </h3>
          <div className="list">
            {folders.map((f) => (
              <button key={f.dir} className={scope.kind === 'pasta' && scope.dir === f.dir ? 'current' : ''} aria-label={`Pasta ${shortDir(f.dir)}`} title={f.dir} data-no-tr onClick={() => setScope({ kind: 'pasta', dir: f.dir })}>
                <span>{shortDir(f.dir)}</span>
                <span className="quiet">{f.count}</span>
              </button>
            ))}
          </div>
          {scope.kind === 'pasta' && onOpenFolder && (
            <button className="btn small" aria-label="Abrir esta pasta" onClick={() => onOpenFolder(scope.dir)}>
              <FolderPlus size={13} /> Abrir no sistema
            </button>
          )}
        </>
      )}

      <div className="divider" />
      <div className="row lib-head">
        <h3>
          <WorkflowIcon size={13} /> Workflows
        </h3>
        <span className="spacer" />
        <button className="btn small" aria-label="Criar workflow" onClick={() => setEditing(newWorkflow())}>
          <Plus size={13} /> Criar
        </button>
      </div>
      <div className="list">
        {workflows.map((w) => (
          <div key={w.id} className="lib-wf">
            <button aria-label={`Editar workflow ${w.name}`} data-no-tr onClick={() => setEditing({ ...w })}>
              <span>{w.name}</span>
              <span className="quiet">{themeById(w.theme).label}</span>
            </button>
            <button className="btn small" aria-label="Aplicar workflow" onClick={() => onApplyWorkflow(w.id)}>
              <Play size={12} />
            </button>
          </div>
        ))}
        {!workflows.length && <span className="quiet">Um workflow guarda o retoque de um tipo de trabalho para aplicar em projetos inteiros.</span>}
      </div>

      {editing && (
        <div className="help-back" onClick={() => setEditing(undefined)}>
          <form
            className="glass help remove-box wf-box"
            role="dialog"
            aria-label="Workflow"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault()
              if (!editing.name.trim()) return
              onSaveWorkflow({ ...editing, name: editing.name.trim() })
              setEditing(undefined)
            }}
          >
            <h2>
              <WorkflowIcon size={17} /> {workflows.some((w) => w.id === editing.id) ? 'Editar workflow' : 'Criar workflow'}
            </h2>
            <input aria-label="Nome do workflow" placeholder="Ex.: Casamentos do estúdio" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} autoFocus />
            <div className="wf-themes" role="radiogroup" aria-label="Tema do workflow">
              {WORKFLOW_THEMES.map((t) => (
                <button key={t.id} type="button" className="wf-theme" role="radio" aria-checked={editing.theme === t.id} aria-pressed={editing.theme === t.id} aria-label={`Tema ${t.label}`} onClick={() => setEditing({ ...editing, theme: t.id })}>
                  <b>{t.label}</b>
                  <span className="quiet">{t.description}</span>
                </button>
              ))}
            </div>
            <Slider label="Intensidade do retoque" value={editing.strength} min={0} max={100} defaultValue={100} onChange={(v) => setEditing({ ...editing, strength: v })} />
            <select aria-label="Preset do workflow" value={editing.presetId ?? ''} onChange={(e) => setEditing({ ...editing, presetId: e.target.value || undefined })}>
              <option value="">Sem preset</option>
              {presets.map((p) => (
                <option key={p.id} value={p.id} data-no-tr>
                  {p.name}
                </option>
              ))}
            </select>
            <div className="row">
              <button className="btn primary" type="submit" disabled={!editing.name.trim()}>
                Salvar workflow
              </button>
              {workflows.some((w) => w.id === editing.id) && (
                <button
                  className="btn warn"
                  type="button"
                  aria-label="Apagar workflow"
                  onClick={() => {
                    onDeleteWorkflow(editing.id)
                    setEditing(undefined)
                  }}
                >
                  <Trash2 size={14} /> Apagar
                </button>
              )}
              <span className="spacer" />
              <button className="btn" type="button" aria-label="Fechar sem salvar" onClick={() => setEditing(undefined)}>
                Cancelar
              </button>
            </div>
          </form>
        </div>
      )}
    </aside>
  )
}
