import assert from 'node:assert/strict'
import test from 'node:test'
import { OptimisticMutationQueue } from './live-mutations.ts'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((complete, fail) => { resolve = complete; reject = fail })
  return { promise, resolve, reject }
}

test('rapid same-item mutations persist in intent order while the UI updates immediately', async () => {
  const queue = new OptimisticMutationQueue()
  const first = deferred<void>()
  const second = deferred<void>()
  const persisted: string[] = []
  let value = 'before'

  value = 'first'
  const firstDone = queue.enqueue('task:title', {
    rollback: () => { value = 'before' },
    persist: async () => { persisted.push('first:start'); await first.promise; persisted.push('first:end') },
  })
  value = 'second'
  const secondDone = queue.enqueue('task:title', {
    rollback: () => { value = 'first' },
    persist: async () => { persisted.push('second:start'); await second.promise; persisted.push('second:end') },
  })

  assert.equal(value, 'second')
  await Promise.resolve()
  assert.deepEqual(persisted, ['first:start'])
  first.resolve()
  await firstDone
  assert.deepEqual(persisted, ['first:start', 'first:end', 'second:start'])
  second.resolve()
  await secondDone
  assert.equal(value, 'second')
  assert.deepEqual(persisted, ['first:start', 'first:end', 'second:start', 'second:end'])
})

test('different items persist independently when responses arrive out of order', async () => {
  const queue = new OptimisticMutationQueue()
  const first = deferred<void>()
  const second = deferred<void>()
  const persisted: string[] = []
  const firstDone = queue.enqueue('task:first', {
    rollback: () => undefined,
    persist: async () => { persisted.push('first:start'); await first.promise; persisted.push('first:end') },
  })
  const secondDone = queue.enqueue('task:second', {
    rollback: () => undefined,
    persist: async () => { persisted.push('second:start'); await second.promise; persisted.push('second:end') },
  })

  await Promise.resolve()
  assert.deepEqual(persisted, ['first:start', 'second:start'])
  second.resolve()
  await secondDone
  first.resolve()
  await firstDone

  assert.deepEqual(persisted, ['first:start', 'second:start', 'second:end', 'first:end'])
})

test('an older failure does not roll back a newer successful mutation', async () => {
  const queue = new OptimisticMutationQueue()
  let value = 'before'
  value = 'older'
  const older = queue.enqueue('event:title', {
    rollback: () => { value = 'before' },
    persist: async () => { throw new Error('offline') },
  })
  value = 'newer'
  const newer = queue.enqueue('event:title', {
    rollback: () => { value = 'older' },
    persist: async () => {},
  })
  await Promise.all([older, newer])
  assert.equal(value, 'newer')
  assert.equal(queue.pending(), 0)
})

test('a successful mutation to another field preserves it while rolling back an older failed field', async () => {
  const queue = new OptimisticMutationQueue()
  let title = 'before'
  let completed = false
  title = 'optimistic title'
  const rename = queue.enqueue('task:fields', {
    fields: ['title'],
    rollback: () => { title = 'before' },
    persist: async () => { throw new Error('offline') },
  })
  completed = true
  const complete = queue.enqueue('task:fields', {
    fields: ['completed'],
    rollback: () => { completed = false },
    persist: async () => {},
  })
  await Promise.all([rename, complete])
  assert.equal(title, 'before')
  assert.equal(completed, true)
})

test('a later failure rolls back to the most recently persisted value after an older failure', async () => {
  const queue = new OptimisticMutationQueue()
  const first = deferred<void>()
  let value = 'before'
  let oldRollbacks = 0
  value = 'older'
  const older = queue.enqueue('task:multi', {
    rollback: () => { value = 'before'; oldRollbacks++ },
    persist: () => first.promise,
  })
  value = 'persisted'
  const newer = queue.enqueue('task:multi', {
    rollback: () => { value = 'older' },
    persist: async () => {},
  })
  value = 'latest'
  const latest = queue.enqueue('task:multi', {
    rollback: () => { value = 'persisted' },
    persist: async () => { throw new Error('offline') },
  })
  await Promise.resolve()
  first.reject(new Error('offline'))
  await Promise.all([older, newer, latest])
  assert.equal(value, 'persisted')
  assert.equal(oldRollbacks, 0)
})

test('the latest failed mutation rolls back to the last successfully persisted value', async () => {
  const queue = new OptimisticMutationQueue()
  let value = 'before'
  value = 'first'
  const first = queue.enqueue('task:completed', {
    rollback: () => { value = 'before' },
    persist: async () => {},
  })
  value = 'second'
  const second = queue.enqueue('task:completed', {
    rollback: () => { value = 'first' },
    persist: async () => { throw new Error('server unavailable') },
  })
  await Promise.all([first, second])
  assert.equal(value, 'first')
})

test('multiple failed mutations roll back in reverse order to the initial value', async () => {
  const queue = new OptimisticMutationQueue()
  let value = 'before'
  let rollbacks = 0
  value = 'first'
  const first = queue.enqueue('task:notes', {
    rollback: () => { value = 'before'; rollbacks++ },
    persist: async () => { throw new Error('first failed') },
  })
  value = 'second'
  const second = queue.enqueue('task:notes', {
    rollback: () => { value = 'first'; rollbacks++ },
    persist: async () => { throw new Error('second failed') },
  })
  await Promise.all([first, second])
  assert.equal(value, 'before')
  assert.equal(rollbacks, 2)
})

test('an undefined rejection still triggers targeted rollback', async () => {
  const queue = new OptimisticMutationQueue()
  let value = 'optimistic'
  let failure: unknown = 'not-called'
  await queue.enqueue('event:delete', {
    rollback: () => { value = 'persisted' },
    persist: async () => { throw undefined },
    onFailure: cause => { failure = cause },
  })
  assert.equal(value, 'persisted')
  assert.equal(failure, undefined)
})

test('a throwing failure observer does not block the next queued mutation', async () => {
  const queue = new OptimisticMutationQueue()
  const calls: string[] = []
  let observerCalls = 0

  await queue.enqueue('task:observer', {
    rollback: () => calls.push('rollback'),
    persist: async () => { throw new Error('write failed') },
    onFailure: () => { observerCalls++; throw new Error('toast failed') },
  })
  await queue.enqueue('task:observer', {
    rollback: () => calls.push('unexpected rollback'),
    persist: async () => { calls.push('persisted') },
  })

  assert.deepEqual(calls, ['rollback', 'persisted'])
  assert.equal(observerCalls, 1)
})
