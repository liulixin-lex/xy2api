/**
 * Round 10 (T8): every form dialog (.fd) says what each field is; formDialog.css no longer infers the label column
 * from the markup with :has() selector lists (the minifier rewrote them, and they gridded blocks nobody meant as fields:
 * the announcement targeting's side-by-side condition fields, whose 208px type select was squeezed to one character a
 * line). This reads the real templates of every .fd form, and of the field components rendered inside one, and checks
 * that each block the old inference would have gridded is marked .fd-row (a label and a switch on one line:
 * .fd-row--switch). Fields laid side by side (a grid-cols or flex-row parent) keep their label above, unmarked.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse } from 'vue/compiler-sfc'

const SRC = resolve(__dirname, '../../../..')
const css = readFileSync(resolve(__dirname, '../formDialog.css'), 'utf8')

/** Field components rendered inside a .fd form (their whole template is in the form). */
const INSIDE_FD = [
  'components/admin/announcements/AnnouncementTargetingEditor.vue',
  'components/admin/group/GroupAliasField.vue',
  'components/admin/group/GroupCategoryField.vue',
  'components/admin/group/GroupSystemPromptFields.vue',
  'components/admin/group/LongContextPricingFields.vue',
  'components/admin/group/ReasoningEffortPolicyFields.vue',
  'components/admin/monitor/MonitorAdvancedRequestConfig.vue',
  'components/user/UserAttributeForm.vue'
]

type Node = { type: number; tag?: string; props?: Array<{ type: number; name: string; value?: { content: string }; arg?: { content: string }; exp?: { content: string } }>; children?: Node[]; loc: { start: { line: number } } }

function classes(n: Node): string[] {
  const out: string[] = []
  for (const p of n.props ?? []) {
    if (p.type === 6 && p.name === 'class' && p.value) out.push(...p.value.content.split(/\s+/).filter(Boolean))
    if (p.type === 7 && p.name === 'bind' && p.arg?.content === 'class' && p.exp) out.push(`{${p.exp.content}}`)
  }
  return out
}
const elements = (n: Node) => (n.children ?? []).filter((c) => c.type === 1)
const isFd = (c: string[]) => c.includes('fd') || c.some((x) => x.startsWith('{') && /'fd[ ']/.test(x))
const sideBySide = (c: string[]) => c.some((x) => x.includes('grid-cols-') || /(^|:)flex-row$/.test(x))

/** Blocks the old inference gridded: a div or label whose first element is .input-label, or a div whose first element is a div.mb-1.5 holding a label. */
function inferred(file: string, wholeTemplate: boolean): Array<{ line: number; marked: boolean }> {
  const { descriptor } = parse(readFileSync(resolve(SRC, file), 'utf8'), { filename: file })
  const out: Array<{ line: number; marked: boolean }> = []
  const walk = (n: Node, inFd: boolean, parent: Node | null) => {
    const c = n.type === 1 ? classes(n) : []
    const fd = inFd || isFd(c)
    if (n.type === 1 && fd && (n.tag === 'div' || n.tag === 'label') && !(parent && parent.type === 1 && sideBySide(classes(parent)))) {
      const first = elements(n)[0]
      if (first) {
        const fc = classes(first)
        const a = fc.includes('input-label')
        const b = n.tag === 'div' && first.tag === 'div' && fc.includes('mb-1.5') && elements(first).some((k) => k.tag === 'label')
        if (a || b) out.push({ line: n.loc.start.line, marked: c.includes('fd-row') })
      }
    }
    for (const k of n.children ?? []) walk(k, fd, n)
  }
  walk(descriptor.template!.ast as unknown as Node, wholeTemplate, null)
  return out
}

function vueFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (name === '__tests__' || name === 'node_modules') return []
    return statSync(path).isDirectory() ? vueFiles(path) : name.endsWith('.vue') ? [relative(SRC, path)] : []
  })
}

const FORMS = vueFiles(SRC).filter((file) => /class="[^"]*\bfd\b[^"]*"|'fd[ ']/.test(readFileSync(resolve(SRC, file), 'utf8')))

describe('form dialogs say what each field is (round 10)', () => {
  it('formDialog.css infers nothing from the markup', () => {
    expect(css.replace(/\/\*[\s\S]*?\*\//g, '')).not.toContain(':has(')
  })

  it('a button in a row keeps its own width (the old grid stretched a switch or a text button across the column)', () => {
    expect(css).toMatch(/\.fd \.fd-row > button \{\s*justify-self: start;/)
  })

  it('finds the form dialogs', () => {
    expect(FORMS.length).toBeGreaterThanOrEqual(23)
    expect(FORMS).toContain('views/admin/GroupsView.vue')
    expect(FORMS).toContain('components/admin/user/UserCreateModal.vue')
  })

  it.each(FORMS)('%s: every field block is a .fd-row', (file) => {
    const unmarked = inferred(file, false).filter((b) => !b.marked).map((b) => b.line)
    expect(unmarked, `unmarked field blocks at lines ${unmarked.join(', ')}`).toEqual([])
  })

  it.each(INSIDE_FD)('%s (inside a form): every field block is a .fd-row', (file) => {
    const unmarked = inferred(file, true).filter((b) => !b.marked).map((b) => b.line)
    expect(unmarked, `unmarked field blocks at lines ${unmarked.join(', ')}`).toEqual([])
  })

  it('the announcement targeting conditions keep their labels above (side by side, never a row)', () => {
    const source = readFileSync(resolve(SRC, 'components/admin/announcements/AnnouncementTargetingEditor.vue'), 'utf8')
    expect(source).not.toContain('fd-row')
  })

  it('a label and a switch on one line is a switch row, without the flex classes it no longer needs', () => {
    for (const file of ['components/admin/monitor/MonitorFormDialog.vue', 'components/admin/user/BulkEditUserModal.vue']) {
      const source = readFileSync(resolve(SRC, file), 'utf8')
      expect(source).toMatch(/class="fd-row fd-row--switch"/)
      expect(source).not.toMatch(/class="flex items-center justify-between[^"]*">\s*<label[^>]*class="input-label/)
    }
  })
})
