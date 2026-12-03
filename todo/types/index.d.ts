export type TodoItem = {
  id: string
  text: string
  isDone: boolean
  createdAt: number
  doneAt?: number
}

// 프로젝트(세션 작업 폴더) 하나의 할 일
export type TodoProject = {
  name: string
  items: TodoItem[]
}

// 프로젝트 키 → 그 프로젝트의 할 일
export type TodoProjects = Record<string, TodoProject>

declare module 'claude-code' {
  interface PluginState {
    todo: {
      projects: TodoProjects
      /** 패널 보기: '__all__' 또는 프로젝트 키 */
      view: string
      /** 할 일을 넣을 프로젝트 키 (사용자가 고른 것) */
      selected: string
      /** 삭제 버튼을 한 번 누른 프로젝트 키 */
      deleteArmed: string
      inputKey: number
      projectInputKey: number
      isWidgetOff: boolean
      /** 지금 고치고 있는 할 일 id */
      editing: string
      /** 할 일 패널이 열려 있는지 */
      isOpen: boolean
    }
  }
}
