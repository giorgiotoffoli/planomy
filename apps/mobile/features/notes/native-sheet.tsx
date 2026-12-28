import type { ReactNode } from 'react'
import { BottomSheet, Host } from '@expo/ui'
import { StyleSheet, View } from 'react-native'
import { useHomeTheme, radii, spacing } from '@/features/home/theme'

export function NativeSheet({
  visible,
  onDismiss,
  children,
  snapPoints = ['half', 'full'],
}: {
  visible: boolean
  onDismiss: () => void
  children: ReactNode
  snapPoints?: ('half' | 'full')[]
}) {
  const colors = useHomeTheme()
  return (
    <Host>
      <BottomSheet
        isPresented={visible}
        onDismiss={onDismiss}
        snapPoints={snapPoints}
        contentPadding={{ top: spacing.md, bottom: spacing.lg, left: spacing.lg, right: spacing.lg }}
        containerColor={colors.surfaceElevated}
        scrimColor={colors.background === '#000000' ? '#00000099' : '#16161666'}
      >
        <View style={[styles.content, { backgroundColor: colors.surfaceElevated }]}>{children}</View>
      </BottomSheet>
    </Host>
  )
}

const styles = StyleSheet.create({
  content: {
    width: '100%',
    maxHeight: '100%',
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    borderCurve: 'continuous',
    gap: spacing.md,
  },
})
