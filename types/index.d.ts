import type { Scan, Tab, Todo } from '../shared/types'

// Re-exported so older imports of `../types` keep working.
export type * from '../shared/types'

declare module 'claude-code' {
  interface PluginState {
    claudo: {
      todos: Shaped<Todo[]>
      dismissed: string[]
      scan: Shaped<Scan>
      tab: Tab
    }
  }
}
