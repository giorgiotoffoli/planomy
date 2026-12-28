import { startTransition, useEffect, useMemo, useState, type ComponentProps } from 'react'
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  SectionList,
  StyleSheet,
  TextInput,
  View,
} from 'react-native'
import * as Haptics from 'expo-haptics'
import { router, Stack, useLocalSearchParams } from 'expo-router'
import type { CalendarEventWithList, Category, TaskWithList } from '@planomy/types'
import { addCalendarDays } from '@planomy/lib/today'
import { PLANOMY_LIST_COLORS, type ListColor } from '@planomy/lib/list-colors'
import { sortTasks, type TaskSortOption } from '@planomy/lib/task-sorting'
import { AppButton, AppDivider, AppIcon, AppText, EmptyState, IconButton } from '@/components/ui/primitives'
import { TaskRow } from '@/components/tasks'
import { getListEvents } from '@/features/home/list-events'
import { useHome } from '@/features/home/provider'
import { eventDisplayColor, listIdentityColors, radii, spacing, useHomeTheme } from '@/features/home/theme'
import { useAuth } from '@/lib/auth/AuthProvider'
import { NativeSheet } from '@/features/notes/native-sheet'
import { loadListSortPreference, saveListSortPreference } from './view-preferences'

type ListRowItem = { kind: 'task'; task: TaskWithList } | { kind: 'event'; event: CalendarEventWithList }
type ListTaskSection = {
  key: string
  title: string
  category: Category | null
  taskCount: number
  data: ListRowItem[]
  kind?: 'events'
}
type TaskStatusFilter = 'open' | 'completed' | 'all'
type DueFilter = 'any' | 'today' | 'overdue' | 'next-seven-days' | 'unscheduled'
type CategoryFilter = { type: 'all' } | { type: 'uncategorized' } | { type: 'category'; id: string }
type SheetState =
  | { type: 'sort' | 'filter' | 'list-actions' | 'list-color' | 'delete-list' }
  | { type: 'list-form'; mode: 'edit' }
  | { type: 'category-actions'; id: string }
  | { type: 'category-form'; mode: 'create' }
  | { type: 'category-form'; mode: 'edit'; id: string }
  | { type: 'delete-category'; id: string }
  | { type: 'task-actions'; id: string }
  | { type: 'move-task'; id: string }

const sortOptions: { value: TaskSortOption; label: string }[] = [
  { value: 'manual', label: 'Manual order' },
  { value: 'created-desc', label: 'Created: newest' },
  { value: 'created-asc', label: 'Created: oldest' },
  { value: 'due-date-asc', label: 'Due date: earliest' },
  { value: 'due-date-desc', label: 'Due date: latest' },
  { value: 'alphabetical-asc', label: 'Title: A–Z' },
  { value: 'alphabetical-desc', label: 'Title: Z–A' },
]
const categoryChevron = {
  expanded: { ios: 'chevron.down', android: 'expand_more', web: 'expand_more' },
  collapsed: { ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' },
} as const

function hasCurrentOccurrence(
  task: TaskWithList,
  occurrences: NonNullable<ReturnType<typeof useHome>['data']>['currentOccurrences'],
) {
  return !task.recurrence_rule || occurrences.some((occurrence) =>
    occurrence.task_id === task.id && !occurrence.completed && !occurrence.skipped && !occurrence.cancelled,
  )
}

function SheetHeading({ title, subtitle }: { title: string; subtitle?: string }) {
  return <View style={styles.sheetHeading}><AppText variant="title" weight="600" accessibilityRole="header">{title}</AppText>{subtitle ? <AppText variant="footnote" tone="secondary">{subtitle}</AppText> : null}</View>
}

function SheetAction({
  title,
  subtitle,
  icon,
  destructive = false,
  disabled = false,
  selected = false,
  onPress,
}: {
  title: string
  subtitle?: string
  icon?: ComponentProps<typeof AppIcon>['name']
  destructive?: boolean
  disabled?: boolean
  selected?: boolean
  onPress: () => void
}) {
  const colors = useHomeTheme()
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled, selected }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.sheetAction, pressed && styles.sheetPressed, disabled && styles.sheetDisabled]}>
      {icon ? <AppIcon name={icon} size={20} color={destructive ? colors.danger : selected ? colors.accent : colors.secondary} /> : null}
      <View style={styles.sheetActionCopy}><AppText weight={selected ? '600' : '500'} tone={destructive ? 'danger' : 'primary'}>{title}</AppText>{subtitle ? <AppText variant="caption" tone="secondary">{subtitle}</AppText> : null}</View>
      {selected ? <AppIcon name={{ ios: 'checkmark', android: 'check', web: 'check' }} size={18} color={colors.accent} /> : null}
    </Pressable>
  )
}

function ColorChoice({
  color,
  selected,
  listColor,
  onPress,
}: {
  color: ListColor | null
  selected: boolean
  listColor: ListColor
  onPress: () => void
}) {
  const colors = useHomeTheme()
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${color ?? 'List'} color${selected ? ', selected' : ''}`} accessibilityState={{ selected }} onPress={onPress} style={[styles.colorChoice, selected && { backgroundColor: colors.accentSubtle }]}>
      <View style={[styles.colorSwatch, { backgroundColor: color ? listIdentityColors[color] : listIdentityColors[listColor] }, selected && { borderColor: colors.accent, borderWidth: 2 }]} />
      <AppText variant="caption" weight={selected ? '600' : '400'}>{color ?? 'List'}</AppText>
      {selected ? <AppIcon name={{ ios: 'checkmark', android: 'check', web: 'check' }} size={16} color={colors.accent} /> : null}
    </Pressable>
  )
}

export default function ListDetailScreen() {
  const { id = '', view: requestedView } = useLocalSearchParams<{ id: string; view?: string }>()
  const { data, status, busy, day, refreshing, refresh, run, animateLayout } = useHome()
  const { listsSource, state: authState } = useAuth()
  const colors = useHomeTheme()
  const [collapsedCategories, setCollapsedCategories] = useState<Record<string, boolean>>({})
  const [showHiddenEvents, setShowHiddenEvents] = useState(false)
  const [layout, setLayout] = useState<'list' | 'board'>('list')
  const [sort, setSort] = useState<TaskSortOption>('manual')
  const [sortLoadedFor, setSortLoadedFor] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<TaskStatusFilter>('open')
  const [dueFilter, setDueFilter] = useState<DueFilter>('any')
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>({ type: 'all' })
  const [focusedOnly, setFocusedOnly] = useState(false)
  const [sheet, setSheet] = useState<SheetState | null>(null)
  const [formName, setFormName] = useState('')
  const [formEmoji, setFormEmoji] = useState('')
  const [formColor, setFormColor] = useState<ListColor | null>(null)
  const [operationBusy, setOperationBusy] = useState(false)
  const [notice, setNotice] = useState('')

  const inbox = id === 'inbox'
  const unsorted = inbox || id === 'unsorted'
  const list = data?.lists.find((item) => item.id === id)
  const exists = unsorted || Boolean(list)
  const listHeaderColor = unsorted ? listIdentityColors.blue : list ? listIdentityColors[list.color] : colors.text
  const title = inbox ? 'Inbox' : unsorted ? 'Unsorted' : list?.title ?? 'List'
  const listColor = list?.color ?? 'blue'
  const activeFilterCount = Number(statusFilter !== 'open') + Number(dueFilter !== 'any') + Number(categoryFilter.type !== 'all') + Number(focusedOnly)
  const preferencesUserId = authState.status === 'unlocked' ? authState.user.id : null
  const sortPreferenceKey = preferencesUserId ? `${preferencesUserId}:${id}` : null
  const selectedCategory = sheet && (sheet.type === 'category-actions' || sheet.type === 'category-form' || sheet.type === 'delete-category') && 'id' in sheet
    ? data?.categories.find((category) => category.id === sheet.id)
    : undefined
  const selectedTask = sheet?.type === 'task-actions' || sheet?.type === 'move-task'
    ? data?.tasks.find((task) => task.id === sheet.id)
    : undefined

  useEffect(() => {
    startTransition(() => {
      setLayout(requestedView === 'board' || requestedView === 'list' ? requestedView : list?.default_view ?? 'list')
    })
  }, [id, list?.default_view, requestedView])

  useEffect(() => {
    if (!preferencesUserId) {
      startTransition(() => {
        setSort('manual')
        setSortLoadedFor(null)
      })
      return
    }
    let active = true
    void loadListSortPreference(preferencesUserId, id).then((preference) => {
      if (!active) return
      setSort(preference ?? 'manual')
      setSortLoadedFor(`${preferencesUserId}:${id}`)
    })
    return () => { active = false }
  }, [id, preferencesUserId])

  useEffect(() => {
    if (!preferencesUserId || !sortPreferenceKey || sortLoadedFor !== sortPreferenceKey) return
    void saveListSortPreference(preferencesUserId, id, sort)
  }, [id, preferencesUserId, sort, sortLoadedFor, sortPreferenceKey])

  const categories = useMemo(() => (data?.categories ?? [])
    .filter((category) => category.list_id === id)
    .sort((left, right) => left.position - right.position), [data?.categories, id])
  const allTasks = useMemo(() => (data?.tasks ?? []).filter((task) => unsorted ? !task.list_id : task.list_id === id), [data?.tasks, id, unsorted])
  const tasks = useMemo(() => sortTasks(allTasks.filter((task) => {
    if (statusFilter === 'open' && task.completed) return false
    if (statusFilter === 'completed' && !task.completed) return false
    if (focusedOnly && !task.focused) return false
    if (categoryFilter.type === 'uncategorized' && task.category_id) return false
    if (categoryFilter.type === 'category' && task.category_id !== categoryFilter.id) return false
    if (dueFilter === 'today' && task.due_date !== day) return false
    if (dueFilter === 'overdue' && (!task.due_date || task.due_date >= day || task.completed)) return false
    if (dueFilter === 'next-seven-days' && (!task.due_date || task.due_date < day || task.due_date > addCalendarDays(day, 7))) return false
    if (dueFilter === 'unscheduled' && task.due_date) return false
    const query = search.trim().toLocaleLowerCase()
    return !query || task.title.toLocaleLowerCase().includes(query) || (task.notes ?? '').toLocaleLowerCase().includes(query)
  }), sort), [allTasks, categoryFilter, day, dueFilter, focusedOnly, search, sort, statusFilter])
  const listEvents = useMemo(() => getListEvents(data?.events ?? [], unsorted ? null : id), [data?.events, id, unsorted])
  const hiddenEventCount = listEvents.filter((event) => event.show_in_list === false).length
  const visibleEvents = listEvents.filter((event) => event.show_in_list !== false || showHiddenEvents)

  const sections = useMemo<ListTaskSection[]>(() => {
    if (categories.length === 0) return [{ key: 'all', title: '', category: null, taskCount: tasks.length, data: tasks.map((task) => ({ kind: 'task', task })) }]
    const byCategory = new Map(categories.map((category) => [category.id, [] as TaskWithList[]]))
    const uncategorized: TaskWithList[] = []
    for (const task of tasks) {
      const matches = task.category_id ? byCategory.get(task.category_id) : undefined
      if (matches) matches.push(task)
      else uncategorized.push(task)
    }
    return [
      ...categories.map((category) => {
        const categoryTasks = byCategory.get(category.id) ?? []
        return { key: category.id, title: category.title, category, taskCount: categoryTasks.length, data: collapsedCategories[category.id] ? [] : categoryTasks.map((task) => ({ kind: 'task' as const, task })) }
      }),
      { key: 'uncategorized', title: 'Uncategorized', category: null, taskCount: uncategorized.length, data: collapsedCategories.uncategorized ? [] : uncategorized.map((task) => ({ kind: 'task' as const, task })) },
    ]
  }, [categories, collapsedCategories, tasks])

  const eventSection: ListTaskSection = {
    key: 'events', kind: 'events', title: 'Events', category: null,
    taskCount: listEvents.length - hiddenEventCount,
    data: collapsedCategories.events ? [] : visibleEvents.map((event) => ({ kind: 'event', event })),
  }

  function announce(message: string) {
    setNotice(message)
    setTimeout(() => setNotice((current) => current === message ? '' : current), 3000)
  }

  async function completeTask(task: TaskWithList) {
    if (busy || !data || !hasCurrentOccurrence(task, data.currentOccurrences)) return
    const command = { type: 'complete' as const, id: task.id, completed: !task.completed, day }
    await run(command, task.completed ? 'Task reopened' : task.recurrence_rule ? 'Occurrence completed' : 'Task completed', { ...command, completed: task.completed })
  }

  function toggleCategory(sectionKey: string) {
    animateLayout()
    setCollapsedCategories((current) => ({ ...current, [sectionKey]: !current[sectionKey] }))
    void Haptics.selectionAsync()
  }

  async function manage(operation: () => Promise<void>, message: string) {
    if (operationBusy) return false
    setOperationBusy(true)
    try {
      await operation()
      setSheet(null)
      await refresh()
      announce(message)
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      return true
    } catch (error) {
      announce(error instanceof Error ? error.message : 'Change could not be saved.')
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
      return false
    } finally {
      setOperationBusy(false)
    }
  }

  function openListForm() {
    if (!list) return
    setFormName(list.title)
    setFormEmoji(list.emoji ?? '')
    setFormColor(list.color)
    setSheet({ type: 'list-form', mode: 'edit' })
  }

  function openCategoryForm(mode: 'create' | 'edit', category?: Category) {
    setFormName(mode === 'edit' ? category?.title ?? '' : '')
    setFormColor(mode === 'edit' ? category?.color ?? null : null)
    setSheet(mode === 'edit' && category ? { type: 'category-form', mode, id: category.id } : { type: 'category-form', mode: 'create' })
  }

  async function submitListForm() {
    if (!list || !listsSource || !formName.trim()) return
    await manage(() => listsSource.updateList(list.id, { title: formName, emoji: formEmoji.trim() || null, color: formColor ?? list.color }), 'List updated.')
  }

  async function changeListColor(color: ListColor) {
    if (!list || !listsSource) return
    await manage(() => listsSource.updateList(list.id, { color }), 'List color updated.')
  }

  async function submitCategoryForm() {
    if (!list || !listsSource || !formName.trim()) return
    const current = sheet?.type === 'category-form' && sheet.mode === 'edit' ? data?.categories.find((item) => item.id === sheet.id) : undefined
    if (current) await manage(() => listsSource.updateCategory(list.id, current.id, formName, formColor), 'Category updated.')
    else await manage(() => listsSource.createCategory(list.id, formName, formColor), 'Category created.')
  }

  async function removeCategory(category: Category) {
    if (!list || !listsSource) return
    const removed = await manage(() => listsSource.deleteCategory(list.id, category.id), 'Category deleted. Its tasks are now uncategorized.')
    if (removed) setCollapsedCategories((current) => { const next = { ...current }; delete next[category.id]; return next })
  }

  async function moveCategory(category: Category, direction: 'up' | 'down') {
    if (!list || !listsSource) return
    const index = categories.findIndex((item) => item.id === category.id)
    const nextIndex = index + (direction === 'up' ? -1 : 1)
    if (index < 0 || nextIndex < 0 || nextIndex >= categories.length) return
    const next = [...categories]
    const [moved] = next.splice(index, 1)
    next.splice(nextIndex, 0, moved)
    await manage(() => listsSource.reorderCategories(list.id, next.map((item) => item.id)), 'Category order updated.')
  }

  async function changeLayout(nextLayout: 'list' | 'board') {
    const previous = layout
    setLayout(nextLayout)
    router.setParams({ view: nextLayout })
    void Haptics.selectionAsync()
    if (!list || !listsSource) return
    const saved = await manage(() => listsSource.updateList(list.id, { defaultView: nextLayout }), 'Default list view updated.')
    if (!saved) setLayout(previous)
  }

  async function moveTaskToCategory(task: TaskWithList, categoryId: string | null) {
    if (!data) return
    const ok = await run({
      type: 'save', id: task.id, creating: false,
      draft: {
        title: task.title,
        notes: task.notes ?? '',
        listId: task.list_id,
        categoryId,
        dueDate: task.due_date,
        dueTime: task.due_time,
      },
    }, categoryId ? 'Task moved to category' : 'Task made uncategorized')
    if (ok) setSheet(null)
  }

  async function reorderTask(task: TaskWithList, direction: 'up' | 'down') {
    if (!listsSource) return
    const ordered = sortTasks(allTasks, 'manual')
    const siblings = tasks.filter((item) => item.category_id === task.category_id)
    const currentIndex = siblings.findIndex((item) => item.id === task.id)
    const nextIndex = currentIndex + (direction === 'up' ? -1 : 1)
    if (currentIndex < 0 || nextIndex < 0 || nextIndex >= siblings.length) return
    const reorderedSiblings = [...siblings]
    const [moved] = reorderedSiblings.splice(currentIndex, 1)
    reorderedSiblings.splice(nextIndex, 0, moved)
    let siblingIndex = 0
    const visibleSiblingIds = new Set(siblings.map((item) => item.id))
    const nextOrder = ordered.map((item) => visibleSiblingIds.has(item.id) ? reorderedSiblings[siblingIndex++] : item)
    await manage(() => listsSource.reorderTasks(unsorted ? null : id, nextOrder.map((item) => item.id)), 'Task order updated.')
  }

  function openAddTask(categoryId?: string | null) {
    router.push({ pathname: '/add-task', params: {
      ...(unsorted ? {} : { listId: id }),
      ...(categoryId ? { categoryId } : {}),
    } })
  }

  function renderEventRow(event: CalendarEventWithList) {
    const eventLabel = event.all_day ? `${event.starts_on ?? ''} · All day` : event.starts_at ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: event.time_zone }).format(new Date(event.starts_at)) : 'Event'
    return (
      <Pressable key={event.id} accessibilityRole="button" accessibilityLabel={`${event.title}, ${event.show_in_list === false ? 'hidden event' : 'event'}`} onPress={() => Alert.alert(event.title, [eventLabel, event.recurrence_rule ? 'Repeats' : null, event.location, event.description, event.show_in_list === false ? 'Hidden from Lists' : null].filter(Boolean).join('\n'))} style={({ pressed }) => [styles.eventRow, pressed && styles.pressed]}>
        <View style={styles.eventIcon}><AppIcon name={{ ios: 'calendar', android: 'event', web: 'event' }} size={20} color={eventDisplayColor(event, colors.accent)} /></View>
        <View style={styles.eventCopy}><AppText weight="500" numberOfLines={2}>{event.title}</AppText><AppText variant="caption" tone="secondary">{eventLabel}{event.recurrence_rule ? ' · Repeats' : ''}{event.show_in_list === false ? ' · Hidden' : ''}</AppText></View>
      </Pressable>
    )
  }

  function renderControls() {
    return (
      <View style={styles.workspaceHeader}>
        <View style={styles.titleRow}>
          <View style={styles.titleCopy}>
            <AppText variant="heading" weight="600" accessibilityRole="header" style={{ color: listHeaderColor }}>{title}</AppText>
            <AppText variant="footnote" tone="secondary">{tasks.length} {tasks.length === 1 ? 'task' : 'tasks'} shown</AppText>
          </View>
          <AppButton title="Add task" icon="plus" onPress={() => openAddTask()} />
        </View>
        <View style={[styles.searchBox, { backgroundColor: colors.surface, borderColor: colors.separator }]}>
          <AppIcon name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }} size={18} color={colors.secondary} />
          <TextInput accessibilityLabel="Search tasks in this list" placeholder="Search tasks" placeholderTextColor={colors.muted} value={search} onChangeText={setSearch} returnKeyType="search" autoCapitalize="none" style={[styles.searchInput, { color: colors.text }]} />
          {search ? <IconButton name={{ ios: 'xmark.circle.fill', android: 'cancel', web: 'cancel' }} label="Clear search" onPress={() => setSearch('')} color={colors.muted} /> : null}
        </View>
        <View style={styles.controlRow}>
          <Pressable accessibilityRole="button" accessibilityLabel={`Sort tasks, ${sortOptions.find((option) => option.value === sort)?.label}`} onPress={() => setSheet({ type: 'sort' })} style={[styles.controlButton, { backgroundColor: colors.surface, borderColor: colors.separator }]}>
            <AppIcon name={{ ios: 'arrow.up.arrow.down', android: 'sort', web: 'sort' }} size={17} color={colors.secondary} />
            <AppText variant="footnote" numberOfLines={1}>{sortOptions.find((option) => option.value === sort)?.label}</AppText>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={`Filter tasks${activeFilterCount ? `, ${activeFilterCount} active` : ''}`} onPress={() => setSheet({ type: 'filter' })} style={[styles.controlButton, styles.filterButton, { backgroundColor: colors.surface, borderColor: activeFilterCount ? colors.accent : colors.separator }]}>
            <AppIcon name={{ ios: 'line.3.horizontal.decrease', android: 'filter_list', web: 'filter_list' }} size={17} color={activeFilterCount ? colors.accent : colors.secondary} />
            <AppText variant="footnote" tone={activeFilterCount ? 'accent' : 'primary'}>Filter{activeFilterCount ? ` · ${activeFilterCount}` : ''}</AppText>
          </Pressable>
          {!unsorted ? <View style={[styles.segment, { backgroundColor: colors.surface, borderColor: colors.separator }]}>
            <Pressable accessibilityRole="button" accessibilityLabel="List view" accessibilityState={{ selected: layout === 'list' }} onPress={() => void changeLayout('list')} style={[styles.segmentButton, layout === 'list' && { backgroundColor: colors.surfaceElevated }]}><AppIcon name={{ ios: 'list.bullet', android: 'view_list', web: 'view_list' }} size={17} color={layout === 'list' ? colors.accent : colors.secondary} /></Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Board view" accessibilityState={{ selected: layout === 'board' }} onPress={() => void changeLayout('board')} style={[styles.segmentButton, layout === 'board' && { backgroundColor: colors.surfaceElevated }]}><AppIcon name={{ ios: 'rectangle.split.3x1', android: 'view_column', web: 'view_column' }} size={17} color={layout === 'board' ? colors.accent : colors.secondary} /></Pressable>
          </View> : null}
          {!unsorted ? <IconButton name={{ ios: 'ellipsis', android: 'more_horiz', web: 'more_horiz' }} label={`Actions for ${title}`} disabled={operationBusy} onPress={() => setSheet({ type: 'list-actions' })} style={[styles.moreButton, { backgroundColor: colors.surface, borderColor: colors.separator }]} /> : null}
        </View>
        {!unsorted ? <View style={styles.categoryTools}><AppButton variant="secondary" title="New category" icon="plus" onPress={() => openCategoryForm('create')} /><AppText variant="caption" tone="secondary">Group tasks by category</AppText></View> : null}
      </View>
    )
  }

  function renderEventHeading() {
    return (
      <View style={styles.eventHeading}>
        <Pressable accessibilityRole="button" accessibilityLabel={`Events, ${eventSection.taskCount}, ${collapsedCategories.events ? 'collapsed' : 'expanded'}`} accessibilityState={{ expanded: !collapsedCategories.events }} onPress={() => toggleCategory('events')} style={styles.eventHeadingButton}>
          <AppIcon name={{ ios: 'calendar', android: 'event', web: 'event' }} color={listHeaderColor} />
          <AppText variant="title" weight="600" style={styles.categoryTitle}>Events</AppText>
          <AppText variant="footnote" tone="secondary">{eventSection.taskCount}</AppText>
          <AppIcon name={collapsedCategories.events ? categoryChevron.collapsed : categoryChevron.expanded} size={18} />
        </Pressable>
        {hiddenEventCount > 0 ? <AppButton variant="ghost" title={showHiddenEvents ? 'Hide hidden' : `Show hidden (${hiddenEventCount})`} onPress={() => setShowHiddenEvents((value) => !value)} /> : null}
      </View>
    )
  }

  function renderCategoryHeader(section: ListTaskSection, board = false) {
    const expanded = !collapsedCategories[section.key]
    const accent = section.category?.color ? listIdentityColors[section.category.color] : listIdentityColors[listColor]
    return (
      <View style={[styles.categoryHeading, board && styles.boardCategoryHeading]}>
        <Pressable accessibilityRole="button" accessibilityLabel={`${section.title}, ${section.taskCount} ${section.taskCount === 1 ? 'task' : 'tasks'}, ${expanded ? 'expanded' : 'collapsed'}`} accessibilityState={{ expanded }} onPress={() => toggleCategory(section.key)} style={styles.categoryHeadingButton}>
          <View style={[styles.categoryDot, { backgroundColor: accent }]} />
          <AppText variant="title" weight="600" numberOfLines={1} style={styles.categoryTitle}>{section.title}</AppText>
          <AppText variant="footnote" tone="secondary">{section.taskCount}</AppText>
          <AppIcon name={expanded ? categoryChevron.expanded : categoryChevron.collapsed} size={18} color={colors.secondary} />
        </Pressable>
        {section.category ? <IconButton name={{ ios: 'ellipsis', android: 'more_horiz', web: 'more_horiz' }} label={`Actions for ${section.title}`} disabled={operationBusy} onPress={() => setSheet({ type: 'category-actions', id: section.category!.id })} /> : null}
        {section.category ? <IconButton name={{ ios: 'plus', android: 'add', web: 'add' }} label={`Add task to ${section.title}`} onPress={() => openAddTask(section.category!.id)} /> : null}
      </View>
    )
  }

  function renderTask(task: TaskWithList, showDivider: boolean) {
    return <TaskRow key={task.id} task={task} category={data?.categories.find((category) => category.id === task.category_id)} metadataAppearance="plain" showList={false} today={day} showDivider={showDivider} completionDisabled={busy || !hasCurrentOccurrence(task, data?.currentOccurrences ?? [])} onPress={() => router.push({ pathname: '/task', params: { id: task.id } })} onLongPress={() => { setSheet({ type: 'task-actions', id: task.id }); void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light) }} onActions={() => setSheet({ type: 'task-actions', id: task.id })} onToggleComplete={() => void completeTask(task)} />
  }

  function renderListBoard() {
    const columns = categories.length ? sections : [{ key: 'uncategorized', title: 'Uncategorized', category: null, taskCount: tasks.length, data: tasks.map((task) => ({ kind: 'task' as const, task })) }]
    return (
      <ScrollView style={styles.boardScroll} contentInsetAdjustmentBehavior="automatic" refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={colors.accent} />} contentContainerStyle={styles.boardContent}>
        {renderControls()}
        {listEvents.length ? <View style={styles.eventsBlock}>{renderEventHeading()}{!collapsedCategories.events ? visibleEvents.map(renderEventRow) : null}</View> : null}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.boardColumns}>
          {columns.map((section) => {
            const sectionTasks = tasks.filter((task) => section.key === 'uncategorized' ? !task.category_id : task.category_id === section.category?.id)
            return (
              <View key={section.key} style={[styles.boardColumn, { backgroundColor: colors.surface, borderColor: colors.separator }]}>
                {renderCategoryHeader({ ...section, taskCount: sectionTasks.length }, true)}
                <AppDivider />
                {sectionTasks.length ? sectionTasks.map((task, index) => renderTask(task, index < sectionTasks.length - 1)) : <AppText variant="footnote" tone="muted" style={styles.boardEmpty}>No matching tasks</AppText>}
                <AppButton variant="ghost" title="Add task" icon="plus" onPress={() => openAddTask(section.category?.id ?? null)} />
              </View>
            )
          })}
          {!unsorted ? <View style={[styles.boardAddColumn, { borderColor: colors.separator }]}><AppButton variant="secondary" title="Add category" icon="plus" onPress={() => openCategoryForm('create')} /></View> : null}
        </ScrollView>
        {tasks.length === 0 ? <EmptyState title={search || activeFilterCount ? 'No matching tasks' : 'No tasks yet'} description={search || activeFilterCount ? 'Adjust your search or filters.' : 'New tasks you add to this list will show up here.'} icon={{ ios: 'checkmark.circle', android: 'task_alt', web: 'task_alt' }} /> : null}
      </ScrollView>
    )
  }

  return (
    <View collapsable={false} style={[styles.screen, { backgroundColor: colors.background }]}>
      <Stack.Screen options={{ title, headerLargeTitleEnabled: true, headerLargeTitleStyle: { color: listHeaderColor }, headerTitleStyle: { color: listHeaderColor } }} />
      {notice ? <View accessibilityLiveRegion="polite" style={[styles.notice, { backgroundColor: colors.surfaceElevated, borderColor: colors.separator }]}><AppText variant="footnote">{notice}</AppText></View> : null}
      {status === 'loading' ? <View style={styles.state}><ActivityIndicator color={colors.accent} /></View> : status === 'error' || !data ? (
        <EmptyState title="Couldn’t load this list" description="Check your connection and try again. Your encrypted data stays in the vault." icon={{ ios: 'exclamationmark.arrow.trianglehead.2.clockwise.rotate.90', android: 'sync_problem', web: 'sync_problem' }} action={<AppButton title="Try again" onPress={() => void refresh()} />} />
      ) : !exists ? <EmptyState title="List not found" description="This list may have been removed." /> : layout === 'board' && !unsorted ? renderListBoard() : (
        <SectionList<ListRowItem, ListTaskSection>
          style={styles.screen}
          contentInsetAdjustmentBehavior="automatic"
          sections={[eventSection, ...sections]}
          keyExtractor={(item) => item.kind === 'event' ? `event-${item.event.id}` : `task-${item.task.id}`}
          ListHeaderComponent={renderControls()}
          renderSectionHeader={({ section }) => {
            if (section.kind === 'events') return listEvents.length ? renderEventHeading() : null
            if (!categories.length || section.key === 'all') return null
            return renderCategoryHeader(section)
          }}
          renderSectionFooter={({ section }) => section.kind === 'events' || (categories.length > 0 && section.key !== 'uncategorized') ? <View style={styles.categoryDivider}><AppDivider /></View> : undefined}
          renderItem={({ item, index, section }) => item.kind === 'event' ? renderEventRow(item.event) : renderTask(item.task, index < section.data.length - 1)}
          ListFooterComponent={tasks.length === 0 ? <EmptyState title={search || activeFilterCount ? 'No matching tasks' : 'No open tasks'} description={search || activeFilterCount ? 'Adjust your search or filters.' : 'New tasks you add to this list will show up here.'} icon={{ ios: 'checkmark.circle', android: 'task_alt', web: 'task_alt' }} /> : !unsorted && categories.length === 0 ? <AppButton variant="secondary" title="Add a category" icon="plus" onPress={() => openCategoryForm('create')} /> : undefined}
          contentContainerStyle={styles.content}
          stickySectionHeadersEnabled={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={colors.accent} />}
        />
      )}

      <NativeSheet visible={sheet !== null} onDismiss={() => setSheet(null)} snapPoints={sheet?.type === 'filter' || sheet?.type === 'list-color' ? ['half', 'full'] : ['half']}>
        {sheet?.type === 'sort' ? <>
          <SheetHeading title="Sort tasks" subtitle="Manual order lets you move tasks up and down from their action menu." />
          {sortOptions.map((option) => <SheetAction key={option.value} title={option.label} selected={sort === option.value} onPress={() => { setSort(option.value); setSheet(null); void Haptics.selectionAsync() }} />)}
        </> : null}

        {sheet?.type === 'filter' ? <>
          <SheetHeading title="Filter tasks" subtitle="Search and filters apply to both list and board views." />
          <AppText variant="caption" tone="secondary">Status</AppText>
          {(['open', 'completed', 'all'] as const).map((value) => <SheetAction key={value} title={value === 'open' ? 'Open tasks' : value === 'completed' ? 'Completed tasks' : 'All tasks'} selected={statusFilter === value} onPress={() => setStatusFilter(value)} />)}
          <AppText variant="caption" tone="secondary">Due date</AppText>
          {([
            ['any', 'Any date'], ['today', 'Due today'], ['overdue', 'Overdue'], ['next-seven-days', 'Next 7 days'], ['unscheduled', 'No due date'],
          ] as const).map(([value, label]) => <SheetAction key={value} title={label} selected={dueFilter === value} onPress={() => setDueFilter(value)} />)}
          {!unsorted ? <>
            <AppText variant="caption" tone="secondary">Category</AppText>
            <SheetAction title="All categories" selected={categoryFilter.type === 'all'} onPress={() => setCategoryFilter({ type: 'all' })} />
            <SheetAction title="Uncategorized" selected={categoryFilter.type === 'uncategorized'} onPress={() => setCategoryFilter({ type: 'uncategorized' })} />
            {categories.map((category) => <SheetAction key={category.id} title={category.title} selected={categoryFilter.type === 'category' && categoryFilter.id === category.id} onPress={() => setCategoryFilter({ type: 'category', id: category.id })} />)}
          </> : null}
          <SheetAction title="Focused only" icon={{ ios: 'scope', android: 'center_focus_strong', web: 'center_focus_strong' }} selected={focusedOnly} onPress={() => setFocusedOnly((value) => !value)} />
          <AppButton variant="secondary" title="Clear filters" onPress={() => { setStatusFilter('open'); setDueFilter('any'); setCategoryFilter({ type: 'all' }); setFocusedOnly(false); setSheet(null) }} />
          <AppButton title="Done" onPress={() => setSheet(null)} />
        </> : null}

        {sheet?.type === 'list-actions' && list ? <>
          <SheetHeading title={list.title} subtitle="List actions" />
          <SheetAction title="Rename and edit icon" icon={{ ios: 'pencil', android: 'edit', web: 'edit' }} onPress={openListForm} />
          <SheetAction title="List color" icon={{ ios: 'paintpalette', android: 'palette', web: 'palette' }} onPress={() => setSheet({ type: 'list-color' })} />
          <SheetAction title="Delete list" subtitle="Tasks inside the list will also be deleted." icon={{ ios: 'trash', android: 'delete_outline', web: 'delete_outline' }} destructive onPress={() => setSheet({ type: 'delete-list' })} />
        </> : null}

        {sheet?.type === 'list-form' && list ? <>
          <SheetHeading title={`Edit ${list.title}`} subtitle="List names and icons are encrypted before they leave your device." />
          <TextInput accessibilityLabel="List name" placeholder="List name" placeholderTextColor={colors.muted} value={formName} onChangeText={setFormName} maxLength={120} style={[styles.formInput, { backgroundColor: colors.surface, color: colors.text, borderColor: colors.separator }]} />
          <View style={styles.emojiRow}><AppText variant="footnote" tone="secondary">Icon</AppText><TextInput accessibilityLabel="List emoji" placeholder="📁" placeholderTextColor={colors.muted} value={formEmoji} onChangeText={setFormEmoji} maxLength={16} style={[styles.emojiInput, { backgroundColor: colors.surface, color: colors.text, borderColor: colors.separator }]} /></View>
          <View style={styles.formActions}><AppButton variant="secondary" title="Cancel" disabled={operationBusy} onPress={() => setSheet(null)} /><AppButton title="Save changes" disabled={operationBusy || !formName.trim()} onPress={() => void submitListForm()} /></View>
        </> : null}

        {sheet?.type === 'list-color' && list ? <>
          <SheetHeading title="Choose list color" subtitle="The color appears across Lists, Today, and Calendar." />
          <View style={styles.colorGrid}>{PLANOMY_LIST_COLORS.map(({ id: color }) => <ColorChoice key={color} color={color} listColor={list.color} selected={list.color === color} onPress={() => void changeListColor(color)} />)}</View>
        </> : null}

        {sheet?.type === 'delete-list' && list ? <>
          <SheetHeading title={`Delete “${list.title}”?`} subtitle="This permanently deletes the list and every task inside it." />
          <View style={styles.formActions}><AppButton variant="secondary" title="Cancel" disabled={operationBusy} onPress={() => setSheet(null)} /><AppButton variant="destructive" title="Delete list" disabled={operationBusy} onPress={() => void manage(async () => { if (!listsSource) throw new Error('Lists are unavailable.'); await listsSource.deleteList(list.id); router.replace('/lists') }, 'List deleted.')} /></View>
        </> : null}

        {sheet?.type === 'category-actions' && selectedCategory ? <>
          <SheetHeading title={selectedCategory.title} subtitle="Category actions" />
          <SheetAction title="Rename or change color" icon={{ ios: 'pencil', android: 'edit', web: 'edit' }} onPress={() => openCategoryForm('edit', selectedCategory)} />
          <SheetAction title="Move up" icon={{ ios: 'arrow.up', android: 'arrow_upward', web: 'arrow_upward' }} disabled={categories[0]?.id === selectedCategory.id} onPress={() => void moveCategory(selectedCategory, 'up')} />
          <SheetAction title="Move down" icon={{ ios: 'arrow.down', android: 'arrow_downward', web: 'arrow_downward' }} disabled={categories[categories.length - 1]?.id === selectedCategory.id} onPress={() => void moveCategory(selectedCategory, 'down')} />
          <SheetAction title="Delete category" icon={{ ios: 'trash', android: 'delete_outline', web: 'delete_outline' }} destructive onPress={() => setSheet({ type: 'delete-category', id: selectedCategory.id })} />
        </> : null}

        {sheet?.type === 'category-form' ? <>
          <SheetHeading title={sheet.mode === 'create' ? 'New category' : 'Edit category'} subtitle="Category names are encrypted before they leave your device." />
          <TextInput autoFocus accessibilityLabel="Category name" placeholder="Category name" placeholderTextColor={colors.muted} value={formName} onChangeText={setFormName} maxLength={120} style={[styles.formInput, { backgroundColor: colors.surface, color: colors.text, borderColor: colors.separator }]} />
          <AppText variant="footnote" tone="secondary">Category color</AppText>
          <View style={styles.colorGrid}><ColorChoice color={null} listColor={listColor} selected={formColor === null} onPress={() => setFormColor(null)} />{PLANOMY_LIST_COLORS.map(({ id: color }) => <ColorChoice key={color} color={color} listColor={listColor} selected={formColor === color} onPress={() => setFormColor(color)} />)}</View>
          <View style={styles.formActions}><AppButton variant="secondary" title="Cancel" disabled={operationBusy} onPress={() => setSheet(null)} /><AppButton title={sheet.mode === 'create' ? 'Create category' : 'Save changes'} disabled={operationBusy || !formName.trim()} onPress={() => void submitCategoryForm()} /></View>
        </> : null}

        {sheet?.type === 'delete-category' && selectedCategory ? <>
          <SheetHeading title={`Delete “${selectedCategory.title}”?`} subtitle="Tasks in this category become Uncategorized and remain in this list." />
          <View style={styles.formActions}><AppButton variant="secondary" title="Cancel" disabled={operationBusy} onPress={() => setSheet(null)} /><AppButton variant="destructive" title="Delete category" disabled={operationBusy} onPress={() => void removeCategory(selectedCategory)} /></View>
        </> : null}

        {sheet?.type === 'task-actions' && selectedTask ? <>
          <SheetHeading title={selectedTask.title} subtitle="Task actions" />
          <SheetAction title="Edit task" icon={{ ios: 'pencil', android: 'edit', web: 'edit' }} onPress={() => { setSheet(null); router.push({ pathname: '/task', params: { id: selectedTask.id } }) }} />
          {sort === 'manual' ? <>
            <SheetAction title="Move up" icon={{ ios: 'arrow.up', android: 'arrow_upward', web: 'arrow_upward' }} disabled={tasks.filter((task) => task.category_id === selectedTask.category_id)[0]?.id === selectedTask.id} onPress={() => void reorderTask(selectedTask, 'up')} />
            <SheetAction title="Move down" icon={{ ios: 'arrow.down', android: 'arrow_downward', web: 'arrow_downward' }} disabled={tasks.filter((task) => task.category_id === selectedTask.category_id).at(-1)?.id === selectedTask.id} onPress={() => void reorderTask(selectedTask, 'down')} />
          </> : null}
          {!unsorted ? <SheetAction title="Move to category" icon={{ ios: 'folder', android: 'drive_file_move', web: 'drive_file_move' }} onPress={() => setSheet({ type: 'move-task', id: selectedTask.id })} /> : null}
          <SheetAction title={selectedTask.completed ? 'Reopen task' : 'Complete task'} icon={{ ios: selectedTask.completed ? 'arrow.uturn.backward.circle' : 'checkmark.circle', android: selectedTask.completed ? 'undo' : 'check_circle', web: selectedTask.completed ? 'undo' : 'check_circle' }} onPress={() => { setSheet(null); void completeTask(selectedTask) }} />
        </> : null}

        {sheet?.type === 'move-task' && selectedTask ? <>
          <SheetHeading title="Move to category" subtitle={`Choose where “${selectedTask.title}” belongs.`} />
          <SheetAction title="Uncategorized" icon={{ ios: 'tray', android: 'inbox', web: 'inbox' }} selected={!selectedTask.category_id} onPress={() => void moveTaskToCategory(selectedTask, null)} />
          {categories.map((category) => <SheetAction key={category.id} title={category.title} selected={selectedTask.category_id === category.id} onPress={() => void moveTaskToCategory(selectedTask, category.id)} />)}
          {!categories.length ? <AppText variant="footnote" tone="secondary">Create a category to organize tasks in this list.</AppText> : null}
        </> : null}
      </NativeSheet>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.xxxl, flexGrow: 1 },
  workspaceHeader: { gap: spacing.md, paddingBottom: spacing.lg },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  titleCopy: { flex: 1, minWidth: 0, gap: spacing.xxs },
  searchBox: { minHeight: 48, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, borderCurve: 'continuous', paddingLeft: spacing.md, paddingRight: spacing.xs, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  searchInput: { flex: 1, minWidth: 0, fontSize: 16, paddingVertical: spacing.sm },
  controlRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  controlButton: { minHeight: 42, flex: 1, minWidth: 0, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, borderCurve: 'continuous', paddingHorizontal: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  filterButton: { flexGrow: 0, flexBasis: 104 },
  segment: { flexDirection: 'row', borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, borderCurve: 'continuous', padding: 2, gap: 2 },
  segmentButton: { width: 37, height: 36, borderRadius: 9, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center' },
  moreButton: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, borderCurve: 'continuous' },
  categoryTools: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm },
  eventHeading: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexWrap: 'wrap', paddingTop: spacing.sm },
  eventHeadingButton: { minHeight: 52, flex: 1, minWidth: 160, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  eventRow: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm },
  eventIcon: { width: 44, alignItems: 'center', justifyContent: 'center' },
  eventCopy: { flex: 1, gap: spacing.xxs },
  eventsBlock: { marginBottom: spacing.lg },
  categoryHeading: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: spacing.xxs, paddingHorizontal: spacing.xs, paddingTop: spacing.md },
  boardCategoryHeading: { paddingTop: spacing.xs, paddingHorizontal: 0 },
  categoryHeadingButton: { minHeight: 48, flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  categoryDot: { width: 9, height: 9, borderRadius: radii.pill },
  categoryTitle: { flex: 1, minWidth: 0 },
  categoryDivider: { paddingVertical: spacing.md },
  pressed: { opacity: 0.68 },
  state: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  boardScroll: { flex: 1 },
  boardContent: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.xxxl },
  boardColumns: { gap: spacing.md, paddingBottom: spacing.md },
  boardColumn: { width: 300, minHeight: 190, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.lg, borderCurve: 'continuous', padding: spacing.md, gap: spacing.sm },
  boardEmpty: { paddingVertical: spacing.md },
  boardAddColumn: { width: 180, minHeight: 100, borderWidth: StyleSheet.hairlineWidth, borderStyle: 'dashed', borderRadius: radii.lg, borderCurve: 'continuous', padding: spacing.md, justifyContent: 'center' },
  notice: { position: 'absolute', zIndex: 10, bottom: spacing.lg, left: spacing.lg, right: spacing.lg, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, borderCurve: 'continuous', padding: spacing.md, boxShadow: '0px 5px 16px rgba(0,0,0,0.14)' },
  sheetHeading: { gap: spacing.xxs, paddingBottom: spacing.xs },
  sheetAction: { minHeight: 52, paddingHorizontal: spacing.xs, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderRadius: radii.md, borderCurve: 'continuous' },
  sheetPressed: { backgroundColor: '#80808018' },
  sheetDisabled: { opacity: 0.5 },
  sheetActionCopy: { flex: 1, minWidth: 0 },
  formInput: { minHeight: 48, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, borderCurve: 'continuous', paddingHorizontal: spacing.md, fontSize: 16 },
  emojiRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  emojiInput: { minWidth: 72, minHeight: 44, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, borderCurve: 'continuous', paddingHorizontal: spacing.md, fontSize: 22, textAlign: 'center' },
  colorGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  colorChoice: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, borderRadius: radii.md, borderCurve: 'continuous', paddingHorizontal: spacing.sm },
  colorSwatch: { width: 18, height: 18, borderColor: 'transparent', borderRadius: radii.pill, borderWidth: 1 },
  formActions: { flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: spacing.sm, paddingTop: spacing.sm },
})
