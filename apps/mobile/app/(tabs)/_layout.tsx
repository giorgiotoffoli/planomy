import { router, usePathname } from 'expo-router'
import { NativeTabs } from 'expo-router/native-tabs'
import { useEffect, useRef } from 'react'
import { Platform } from 'react-native'
import { useHomeTheme } from '@/features/home/theme'

export default function TabsLayout() {
  const colors = useHomeTheme()
  const pathname = usePathname()
  const addTaskIsOpening = useRef(false)
  const iosMajorVersion = Platform.OS === 'ios'
    ? Number.parseInt(String(Platform.Version), 10)
    : 0
  const useProminentAction = iosMajorVersion >= 27
  const useDetachedSearchAction = iosMajorVersion === 26

  useEffect(() => {
    addTaskIsOpening.current = pathname === '/add-task'
  }, [pathname])

  return (
    <NativeTabs
      tintColor={colors.text}
      iconColor={{ default: '#929297', selected: colors.text }}
      labelStyle={{ default: { color: '#929297' }, selected: { color: colors.text } }}
      minimizeBehavior="never"
      unstable_nativeProps={useProminentAction
        ? { ios: { prominentScreenKey: 'compose' } }
        : undefined}
      screenListeners={({ route }) => ({
        tabPress: (event) => {
          if (
            route.name === 'compose' &&
            event.data.isPrevented &&
            !addTaskIsOpening.current &&
            pathname !== '/add-task'
          ) {
            addTaskIsOpening.current = true
            if (pathname === '/notes') {
              router.navigate({ pathname: '/(tabs)/notes', params: { create: String(Date.now()) } })
              addTaskIsOpening.current = false
            } else {
              router.push('/add-task')
            }
          }
        },
      })}
    >
      <NativeTabs.Trigger name="home" accessibilityLabel="Today">
        <NativeTabs.Trigger.Icon
          sf={{ default: 'sun.max', selected: 'sun.max.fill' }}
          md={{ default: 'wb_sunny', selected: 'wb_sunny' }}
        />
        <NativeTabs.Trigger.Label>Today</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="calendar" accessibilityLabel="Calendar">
        <NativeTabs.Trigger.Icon sf="calendar" md="calendar_month" />
        <NativeTabs.Trigger.Label>Calendar</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="notes" accessibilityLabel="Notes">
        <NativeTabs.Trigger.Icon sf="note.text" md="note_alt" />
        <NativeTabs.Trigger.Label>Notes</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="lists" accessibilityLabel="Lists">
        <NativeTabs.Trigger.Icon sf="list.bullet" md="list" />
        <NativeTabs.Trigger.Label>Lists</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger
        name="compose"
        role={useDetachedSearchAction ? 'search' : undefined}
        disabled
        accessibilityLabel={pathname === '/notes' ? 'Create a note' : 'Create a task'}
      >
        <NativeTabs.Trigger.Icon sf="plus" md="add" />
        <NativeTabs.Trigger.Label hidden />
      </NativeTabs.Trigger>
    </NativeTabs>
  )
}
