'use client'

import { useState, useRef } from 'react'
import Image from 'next/image'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { Camera, X, Upload, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { MAX_AVATAR_SOURCE_BYTES } from '@/lib/utils/avatar'
import { resizeAvatarFile } from '@/lib/utils/resize-avatar'

interface AvatarUploadProps {
  currentImage?: string | null
  onImageChange: (imageUrl: string) => void
  onImageDelete: () => void
  className?: string
}

export function AvatarUpload({
  currentImage,
  onImageChange,
  onImageDelete,
  className,
}: AvatarUploadProps) {
  const [preview, setPreview] = useState<string | null>(currentImage || null)
  const [isHovering, setIsHovering] = useState(false)
  const [isProcessing, setIsProcessing] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const t = useTranslations('AvatarUpload')

  const resetInput = () => {
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return

    // Validate file type
    if (!file.type.startsWith('image/')) {
      toast.error(t('errorNotImage'))
      resetInput()
      return
    }

    // The photo is resized below, so only refuse what is too big to read
    if (file.size > MAX_AVATAR_SOURCE_BYTES) {
      toast.error(t('errorSourceTooLarge'))
      resetInput()
      return
    }

    // Shrink to a small square before it is sent: the full photo would be
    // over the Server Action body limit and is far bigger than an avatar needs
    setIsProcessing(true)
    try {
      const result = await resizeAvatarFile(file)
      setPreview(result)
      onImageChange(result)
    } catch {
      toast.error(t('errorUnreadable'))
      resetInput()
    } finally {
      setIsProcessing(false)
    }
  }

  const handleDelete = () => {
    setPreview(null)
    onImageDelete()
    resetInput()
  }

  const handleClick = () => {
    fileInputRef.current?.click()
  }

  const displayImage = preview || currentImage

  return (
    <div className={cn('flex flex-col items-center gap-4', className)}>
      <div
        className="relative"
        onMouseEnter={() => setIsHovering(true)}
        onMouseLeave={() => setIsHovering(false)}
      >
        <div
          className={cn(
            'relative h-24 w-24 rounded-full overflow-hidden border-4 border-border bg-muted sm:h-32 sm:w-32',
            'transition-all duration-200',
            isHovering && 'ring-4 ring-primary/20'
          )}
        >
          {displayImage ? (
            <Image
              src={displayImage}
              alt={t('alt')}
              fill
              className="object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-primary/20 to-primary/5">
              <Camera className="h-12 w-12 text-muted-foreground" />
            </div>
          )}

          {(isHovering || isProcessing) && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/50">
              {isProcessing ? (
                <Loader2 className="h-8 w-8 animate-spin text-white" />
              ) : (
                <Upload className="h-8 w-8 text-white" />
              )}
            </div>
          )}
        </div>

        <Button
          type="button"
          size="icon"
          variant="outline"
          className="absolute -bottom-2 -right-2 h-10 w-10 rounded-full bg-background shadow-md"
          onClick={handleClick}
          disabled={isProcessing}
          aria-label={t('upload')}
        >
          <Camera className="h-5 w-5" />
        </Button>

        {displayImage && (
          <Button
            type="button"
            size="icon"
            variant="destructive"
            className="absolute -top-2 -right-2 h-8 w-8 rounded-full shadow-md"
            onClick={handleDelete}
            disabled={isProcessing}
            aria-label={t('remove')}
          >
            <X className="h-4 w-4" />
          </Button>
        )}
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleFileChange}
        data-testid="avatar-file-input"
      />

      <div className="text-center">
        <p className="text-sm text-muted-foreground">
          {isProcessing ? t('processing') : t('hint')}
        </p>
        <p className="text-xs text-muted-foreground">{t('formats')}</p>
      </div>
    </div>
  )
}
