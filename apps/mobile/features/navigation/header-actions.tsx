import type { ComponentProps } from 'react'
import { router, Stack } from 'expo-router'
import { Alert, Platform, Pressable, StyleSheet } from 'react-native'
import { AppIcon } from '@/components/ui/primitives'
import { useHomeTheme } from '@/features/home/theme'

export function NativeTabToolbar({
  onSearch,
  onMore,
  onChooseHomeSources,
  homeSourcesDisabled = false,
}: {
  onSearch?: () => void
  onMore?: () => void
  onChooseHomeSources?: () => void
  homeSourcesDisabled?: boolean
}) {
  if (Platform.OS !== 'ios') return null

  return (
    <>
      <Stack.Toolbar placement="left">
        {onSearch ? <Stack.Toolbar.Button
          icon="magnifyingglass"
          accessibilityLabel="Search"
          onPress={onSearch}
        /> : null}
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        {onChooseHomeSources ? (
          <Stack.Toolbar.Button
            icon="line.3.horizontal.decrease"
            accessibilityLabel="Choose Today sources"
            disabled={homeSourcesDisabled}
            onPress={onChooseHomeSources}
          />
        ) : null}
        {onMore ? <Stack.Toolbar.Button icon="ellipsis" accessibilityLabel="More" onPress={onMore} /> : <Stack.Toolbar.Menu accessibilityLabel="More">
          <Stack.Toolbar.Icon sf="ellipsis" />
          <Stack.Toolbar.MenuAction
            icon="tray"
            onPress={() => router.push({ pathname: '/lists/[id]', params: { id: 'inbox' } })}
          >
            Inbox
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon="alarm"
            onPress={() => router.push('/deadlines')}
          >
            Deadlines
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon="archivebox"
            onPress={() => router.push('/archive')}
          >
            Archive
          </Stack.Toolbar.MenuAction>
          <Stack.Toolbar.MenuAction
            icon="gearshape"
            onPress={() => router.push('/settings')}
          >
            Settings
          </Stack.Toolbar.MenuAction>
        </Stack.Toolbar.Menu>}
      </Stack.Toolbar>
    </>
  )
}

function AndroidHeaderButton({
  name,
  label,
  onPress,
}: {
  name: ComponentProps<typeof AppIcon>['name']
  label: string
  onPress?: () => void
}) {
  const colors = useHomeTheme()

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.androidButton, pressed && styles.pressed]}
    >
      <AppIcon name={name} size={22} color={colors.accent} />
    </Pressable>
  )
}

export function AndroidSearchHeaderButton({ onPress }: { onPress?: () => void }) {
  if (!onPress) return null
  return (
    <AndroidHeaderButton
      name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
      label="Search"
      onPress={onPress}
    />
  )
}

export function AndroidMoreHeaderButton({ onPress }: { onPress?: () => void }) {
  function openMoreOptions() {
    Alert.alert('More', undefined, [
      { text: 'Inbox', onPress: () => router.push({ pathname: '/lists/[id]', params: { id: 'inbox' } }) },
      { text: 'Deadlines', onPress: () => router.push('/deadlines') },
      { text: 'Archive', onPress: () => router.push('/archive') },
      { text: 'Settings', onPress: () => router.push('/settings') },
      { text: 'Cancel', style: 'cancel' },
    ])
  }

  return (
    <AndroidHeaderButton
      name={{ ios: 'ellipsis', android: 'more_horiz', web: 'more_horiz' }}
      label="More"
      onPress={onPress ?? openMoreOptions}
    />
  )
}

const styles = StyleSheet.create({
  androidButton: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.72 },
})
