import type { ComponentProps, ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import type { Category, ListSummary } from '@planomy/types'
import { AppBadge, AppCount, AppIcon, AppText } from '@/components/ui/primitives'
import { GlassSurface } from '@/components/glass-surface'
import { useHomeTheme, spacing, radii, listIdentityColors } from '@/features/home/theme'

export const unsortedIcon = { ios: 'tray', android: 'inbox', web: 'inbox' } as const

export function ListIndicator({
  list,
  compact = false,
}: {
  list: Pick<ListSummary, 'title' | 'emoji' | 'color'>
  compact?: boolean
}) {
  return (
    <View style={[styles.indicator, compact && styles.compactIndicator]}>
      <View style={[styles.dot, compact && styles.compactDot, { backgroundColor: listIdentityColors[list.color] }]} />
      {!compact && list.emoji ? <AppText variant="caption">{list.emoji}</AppText> : null}
      <AppText variant="caption" tone="secondary" numberOfLines={1}>
        {list.title}
      </AppText>
    </View>
  )
}

export function CategoryIndicator({
  category,
  color,
  compact = false,
}: {
  category: Pick<Category, 'title' | 'color'>
  color?: string
  compact?: boolean
}) {
  const colors = useHomeTheme()
  const dot = category.color ? listIdentityColors[category.color] : color ?? colors.muted
  return (
    <View style={[styles.indicator, compact && styles.compactIndicator]}>
      <View style={[styles.smallDot, compact && styles.compactSmallDot, { backgroundColor: dot }]} />
      <AppText variant="caption" tone="secondary" numberOfLines={1}>{category.title}</AppText>
    </View>
  )
}

export function ListBadge({ list }: { list: Pick<ListSummary, 'title' | 'emoji' | 'color'> }) {
  return <AppBadge><>{list.emoji ? `${list.emoji} ` : ''}{list.title}</></AppBadge>
}

export function CategoryBadge({ category }: { category: Pick<Category, 'title' | 'color'> }) {
  const colors = useHomeTheme()
  return (
    <View style={[styles.categoryBadge, { backgroundColor: colors.subtle }]}>
      {category.color ? <View style={[styles.smallDot, { backgroundColor: listIdentityColors[category.color] }]} /> : null}
      <AppText variant="caption" tone="secondary">{category.title}</AppText>
    </View>
  )
}

export function ListRow({
  list,
  subtitle,
  taskCount,
  trailing,
  icon,
  onPress,
  onLongPress,
}: {
  list: Pick<ListSummary, 'title' | 'emoji' | 'color'>
  subtitle?: string
  taskCount?: number
  trailing?: ReactNode
  icon?: ComponentProps<typeof AppIcon>['name']
  onPress?: () => void
  onLongPress?: () => void
}) {
  const colors = useHomeTheme()
  return (
    <View style={[styles.row, { borderBottomColor: colors.separator }]}>
      <Pressable
        accessibilityRole={onPress ? 'button' : undefined}
        accessibilityLabel={onPress ? `${list.title}${subtitle ? `, ${subtitle}` : ''}${taskCount !== undefined ? `, ${taskCount} open ${taskCount === 1 ? 'task' : 'tasks'}` : ''}` : undefined}
        disabled={!onPress}
        onPress={onPress}
        onLongPress={onLongPress}
        delayLongPress={330}
        style={({ pressed }) => [styles.rowMain, pressed && { opacity: 0.7 }]}
      >
        <GlassSurface style={styles.listIcon}>
          {icon ? <AppIcon name={icon} color={listIdentityColors[list.color]} /> : list.emoji ? <AppText variant="title">{list.emoji}</AppText> : <AppIcon name={{ ios: 'list.bullet', android: 'list', web: 'list' }} color={listIdentityColors[list.color]} />}
        </GlassSurface>
        <View style={styles.copy}>
          <AppText weight="600">{list.title}</AppText>
          {subtitle ? <AppText variant="caption" tone="secondary">{subtitle}</AppText> : null}
        </View>
        {taskCount !== undefined ? <AppCount value={taskCount} /> : null}
      </Pressable>
      {trailing}
    </View>
  )
}

export function CategoryPickerRow({
  category,
  selected,
  onPress,
}: {
  category: Pick<Category, 'id' | 'title' | 'color'>
  selected?: boolean
  onPress?: () => void
}) {
  const colors = useHomeTheme()
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ checked: selected }} onPress={onPress} style={({ pressed }) => [styles.pickerRow, { borderBottomColor: colors.separator }, pressed && { opacity: 0.65 }]}>
      <CategoryIndicator category={category} />
      <View style={{ flex: 1 }} />
      {selected ? <AppIcon name={{ ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' }} color={colors.accent} /> : null}
    </Pressable>
  )
}

export function SourceIndicator({ label, color }: { label: string; color?: string }) {
  const colors = useHomeTheme()
  return (
    <View style={styles.indicator}>
      <View style={[styles.smallDot, { backgroundColor: color ?? colors.accent }]} />
      <AppText variant="caption" tone="secondary">{label}</AppText>
    </View>
  )
}

export function FilterChip({
  label,
  selected = false,
  onPress,
}: {
  label: string
  selected?: boolean
  onPress?: () => void
}) {
  const colors = useHomeTheme()
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress} style={({ pressed }) => [styles.filterChip, { backgroundColor: selected ? colors.accentSubtle : colors.subtle }, pressed && { opacity: 0.7 }]}>
      <AppText variant="footnote" weight={selected ? '600' : '500'} tone={selected ? 'accent' : 'secondary'}>{label}</AppText>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  indicator: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, maxWidth: '100%' },
  dot: { width: 9, height: 9, borderRadius: radii.pill },
  compactDot: { width: 6, height: 6 },
  smallDot: { width: 7, height: 7, borderRadius: radii.pill },
  compactSmallDot: { width: 5, height: 5 },
  compactIndicator: { gap: spacing.xxs },
  categoryBadge: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, borderRadius: radii.pill, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  row: { minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: spacing.sm },
  rowMain: { flex: 1, minWidth: 0, minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  listIcon: { width: 44, height: 44, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center', padding: 0, gap: 0 },
  copy: { flex: 1, gap: spacing.xxs },
  pickerRow: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, paddingHorizontal: spacing.md },
  filterChip: { minHeight: 36, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radii.pill },
})
