import { useRef, useState, type ComponentProps } from 'react'
import { router, Stack, useLocalSearchParams } from 'expo-router'
import { Host, Switch as ExpoSwitch } from '@expo/ui'
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { DateTimePicker } from '@expo/ui/community/datetime-picker'
import { localDateKey } from '@planomy/lib/today'
import { getDeadlineLabel, getDueTimeLabel, MAX_FOCUS_TASKS } from '@planomy/lib/home'
import { recurrenceLabel } from '@planomy/lib/recurrence'
import { AppIcon } from '@/components/ui/primitives'
import { GlassSurface } from '@/components/glass-surface'
import { useHome } from './provider'
import { useHomeTheme } from './theme'
import { TaskFocusToggle } from './task-focus-toggle'
import { TaskListMenu } from './task-list-menu'
import type { TaskDraft } from './model'

function NativeToggle({ label, value, disabled, onValueChange }: {
  label: string
  value: boolean
  disabled: boolean
  onValueChange: (value: boolean) => void
}) {
  return (
    <Host accessibilityRole="switch" accessibilityLabel={label} style={styles.toggleHost}>
      <ExpoSwitch value={value} disabled={disabled} onValueChange={onValueChange} />
    </Host>
  )
}

export function TaskScreen({ onDone }: { onDone?: () => void } = {}) {
  const { id, listId: requestedListId, categoryId: requestedCategoryId, dueDate: requestedDueDate, dueTime: requestedDueTime } = useLocalSearchParams<{
    id?: string
    listId?: string
    categoryId?: string
    dueDate?: string
    dueTime?: string
  }>()
  // Route keys give each presentation a fresh draft; the draft survives authoritative refreshes.
  const { data, busy, day, run } = useHome()
  const colors = useHomeTheme()
  const task = data?.tasks.find((item) => item.id === id)
  const [draft, setDraft] = useState<TaskDraft>(() => ({
    title: task?.title ?? '',
    notes: task?.notes ?? '',
    listId: task?.list_id ?? requestedListId ?? null,
    categoryId: task?.category_id ?? requestedCategoryId ?? null,
    dueDate: task?.due_date ?? requestedDueDate ?? null,
    dueTime: task?.due_time?.slice(0, 5) ?? requestedDueTime ?? null,
    focused: task?.focused ?? false,
  }))
  const [picker, setPicker] = useState<'date' | 'time' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const saving = useRef(false)
  function close() {
    if (onDone) onDone()
    else router.back()
  }
  if (!data || (id && !task))
    return (
      <View
        style={{ flex: 1, padding: 24, backgroundColor: colors.background }}
      >
        <Text style={{ color: colors.secondary }}>
          This task is no longer available.
        </Text>
      </View>
    )
  const focusedTaskCount = data.tasks.filter(
    (item) => item.focused && !item.stashed && !item.completed,
  ).length
  const focusIsFull = focusedTaskCount >= MAX_FOCUS_TASKS
  const focusTaskCountWithDraft =
    focusedTaskCount + Number(Boolean(draft.focused))
  async function save() {
    if (saving.current || busy || !data) return
    saving.current = true
    setError(null)
    // IDs in the memory-only preview are not backend identifiers. A vault adapter must return the persisted identity.
    const taskId =
      id ?? `native-${Date.now()}-${Math.random().toString(36).slice(2)}`
    const ok = await run(
      { type: 'save', id: taskId, draft, creating: !id },
      id ? 'Task updated' : draft.focused ? 'Added to Focus' : 'Task added',
    )
    saving.current = false
    if (ok) close()
    else
      setError(
        'Couldn’t save this task. Check the title and selected fields, then try again.',
      )
  }
  function field(label: string, value: string, action: () => void) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${value}`}
        disabled={busy}
        onPress={action}
        style={[styles.field, { borderBottomColor: colors.separator }]}
      >
        <Text style={[styles.label, { color: colors.text }]}>{label}</Text>
        <Text style={[styles.value, { color: colors.secondary }]}>
          {value} ›
        </Text>
      </Pressable>
    )
  }
  return (
    <>
      <Stack.Screen
        options={{
          title: id ? 'Task' : 'New task',
          headerLargeTitleEnabled: Boolean(id),
          headerShadowVisible: false,
          ...(Platform.OS === 'ios'
            ? {}
            : {
                headerLeft: () => (
                  <TaskHeaderIconButton
                    label="Cancel task editing"
                    name={{ ios: 'xmark', android: 'close', web: 'close' }}
                    disabled={busy}
                    onPress={close}
                  />
                ),
                headerRight: () => (
                  <TaskHeaderIconButton
                    label={id ? 'Save task changes' : 'Add task'}
                    name={{ ios: 'checkmark', android: 'check', web: 'check' }}
                    iconColor={colors.accent}
                    disabled={busy || !draft.title.trim()}
                    onPress={() => void save()}
                  />
                ),
              }),
        }}
      />
      {Platform.OS === 'ios' ? (
        <>
          <Stack.Toolbar placement="left">
            <Stack.Toolbar.Button
              icon="xmark"
              accessibilityLabel="Cancel task editing"
              disabled={busy}
              tintColor={colors.secondary}
              onPress={close}
            />
          </Stack.Toolbar>
          <Stack.Toolbar placement="right">
            <Stack.Toolbar.Button
              icon="checkmark"
              accessibilityLabel={id ? 'Save task changes' : 'Add task'}
              disabled={busy || !draft.title.trim()}
              tintColor={colors.accent}
              onPress={() => void save()}
            />
          </Stack.Toolbar>
        </>
      ) : null}
      <KeyboardAvoidingView
        collapsable={false}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={100}
        style={{ flex: 1, backgroundColor: colors.background }}
      >
        <ScrollView
          style={{ flex: 1 }}
          contentInsetAdjustmentBehavior="automatic"
          automaticallyAdjustKeyboardInsets
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.content}
        >
          <GlassSurface style={styles.group}>
            <TextInput
              accessibilityLabel="Task title"
              autoFocus={!id}
              placeholder="What’s on your mind?"
              placeholderTextColor={colors.muted}
              multiline
              editable={!busy}
              value={draft.title}
              onChangeText={(title) =>
                setDraft((current) => ({ ...current, title }))
              }
              style={[styles.titleInput, { color: colors.text }]}
            />
            <TextInput
              accessibilityLabel="Task notes"
              placeholder="Add a note"
              placeholderTextColor={colors.muted}
              multiline
              editable={!busy}
              value={draft.notes}
              onChangeText={(notes) =>
                setDraft((current) => ({ ...current, notes }))
              }
              style={[
                styles.notesInput,
                { color: colors.secondary, borderTopColor: colors.separator },
              ]}
            />
          </GlassSurface>
          <GlassSurface style={styles.group}>
            <View style={[styles.field, styles.lastField]}>
              <Text style={[styles.label, { color: colors.text }]}>List</Text>
              <View style={styles.listMenuWrap}>
                <TaskListMenu
                  lists={data.lists}
                  categories={data.categories}
                  listId={draft.listId}
                  categoryId={draft.categoryId}
                  disabled={busy}
                  onSelect={(listId, categoryId) =>
                    setDraft((current) => ({ ...current, listId, categoryId }))
                  }
                />
              </View>
            </View>
          </GlassSurface>
          <GlassSurface style={styles.group}>
            <View style={styles.field}>
              <Text style={[styles.label, { color: colors.text }]}>
                Due date
              </Text>
              <NativeToggle
                label="Set a due date"
                disabled={busy}
                value={Boolean(draft.dueDate)}
                onValueChange={(enabled) => {
                  setDraft((current) => ({
                    ...current,
                    dueDate: enabled ? day : null,
                    dueTime: enabled ? current.dueTime : null,
                  }))
                  setPicker(enabled ? 'date' : null)
                }}
              />
            </View>
            {draft.dueDate ? (
              <>
                {field(
                  'Date',
                  getDeadlineLabel(draft.dueDate, day) ?? draft.dueDate,
                  () => setPicker(picker === 'date' ? null : 'date'),
                )}
                <View style={styles.field}>
                  <Text style={[styles.label, { color: colors.text }]}>
                    Time
                  </Text>
                  <NativeToggle
                    label="Set a due time"
                    disabled={busy}
                    value={Boolean(draft.dueTime)}
                    onValueChange={(enabled) => {
                      setDraft((current) => ({
                        ...current,
                        dueTime: enabled ? '09:00' : null,
                      }))
                      setPicker(enabled ? 'time' : null)
                    }}
                  />
                </View>
                {draft.dueTime
                  ? field(
                      'At',
                      getDueTimeLabel(draft.dueTime) ?? draft.dueTime,
                      () => setPicker(picker === 'time' ? null : 'time'),
                    )
                  : null}
              </>
            ) : null}
            {picker && draft.dueDate ? (
              <View accessible accessibilityLabel={picker === 'date' ? 'Due date picker' : 'Due time picker'}>
                <DateTimePicker
                  mode={picker}
                  display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                  style={{ alignSelf: 'center' }}
                  value={
                    new Date(`${draft.dueDate}T${draft.dueTime ?? '12:00'}:00`)
                  }
                  onValueChange={(_, date) => {
                    if (Platform.OS !== 'ios') setPicker(null)
                    setDraft((current) =>
                      picker === 'date'
                        ? { ...current, dueDate: localDateKey(date) }
                        : {
                            ...current,
                            dueTime: `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`,
                          },
                    )
                  }}
                />
              </View>
            ) : null}
          </GlassSurface>
          {!id ? (
            <GlassSurface style={[styles.group, styles.focusGroup]}>
              <TaskFocusToggle
                value={Boolean(draft.focused)}
                disabled={busy || (focusIsFull && !draft.focused)}
                accentColor={colors.accent}
                textColor={colors.text}
                onValueChange={(focused) =>
                  setDraft((current) => ({ ...current, focused }))
                }
              />
              <Text style={[styles.focusHint, { color: colors.secondary }]}>
                {focusIsFull && !draft.focused
                  ? `${focusedTaskCount}/${MAX_FOCUS_TASKS} tasks in Focus. Remove one to add another.`
                  : `${focusTaskCountWithDraft}/${MAX_FOCUS_TASKS} tasks in Focus`}
              </Text>
            </GlassSurface>
          ) : null}
          {task?.recurrence_rule ? (
            <Text style={[styles.footnote, { color: colors.secondary }]}>
              {recurrenceLabel(task.recurrence_rule)}. Completing this task
              completes its scheduled occurrence. These fields describe the task
              series.
            </Text>
          ) : null}
          {task ? (
            <GlassSurface style={styles.group}>
              {!task.stashed ? (
                <View style={styles.field}>
                  <Text style={[styles.label, { color: colors.text }]}>
                    Focus
                  </Text>
                  <NativeToggle
                    label="Pin this task to Focus"
                    disabled={busy}
                    value={task.focused}
                    onValueChange={(focused) =>
                      void run(
                        { type: 'focus', id: task.id, focused },
                        focused ? 'Added to Focus' : 'Removed from Focus',
                      )
                    }
                  />
                </View>
              ) : null}
              {field(
                task.stashed ? 'Unstash task' : 'Stash task',
                task.stashed ? 'Return to Today' : 'Keep in its list',
                () =>
                  void run(
                    { type: 'stash', id: task.id, stashed: !task.stashed },
                    task.stashed ? 'Task unstashed' : 'Task stashed',
                  ),
              )}
              {field(task.completed ? 'Restore task' : 'Complete task', '', async () => {
                if (
                  await run(
                    { type: 'complete', id: task.id, completed: !task.completed, day },
                    task.completed ? 'Task restored' : 'Task completed',
                    task.completed
                      ? undefined
                      : { type: 'complete', id: task.id, completed: false, day },
                  )
                )
                  close()
              })}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Delete task"
                disabled={busy}
                onPress={() => Alert.alert(
                  'Delete this task?',
                  task.recurrence_rule
                    ? 'This removes the task series and its scheduled occurrences from your account.'
                    : 'This removes the task from your account.',
                  [
                    { text: 'Cancel', style: 'cancel' },
                    {
                      text: 'Delete',
                      style: 'destructive',
                      onPress: () => {
                        void run({ type: 'delete', id: task.id }, 'Task deleted').then((ok) => {
                          if (ok) close()
                        })
                      },
                    },
                  ],
                )}
                style={[styles.deleteAction, { borderTopColor: colors.separator }]}
              >
                <Text style={{ color: colors.danger, fontSize: 16, fontWeight: '600' }}>Delete task</Text>
              </Pressable>
            </GlassSurface>
          ) : null}
          {error ? (
            <Text
              accessibilityRole="alert"
              style={{ color: colors.danger, fontSize: 15 }}
            >
              {error}
            </Text>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </>
  )
}
const styles = StyleSheet.create({
  content: { flexGrow: 1, padding: 20, gap: 20, paddingBottom: 64 },
  group: {
    padding: 0,
    gap: 0,
    borderRadius: 18,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  focusGroup: { gap: 8, padding: 16 },
  titleInput: {
    padding: 18,
    minHeight: 74,
    fontSize: 23,
    fontWeight: '600',
    lineHeight: 30,
  },
  notesInput: {
    padding: 18,
    minHeight: 84,
    fontSize: 16,
    lineHeight: 23,
    borderTopWidth: StyleSheet.hairlineWidth,
    textAlignVertical: 'top',
  },
  field: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    minHeight: 56,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  lastField: { borderBottomWidth: 0 },
  label: { fontSize: 16, flexShrink: 1 },
  value: { fontSize: 15, flexShrink: 1 },
  listMenuWrap: {
    flex: 1,
    minHeight: 44,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  toggleHost: { minWidth: 58, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  focusHint: { fontSize: 13, lineHeight: 19 },
  headerIconPressable: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  headerIconSurface: {
    width: 40,
    height: 40,
    padding: 0,
    gap: 0,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footnote: { fontSize: 13, lineHeight: 19 },
  deleteAction: { minHeight: 52, justifyContent: 'center', paddingHorizontal: 18, borderTopWidth: StyleSheet.hairlineWidth },
})

function TaskHeaderIconButton({
  label,
  name,
  iconColor,
  disabled,
  onPress,
}: {
  label: string
  name: ComponentProps<typeof AppIcon>['name']
  iconColor?: string
  disabled: boolean
  onPress: () => void
}) {
  const colors = useHomeTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.headerIconPressable,
        pressed && !disabled && { opacity: 0.72 },
      ]}
    >
      <GlassSurface
        interactive
        style={styles.headerIconSurface}
      >
        <AppIcon
          name={name}
          size={19}
          color={iconColor ?? colors.secondary}
        />
      </GlassSurface>
    </Pressable>
  )
}
