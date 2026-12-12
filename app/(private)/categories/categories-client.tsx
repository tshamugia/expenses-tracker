'use client'

/**
 * Categories Client Component
 * Handles client-side interactions for category management
 */

import { useState } from 'react'
import { motion } from 'framer-motion'
import { useTranslations } from 'next-intl'
import { CategoryTable } from '@/components/categories/category-table'
import { CategoryForm, type CategoryFormData } from '@/components/categories/category-form'
import { DeleteConfirmation } from '@/components/expenses/delete-confirmation'
import { Button } from '@/components/ui/button'
import { Plus } from 'lucide-react'
import { fadeIn } from '@/lib/animations/variants'
import {
  createCategory,
  updateCategory,
  deleteCategory,
} from '@/lib/actions/category-actions'
import type { SerializedCategory } from '@/types/category-types'
import { toast } from 'sonner'

interface CategoriesClientProps {
  initialCategories: SerializedCategory[]
  userId: string
}

export function CategoriesClient({ initialCategories }: CategoriesClientProps) {
  const t = useTranslations('Categories')
  const [categories, setCategories] = useState<SerializedCategory[]>(initialCategories)
  const [isFormOpen, setIsFormOpen] = useState(false)
  const [editingCategory, setEditingCategory] = useState<SerializedCategory | null>(null)
  const [deleteCategoryId, setDeleteCategoryId] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)

  const handleCreateCategory = async (data: CategoryFormData) => {
    setIsSubmitting(true)
    try {
      const result = await createCategory({
        categoryName: data.categoryName,
        color: data.color,
      })

      if (result.success && result.data) {
        setCategories((prev) => [result.data!, ...prev])
        setIsFormOpen(false)
        toast.success(t('created'))
      } else {
        toast.error(result.error || t('createFailed'))
      }
    } catch (error) {
      console.error('Error creating category:', error)
      toast.error(t('createFailed'))
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleEditCategory = (category: SerializedCategory) => {
    setEditingCategory(category)
    setIsFormOpen(true)
  }

  const handleUpdateCategory = async (data: CategoryFormData) => {
    if (!editingCategory) return

    setIsSubmitting(true)
    try {
      const result = await updateCategory(editingCategory.id, {
        categoryName: data.categoryName,
        color: data.color,
      })

      if (result.success && result.data) {
        setCategories((prev) =>
          prev.map((cat) => (cat.id === editingCategory.id ? result.data! : cat))
        )
        setIsFormOpen(false)
        setEditingCategory(null)
        toast.success(t('updated'))
      } else {
        toast.error(result.error || t('updateFailed'))
      }
    } catch (error) {
      console.error('Error updating category:', error)
      toast.error(t('updateFailed'))
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleFormSubmit = editingCategory
    ? handleUpdateCategory
    : handleCreateCategory

  const handleDeleteCategory = async () => {
    if (!deleteCategoryId) return

    setIsDeleting(true)
    try {
      const result = await deleteCategory(deleteCategoryId)

      if (result.success) {
        setCategories((prev) => prev.filter((cat) => cat.id !== deleteCategoryId))
        setDeleteCategoryId(null)
        toast.success(t('deleted'))
      } else {
        toast.error(result.error || t('deleteFailed'))
      }
    } catch (error) {
      console.error('Error deleting category:', error)
      toast.error(t('deleteFailed'))
    } finally {
      setIsDeleting(false)
    }
  }

  return (
    <div className="space-y-8">
      {/* Page Header */}
      <motion.div
        variants={fadeIn}
        initial="initial"
        animate="animate"
        className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4"
      >
        <div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t('title')}</h1>
          <p className="text-muted-foreground mt-2 text-sm sm:text-base">{t('subtitle')}</p>
        </div>
        <Button
          onClick={() => {
            setEditingCategory(null)
            setIsFormOpen(true)
          }}
          className="w-full shadow-lg sm:w-auto"
        >
          <Plus className="mr-2 h-4 w-4" />
          {t('add')}
        </Button>
      </motion.div>

      {/* Stats */}
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.1 }}
        className="grid gap-4 md:grid-cols-3"
      >
        <div className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-700 dark:bg-slate-800">
          <p className="text-sm font-medium text-slate-600 dark:text-slate-400">
            {t('total')}
          </p>
          <p className="mt-2 text-3xl font-bold text-slate-900 dark:text-white">
            {categories.length}
          </p>
        </div>
      </motion.div>

      {/* Categories Table */}
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.2 }}
      >
        <CategoryTable
          categories={categories}
          onEdit={handleEditCategory}
          onDelete={(id) => setDeleteCategoryId(id)}
        />
      </motion.div>

      {/* Form Modal */}
      <CategoryForm
        isOpen={isFormOpen}
        onClose={() => {
          setIsFormOpen(false)
          setEditingCategory(null)
        }}
        onSubmit={handleFormSubmit}
        initialData={editingCategory}
        isLoading={isSubmitting}
      />

      {/* Delete Confirmation Dialog */}
      <DeleteConfirmation
        isOpen={deleteCategoryId !== null}
        onConfirm={handleDeleteCategory}
        onCancel={() => setDeleteCategoryId(null)}
        title={t('deleteTitle')}
        description={t('deleteDescription')}
        isLoading={isDeleting}
      />
    </div>
  )
}
