import { expect, test } from 'claude-code/testing'

import {
  addItem,
  archiveDone,
  loadArchive,
  changeProject,
  clearDone,
  createProject,
  editItem,
  findProject,
  listSummary,
  loadProjects,
  mergeProjects,
  projectOptions,
  removeItem,
  removeProject,
  toggleItem,
  whenText,
} from './register'

const NOW = Date.UTC(2026, 11, 2, 1, 0, 0) // 한국 시간 10:00

const PANE = {
  plugin: 'todo',
  component: 'Pane',
  requestId: 'todo',
  props: {
    title: '할 일',
    isFocused: false,
    bodyColumns: 40,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

const BAND = {
  plugin: 'todo',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 120,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

// 예전 버전이 폴더 경로로 만든 키도 섞여 있다
const OLD_KEY = 'c:/users/me/projects/ibreeder2026'
const PROJECTS = {
  [OLD_KEY]: {
    name: 'ibreeder2026',
    items: [
      { id: 'a', text: '9-10시 배포 작업', isDone: false, createdAt: NOW },
      { id: 'b', text: '메일 답장', isDone: true, createdAt: NOW - 86_400_000, doneAt: NOW },
    ],
  },
  pepper: { name: 'pepper', items: [{ id: 'p', text: 'API 문서 정리', isDone: false, createdAt: NOW }] },
}

// 위젯을 끈 상태: 입력창 위 줄이 보인다
const STATE: Record<string, unknown> = {
  projects: PROJECTS,
  view: '__all__',
  selected: OLD_KEY,
  deleteArmed: '',
  inputKey: 0,
  projectInputKey: 0,
  isWidgetOff: true,
}

type Body = Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>
const mount = async ($: Parameters<Body>[0], on: Parameters<Body>[1], state: Record<string, unknown>, props = {}) => {
  on('state.get', (_, e) => ({ value: { value: state[e.key], version: 1 } }))
  on('clock.now', () => ({ value: NOW }))
  return $.ui.mount({ ...PANE, props: { ...PANE.props, ...props }, surface: 'desktop' })
}

test('추가 → 완료 → 삭제 → 완료 비우기', () => {
  let l = addItem([], '  회의 준비 ', NOW, 'x')
  expect(l[0]?.text).toBe('회의 준비')
  expect(addItem(l, '   ', NOW, 'y').length).toBe(1)
  l = addItem(l, '코드 리뷰', NOW, 'y')
  l = toggleItem(l, 'x', NOW)
  expect(l[0]?.isDone).toBe(true)
  expect(clearDone(l).length).toBe(1)
  expect(removeItem(l, 'y').length).toBe(1)
})

test('프로젝트 만들기: 같은 이름(대소문자 무시)이면 기존 것을 고른다', () => {
  const made = createProject(PROJECTS, '  Tims  ')
  expect(made.key).toBe('tims')
  expect(made.next['tims']?.name).toBe('Tims')
  expect(made.next['tims']?.items.length).toBe(0)
  // 예전 폴더 키 프로젝트도 이름으로 찾는다
  expect(createProject(PROJECTS, 'IBREEDER2026').key).toBe(OLD_KEY)
  expect(createProject(PROJECTS, '   ').key).toBe(undefined)
  expect(findProject(PROJECTS, 'Pepper')).toBe('pepper')
})

test('없는 프로젝트엔 추가하지 않고, 삭제는 그 프로젝트만', () => {
  expect(changeProject(PROJECTS, 'nope', l => addItem(l, 'x', NOW, 'x'))).toBe(PROJECTS)
  const gone = removeProject(PROJECTS, 'pepper')
  expect(gone['pepper']).toBe(undefined)
  expect(gone[OLD_KEY]?.items.length).toBe(2)
})

test('쓰기는 저장소 최신 값 위에서: 다른 세션이 만든 프로젝트를 지우지 않는다', () => {
  // 다른 세션이 방금 'pepper' 에 하나 더 추가한 저장소 값
  const fromOther = changeProject(PROJECTS, 'pepper', l => addItem(l, '리뷰', NOW, 'q'))
  const mine = changeProject(fromOther, OLD_KEY, l => addItem(l, '새 할 일', NOW, 'n'))
  expect(mine['pepper']?.items.length).toBe(2)
  expect(mine[OLD_KEY]?.items.length).toBe(3)
})

test('예전 하나짜리 목록은 기본 프로젝트로 옮긴다', () => {
  const moved = loadProjects(undefined, PROJECTS[OLD_KEY].items)
  expect(moved['기본']?.items.length).toBe(2)
  expect(Object.keys(loadProjects(PROJECTS, [])).length).toBe(2)
})

test('고르기 목록과 요약은 이름순', () => {
  const opts = projectOptions(PROJECTS)
  expect(opts[0]?.label).toBe('ibreeder2026 · 1')
  expect(opts[1]?.label).toBe('pepper · 1')
  expect(listSummary(PROJECTS)).toBe('ibreeder2026 1개 · pepper 1개')
  expect(listSummary({})).toBe('프로젝트가 없어요')
})

test('시간 표시', () => {
  expect(whenText(NOW, NOW)).toBe('오늘 10:00')
  expect(whenText(NOW - 86_400_000, NOW)).toBe('어제')
  expect(whenText(NOW - 3 * 86_400_000, NOW)).toBe('3일 전')
})

test('패널 전체 보기: 프로젝트 고르기·만들기, 할 일 입력, 모든 프로젝트 목록', async ($, on) => {
  const ui = await mount($, on, STATE)
  expect((await ui.find({ type: 'Select', key: 'view' })) !== undefined).toBe(true)
  expect((await ui.find({ type: 'Select', key: 'project' })) !== undefined).toBe(true)
  expect((await ui.find({ type: 'Input', key: 'project-0' })) !== undefined).toBe(true)
  expect((await ui.find({ type: 'Input', key: 'new-0' })) !== undefined).toBe(true)
  expect((await ui.find({ type: 'Button', key: 'delete-project' })) !== undefined).toBe(true)
  expect((await ui.find({ type: 'Text', text: /ibreeder2026 · 1/ })) !== undefined).toBe(true)
  expect((await ui.find({ type: 'Text', text: /pepper · 1/ })) !== undefined).toBe(true)
  expect((await ui.find({ type: 'Text', text: /API 문서 정리/ })) !== undefined).toBe(true)
  expect((await ui.find({ type: 'Text', text: /남은 일 2 \/ 전체 3/ })) !== undefined).toBe(true)
  // 추가 버튼은 입력칸 자체 것 하나뿐
  expect((await ui.find({ type: 'Button', key: 'add' })) === undefined).toBe(true)
  // 자동으로 붙던 '(지금)' 표시는 없다
  expect((await ui.find({ type: 'Text', text: /\(지금\)/ })) === undefined).toBe(true)
  await ui.unmount()
})

test('프로젝트가 없으면 만들기 안내와 만들기 칸만', async ($, on) => {
  const ui = await mount($, on, { ...STATE, projects: {}, selected: '' })
  expect((await ui.find({ type: 'Text', text: /먼저 프로젝트를 만들어 주세요/ })) !== undefined).toBe(true)
  expect((await ui.find({ type: 'Input', key: 'project-0' })) !== undefined).toBe(true)
  expect((await ui.find({ type: 'Input', key: 'new-0' })) === undefined).toBe(true)
  await ui.unmount()
})

test('삭제를 한 번 누른 상태면 경고 문구', async ($, on) => {
  const ui = await mount($, on, { ...STATE, deleteArmed: OLD_KEY })
  expect((await ui.find({ type: 'Text', text: /할 일 2개도 같이 지워져요/ })) !== undefined).toBe(true)
  await ui.unmount()
})

test('한 프로젝트 보기: 그 프로젝트 목록만', async ($, on) => {
  const ui = await mount($, on, { ...STATE, view: 'pepper' })
  expect((await ui.find({ type: 'Text', text: /API 문서 정리/ })) !== undefined).toBe(true)
  expect((await ui.find({ type: 'Text', text: /9-10시 배포 작업/ })) === undefined).toBe(true)
  await ui.unmount()
})

test('위젯: 모든 프로젝트 남은 일, 입력칸 없음', async ($, on) => {
  const ui = await mount($, on, { ...STATE, isWidgetOff: false }, { placement: 'widget', anchoredEdges: ['top', 'right'] })
  expect((await ui.find({ type: 'Text', text: /남은 일 2/ })) !== undefined).toBe(true)
  expect((await ui.find({ type: 'Input', key: 'new-0' })) === undefined).toBe(true)
  await ui.unmount()
})

test('입력창 위 줄: 고른 프로젝트 진행 상황', async ($, on) => {
  on('state.get', (_, e) => ({ value: { value: STATE[e.key], version: 1 } }))
  on('clock.now', () => ({ value: NOW }))
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^1\/2$/ })) !== undefined).toBe(true)
  expect((await ui.find({ type: 'Text', text: /ibreeder2026/ })) !== undefined).toBe(true)
  expect((await ui.find({ type: 'Text', text: /다음: 9-10시 배포 작업/ })) !== undefined).toBe(true)
  await ui.unmount()
})

test('입력창 위 📋 버튼: 할 일이 없어도, 위젯 설정과 상관없이 늘 보인다', async ($, on) => {
  const state: Record<string, unknown> = { ...STATE, projects: {}, selected: '', isWidgetOff: false }
  on('state.get', (_, e) => ({ value: { value: state[e.key], version: 1 } }))
  on('clock.now', () => ({ value: NOW }))
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Button', key: 'toggle' })) !== undefined).toBe(true)
  expect((await ui.find({ type: 'Text', text: /^📋 할 일$/ })) !== undefined).toBe(true)
  await ui.unmount()
})

test('📋 버튼에 모든 프로젝트 남은 일 수', async ($, on) => {
  on('state.get', (_, e) => ({ value: { value: STATE[e.key], version: 1 } }))
  on('clock.now', () => ({ value: NOW }))
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^📋 할 일 2$/ })) !== undefined).toBe(true)
  await ui.unmount()
})

test('수정: 글만 바뀌고 완료 여부·시각은 그대로, 빈 글은 무시', () => {
  const list = PROJECTS[OLD_KEY].items
  const edited = editItem(list, 'b', '  메일 답장 (오후)  ')
  expect(edited[1]?.text).toBe('메일 답장 (오후)')
  expect(edited[1]?.isDone).toBe(true)
  expect(edited[1]?.createdAt).toBe(list[1]?.createdAt)
  expect(editItem(list, 'b', '   ')).toBe(list)
})

test('패널: 줄마다 ✎ 버튼', async ($, on) => {
  const ui = await mount($, on, STATE)
  expect((await ui.find({ type: 'Button', key: 'edit-a' })) !== undefined).toBe(true)
  expect((await ui.find({ type: 'Input', key: 'edit-input-a' })) === undefined).toBe(true)
  await ui.unmount()
})

test('패널: 고치는 중인 줄은 입력칸과 취소', async ($, on) => {
  const ui = await mount($, on, { ...STATE, editing: 'a' })
  expect((await ui.find({ type: 'Input', key: 'edit-input-a' })) !== undefined).toBe(true)
  expect((await ui.find({ type: 'Button', key: 'edit-cancel-a' })) !== undefined).toBe(true)
  // 다른 줄은 평소대로
  expect((await ui.find({ type: 'Button', key: 'edit-b' })) !== undefined).toBe(true)
  await ui.unmount()
})

test('합치기: 같은 이름 프로젝트는 할 일을 합치고, 같은 id 는 하나만, 다른 프로젝트는 그대로', () => {
  const other = {
    ibreeder2026: {
      name: 'IBREEDER2026',
      items: [
        { id: 'a', text: '9-10시 배포 작업', isDone: false, createdAt: NOW },
        { id: 'c', text: '새 일', isDone: false, createdAt: NOW },
      ],
    },
    tims: { name: 'tims', items: [{ id: 't', text: '사업회고', isDone: false, createdAt: NOW }] },
  }
  const merged = mergeProjects(PROJECTS, other)
  // 예전 폴더 키 ibreeder2026 에 합쳐짐: a 는 이미 있어서 하나, c 가 더해짐
  expect(merged[OLD_KEY]?.items.map(i => i.id)).toEqual(['a', 'b', 'c'])
  expect(merged['tims']?.items.length).toBe(1)
  expect(merged['pepper']?.items.length).toBe(1)
  expect(Object.keys(merged).length).toBe(3)
  expect(mergeProjects(PROJECTS, {})).toEqual(PROJECTS)
})

test('완료 항목 지우기는 보관함으로: 목록에선 빠지고 원래 프로젝트 이름과 함께 남는다', () => {
  const r = archiveDone(PROJECTS, [OLD_KEY, 'pepper'], [], NOW)
  expect(r.projects[OLD_KEY]?.items.map(i => i.id)).toEqual(['a'])
  expect(r.archive.length).toBe(1)
  expect(r.archive[0]?.text).toBe('메일 답장')
  expect(r.archive[0]?.project).toBe('ibreeder2026')
  expect(r.archive[0]?.doneAt).toBe(NOW)
  expect(r.archive[0]?.archivedAt).toBe(NOW)
  // 이미 있던 보관함 뒤에 붙는다
  const again = archiveDone(r.projects, [OLD_KEY], r.archive, NOW)
  expect(again.archive.length).toBe(1)
  expect(loadArchive([{ id: 'x', text: 'y', isDone: true, createdAt: 1, project: 'p' }, { bad: 1 }]).length).toBe(1)
})

test('패널 위에 관리 사이트 링크', async ($, on) => {
  const ui = await mount($, on, STATE)
  const link = await ui.find({ type: 'Link' })
  expect(link !== undefined).toBe(true)
  await ui.unmount()
})
