window.__ModuleLoader__.load({
  id: 'dsh-archive-delete',
  factory(require) {
    const { createElement: h, useState, useSyncExternalStore } = require('react')
    const { Button, Modal } = require('@deepseek-ai/dsh-client-ui-primitives')

    const inject = ['slots', 'sessions', 'remote', 'contextMenus']

    function apply(ctx) {
      if (!ctx.remote.$host.isLoopback) return

      const listeners = new Set()
      let target = null
      const select = value => {
        target = value
        for (const listener of listeners) listener()
      }
      const subscribeTarget = listener => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      }

      function Confirmation({ sessionId, displayTitle }) {
        const [pending, setPending] = useState(false)
        const [error, setError] = useState('')
        const close = () => { if (!pending) select(null) }

        async function remove() {
          setPending(true)
          setError('')
          try {
            const response = await fetch('/api/dsh-archive-delete', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'x-dsh-archive-delete': '1' },
              body: JSON.stringify({ sessionId }),
            })
            const result = await response.json()
            if (!response.ok || !result.ok) throw new Error(result.error || '删除失败，请重试。')
          } catch (reason) {
            setError(reason instanceof Error ? reason.message : '删除失败，请重试。')
            setPending(false)
            return
          }
          select(null)
          await ctx.sessions.refresh()
        }

        return h(Modal, {
          open: true,
          onClose: close,
          closeLabel: '关闭',
          title: '删除会话',
          description: `将「${displayTitle || '未命名会话'}」移到本机回收目录？`,
          footer: [
            h(Button, { key: 'cancel', variant: 'outline', onClick: close, disabled: pending }, '取消'),
            h(Button, { key: 'delete', variant: 'outline', onClick: remove, disabled: pending,
              style: { color: 'var(--dsw-alias-state-error-primary)' } },
              pending ? '正在删除…' : '删除'),
          ],
        }, error && h('p', { role: 'alert' }, error))
      }

      function Overlay() {
        const selected = useSyncExternalStore(subscribeTarget, () => target)
        return selected && h(Confirmation, { key: selected.sessionId, ...selected })
      }

      ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay', id: 'archive-delete-confirmation',
      }, Overlay))
      ctx.effect(() => ctx.contextMenus.register({
        id: 'session.delete-session',
        target: 'session',
        order: 700,
        resolve: session => [{
          id: 'delete-session', label: '删除会话', icon: { key: 'workspace.delete' },
          danger: true, afterContent: true, run: () => select(session),
        }],
      }))
    }

    return { inject, apply }
  },
})
