'use client'

import { motion } from 'framer-motion'
import { ArrowRight } from 'lucide-react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import {
  fadeInUp,
  staggerContainer,
  buttonHover,
} from '@/lib/animations/variants'
import { FEATURES_ID, SIGN_IN_HREF, SIGN_UP_HREF } from '@/components/landing/links'

export function HeroSection() {
  const t = useTranslations('Landing')

  return (
    <section className="min-h-screen bg-gradient-to-br from-white via-blue-50 to-teal-50 flex items-center justify-center px-4 sm:px-6 lg:px-8 pt-20 relative">
      {/* Login & Register buttons in top-right corner */}
      <div className="absolute top-4 right-4 flex items-center gap-2 sm:top-6 sm:right-6 sm:gap-3">
        <Link
          href={SIGN_IN_HREF}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm bg-white border-2 border-gray-200 text-gray-700 font-semibold rounded-lg hover:border-teal-600 hover:text-teal-600 hover:shadow-md transition-all duration-300 sm:px-6 sm:py-2.5 sm:text-base"
        >
          {t('nav.login')}
        </Link>
        <Link
          href={SIGN_UP_HREF}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm bg-gradient-to-r from-teal-600 to-cyan-600 text-white font-semibold rounded-lg hover:shadow-lg transition-all duration-300 sm:px-6 sm:py-2.5 sm:text-base"
        >
          {t('nav.register')}
        </Link>
      </div>

      <div className="max-w-4xl mx-auto text-center">
        <motion.div
          variants={staggerContainer}
          initial="initial"
          animate="animate"
        >
          {/* Badge */}
          <motion.div
            variants={fadeInUp}
            className="inline-flex items-center gap-2 px-4 py-2 bg-teal-100 rounded-full text-teal-700 text-sm font-medium mb-6"
          >
            <span className="inline-block w-2 h-2 bg-teal-500 rounded-full animate-pulse" />
            {t('hero.badge')}
          </motion.div>

          {/* Main Heading */}
          <motion.h1
            variants={fadeInUp}
            className="text-4xl sm:text-6xl lg:text-7xl font-bold text-gray-900 mb-6 leading-tight"
          >
            {t('hero.titleStart')}{' '}
            <span className="bg-gradient-to-r from-teal-600 to-cyan-600 bg-clip-text text-transparent">
              {t('hero.titleHighlight')}
            </span>
          </motion.h1>

          {/* Subtitle */}
          <motion.p
            variants={fadeInUp}
            className="text-lg sm:text-2xl text-gray-600 mb-8 max-w-2xl mx-auto leading-relaxed"
          >
            {t('hero.subtitle')}
          </motion.p>

          {/* CTA Buttons */}
          <motion.div
            variants={fadeInUp}
            className="flex flex-col sm:flex-row gap-4 justify-center mb-12"
          >
            <motion.div {...buttonHover}>
              <Link
                href={SIGN_UP_HREF}
                className="inline-flex items-center gap-2 px-8 py-4 bg-gradient-to-r from-teal-600 to-cyan-600 text-white font-semibold rounded-lg hover:shadow-lg transition-all duration-300"
              >
                {t('hero.primaryCta')}
                <ArrowRight size={20} />
              </Link>
            </motion.div>

            <motion.div {...buttonHover}>
              <Link
                href={`#${FEATURES_ID}`}
                className="inline-flex items-center gap-2 px-8 py-4 border-2 border-gray-300 text-gray-700 font-semibold rounded-lg hover:border-teal-600 hover:text-teal-600 transition-all duration-300"
              >
                {t('hero.secondaryCta')}
              </Link>
            </motion.div>
          </motion.div>
        </motion.div>
      </div>

      {/* Floating Elements */}
      <motion.div
        className="absolute top-20 right-10 w-72 h-72 bg-teal-100 rounded-full mix-blend-multiply filter blur-3xl opacity-20"
        animate={{
          y: [0, 30, 0],
        }}
        transition={{
          duration: 8,
          repeat: Infinity,
          ease: 'easeInOut',
        }}
      />
      <motion.div
        className="absolute bottom-20 left-10 w-72 h-72 bg-cyan-100 rounded-full mix-blend-multiply filter blur-3xl opacity-20"
        animate={{
          y: [0, -30, 0],
        }}
        transition={{
          duration: 8,
          repeat: Infinity,
          ease: 'easeInOut',
        }}
      />
    </section>
  )
}
