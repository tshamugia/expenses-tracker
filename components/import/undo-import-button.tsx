'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Undo2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { undoImportBatch } from '@/lib/actions/import-actions'

/** Undo a whole import after a confirmation; goes back to /import when done. */
export function UndoImportButton({ batchId, size = 'sm' }: { batchId: string; size?: 'sm' | 'default' }) {
  const t = useTranslations('Import.undo')
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [isPending, startTransition] = useTransition()

  const handleUndo = () => {
    startTransition(async () => {
      const result = await undoImportBatch(batchId)
      if (result.success && result.data) {
        toast.success(t('done'), { description: t('result', { count: result.data.deletedTransactions }) })
        setOpen(false)
        router.push('/import')
        router.refresh()
      } else {
        toast.error(t('failed'), { description: result.error })
      }
    })
  }

  return (
    <>
      <Button variant="outline" size={size} className="gap-1" onClick={() => setOpen(true)}>
        <Undo2 className="h-4 w-4" />
        {t('button')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('title')}</DialogTitle>
            <DialogDescription>{t('description')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={isPending}>
              {t('cancel')}
            </Button>
            <Button variant="destructive" onClick={handleUndo} disabled={isPending}>
              {t('confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
