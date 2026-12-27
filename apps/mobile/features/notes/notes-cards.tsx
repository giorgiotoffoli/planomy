import { useCallback } from 'react'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { AppIcon } from '@/components/ui/primitives'
import { useHomeTheme, spacing } from '@/features/home/theme'
import { modifiedLabel, type PlainFolder, type PlainNote } from '@planomy/lib/notes'
import { RichNotePreview } from './rich-content'

const paperAccents = {
  sage: { light: '#F1F5EE', dark: '#202A23', folder: '#789777' },
  clay: { light: '#FAF0EB', dark: '#2C2422', folder: '#BE846B' },
  slate: { light: '#EFF3F7', dark: '#22282E', folder: '#758B9E' },
  lilac: { light: '#F5F0F9', dark: '#29242F', folder: '#9684AB' },
  sand: { light: '#F8F3E6', dark: '#2C2920', folder: '#AE9863' },
} as const

function paperColor(accent: string | null | undefined, dark: boolean, fallback: string) {
  if (!accent || !(accent in paperAccents)) return fallback
  const value = paperAccents[accent as keyof typeof paperAccents]
  return dark ? value.dark : value.light
}

export function accentMaterial(accent: string | null | undefined, fallback: string) {
  if (!accent || !(accent in paperAccents)) return fallback
  return paperAccents[accent as keyof typeof paperAccents].folder
}

export function DragGrip({
  accessibilityLabel,
  onDragStart,
  onDrop,
}: {
  accessibilityLabel: string
  onDragStart: () => void
  onDrop: (x: number, y: number) => void
}) {
  const colors = useHomeTheme()
  const translateY = useSharedValue(0)
  const translateX = useSharedValue(0)
  const scale = useSharedValue(1)
  const gesture = Gesture.Pan()
    .activateAfterLongPress(240)
    .onStart(() => {
      'worklet'
      scale.value = withSpring(1.12, { damping: 20, stiffness: 250 })
      scheduleOnRN(onDragStart)
    })
    .onUpdate((event) => {
      'worklet'
      translateY.value = event.translationY
      translateX.value = event.translationX
    })
    .onEnd((event) => {
      'worklet'
      scheduleOnRN(onDrop, event.absoluteX, event.absoluteY)
    })
    .onFinalize(() => {
      'worklet'
      translateY.value = withSpring(0, { damping: 23, stiffness: 280 })
      translateX.value = withSpring(0, { damping: 23, stiffness: 280 })
      scale.value = withSpring(1, { damping: 23, stiffness: 280 })
    })
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }, { translateY: translateY.value }, { scale: scale.value }],
  }))

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View style={[styles.grip, { backgroundColor: colors.surface }, animatedStyle]}>
        <AppIcon name={{ ios: 'line.3.horizontal', android: 'drag_indicator', web: 'drag_indicator' }} size={17} color={colors.secondary} style={{ width: 18, height: 18 }} />
      </Animated.View>
    </GestureDetector>
  )
}

export function NotePaperCard({
  note,
  folderName,
  onOpen,
  onLongPress,
  onPin,
  onLayout,
  onDragStart,
  onDrop,
  dragging = false,
  dropTarget = false,
  draggable = true,
  layout = 'grid',
}: {
  note: PlainNote
  folderName?: string
  onOpen: () => void
  onLongPress: () => void
  onPin: () => void
  onLayout?: () => void
  onDragStart: () => void
  onDrop: (x: number, y: number) => void
  dragging?: boolean
  dropTarget?: boolean
  draggable?: boolean
  layout?: 'grid' | 'list'
}) {
  const colors = useHomeTheme()
  const dark = colors.background === '#000000'
  const fill = paperColor(note.accent, dark, colors.surfaceElevated)
  const handleLayout = useCallback(() => onLayout?.(), [onLayout])
  return (
      <View onLayout={handleLayout} style={[styles.paperCell, layout === 'list' && styles.paperCellList, dragging && styles.dragSource, dropTarget && { borderColor: colors.accent, borderWidth: 1.5 }]}>
      <View pointerEvents="none" style={[styles.paperUnderlay, styles.paperUnderlayBack, { backgroundColor: dark ? '#171719' : '#DCD9D0', borderColor: dark ? '#3A3A3C' : '#D2CFC6' }]} />
      <View pointerEvents="none" style={[styles.paperUnderlay, styles.paperUnderlayFront, { backgroundColor: dark ? '#1D1E20' : '#EBE7DC', borderColor: dark ? '#323336' : '#D9D5CC' }]} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Open ${note.title.trim() || 'Untitled'} note`}
        onPress={onOpen}
        onLongPress={onLongPress}
        delayLongPress={330}
        style={({ pressed }) => [styles.paper, layout === 'list' && styles.paperList, { backgroundColor: fill, borderColor: dark ? '#393A3D' : '#E2DED4' }, pressed && styles.paperPressed]}
      >
        <View style={[styles.paperEdge, { backgroundColor: accentMaterial(note.accent, colors.separator) }]} />
        <View pointerEvents="none" style={[styles.paperTopHighlight, { borderColor: dark ? '#FFFFFF12' : '#FFFFFFA6' }]} />
        <View pointerEvents="none" style={styles.paperGrain}>
          {grainMarks.map((mark, index) => <View key={index} style={[styles.grainMark, { left: mark.left, top: mark.top, width: mark.width, backgroundColor: dark ? '#FFFFFF08' : '#554A3510' }]} />)}
        </View>
        <View style={[styles.paperCopy, layout === 'list' && styles.paperCopyList]}>
          <View style={styles.paperTitleRow}>
            <Text numberOfLines={2} style={[styles.paperTitle, { color: colors.text }]}>{note.title.trim() || 'Untitled'}</Text>
            {note.pinned ? <AppIcon name={{ ios: 'pin.fill', android: 'push_pin', web: 'push_pin' }} size={15} color={colors.accent} /> : null}
            {note.deleted_at ? <AppIcon name={{ ios: 'trash', android: 'delete_outline', web: 'delete_outline' }} size={15} color={colors.muted} /> : null}
          </View>
          <RichNotePreview content={note.content} compact />
          <View style={styles.paperMeta}>
            <Text numberOfLines={1} style={[styles.metaText, { color: colors.secondary }]}>{modifiedLabel(note.deleted_at ?? note.updated_at)}</Text>
            {folderName ? (
              <View style={styles.folderMeta}>
                <AppIcon name={{ ios: 'folder.fill', android: 'folder', web: 'folder' }} size={12} color={colors.secondary} />
                <Text numberOfLines={1} style={[styles.metaText, styles.folderMetaText, { color: colors.secondary }]}>{folderName}</Text>
              </View>
            ) : null}
          </View>
        </View>
      </Pressable>
      <View style={styles.paperActions}>
        {!note.deleted_at ? (
          <Pressable accessibilityRole="button" accessibilityLabel={note.pinned ? 'Unpin note' : 'Pin note'} onPress={onPin} hitSlop={8} style={[styles.smallAction, { backgroundColor: colors.surfaceElevated }]}>
            <AppIcon name={{ ios: 'pin.fill', android: 'push_pin', web: 'push_pin' }} size={15} color={note.pinned ? colors.accent : colors.secondary} />
          </Pressable>
        ) : null}
        {draggable ? <DragGrip accessibilityLabel={`Reorder ${note.title || 'note'}`} onDragStart={onDragStart} onDrop={onDrop} /> : null}
      </View>
    </View>
  )
}

export function FolderTile({
  folder,
  count,
  onOpen,
  onLongPress,
  onLayout,
  onDragStart,
  onDrop,
  dragging = false,
  receiving = false,
  draggable = true,
}: {
  folder: PlainFolder
  count: number
  onOpen: () => void
  onLongPress: () => void
  onLayout?: () => void
  onDragStart: () => void
  onDrop: (x: number, y: number) => void
  dragging?: boolean
  receiving?: boolean
  draggable?: boolean
}) {
  const colors = useHomeTheme()
  const dark = colors.background === '#000000'
  const material = accentMaterial(folder.accent, colors.accent)
  const layout = useCallback(() => onLayout?.(), [onLayout])
  return (
    <View onLayout={layout} style={[styles.folderTile, dragging && styles.dragSource, receiving && { backgroundColor: `${material}22` }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${folder.name}, ${count} ${count === 1 ? 'note' : 'notes'}`}
        onPress={onOpen}
        onLongPress={onLongPress}
        delayLongPress={330}
        style={({ pressed }) => [styles.folderPress, pressed && styles.folderPressed]}
      >
        <View style={styles.folderArt}>
          <View style={[styles.folderBack, { backgroundColor: dark ? `${material}B8` : `${material}B8` }]} />
          <View style={[styles.folderPaper, styles.folderPaperBack, { backgroundColor: dark ? '#CFD0CC' : '#FFFDF6' }]} />
          <View style={[styles.folderPaper, styles.folderPaperFront, { backgroundColor: dark ? '#E4E3DD' : '#FFFFFF' }]} />
          <View style={[styles.folderCover, { backgroundColor: material, borderColor: dark ? `${material}88` : `${material}55` }]}>
            <View pointerEvents="none" style={[styles.folderGrain, { borderColor: dark ? '#FFFFFF18' : '#FFFFFF50' }]} />
            <View pointerEvents="none" style={[styles.folderGrainLower, { borderColor: dark ? '#00000020' : '#0000000A' }]} />
          </View>
        </View>
        <View style={styles.folderCaption}>
          <Text numberOfLines={1} style={[styles.folderName, { color: colors.text }]}>{folder.name}</Text>
          <Text style={[styles.folderCount, { color: colors.secondary }]}>{count} {count === 1 ? 'note' : 'notes'}</Text>
        </View>
      </Pressable>
      {draggable ? <View style={styles.folderGrip}><DragGrip accessibilityLabel={`Reorder ${folder.name} folder`} onDragStart={onDragStart} onDrop={onDrop} /></View> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  paperGrain: { ...StyleSheet.absoluteFill },
  grainMark: { position: 'absolute', height: 1, borderRadius: 1 },
  paperCell: {
    flex: 1,
    minWidth: 0,
    margin: spacing.xs,
    borderRadius: 15,
    borderCurve: 'continuous',
    borderColor: 'transparent',
  },
  paperCellList: { marginVertical: spacing.xxs },
  paperUnderlay: {
    position: 'absolute',
    left: 2,
    right: 2,
    top: 2,
    bottom: -2,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    borderCurve: 'continuous',
  },
  paperUnderlayBack: { top: 5, bottom: -4, left: 5, right: 5 },
  paperUnderlayFront: { top: 2, bottom: -2, left: 2, right: 2 },
  paper: {
    minHeight: 146,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    borderCurve: 'continuous',
    boxShadow: '0px 5px 12px rgba(35, 30, 20, 0.12), 0px 1px 0px rgba(255, 255, 255, 0.65) inset',
  },
  paperList: { minHeight: 112 },
  paperPressed: { transform: [{ scale: 0.992 }], opacity: 0.94 },
  paperEdge: { position: 'absolute', top: 0, left: 0, bottom: 0, width: 3, opacity: 0.62 },
  paperTopHighlight: { position: 'absolute', top: 1, left: 5, right: 5, height: 1, borderTopWidth: 1 },
  paperCopy: { flex: 1, paddingHorizontal: spacing.md, paddingTop: spacing.md, paddingBottom: 37, gap: spacing.xs },
  paperCopyList: { paddingTop: spacing.sm, gap: spacing.xxs },
  paperTitleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs },
  paperTitle: { flex: 1, minWidth: 0, fontSize: 16, lineHeight: 21, fontWeight: '600', letterSpacing: -0.2 },
  paperMeta: { position: 'absolute', left: spacing.md, right: 72, bottom: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  folderMeta: { flexDirection: 'row', alignItems: 'center', gap: 3, flex: 1 },
  folderMetaText: { flex: 1 },
  metaText: { fontSize: 11, lineHeight: 15 },
  paperActions: { position: 'absolute', right: spacing.xs, bottom: spacing.xs, flexDirection: 'row', alignItems: 'center', gap: 2 },
  smallAction: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 12, borderCurve: 'continuous', boxShadow: '0px 1px 3px rgba(20, 20, 20, 0.08)' },
  grip: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 12, borderCurve: 'continuous' },
  dragSource: { opacity: 0.55 },
  folderTile: { width: 154, minHeight: 124, borderRadius: 14, borderCurve: 'continuous', position: 'relative', padding: spacing.xs },
  folderGrip: { position: 'absolute', right: -2, bottom: 18 },
  folderPress: { alignItems: 'center', minHeight: 116, justifyContent: 'flex-end', paddingBottom: spacing.xs },
  folderPressed: { transform: [{ translateY: 1 }, { scale: 0.99 }] },
  folderArt: { width: 98, height: 73, position: 'absolute', top: 3, left: 27 },
  folderBack: { position: 'absolute', top: 12, left: 2, right: 2, bottom: 3, borderRadius: 8, borderTopLeftRadius: 5, transform: [{ rotate: '-3deg' }], boxShadow: '0px 3px 6px rgba(25, 20, 10, 0.16)' },
  folderPaper: { position: 'absolute', width: 65, height: 40, top: 5, left: 16, borderRadius: 4, boxShadow: '0px 1px 4px rgba(20, 20, 20, 0.2)' },
  folderPaperBack: { transform: [{ rotate: '-8deg' }, { translateY: 2 }] },
  folderPaperFront: { transform: [{ rotate: '6deg' }, { translateY: 6 }] },
  folderCover: { position: 'absolute', top: 26, left: 1, right: 1, bottom: 2, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, transform: [{ perspective: 220 }, { rotateX: '-8deg' }], boxShadow: '0px 3px 5px rgba(25, 20, 10, 0.18), 0px 1px 0px rgba(255,255,255,0.3) inset' },
  folderGrain: { position: 'absolute', left: 8, right: 8, top: 9, height: 1, borderTopWidth: StyleSheet.hairlineWidth },
  folderGrainLower: { position: 'absolute', left: 15, right: 14, top: 22, height: 1, borderTopWidth: StyleSheet.hairlineWidth },
  folderCaption: { width: '100%', alignItems: 'center', gap: 1 },
  folderName: { fontSize: 14, lineHeight: 18, fontWeight: '600', maxWidth: '100%' },
  folderCount: { fontSize: 12, lineHeight: 16 },
})

const grainMarks: Array<{ left: `${number}%`; top: `${number}%`; width: number }> = [
  { left: '12%', top: '18%', width: 19 },
  { left: '69%', top: '27%', width: 13 },
  { left: '31%', top: '43%', width: 22 },
  { left: '78%', top: '51%', width: 17 },
  { left: '18%', top: '66%', width: 14 },
  { left: '56%', top: '76%', width: 20 },
]
