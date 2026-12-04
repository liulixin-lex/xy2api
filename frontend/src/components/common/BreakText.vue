<script lang="ts">
/**
 * A value that breaks only at its natural points (round 18, G4; utils/breakText.ts says where): each piece is
 * unbreakable, a space the value already had or a break mark sits between pieces, and nothing else may break
 * (word-break: keep-all, overflow-wrap: normal, whatever the cell around it says). The white-space it is in decides
 * whether it breaks at all: in a one-line column (DataTable's default) it stays one line; in a column with `wrap` it
 * wraps at those points only. The break mark is an empty span whose ::before is a zero-width space, not a <wbr>:
 * Chromium breaks at a <wbr> even under white-space: nowrap (measured), and generated text is not copied with the
 * value. An e-mail's local part and domain are two blocks, so the line breaks before the '@' first and inside a part
 * only when that part alone is too wide. The value's own spaces stay exactly as they are (repeated, leading, trailing:
 * in the text and in a copied selection) in a span that preserves them and still breaks after them where the column
 * wraps (white-space-collapse only: the wrap mode stays the column's).
 */
import { computed, defineComponent, h, type PropType, type VNode } from 'vue'
import { breakGroups, type BreakKind } from '@/utils/breakText'

/** A break opportunity that follows the white-space around it (see above). */
const breakMark = () => h('span', { class: 'bt-br', 'aria-hidden': 'true' })

export default defineComponent({
  name: 'BreakText',
  props: {
    text: { type: [String, Number] as PropType<string | number | null | undefined>, default: '' },
    kind: { type: String as PropType<BreakKind>, default: 'plain' }
  },
  setup(props) {
    const groups = computed(() => breakGroups(props.text == null ? '' : String(props.text), props.kind))
    return () => {
      const list = groups.value
      const children: Array<VNode | string> = []
      list.forEach((group, gi) => {
        if (gi > 0) children.push(breakMark())
        const pieces: Array<VNode | string> = []
        for (const piece of group) {
          if (piece.text) pieces.push(h('span', { class: 'bt-seg' }, piece.text))
          if (piece.after === '') pieces.push(breakMark())
          else if (piece.after) pieces.push(h('span', { class: 'bt-sp' }, piece.after))
        }
        if (list.length > 1) children.push(h('span', { class: 'bt-part' }, pieces))
        else children.push(...pieces)
      })
      return h('span', { class: ['bt', `bt--${props.kind}`] }, children)
    }
  }
})
</script>

<style>
/* Unscoped, one class each: a page may restyle the value (colour, face) on its own class. */
.bt {
  word-break: keep-all;
  overflow-wrap: normal;
}
/* A piece never breaks (pre: no wrapping) and keeps any space inside it exactly (a bracket kept whole, "（A  B）"). */
.bt-seg {
  white-space: pre;
}
/* Free text (notes, messages, user agents, keywords): it wraps as prose — at its spaces, between CJK characters (a
   Chinese sentence has no spaces), and inside a very long unbroken token only as a last resort, so it never spills.
   Names, e-mails, paths and ids keep the strict natural points above. In a one-line column it stays one line. */
.bt--plain {
  word-break: normal;
  overflow-wrap: break-word;
}
.bt--plain .bt-seg {
  white-space: inherit;
}
.bt-sp {
  white-space-collapse: preserve;
}
.bt-br::before {
  content: '\200b';
}
/* An e-mail's two parts: each an inline block as wide as the line allows, so the break before '@' comes first. */
.bt-part {
  display: inline-block;
  max-width: 100%;
}
</style>
