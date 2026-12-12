'use client';

import { motion } from 'framer-motion';
import { Check } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { PRICING_ID, SIGN_UP_HREF } from '@/components/landing/links';

// Plan texts live in messages (Landing.pricing.<key>); feature keys are f1..fN.
const plans = [
  { key: 'starter', features: ['f1', 'f2', 'f3', 'f4'], monthly: false, highlighted: false },
  { key: 'pro', features: ['f1', 'f2', 'f3', 'f4', 'f5', 'f6'], monthly: true, highlighted: true },
  { key: 'business', features: ['f1', 'f2', 'f3', 'f4', 'f5', 'f6'], monthly: true, highlighted: false },
] as const;

const containerVariants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.1,
      delayChildren: 0.2,
    },
  },
};

const cardVariants = {
  hidden: { opacity: 0, y: 20 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.8 },
  },
};

export function Pricing() {
  const t = useTranslations('Landing.pricing');

  return (
    <section id={PRICING_ID} className="py-20 px-4 sm:px-6 lg:px-8 bg-white">
      <div className="max-w-6xl mx-auto">
        <motion.div
          className="text-center mb-16"
          initial={{ opacity: 0, y: -20 }}
          whileInView={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8 }}
          viewport={{ once: true }}
        >
          <h2 className="text-4xl sm:text-5xl font-bold text-slate-900 mb-4">
            {t('title')}
          </h2>
          <p className="text-xl text-slate-600 max-w-2xl mx-auto">
            {t('subtitle')}
          </p>
        </motion.div>

        <motion.div
          className="grid grid-cols-1 md:grid-cols-3 gap-8"
          variants={containerVariants}
          initial="hidden"
          whileInView="visible"
          viewport={{ once: true }}
        >
          {plans.map((plan) => (
            <motion.div
              key={plan.key}
              className={`relative rounded-lg p-8 transition-all ${
                plan.highlighted
                  ? 'bg-blue-600 text-white shadow-2xl scale-105'
                  : 'bg-slate-50 text-slate-900 shadow-lg hover:shadow-xl'
              }`}
              variants={cardVariants}
            >
              {plan.highlighted && (
                <div className="absolute top-0 left-1/2 transform -translate-x-1/2 -translate-y-1/2">
                  <span className="bg-amber-400 text-slate-900 px-3 py-1 rounded-full text-sm font-semibold">
                    {t('mostPopular')}
                  </span>
                </div>
              )}

              <h3 className="text-2xl font-bold mb-2">{t(`${plan.key}.name`)}</h3>
              <p className={plan.highlighted ? 'text-blue-100' : 'text-slate-600'}>
                {t(`${plan.key}.description`)}
              </p>

              <div className="my-6">
                <span className="text-5xl font-bold">{t(`${plan.key}.price`)}</span>
                {plan.monthly && (
                  <span
                    className={plan.highlighted ? 'text-blue-100' : 'text-slate-600'}
                  >
                    {t('perMonth')}
                  </span>
                )}
              </div>

              <Button
                asChild
                className={`w-full mb-8 ${
                  plan.highlighted
                    ? 'bg-white text-blue-600 hover:bg-slate-100'
                    : 'bg-blue-600 text-white hover:bg-blue-700'
                }`}
              >
                <Link href={SIGN_UP_HREF}>{t('cta')}</Link>
              </Button>

              <div className="space-y-4">
                {plan.features.map((feature) => (
                  <div key={feature} className="flex items-center space-x-3">
                    <Check
                      className={`h-5 w-5 flex-shrink-0 ${
                        plan.highlighted ? 'text-white' : 'text-green-600'
                      }`}
                    />
                    <span>{t(`${plan.key}.features.${feature}`)}</span>
                  </div>
                ))}
              </div>
            </motion.div>
          ))}
        </motion.div>
      </div>
    </section>
  );
}
