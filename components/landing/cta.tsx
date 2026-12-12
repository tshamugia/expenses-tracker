'use client';

import { motion } from 'framer-motion';
import { Button } from '@/components/ui/button';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { FEATURES_ID, SIGN_UP_HREF } from '@/components/landing/links';

export function CTA() {
  const t = useTranslations('Landing.cta');

  return (
    <section className="py-20 px-4 sm:px-6 lg:px-8 bg-gradient-to-r from-blue-600 to-blue-800 text-white">
      <motion.div
        className="max-w-4xl mx-auto text-center"
        initial={{ opacity: 0, y: 20 }}
        whileInView={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.8 }}
        viewport={{ once: true }}
      >
        <h2 className="text-4xl sm:text-5xl font-bold mb-6">
          {t('title')}
        </h2>
        <p className="text-xl text-blue-100 mb-8 max-w-2xl mx-auto">
          {t('subtitle')}
        </p>

        <div className="flex flex-col sm:flex-row gap-4 justify-center">
          <Link href={SIGN_UP_HREF}>
            <Button size="lg" className="bg-white text-blue-600 hover:bg-slate-100">
              {t('primary')}
            </Button>
          </Link>
          <Link href={`#${FEATURES_ID}`}>
            <Button
              size="lg"
              className="bg-blue-700 text-white hover:bg-blue-800 border-2 border-white"
              variant="outline"
            >
              {t('secondary')}
            </Button>
          </Link>
        </div>

        <p className="text-blue-100 text-sm mt-6">
          {t('note')}
        </p>
      </motion.div>
    </section>
  );
}
