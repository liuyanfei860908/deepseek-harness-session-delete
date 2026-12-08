import { lstat, mkdir, mkdtemp, realpath, rename, rmdir } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

export const inject = ['connection', 'workspaceRegistry', 'sessionPersistence', 'sessions', 'agents', 'sessionController']

class CannotDelete extends Error {}

async function releaseArchivedSession(ctx, id, session) {
  const agent = ctx.agents.get(id)
  if (agent?.session !== session || agent.status !== 'idle') {
    throw new CannotDelete('会话仍在使用中，请稍后再试。')
  }

  // The session controller owns web Agents through a Cordis lifecycle effect.
  // Its disposer drains the Agent, flushes and closes the writer, then detaches the Session.
  const owner = ctx.sessionController.agents?.ctx?.fiber
  const label = `agentLoop.lifecycle(${id})`
  const effect = Symbol.for('cordis.effect')
  const matches = [...(owner?._disposables ?? [])].filter(dispose => dispose[effect]?.label === label)
  if (matches.length !== 1 || ctx.sessions.get(id) !== session) {
    throw new CannotDelete('会话由其他任务占用，请先结束该任务。')
  }
  await matches[0]()
  if (ctx.sessions.get(id) !== undefined) {
    throw new CannotDelete('会话尚未释放，请稍后再试。')
  }
}

export async function deleteSession(ctx, id) {
  const registry = ctx.workspaceRegistry
  const storage = ctx.sessionPersistence
  if (typeof storage.acquireLease !== 'function' || typeof storage.root !== 'string') {
    throw new CannotDelete('当前会话存储不支持删除。')
  }

  await registry.enqueueOperation(async () => {
    const state = registry.requireState()
    const activity = await ctx.waterfall('workspace/session-activity', { sessionId: id }, async () => [])
    if (activity.length) throw new CannotDelete('会话还有任务在运行，请等待任务结束后再试。')

    const live = ctx.sessions.get(id)
    if (live !== undefined) {
      if (!state.archivedSessionIds.includes(id)) {
        throw new CannotDelete('会话仍在使用中。请先归档会话，再删除。')
      }
      await releaseArchivedSession(ctx, id, live)
    }

    const snapshot = await storage.stat(id)
    const path = snapshot?.location?.path
    if (snapshot?.header.id !== id || snapshot?.location?.kind !== 'jsonl' || !path) {
      throw new CannotDelete('找不到该会话的记录。')
    }

    const root = await realpath(storage.root)
    const session = dirname(path)
    const physical = await realpath(session)
    if (dirname(dirname(physical)) !== root ||
        physical !== join(root, basename(dirname(session)), basename(session)) ||
        !(await lstat(session)).isDirectory() || !(await lstat(path)).isFile()) {
      throw new CannotDelete('无法确认会话目录，删除已停止。')
    }

    const trash = join(dirname(root), 'archive-trash')
    await mkdir(trash, { recursive: true, mode: 0o700 })
    if (!(await lstat(trash)).isDirectory()) {
      throw new CannotDelete('回收目录不可用。')
    }
    const lease = await storage.acquireLease(id, snapshot.header.cwd, session)
    try {
      const latest = await storage.stat(id)
      if (ctx.sessions.get(id) !== undefined || latest?.location?.path !== path ||
          latest.revision !== snapshot.revision) {
        throw new CannotDelete('会话记录刚刚发生变化，请重试。')
      }

      const folder = await mkdtemp(join(trash, 'session-'))
      const destination = join(folder, basename(session))
      let moved = false
      try {
        await rename(session, destination)
        moved = true
        await registry.setState({
          ...state,
          archivedSessionIds: state.archivedSessionIds.filter(entry => entry !== id),
          pinnedSessionIds: state.pinnedSessionIds.filter(entry => entry !== id),
        })
      } catch (error) {
        if (moved) await rename(destination, session)
        await rmdir(folder)
        throw error
      }
    } finally {
      await lease.release()
    }
  })
}

export function apply(ctx) {
  ctx.connection.fetch.register({
    path: '/api/dsh-archive-delete',
    methods: ['POST'],
    requestBody: 'buffered',
    async fetch(request) {
      if (request.headers.get('x-dsh-archive-delete') !== '1') {
        return new Response(null, { status: 403 })
      }
      const input = await request.json().catch(() => null)
      const id = input?.sessionId
      if (typeof id !== 'string' || id.length === 0 || id.length > 256) {
        return Response.json({ error: '会话 ID 无效。' }, { status: 400 })
      }
      try {
        await deleteSession(ctx, id)
        return Response.json({ ok: true })
      } catch (error) {
        if (error instanceof CannotDelete) {
          return Response.json({ error: error.message }, { status: 409 })
        }
        ctx.logger.warn('Session deletion failed: %s', error)
        return Response.json({ error: '删除失败，请检查 DeepSeek Harness 日志。' }, { status: 500 })
      }
    },
  })
}
