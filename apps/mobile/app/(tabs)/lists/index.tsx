import { useMemo, useState, type ComponentProps } from 'react'
import { ActivityIndicator, Platform, RefreshControl, ScrollView, StyleSheet, TextInput, View } from 'react-native'
import * as Haptics from 'expo-haptics'
import { router, Stack } from 'expo-router'
import type { List } from '@planomy/types'
import { DEFAULT_LIST_EMOJI, normalizeListEmoji } from '@planomy/lib/list-emojis'
import { PLANOMY_LIST_COLORS, type ListColor } from '@planomy/lib/list-colors'
import { AppButton, AppIcon, AppText, EmptyState, IconButton, SectionHeader } from '@/components/ui/primitives'
import { ListRow, unsortedIcon } from '@/components/lists'
import { useHome } from '@/features/home/provider'
import { listIdentityColors, useHomeTheme, spacing, radii } from '@/features/home/theme'
import { useAuth } from '@/lib/auth/AuthProvider'
import { NativeSheet } from '@/features/notes/native-sheet'
import { AndroidMoreHeaderButton, AndroidSearchHeaderButton, NativeTabToolbar } from '@/features/navigation/header-actions'

type SheetState =
  | { type: 'list-actions'; id: string }
  | { type: 'list-form'; mode: 'create' }
  | { type: 'list-form'; mode: 'edit'; id: string }
  | { type: 'list-color'; id: string }
  | { type: 'delete-list'; id: string }

function SheetAction({
  title,
  subtitle,
  icon,
  destructive = false,
  onPress,
}: {
  title: string
  subtitle?: string
  icon?: ComponentProps<typeof AppIcon>['name']
  destructive?: boolean
  onPress: () => void
}) {
  const colors = useHomeTheme()
  return (
    <AppButton variant="ghost" onPress={onPress} style={styles.sheetAction} accessibilityLabel={title}>
      {icon ? <AppIcon name={icon} size={20} color={destructive ? colors.danger : colors.secondary} /> : null}
      <View style={styles.sheetActionCopy}>
        <AppText weight="500" tone={destructive ? 'danger' : 'primary'}>{title}</AppText>
        {subtitle ? <AppText variant="caption" tone="secondary">{subtitle}</AppText> : null}
      </View>
    </AppButton>
  )
}

function ColorChoice({
  color,
  selected,
  onPress,
}: {
  color: ListColor
  selected: boolean
  onPress: () => void
}) {
  const colors = useHomeTheme()
  return (
    <AppButton
      variant="ghost"
      onPress={onPress}
      accessibilityLabel={`${color} list color${selected ? ', selected' : ''}`}
      style={[styles.colorChoice, selected && { backgroundColor: colors.accentSubtle }]}
    >
      <View style={[styles.swatch, { backgroundColor: listIdentityColors[color] }, selected && { borderColor: colors.accent, borderWidth: 2 }]} />
      <AppText variant="caption" weight={selected ? '600' : '400'}>{color}</AppText>
      {selected ? <AppIcon name={{ ios: 'checkmark', android: 'check', web: 'check' }} size={16} color={colors.accent} /> : null}
    </AppButton>
  )
}

export default function ListsScreen() {
  const { data, status, refreshing, refresh } = useHome()
  const { listsSource } = useAuth()
  const colors = useHomeTheme()
  const [sheet, setSheet] = useState<SheetState | null>(null)
  const [search, setSearch] = useState('')
  const [formTitle, setFormTitle] = useState('')
  const [formEmoji, setFormEmoji] = useState(DEFAULT_LIST_EMOJI)
  const [formColor, setFormColor] = useState<ListColor>('blue')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const unsortedCount = data?.tasks.filter((task) => !task.completed && !task.list_id).length ?? 0
  const selectedList = sheet && 'id' in sheet ? data?.lists.find((list) => list.id === sheet.id) : undefined
  const sortedLists = useMemo(() => (data?.lists ?? [])
    .filter((list) => list.title.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
    .sort((left, right) => left.title.localeCompare(right.title)), [data?.lists, search])

  function openListForm(mode: 'create' | 'edit', list?: List) {
    setFormTitle(mode === 'edit' ? list?.title ?? '' : '')
    setFormEmoji(mode === 'edit' ? list?.emoji ?? '' : DEFAULT_LIST_EMOJI)
    setFormColor(mode === 'edit' ? list?.color ?? 'blue' : 'blue')
    setSheet(mode === 'edit' && list ? { type: 'list-form', mode, id: list.id } : { type: 'list-form', mode: 'create' })
  }

  async function submitListForm() {
    if (!listsSource || busy) return
    const title = formTitle.trim()
    if (!title) return
    setBusy(true)
    try {
      if (sheet?.type === 'list-form' && sheet.mode === 'edit') {
        await listsSource.updateList(sheet.id, { title, emoji: normalizeListEmoji(formEmoji), color: formColor })
      } else {
        await listsSource.createList(title, normalizeListEmoji(formEmoji))
      }
      await refresh()
      setSheet(null)
      setNotice(sheet?.type === 'list-form' && sheet.mode === 'edit' ? 'List updated.' : 'List created.')
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'The list could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  async function changeListColor(list: List, color: ListColor) {
    if (!listsSource || busy) return
    setBusy(true)
    try {
      await listsSource.updateList(list.id, { color })
      await refresh()
      setSheet(null)
      setNotice('List color updated.')
      void Haptics.selectionAsync()
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'The list color could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  async function deleteList(list: List) {
    if (!listsSource || busy) return
    setBusy(true)
    try {
      await listsSource.deleteList(list.id)
      setSheet(null)
      await refresh()
      setNotice('List deleted.')
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'The list could not be deleted.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <View collapsable={false} style={[styles.screen, { backgroundColor: colors.background }]}>
      <Stack.Screen options={{
        headerShown: true,
        title: 'Lists',
        headerLargeTitleEnabled: true,
        ...(Platform.OS === 'android'
          ? { headerLeft: () => <AndroidSearchHeaderButton />, headerRight: () => <AndroidMoreHeaderButton /> }
          : {}),
      }} />
      <NativeTabToolbar />
      {notice ? <View accessibilityLiveRegion="polite" style={[styles.notice, { backgroundColor: colors.surfaceElevated, borderColor: colors.separator }]}><AppText variant="footnote">{notice}</AppText></View> : null}
      {status === 'loading' ? (
        <View style={styles.state}><ActivityIndicator color={colors.accent} /><AppText tone="secondary">Loading your lists…</AppText></View>
      ) : status === 'error' || !data ? (
        <EmptyState title="Couldn’t load Lists" description="Check your connection and try again. Your encrypted data stays in the vault." icon={{ ios: 'exclamationmark.arrow.trianglehead.2.clockwise.rotate.90', android: 'sync_problem', web: 'sync_problem' }} action={<AppButton title="Try again" onPress={() => void refresh()} />} />
      ) : (
        <ScrollView
          style={styles.screen}
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={colors.accent} />}
          contentContainerStyle={styles.content}
        >
          <SectionHeader title="Your lists" subtitle="Find tasks by where they belong." count={data.lists.length} action={<AppButton title="New list" icon="plus" onPress={() => openListForm('create')} />} />
          <View style={[styles.searchBox, { backgroundColor: colors.surface, borderColor: colors.separator }]}>
            <AppIcon name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }} size={18} color={colors.secondary} />
            <TextInput accessibilityLabel="Search lists" placeholder="Search lists" placeholderTextColor={colors.muted} value={search} onChangeText={setSearch} returnKeyType="search" autoCapitalize="none" style={[styles.searchInput, { color: colors.text }]} />
            {search ? <IconButton name={{ ios: 'xmark.circle.fill', android: 'cancel', web: 'cancel' }} label="Clear search" onPress={() => setSearch('')} color={colors.muted} /> : null}
          </View>
          {sortedLists.map((list) => {
            const openTasks = data.tasks.filter((task) => !task.completed && task.list_id === list.id)
            return (
              <ListRow
                key={list.id}
                list={list}
                taskCount={openTasks.length}
                subtitle={openTasks.slice(0, 2).map((task) => task.title).join(' · ') || 'No open tasks'}
                onPress={() => router.push({ pathname: '/lists/[id]', params: { id: list.id } })}
                onLongPress={() => { setSheet({ type: 'list-actions', id: list.id }); void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light) }}
                trailing={<IconButton name={{ ios: 'ellipsis', android: 'more_horiz', web: 'more_horiz' }} label={`Actions for ${list.title}`} disabled={busy} onPress={() => setSheet({ type: 'list-actions', id: list.id })} />}
              />
            )
          })}
          {search && sortedLists.length === 0 ? <EmptyState title="No matching lists" description="Try a different search." icon={{ ios: 'magnifyingglass', android: 'search', web: 'search' }} /> : null}
          <SectionHeader title="Inbox" subtitle="Tasks without a list" />
          <ListRow list={{ title: 'Inbox', emoji: null, color: 'blue' }} icon={unsortedIcon} taskCount={unsortedCount} onPress={() => router.push({ pathname: '/lists/[id]', params: { id: 'inbox' } })} />
          {!data.lists.length && !unsortedCount ? <EmptyState title="Your lists live here" description="Create a list to give tasks a place." icon={{ ios: 'list.bullet', android: 'list', web: 'list' }} action={<AppButton title="Create a list" icon="plus" onPress={() => openListForm('create')} />} /> : null}
        </ScrollView>
      )}

      <NativeSheet visible={sheet !== null} onDismiss={() => setSheet(null)} snapPoints={sheet?.type === 'list-form' || sheet?.type === 'list-color' ? ['half', 'full'] : ['half']}>
        {sheet?.type === 'list-actions' && selectedList ? <>
          <SheetHeading title={selectedList.title} subtitle="List actions" />
          <SheetAction title="Rename and edit icon" icon={{ ios: 'pencil', android: 'edit', web: 'edit' }} onPress={() => openListForm('edit', selectedList)} />
          <SheetAction title="List color" icon={{ ios: 'paintpalette', android: 'palette', web: 'palette' }} onPress={() => setSheet({ type: 'list-color', id: selectedList.id })} />
          <SheetAction title="Delete list" subtitle="Tasks in this list will also be deleted." icon={{ ios: 'trash', android: 'delete_outline', web: 'delete_outline' }} destructive onPress={() => setSheet({ type: 'delete-list', id: selectedList.id })} />
        </> : null}

        {sheet?.type === 'list-color' && selectedList ? <>
          <SheetHeading title="Choose list color" subtitle="The color appears across Lists, Home, and Calendar." />
          <View style={styles.colorGrid}>{PLANOMY_LIST_COLORS.map(({ id }) => <ColorChoice key={id} color={id} selected={selectedList.color === id} onPress={() => void changeListColor(selectedList, id)} />)}</View>
        </> : null}

        {sheet?.type === 'list-form' ? <>
          <SheetHeading title={sheet.mode === 'create' ? 'New list' : 'Edit list'} subtitle="List names and icons are encrypted before they leave your device." />
          <TextInput autoFocus accessibilityLabel="List name" placeholder="List name" placeholderTextColor={colors.muted} value={formTitle} onChangeText={setFormTitle} maxLength={120} returnKeyType="done" style={[styles.formInput, { backgroundColor: colors.surface, color: colors.text, borderColor: colors.separator }]} />
          <View style={styles.emojiRow}>
            <AppText variant="footnote" tone="secondary">Icon</AppText>
            <TextInput accessibilityLabel="List emoji" placeholder="📁" placeholderTextColor={colors.muted} value={formEmoji} onChangeText={setFormEmoji} maxLength={16} style={[styles.emojiInput, { backgroundColor: colors.surface, color: colors.text, borderColor: colors.separator }]} />
          </View>
          <AppText variant="footnote" tone="secondary">Color</AppText>
          <View style={styles.colorGrid}>{PLANOMY_LIST_COLORS.map(({ id }) => <ColorChoice key={id} color={id} selected={formColor === id} onPress={() => setFormColor(id)} />)}</View>
          <View style={styles.formActions}><AppButton variant="secondary" title="Cancel" disabled={busy} onPress={() => setSheet(null)} /><AppButton title={busy ? 'Saving…' : sheet.mode === 'create' ? 'Create list' : 'Save changes'} disabled={busy || !formTitle.trim()} onPress={() => void submitListForm()} /></View>
        </> : null}

        {sheet?.type === 'delete-list' && selectedList ? <>
          <SheetHeading title={`Delete “${selectedList.title}”?`} subtitle="This permanently deletes the list and every task inside it." />
          <View style={styles.formActions}><AppButton variant="secondary" title="Cancel" disabled={busy} onPress={() => setSheet(null)} /><AppButton variant="destructive" title={busy ? 'Deleting…' : 'Delete list'} disabled={busy} onPress={() => void deleteList(selectedList)} /></View>
        </> : null}
      </NativeSheet>
    </View>
  )
}

function SheetHeading({ title, subtitle }: { title: string; subtitle?: string }) {
  return <View style={styles.sheetHeading}><AppText variant="title" weight="600" accessibilityRole="header">{title}</AppText>{subtitle ? <AppText variant="footnote" tone="secondary">{subtitle}</AppText> : null}</View>
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxxl },
  state: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md },
  searchBox: { minHeight: 48, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, borderCurve: 'continuous', paddingLeft: spacing.md, paddingRight: spacing.xs, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  searchInput: { flex: 1, minWidth: 0, fontSize: 16, paddingVertical: spacing.sm },
  notice: { position: 'absolute', zIndex: 10, bottom: spacing.lg, left: spacing.lg, right: spacing.lg, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, borderCurve: 'continuous', padding: spacing.md, boxShadow: '0px 5px 16px rgba(0,0,0,0.14)' },
  sheetHeading: { gap: spacing.xxs, paddingBottom: spacing.xs },
  sheetAction: { minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-start', gap: spacing.md, borderRadius: radii.md, paddingHorizontal: spacing.xs },
  sheetActionCopy: { flex: 1, alignItems: 'flex-start', gap: spacing.xxs },
  formInput: { minHeight: 48, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, borderCurve: 'continuous', paddingHorizontal: spacing.md, fontSize: 16 },
  emojiRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  emojiInput: { minWidth: 72, minHeight: 44, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, borderCurve: 'continuous', paddingHorizontal: spacing.md, fontSize: 22, textAlign: 'center' },
  colorGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  colorChoice: { minHeight: 44, flexDirection: 'row', justifyContent: 'flex-start', gap: spacing.xs, paddingHorizontal: spacing.sm, borderRadius: radii.md },
  swatch: { width: 18, height: 18, borderColor: 'transparent', borderRadius: radii.pill, borderWidth: 1 },
  formActions: { flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: spacing.sm, paddingTop: spacing.sm },
})
