// `map --design`: the whole design in about 60 lines, so an agent starts from
// the design and not from one screen. Each screen in a line (size, header,
// active tab, main action, components it uses), the navigation in a line, the
// components most used first, and the biggest repeats.
import { layoutRoot, type Workspace } from '../query/doc'
import { screensOf } from '../query/design'
import { allTokens, componentElements, styleElements } from '../query/read'
import { flows, screenLandmarks } from './flows'
import { similar } from './similar'

function strip(name: string): string {
  return name.replace(/\.guix$/, '')
}

function short(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

export function designMap(ws: Workspace, options: { components?: number; repeats?: number } = {}): string[] {
  const screens = screensOf(ws)
  const ordered = [...screens].sort((a, b) => a.name.localeCompare(b.name))
  const width = Math.max(...ordered.map((screen) => screen.name.replace(/\.guix$/, '').length)) + 2
  const lines: string[] = []

  // Counts: what the design declares.
  const tokenNames = new Set(screens.flatMap((screen) => allTokens(screen).map((token) => token.name)))
  const componentIds = new Set<string>()
  const declaredIn = new Map<string, string>()
  // Where each is declared: the first screen that does (as gui components says), else the library.
  const record = (doc: Document, where: string) => {
    for (const el of componentElements(doc)) {
      const id = el.getAttribute('id') ?? ''
      componentIds.add(id)
      if (!declaredIn.has(id)) declaredIn.set(id, where)
    }
  }
  for (const screen of screens) record(screen.doc, screen.name)
  if (ws.library) record(ws.library.doc, 'library')
  const styleCount = new Set([...screens.map((screen) => screen.doc), ...(ws.library ? [ws.library.doc] : [])].flatMap((doc) => styleElements(doc).map((el) => `${el.tagName}:${el.getAttribute('name')}`))).size
  const platform = ws.doc.documentElement.getAttribute('platform')
  lines.push(`design    ${screens.length} screens${platform ? ` · ${platform}` : ''} · ${componentIds.size} components · ${tokenNames.size} tokens · ${styleCount} styles${ws.library ? ' · library' : ''}`)

  // Navigation in a line.
  const flow = flows(ws)
  if (flow.tabs.length) lines.push(`tabs      ${flow.tabs.join(' · ')}`)
  const top = flow.screens.filter((screen) => screen.kind === 'primary').map((screen) => strip(screen.screen))
  const deep = flow.screens.filter((screen) => screen.kind === 'deep').map((screen) => strip(screen.screen))
  if (top.length || deep.length) lines.push(`nav       top-level ${top.join(', ') || 'none'} · deeper ${deep.join(', ') || 'none'}${flow.issues.length ? ` · ${flow.issues.length} issue${flow.issues.length === 1 ? '' : 's'} (gui flows)` : ''}`)

  // Each screen in a line.
  lines.push('screens')
  for (const screen of ordered) {
    const root = layoutRoot(screen.doc)
    const size = root ? `${root.getAttribute('w') ?? '·'}×${root.getAttribute('h') ?? '·'}` : 'empty'
    const marks = screenLandmarks(screen).landmarks
    const header = marks.find((item) => item.kind === 'header')
    const tab = marks.find((item) => item.kind === 'tab-bar')
    const action = marks.find((item) => item.kind === 'primary-action')
    const used = new Map<string, number>()
    for (const el of Array.from(screen.doc.getElementsByTagName('instance'))) used.set(el.getAttribute('component') ?? '', (used.get(el.getAttribute('component') ?? '') ?? 0) + 1)
    const parts = [
      size,
      header?.label ? `"${short(header.label, 22)}"` : '',
      marks.some((item) => item.kind === 'back') ? 'back' : '',
      tab ? `tab ${tab.active ?? '?'}` : '',
      action?.label ? `→ ${short(action.label, 20)}` : '',
      used.size ? `uses ${[...used].map(([id, count]) => `${id}${count > 1 ? ` ×${count}` : ''}`).slice(0, 3).join(', ')}` : '',
    ].filter(Boolean)
    lines.push(`  ${strip(screen.name).padEnd(width)}${parts.join(' · ')}`)
  }

  // Components, most used first.
  const uses = new Map<string, { count: number; screens: Set<string> }>()
  for (const screen of screens) {
    for (const el of Array.from(screen.doc.getElementsByTagName('instance'))) {
      const id = el.getAttribute('component') ?? ''
      const entry = uses.get(id) ?? { count: 0, screens: new Set() }
      entry.count += 1
      entry.screens.add(screen.name)
      uses.set(id, entry)
    }
  }
  const ranked = [...componentIds].map((id) => ({ id, ...(uses.get(id) ?? { count: 0, screens: new Set<string>() }) })).sort((a, b) => b.count - a.count)
  const maxComponents = options.components ?? 10
  if (ranked.length) {
    lines.push('components')
    for (const item of ranked.slice(0, maxComponents)) {
      lines.push(`  ${item.id} ×${item.count} on ${item.screens.size} · in ${declaredIn.get(item.id) === 'library' ? 'library' : strip(declaredIn.get(item.id) ?? '?')}`)
    }
    if (ranked.length > maxComponents) lines.push(`  … +${ranked.length - maxComponents} more (gui components)`)
  }

  // The biggest repeats: what could become components.
  const groups = similar(ws).groups.slice(0, options.repeats ?? 4)
  if (groups.length) {
    lines.push('repeats   (gui similar)')
    for (const group of groups) lines.push(`  ${group.id} "${group.name}" ×${group.count} on ${group.screens.length}${group.sameAs ? ` = ${group.sameAs}` : ''}`)
  }
  lines.push(`covered ${screens.length} of ${screens.length} screens`)
  return lines
}
