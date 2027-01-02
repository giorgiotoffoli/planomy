'use client'
import { Trash } from 'lucide-react'
import { DropdownMenuItem } from '../../ui/dropdown-menu'
import { List } from '@/types'
import { DeleteListDialog } from './delete-list-dialog'

export function DeleteListButton({ list, onDeleted }: { list: List; onDeleted?: () => void }) {
  return (
    <DeleteListDialog list={list} onDeleted={onDeleted}>
      <DropdownMenuItem
        variant="destructive"
        onSelect={(e) => e.preventDefault()}
      >
        <Trash />
        Delete
      </DropdownMenuItem>
    </DeleteListDialog>
  )
}
