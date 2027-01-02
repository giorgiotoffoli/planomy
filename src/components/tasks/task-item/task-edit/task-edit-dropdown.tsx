'use client'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Category, List, TaskWithList } from '@/types'
import { ReactNode } from 'react'
import { useRef, useState } from 'react'
import type { TaskOccurrenceContext } from '../../task-form/task-occurrence-context'
import { TaskEditDialog } from './task-edit-dialog'
import { Check, Edit, ListEnd, Package, PackageOpen, Tag, Star } from 'lucide-react'
import { TaskEditMoveList } from './task-edit-move-list'
import { TaskDeleteButton } from './task-delete-button'
import { toast } from 'sonner'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'

interface TaskEditDropdownProps {
  task: TaskWithList
  lists: List[]
  currentListId: string | null
  children: ReactNode
  extraItems?: ReactNode
  occurrence?: TaskOccurrenceContext
  detailsOpen?: boolean
  confirmDeletion?: boolean
  onDetailsOpenChange?: (open: boolean) => void
  handleOnDueDateChange: (taskId: string, newDueDate: string) => void
  handleOnNotesChange: (taskId: string, notes: string) => void
  handleOnDelete: (taskId: string) => void
  handleOnRename: (taskId: string, newName: string) => void
  handleOnFocus?: (taskId: string, focused: boolean) => void
  handleOnStash?: (taskId: string, stashed: boolean) => void
  categories?: Category[]
  handleOnChangeCategory?: (
    taskId: string,
    categoryId: string | null,
  ) => Promise<void>
}

export function TaskEditDropdown({
  task,
  lists,
  currentListId,
  children,
  extraItems,
  occurrence,
  detailsOpen,
  confirmDeletion = false,
  onDetailsOpenChange,
  handleOnDueDateChange,
  handleOnNotesChange,
  handleOnDelete,
  handleOnRename,
  handleOnFocus,
  handleOnStash,
  categories,
  handleOnChangeCategory,
}: TaskEditDropdownProps) {
  const [internalEditOpen, setInternalEditOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const moveFocusToDialog = useRef<'edit' | 'delete' | null>(null)
  const deleted = useRef(false)
  const editOpen = detailsOpen ?? internalEditOpen
  const [editorOpened, setEditorOpened] = useState(false)
  if (editOpen && !editorOpened) setEditorOpened(true)
  const setEditOpen = onDetailsOpenChange ?? setInternalEditOpen
  const listCategories = categories?.filter((category) => category.list_id === task.list_id)

  return (
    <>
      {(editOpen || editorOpened) && <TaskEditDialog
        task={task}
        lists={lists}
        categories={categories}
        currentListId={currentListId}
        occurrence={occurrence}
        open={editOpen}
        onOpenChange={setEditOpen}
        handleOnDueDateChange={handleOnDueDateChange}
        handleOnNotesChange={handleOnNotesChange}
        handleOnRename={handleOnRename}
      />}
      <DropdownMenu>
        <DropdownMenuTrigger asChild ref={trigger}>{children}</DropdownMenuTrigger>
        <DropdownMenuContent onCloseAutoFocus={event => {
          const next = moveFocusToDialog.current
          if (!next) return
          moveFocusToDialog.current = null
          event.preventDefault()
          if (next === 'edit') setEditOpen(true)
          else setDeleteOpen(true)
        }}>
          <DropdownMenuItem onSelect={() => { moveFocusToDialog.current = 'edit' }}>
            <Edit />
            Edit
          </DropdownMenuItem>

          {extraItems}
          <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <ListEnd />
                Move
              </DropdownMenuSubTrigger>

              <DropdownMenuSubContent>
                <TaskEditMoveList
                  taskId={task.id}
                  lists={lists}
                  currentListId={currentListId}
                  taskListId={task.list_id}
                  taskCategoryId={task.category_id}
                  categories={categories}
                />
              </DropdownMenuSubContent>
          </DropdownMenuSub>

          {listCategories &&
              listCategories.length > 0 &&
              handleOnChangeCategory &&
              task.list_id && (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <Tag />
                  Category
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  <DropdownMenuItem
                    onSelect={() =>
                      void handleOnChangeCategory(task.id, null).catch((error) =>
                        toast.error(
                          error instanceof Error
                            ? error.message
                            : 'Category was not changed.',
                        ),
                      )
                    }
                  >
                    {task.category_id === null && <Check />}
                    Uncategorized
                  </DropdownMenuItem>
                  {listCategories.map((category) => (
                    <DropdownMenuItem
                      key={category.id}
                      onSelect={() =>
                        void handleOnChangeCategory(task.id, category.id).catch(
                          (error) =>
                            toast.error(
                              error instanceof Error
                                ? error.message
                                : 'Category was not changed.',
                            ),
                        )
                      }
                    >
                      {task.category_id === category.id && <Check />}
                      {category.title}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
          )}

          {!task.completed && handleOnFocus && (
              <DropdownMenuItem
                onSelect={() => handleOnFocus(task.id, !task.focused)}
              >
                <Star />
                {task.focused ? 'Remove from Focus' : 'Add to Focus'}
              </DropdownMenuItem>
          )}

          {!task.completed && handleOnStash && (
              <DropdownMenuItem
                onSelect={() => handleOnStash(task.id, !task.stashed)}
              >
                {task.stashed ? <PackageOpen /> : <Package />}
                {task.stashed ? 'Return to Today' : 'Stash'}
              </DropdownMenuItem>
          )}

          <DropdownMenuSeparator />

          <TaskDeleteButton
            taskId={task.id}
            handleOnDelete={confirmDeletion ? () => { moveFocusToDialog.current = 'delete' } : handleOnDelete}
          />
        </DropdownMenuContent>
      </DropdownMenu>
      {confirmDeletion && (
        <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
          <AlertDialogContent onCloseAutoFocus={event => {
            event.preventDefault()
            const target = deleted.current
              ? document.querySelector<HTMLElement>('[data-task-capture], [data-tasks-heading]')
              : trigger.current
            target?.focus({ preventScroll: true })
            deleted.current = false
          }}>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete task?</AlertDialogTitle>
              <AlertDialogDescription className="break-words">“{task.title}” will be permanently deleted.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={() => {
                deleted.current = true
                handleOnDelete(task.id)
              }}>Delete task</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  )
}
