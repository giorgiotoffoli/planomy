'use client'

import { type ReactNode, useState } from 'react'
import { deleteList } from '../actions'
import { List } from '@/types'

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  AlertDialogMedia,
} from '@/components/ui/alert-dialog'
import { toast } from 'sonner'
import { Trash2 } from 'lucide-react'

export function DeleteListDialog({
  children,
  list,
  onDeleted,
}: {
  children: ReactNode
  list: List
  onDeleted?: () => void
}) {
  const [open, setOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger asChild>{children}</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogMedia className="bg-destructive/10 text-destructive dark:bg-destructive/20 dark:text-destructive">
            <Trash2 />
          </AlertDialogMedia>
          <AlertDialogTitle>Delete List?</AlertDialogTitle>
          <AlertDialogDescription>
            Delete <span className="font-semibold">{list.title}</span>?
            {onDeleted ? ' Its tasks will move to Inbox. Its calendar events will stay on the calendar.' : ' Its tasks will also be deleted.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={deleting}
            onClick={async event => {
              if (!onDeleted) {
                await deleteList(list.id)
                return
              }
              event.preventDefault()
              setDeleting(true)
              try {
                await deleteList(list.id, true)
                setOpen(false)
                onDeleted()
              } catch (error) {
                toast.error(error instanceof Error ? error.message : 'List could not be deleted.')
              } finally {
                setDeleting(false)
              }
            }}
          >
            {deleting ? 'Deleting…' : 'Confirm'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
