'use client';

import { motion } from 'framer-motion';
import Link from 'next/link';
import { Heart } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  FEATURES_ID,
  FORGOT_PASSWORD_HREF,
  PRICING_ID,
  SIGN_IN_HREF,
  SIGN_UP_HREF,
} from '@/components/landing/links';

interface FooterProps {
  /** Pricing link is shown only when the pricing section is (BILLING_ENABLED). */
  billingEnabled: boolean;
}

export function Footer({ billingEnabled }: FooterProps) {
  const t = useTranslations('Landing.footer');
  const currentYear = new Date().getFullYear();

  // Only links to pages that exist; no placeholder `#` links.
  const footerLinks = [
    {
      title: t('product'),
      links: [
        { label: t('features'), href: `/#${FEATURES_ID}` },
        ...(billingEnabled ? [{ label: t('pricing'), href: `/#${PRICING_ID}` }] : []),
      ],
    },
    {
      title: t('account'),
      links: [
        { label: t('signIn'), href: SIGN_IN_HREF },
        { label: t('createAccount'), href: SIGN_UP_HREF },
        { label: t('forgotPassword'), href: FORGOT_PASSWORD_HREF },
      ],
    },
  ];

  return (
    <footer className="bg-slate-900 text-slate-300">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <motion.div
          className="grid grid-cols-1 md:grid-cols-3 gap-8 mb-8"
          initial={{ opacity: 0 }}
          whileInView={{ opacity: 1 }}
          transition={{ duration: 0.8 }}
          viewport={{ once: true }}
        >
          {/* Brand */}
          <div className="md:col-span-1">
            <Link href="/" className="inline-block">
              <div className="flex items-center gap-2 font-bold text-xl text-white mb-4">
                <div className="w-8 h-8 bg-gradient-to-r from-blue-600 to-cyan-600 rounded-lg" />
                ExTracker
              </div>
            </Link>
            <p className="text-sm text-slate-400">{t('tagline')}</p>
          </div>

          {/* Links Columns */}
          {footerLinks.map((column) => (
            <div key={column.title}>
              <h3 className="font-semibold text-white mb-4">{column.title}</h3>
              <ul className="space-y-2">
                {column.links.map((link) => (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      className="text-sm hover:text-white transition-colors"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </motion.div>

        {/* Divider */}
        <div className="border-t border-slate-700 my-8" />

        {/* Bottom */}
        <motion.div
          className="flex flex-col md:flex-row justify-between items-center gap-4"
          initial={{ opacity: 0 }}
          whileInView={{ opacity: 1 }}
          transition={{ duration: 0.8, delay: 0.2 }}
          viewport={{ once: true }}
        >
          <p className="text-sm text-slate-400">{t('rights', { year: String(currentYear) })}</p>

          <div className="flex items-center gap-1 text-sm text-slate-400">
            {t.rich('madeWith', {
              heart: () => <Heart className="h-4 w-4 text-red-500 fill-red-500" />,
            })}
          </div>
        </motion.div>
      </div>
    </footer>
  );
}
