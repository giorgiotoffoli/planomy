import NotesWorkspace from '@/components/notes/notes-workspace'
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Notes | Planomy',
}

export default async function NotesPage({ searchParams }: {
  searchParams: Promise<{ note?: string | string[]; new?: string | string[] }>
}) {
  const params = await searchParams
  const noteId = typeof params.note === 'string' ? params.note : undefined
  return <NotesWorkspace initialNoteId={noteId} focusTitle={params.new === '1'} />
}
