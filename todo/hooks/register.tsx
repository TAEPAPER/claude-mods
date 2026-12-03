import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { TodoItem, TodoProjects } from '../types'

// 채팅 옆 할 일 패널 (/todo). 프로젝트는 사용자가 직접 이름을 적어 만들고, 그중에서 골라 할 일을 넣는다.
// 할 일은 $.store 에 두고, 쓸 때마다 저장소를 다시 읽고 2초마다 확인해서 다른 세션과 맞춘다.

const PANE = 'todo'
const MAX = 200
// 할 일 관리 사이트 (~/.claude/todo/app/server.py, Windows 시작 때 자동 실행)
// 데스크톱 앱은 https: 나 http://localhost 링크만 열어 주므로 127.0.0.1 대신 localhost
const SITE_URL = 'http://localhost:8765'
const OFFSET = 9 * 3_600_000 // 한국 시간
// 패널에서 모든 프로젝트를 한꺼번에 보는 보기
const ALL = '__all__'
// 예전 버전의 하나짜리 목록을 옮겨 둘 프로젝트 이름
const LEGACY_NAME = '기본'

// 차분한 무채색 + 포인트 파랑 하나
const C = {
  text: '#d6deeb',
  dim: '#7f8c98',
  faint: '#4b5866',
  accent: '#82aaff',
  green: '#22da6e',
  red: '#ef5350',
  track: '#1d3b53',
}

const projects = atom({ plugin: 'todo', key: 'projects' } as const, {} as TodoProjects)
// 보기: 전체 또는 프로젝트 하나
const view = atom({ plugin: 'todo', key: 'view' } as const, ALL)
// 할 일을 넣을 프로젝트 (마지막으로 고른 것, 저장소 lastProject 에도 기억)
const selected = atom({ plugin: 'todo', key: 'selected' } as const, '')
// 삭제 버튼을 한 번 누른 프로젝트 (한 번 더 누르면 지운다)
const deleteArmed = atom({ plugin: 'todo', key: 'deleteArmed' } as const, '')
// 추가할 때마다 올려서 입력칸을 새로 그린다 (= 비워진다)
const inputKey = atom({ plugin: 'todo', key: 'inputKey' } as const, 0)
const projectInputKey = atom({ plugin: 'todo', key: 'projectInputKey' } as const, 0)
// 위젯을 안 쓰는 상태. 이 앱은 위젯이 안 돼서 기본은 꺼짐, /todo on 으로만 켠다 (저장소 widgetOn)
const isWidgetOff = atom({ plugin: 'todo', key: 'isWidgetOff' } as const, true)
// 지금 고치고 있는 할 일 id (없으면 '')
const editing = atom({ plugin: 'todo', key: 'editing' } as const, '')
// 할 일 패널이 열려 있는지 (입력창 위 📋 버튼 토글용)
const isOpen = atom({ plugin: 'todo', key: 'isOpen' } as const, false)

const isItem = (v: unknown): v is TodoItem =>
  typeof v === 'object' && v !== null && typeof (v as TodoItem).id === 'string' && typeof (v as TodoItem).text === 'string'

// ── 순수 함수: 테스트에서도 쓴다 ──────────────────────────────

export const addItem = (list: TodoItem[], text: string, now: number, id: string): TodoItem[] => {
  const t = text.trim()
  if (t === '') return list
  return [...list, { id, text: t, isDone: false, createdAt: now }].slice(-MAX)
}
export const toggleItem = (list: TodoItem[], id: string, now: number): TodoItem[] =>
  list.map(i => (i.id === id ? { ...i, isDone: !i.isDone, doneAt: i.isDone ? undefined : now } : i))
export const removeItem = (list: TodoItem[], id: string): TodoItem[] => list.filter(i => i.id !== id)
export const clearDone = (list: TodoItem[]): TodoItem[] => list.filter(i => !i.isDone)

// 보관된 할 일: 원래 프로젝트 이름과 보관한 때를 함께 둔다
export type ArchivedItem = TodoItem & { project: string; archivedAt?: number }
type SavedParts = { projects: TodoProjects; archive?: ArchivedItem[] }
const MAX_ARCHIVE = 5000

export const loadArchive = (v: unknown): ArchivedItem[] =>
  Array.isArray(v)
    ? v.filter((i): i is ArchivedItem => isItem(i) && typeof (i as ArchivedItem).project === 'string')
    : []

// keys 프로젝트들의 완료 항목을 목록에서 빼서 보관함 뒤에 붙인다
export const archiveDone = (
  all: TodoProjects,
  keys: string[],
  archive: ArchivedItem[],
  now?: number,
): { projects: TodoProjects; archive: ArchivedItem[] } => {
  const moved: ArchivedItem[] = []
  let next = all
  for (const k of keys) {
    const p = next[k]
    if (!p) continue
    for (const i of p.items) if (i.isDone) moved.push({ ...i, project: p.name, ...(now ? { archivedAt: now } : {}) })
    next = changeProject(next, k, clearDone)
  }
  return { projects: next, archive: [...archive, ...moved].slice(-MAX_ARCHIVE) }
}
// 글만 고친다 (완료 여부·적은 시각은 그대로). 빈 글이면 바꾸지 않는다
export const editItem = (list: TodoItem[], id: string, text: string): TodoItem[] => {
  const t = text.trim()
  if (t === '') return list
  return list.map(i => (i.id === id ? { ...i, text: t } : i))
}

// 저장된 값 읽기. 예전 버전의 하나짜리 목록(items)은 '기본' 프로젝트로 옮긴다
export const loadProjects = (saved: unknown, legacy: unknown): TodoProjects => {
  const out: TodoProjects = {}
  if (typeof saved === 'object' && saved !== null && !Array.isArray(saved)) {
    for (const [key, p] of Object.entries(saved as Record<string, unknown>)) {
      const proj = p as { name?: unknown; items?: unknown }
      if (typeof proj?.name === 'string' && Array.isArray(proj.items)) {
        out[key] = { name: proj.name, items: proj.items.filter(isItem).slice(-MAX) }
      }
    }
    return out
  }
  if (Array.isArray(legacy)) {
    const items = legacy.filter(isItem).slice(-MAX)
    if (items.length > 0) out[keyOf(LEGACY_NAME)] = { name: LEGACY_NAME, items }
  }
  return out
}

// 이름 → 키 (대소문자·앞뒤 공백 무시)
export const keyOf = (name: string) => name.trim().toLowerCase()

// 이름으로 프로젝트 찾기 (키가 예전 형식이어도 이름으로 찾는다)
export const findProject = (all: TodoProjects, name: string) => {
  const want = keyOf(name)
  return Object.keys(all).find(k => keyOf(all[k]?.name ?? '') === want)
}

// 프로젝트 만들기. 같은 이름이 있으면 그걸 고른다
export const createProject = (all: TodoProjects, name: string): { next: TodoProjects; key?: string } => {
  const n = name.trim()
  if (n === '') return { next: all }
  const found = findProject(all, n)
  if (found) return { next: all, key: found }
  const key = keyOf(n)
  return { next: { ...all, [key]: { name: n, items: [] } }, key }
}

// 한 프로젝트의 목록을 바꾼다. 없는 프로젝트면 아무것도 안 한다
export const changeProject = (all: TodoProjects, key: string, fn: (list: TodoItem[]) => TodoItem[]): TodoProjects => {
  const p = all[key]
  if (!p) return all
  return { ...all, [key]: { ...p, items: fn(p.items) } }
}

// 프로젝트 지우기 (키로)
export const removeProject = (all: TodoProjects, key: string): TodoProjects => {
  const next = { ...all }
  delete next[key]
  return next
}

const leftOf = (all: TodoProjects, key: string) => (all[key]?.items ?? []).filter(i => !i.isDone).length

// 프로젝트 순서: 이름순
export const projectKeys = (all: TodoProjects) =>
  Object.keys(all).sort((a, b) => (all[a]?.name ?? '').localeCompare(all[b]?.name ?? ''))

export const projectOptions = (all: TodoProjects) =>
  projectKeys(all).map(k => ({ value: k, label: `${all[k]?.name ?? k} · ${leftOf(all, k)}` }))

// '/todo list' 요약: 'ibreeder 3개 · pepper 1개'
export const listSummary = (all: TodoProjects) =>
  projectKeys(all)
    .map(k => `${all[k]?.name} ${leftOf(all, k)}개`)
    .join(' · ') || '프로젝트가 없어요'

// '오늘 09:12' / '어제' / '3일 전'
const two = (n: number) => String(n).padStart(2, '0')
const dayNum = (ms: number) => Math.floor((ms + OFFSET) / 86_400_000)
export const whenText = (ms: number, now: number) => {
  const diff = dayNum(now) - dayNum(ms)
  if (diff <= 0) {
    const t = new Date(ms + OFFSET)
    return `오늘 ${two(t.getUTCHours())}:${two(t.getUTCMinutes())}`
  }
  return diff === 1 ? '어제' : `${diff}일 전`
}
// 줄 끝 시각: 오늘이면 '09:40', 아니면 '어제' / '3일 전'
export const shortWhen = (ms: number, now: number) => whenText(ms, now).replace(/^오늘 /, '')

// 얇은 막대 (입력창 위 줄)
const barSvg = (p: number, color: string, width = 60) => {
  const w = Math.round(width * Math.max(0, Math.min(1, p)))
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="6" viewBox="0 0 ${width} 6">` +
    `<rect width="${width}" height="6" rx="3" fill="${C.track}"/>` +
    (w > 0 ? `<rect width="${Math.max(w, 6)}" height="6" rx="3" fill="${color}"/>` : '') +
    `</svg>`
  )
}

// b 의 프로젝트를 a 에 합친다. 같은 이름이면 할 일을 합치고(같은 id 는 하나만), 없으면 새로 넣는다
export const mergeProjects = (a: TodoProjects, b: TodoProjects): TodoProjects => {
  const out: TodoProjects = { ...a }
  for (const [bKey, bp] of Object.entries(b)) {
    const key = findProject(out, bp.name)
    if (key) {
      const have = new Set(out[key]!.items.map(i => i.id))
      out[key] = { ...out[key]!, items: [...out[key]!.items, ...bp.items.filter(i => !have.has(i.id))].slice(-MAX) }
    } else {
      out[out[bKey] ? keyOf(bp.name) : bKey] = bp
    }
  }
  return out
}

// ── 할 일 파일과 맞추기 ───────────────────────────────────
// 모든 세션(설치본·개발용)이 같은 파일 하나를 읽고 쓴다: <홈>/.claude/todo/todos.json

let filePath = ''

class BrokenFile extends Error {}

// 파일 전체 (projects 말고도 관리 사이트가 쓰는 archive 등이 있으니 통째로 다룬다)
type TodoFile = Record<string, unknown>

// 파일의 최신 내용. 다른 세션·관리 사이트가 방금 쓴 것도 들어 있다. 깨진 파일이면 BrokenFile
async function readFile($: EngineInterface): Promise<TodoFile> {
  if (!filePath || !(await $.fs.exists(filePath))) return {}
  const raw = await $.fs.read(filePath)
  const text = typeof raw === 'string' ? raw : ''
  if (text.trim() === '') return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new BrokenFile(filePath)
  }
  return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as TodoFile) : {}
}

async function latest($: EngineInterface): Promise<TodoProjects> {
  return loadProjects((await readFile($)).projects, undefined)
}

let lastSeen = ''
let warned = false
let lastSaveOk = false

// 파일을 다시 읽어 바꾸고 저장한 뒤 화면 상태에 반영한다 (다른 세션이 쓴 걸 덮어쓰지 않게).
// projects 말고 파일에 있던 다른 내용(archive 등)은 그대로 둔다
async function saveFile($: EngineInterface, fn: (projects: TodoProjects, archive: ArchivedItem[]) => SavedParts) {
  let doc: TodoFile
  try {
    doc = await readFile($)
  } catch (err) {
    if (!(err instanceof BrokenFile)) throw err
    // 깨진 파일은 덮어쓰지 않는다
    if (!warned) $.ui.toast(`할 일 파일이 깨져서 저장하지 않았어요: ${filePath}`)
    warned = true
    lastSaveOk = false
    return read($, projects)
  }
  const cur = loadProjects(doc.projects, undefined)
  const archive = loadArchive(doc.archive)
  const out = fn(cur, archive)
  await $.fs.write(
    filePath,
    JSON.stringify({ ...doc, version: 1, projects: out.projects, archive: out.archive ?? archive }, null, 2),
  )
  lastSaveOk = true
  await update($, projects, () => out.projects)
  lastSeen = JSON.stringify(out.projects)
  return out.projects
}

const saveProjects = ($: EngineInterface, fn: (all: TodoProjects) => TodoProjects) =>
  saveFile($, all => ({ projects: fn(all) }))

// 2초마다 파일을 보고, 다른 세션이 바꿨으면 화면에 반영한다
const SYNC_MS = 2000
async function syncFromStore($: EngineInterface) {
  let next: TodoProjects
  try {
    next = await latest($)
  } catch {
    return
  }
  const json = JSON.stringify(next)
  if (json === lastSeen) return
  lastSeen = json
  await update($, projects, () => next)
}

async function change($: EngineInterface, fn: (list: TodoItem[]) => TodoItem[], key: string) {
  const next = await saveProjects($, all => changeProject(all, key, fn))
  return next[key]?.items ?? []
}

async function add($: EngineInterface, text: string, key: string) {
  const now = await $.clock.now()
  const id = `${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`
  return change($, list => addItem(list, text, now, id), key)
}

async function toggle($: EngineInterface, id: string, key: string) {
  const now = await $.clock.now()
  return change($, l => toggleItem(l, id, now), key)
}

async function select($: EngineInterface, key: string) {
  await update($, selected, () => key)
  await update($, deleteArmed, () => '')
  await $.store.set('lastProject', key)
}

// 프로젝트 만들고 (같은 이름이면 그걸) 바로 고른다
async function makeProject($: EngineInterface, name: string) {
  let key: string | undefined
  await saveProjects($, all => {
    const r = createProject(all, name)
    key = r.key
    return r.next
  })
  if (key) await select($, key)
  return key
}

// 고른 프로젝트 (지워졌으면 이름순 첫 번째)
const pickSelected = (all: TodoProjects, key: string) => (all[key] ? key : (projectKeys(all)[0] ?? ''))

async function open($: EngineInterface) {
  const r = await $.ui.open({ id: PANE, title: '할 일', focus: true })
  await update($, isOpen, () => true)
  return r
}

async function close($: EngineInterface) {
  await $.ui.close({ id: PANE })
  await update($, isOpen, () => false)
}

// 입력창 위 📋 버튼: 열려 있으면 닫고, 닫혀 있으면 연다
async function togglePane($: EngineInterface) {
  if (await read($, isOpen)) await close($)
  else await open($)
}
// 세션 옆에 늘 붙어 있는 작은 위젯으로 (위치는 앱이 정하고, 사람이 끌어서 옮긴다).
// 앱은 placement 를 패널을 처음 보여 줄 때만 읽으므로, 이미 패널로 열려 있으면 닫고 다시 연다
async function openWidget($: EngineInterface) {
  try {
    await $.ui.close({ id: PANE })
  } catch {
    // 열려 있지 않았으면 그냥 넘어간다
  }
  return $.ui.open({ id: PANE, title: '할 일', placement: 'widget' })
}

async function setWidgetOff($: EngineInterface, off: boolean) {
  await update($, isWidgetOff, () => off)
  await $.store.set('widgetOn', !off)
}

// 위젯에 보여 줄 남은 일 수
const WIDGET_ITEMS = 3

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    // 모든 세션이 같이 쓰는 할 일 파일
    const home = ((await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '').replace(/\\/g, '/')
    filePath = `${home}/.claude/todo/todos.json`
    // 예전 버전이 이 세션 출처의 저장소($.store)에 둔 할 일을 파일에 한 번만 합친다
    const merged = (await $.store.get('mergedToFile')) === true
    const old = merged ? {} : loadProjects(await $.store.get('projects'), await $.store.get('items'))
    const all = await saveProjects($, cur => mergeProjects(cur, old))
    // 파일에 실제로 썼을 때만 '합침' 표시 (깨진 파일이면 다음에 다시 시도)
    if (!merged && lastSaveOk) await $.store.set('mergedToFile', true)
    const last = await $.store.get('lastProject')
    await update($, selected, () => pickSelected(all, typeof last === 'string' ? last : ''))
    await update($, view, () => ALL)
    // 위젯은 /todo on 으로 켠 적이 있을 때만 (예전 isWidgetOff 값은 무시)
    const widgetOn = (await $.store.get('widgetOn')) === true
    await update($, isWidgetOff, () => !widgetOn)
    await update($, isOpen, () => false)
    await $.command.register({
      name: 'todo',
      description:
        '할 일: /todo 패널, /todo <내용> 고른 프로젝트에 추가, /todo project <이름> 프로젝트 만들기·고르기, /todo list 요약, /todo clear 완료 지우기, /todo forget <이름> 프로젝트 삭제, /todo off·on 위젯',
    })
    $.clock.every(SYNC_MS, () => void syncFromStore($))
    if (!(await read($, isWidgetOff))) void openWidget($)
    return next(e)
  })

  on('command.run', { command: 'todo' }, async ($, e) => {
    const arg = e.args.trim()
    if (arg === '') {
      await open($)
      return { text: '할 일 패널을 열었어요' }
    }
    if (arg === 'list' || arg === '목록') {
      return { text: `남은 할 일: ${listSummary(await latest($))}` }
    }
    const proj = /^(project|프로젝트)\s+(.+)$/i.exec(arg)
    if (proj) {
      const key = await makeProject($, proj[2] ?? '')
      const all = await read($, projects)
      return { text: key ? `프로젝트: ${all[key]?.name} (여기에 할 일이 추가돼요)` : '프로젝트 이름을 적어 주세요' }
    }
    const forget = /^(forget|지우기)\s+(.+)$/i.exec(arg)
    if (forget) {
      let removed: string | undefined
      await saveProjects($, all => {
        const key = findProject(all, forget[2] ?? '')
        if (!key) return all
        removed = all[key]?.name
        return removeProject(all, key)
      })
      return { text: removed ? `${removed} 프로젝트와 할 일을 지웠어요` : `'${forget[2]}' 프로젝트를 찾지 못했어요` }
    }
    if (arg === 'off' || arg === '끄기') {
      await setWidgetOff($, true)
      await close($)
      return { text: '할 일 위젯을 껐어요. 다시 켜려면 /todo on' }
    }
    if (arg === 'on' || arg === '켜기') {
      await setWidgetOff($, false)
      await openWidget($)
      return { text: '할 일 위젯을 켰어요' }
    }
    const all = await latest($)
    const key = pickSelected(all, await read($, selected))
    if (!key) return { text: '먼저 프로젝트를 만들어 주세요: /todo project <이름> 또는 /todo 패널에서' }
    const name = all[key]?.name
    if (arg === 'clear' || arg === '비우기') {
      const before = (all[key]?.items ?? []).length
      const now = await $.clock.now()
      const after = ((await saveFile($, (a, ar) => archiveDone(a, [key], ar, now)))[key]?.items ?? []).length
      return { text: `${name}: 완료한 할 일 ${before - after}개를 목록에서 뺐어요 (완료 기록엔 남아요)` }
    }
    const list = await add($, arg, key)
    const left = list.filter(i => !i.isDone).length
    return { text: `${name}에 추가했어요: ${arg} (남은 할 일 ${left}개)` }
  })

  // 패널: 보기 → 진행 숫자 → 프로젝트 고르기·만들기 → 할 일 입력 → 목록
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input, Select, Link } = $.ui.resolve({ ...e, surface: e.surface })
    const all = await read($, projects)
    const viewKey = await read($, view)
    const sel = pickSelected(all, await read($, selected))
    const armed = await read($, deleteArmed)
    const editingId = await read($, editing)
    const fieldKey = await read($, inputKey)
    const projFieldKey = await read($, projectInputKey)
    const now = await $.clock.now()
    const keys = projectKeys(all)
    const isAll = viewKey === ALL || !all[viewKey]
    const shownKeys = isAll ? keys : [viewKey]
    const shownItems = shownKeys.flatMap(k => all[k]?.items ?? [])
    const leftN = shownItems.filter(i => !i.isDone).length
    const selName = all[sel]?.name ?? ''
    const selCount = (all[sel]?.items ?? []).length

    const submitTodo = (value: string) => {
      if (value.trim() === '' || !sel) return
      void add($, value, sel).then(() => update($, inputKey, n => n + 1))
    }
    const submitProject = (value: string) => {
      if (value.trim() === '') return
      void makeProject($, value).then(() => update($, projectInputKey, n => n + 1))
    }
    const pressDelete = () => {
      if (!sel) return
      // 할 일이 남아 있으면 한 번 더 눌러야 지운다
      if (selCount > 0 && armed !== sel) {
        void update($, deleteArmed, () => sel)
        return
      }
      void saveProjects($, a => removeProject(a, sel)).then(async next => {
        await update($, deleteArmed, () => '')
        await select($, pickSelected(next, ''))
      })
    }

    const Line = (props: { item: TodoItem; pkey: string }) => {
      const it = props.item
      const scope = `line-${it.id}`
      const when = shortWhen(it.isDone ? (it.doneAt ?? it.createdAt) : it.createdAt, now)
      // 고치는 중이면 그 줄은 원래 글이 채워진 입력칸 + 취소
      if (editingId === it.id) {
        return (
          // 입력칸은 가로 줄 안에선 안 늘어나서, 세로 배치 + 폭 100% 로 (할 일 추가 칸과 같은 방식)
          <Box flexDirection="column" width="100%">
            <Box flexDirection="column" width="100%">
              <Input
                key={`edit-input-${it.id}`}
                value={it.text}
                submitLabel="저장"
                rows={2}
                autoFocus
                onSubmit={value =>
                  void change($, l => editItem(l, it.id, value), props.pkey).then(() => update($, editing, () => ''))
                }
              />
            </Box>
            <Box flexDirection="row" width="100%" justifyContent="flex-end">
              <Button key={`edit-cancel-${it.id}`} label="취소" plain dimColor onPress={() => void update($, editing, () => '')} />
            </Box>
          </Box>
        )
      }
      return (
        <Box flexDirection="row" alignItems="center" gap={1} hover={{ scope }}>
          <Button key={`check-${it.id}`} plain onPress={() => void toggle($, it.id, props.pkey)}>
            <Text color={it.isDone ? C.faint : C.accent} size="heading">
              {it.isDone ? '☑' : '☐'}
            </Text>
          </Button>
          <Box flexGrow={1} flexShrink={1}>
            <Button key={`text-${it.id}`} plain onPress={() => void toggle($, it.id, props.pkey)}>
              <Text color={it.isDone ? C.faint : C.text} strikethrough={it.isDone} wrap="wrap">
                {it.text}
              </Text>
            </Button>
          </Box>
          {/* 시각은 마우스를 올릴 때만 */}
          <Box display="none" hover={{ scope, display: 'flex' }}>
            <Text color={C.dim}>{when}</Text>
          </Box>
          {/* 수정·삭제는 늘 보이게 (흐리게) */}
          <Button key={`edit-${it.id}`} plain dimColor onPress={() => void update($, editing, () => it.id)}>
            <Text color={C.dim}>✎</Text>
          </Button>
          <Button key={`del-${it.id}`} plain dimColor onPress={() => void change($, l => removeItem(l, it.id), props.pkey)}>
            <Text color={C.dim}>✕</Text>
          </Button>
        </Box>
      )
    }

    // 한 프로젝트의 목록: 남은 일 먼저, 끝낸 일은 아래
    const Items = (props: { pkey: string }) => {
      const list = all[props.pkey]?.items ?? []
      const todo = list.filter(i => !i.isDone)
      const done = list.filter(i => i.isDone).sort((a, b) => (a.doneAt ?? 0) - (b.doneAt ?? 0))
      return (
        <Box flexDirection="column">
          {todo.map(item => (
            <Line item={item} pkey={props.pkey} />
          ))}
          {done.map(item => (
            <Line item={item} pkey={props.pkey} />
          ))}
        </Box>
      )
    }

    // 위젯: 한눈에 보는 작은 모양 (모든 프로젝트의 남은 일). 편집은 펼친 패널에서
    if (e.props.placement === 'widget') {
      const right = e.props.anchoredEdges?.includes('right') ?? false
      const rows = keys.flatMap(k => (all[k]?.items ?? []).filter(i => !i.isDone).map(i => ({ k, i })))
      const more = rows.length - WIDGET_ITEMS
      return (
        <Box flexDirection="column" alignItems={right ? 'flex-end' : 'flex-start'} paddingX={1}>
          <Text color={C.dim}>{rows.length === 0 ? '남은 일 없음' : `남은 일 ${rows.length}`}</Text>
          {rows.slice(0, WIDGET_ITEMS).map(r => (
            <Text color={C.text} wrap="truncate">
              <Text color={C.accent}>☐ </Text>
              {r.i.text}
              <Text color={C.faint}> · {all[r.k]?.name}</Text>
            </Text>
          ))}
          {more > 0 && <Text color={C.dim}>+{more}</Text>}
        </Box>
      )
    }

    return (
      <Box flexDirection="column" paddingX={2} paddingY={1} gap={1}>
        {/* 내 PC 의 할 일 관리 사이트 (Windows 시작 때 자동으로 켜져 있다) */}
        <Box flexDirection="row" justifyContent="flex-end">
          <Link href={SITE_URL} label="🌐 관리 사이트" />
        </Box>
        {keys.length > 0 && (
          <Box flexDirection="column">
            <Select
              key="view"
              label="보기"
              options={[{ value: ALL, label: '전체' }, ...projectOptions(all)]}
              value={isAll ? ALL : viewKey}
              onSelect={value => void update($, view, () => value)}
            />
            <Text color={C.dim}>
              {shownItems.length === 0 ? '아직 할 일이 없어요' : `남은 일 ${leftN} / 전체 ${shownItems.length}`}
            </Text>
          </Box>
        )}

        {/* 프로젝트: 내가 만든 것 중 고르기 + 새로 만들기 */}
        <Box flexDirection="column" width="100%" gap={1}>
          {keys.length > 0 ? (
            <Box flexDirection="row" alignItems="center" gap={1} width="100%">
              <Box flexGrow={1}>
                <Select
                  key="project"
                  label="프로젝트"
                  options={projectOptions(all)}
                  value={sel}
                  onSelect={value => void select($, value)}
                />
              </Box>
              <Button key="delete-project" label="삭제" plain dimColor onPress={pressDelete} />
            </Box>
          ) : (
            <Text color={C.dim}>먼저 프로젝트를 만들어 주세요</Text>
          )}
          {armed === sel && sel !== '' && (
            <Text color={C.red}>할 일 {selCount}개도 같이 지워져요. 한 번 더 누르면 삭제</Text>
          )}
          <Box flexDirection="column" width="100%">
            <Input
              key={`project-${projFieldKey}`}
              placeholder="새 프로젝트 이름"
              submitLabel="만들기"
              autoFocus={keys.length === 0 ? true : undefined}
              onSubmit={submitProject}
            />
          </Box>
        </Box>

        {/* 할 일 입력: 고른 프로젝트에 */}
        {sel !== '' && (
          <Box flexDirection="column" width="100%">
            <Input
              key={`new-${fieldKey}`}
              placeholder={`할 일 추가 (${selName})`}
              submitLabel="추가"
              rows={2}
              autoFocus={editingId === '' ? true : undefined}
              onSubmit={submitTodo}
            />
          </Box>
        )}

        {isAll ? (
          <Box flexDirection="column" gap={1}>
            {shownKeys
              .filter(k => (all[k]?.items ?? []).length > 0)
              .map(k => (
                <Box flexDirection="column">
                  <Text color={k === sel ? C.accent : C.text} weight="semibold">
                    {all[k]?.name} · {leftOf(all, k)}
                  </Text>
                  <Items pkey={k} />
                </Box>
              ))}
          </Box>
        ) : (
          <Items pkey={viewKey} />
        )}

        {shownItems.some(i => i.isDone) && (
          <Box flexDirection="row" justifyContent="flex-end">
            <Button
              key="clear-done"
              label="완료 항목 지우기"
              plain
              dimColor
              onPress={() => {
                // 영구 삭제가 아니라 보관함으로 (관리 사이트 완료 기록에 남는다)
                void $.clock.now().then(now => saveFile($, (a, ar) => archiveDone(a, shownKeys, ar, now)))
              }}
            />
          </Box>
        )}
      </Box>
    )
  })

  // 사람이 패널 ✕ 로 닫아도 📋 버튼 상태가 맞게
  on('ui.close', async ($, e, next) => {
    const r = await next(e)
    if (e.id === PANE) await update($, isOpen, () => false)
    return r
  }).catch(($, e, next) => next(e))

  // 입력창 위 한 줄: 맨 앞 📋 버튼으로 패널 열기/닫기 + 고른 프로젝트 진행 상황
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || e.surface === 'terminal') return next(e)
    const all = await read($, projects)
    const opened = await read($, isOpen)
    const key = pickSelected(all, await read($, selected))
    const list = all[key]?.items ?? []
    const totalLeft = projectKeys(all).reduce((n, k) => n + leftOf(all, k), 0)
    const { Box, Text, Button, Svg } = $.ui.resolve({ ...e, surface: e.surface })
    const doneN = list.filter(i => i.isDone).length
    const nextItem = list.find(i => !i.isDone)
    const color = nextItem ? C.accent : C.green
    return (
      <Box flexDirection="row" alignItems="center" gap={1}>
        <Button key="toggle" plain onPress={() => void togglePane($)}>
          <Text color={opened ? C.accent : C.text}>📋 할 일{totalLeft > 0 ? ` ${totalLeft}` : ''}</Text>
        </Button>
        {list.length > 0 && (
          <Box flexDirection="row" alignItems="center" gap={1}>
            <Svg source={barSvg(doneN / list.length, color)} alt={`할 일 진행률 ${doneN}/${list.length}`} width={60} height={6} />
            <Text color={color}>
              {doneN}/{list.length}
            </Text>
            <Text color={C.dim}>· {all[key]?.name}</Text>
            {nextItem ? (
              <Text color={C.dim} wrap="truncate">
                · 다음: {nextItem.text}
              </Text>
            ) : (
              <Text color={C.green}>· 다 했어요!</Text>
            )}
          </Box>
        )}
      </Box>
    )
  })
}
