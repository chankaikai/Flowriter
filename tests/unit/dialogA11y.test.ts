import { describe, expect, it } from 'vitest'
import { enhanceDialog, focusables } from '../../src/renderer/src/lib/dialogA11y'

describe('dialog a11y', () => {
  it('adds role/aria-modal/name, focuses first control, traps Tab, restores focus', () => {
    document.body.innerHTML = '<button id="opener">open</button>'
    const opener = document.getElementById('opener') as HTMLElement
    opener.focus()
    const mask = document.createElement('div')
    mask.className = 'prompt-scrim'
    mask.innerHTML = '<div class="box"><b>重新命名</b><input id="a"><button id="ok">好</button></div>'
    document.body.appendChild(mask)
    const undo = enhanceDialog(mask)
    const dlg = mask.firstElementChild as HTMLElement
    expect(dlg.getAttribute('role')).toBe('dialog')
    expect(dlg.getAttribute('aria-modal')).toBe('true')
    expect(dlg.getAttribute('aria-label')).toBe('重新命名')
    expect(document.activeElement?.id).toBe('a')
    expect(focusables(dlg).map((e) => e.id)).toEqual(['a', 'ok'])
    ;(document.getElementById('ok') as HTMLElement).focus()
    const ev = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    dlg.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
    expect(document.activeElement?.id).toBe('a')
    undo()
    expect(document.activeElement).toBe(opener)
  })
})
