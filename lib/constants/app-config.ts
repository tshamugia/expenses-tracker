/**
 * Application Configuration
 * Centralized configuration for the entire app
 */

// Demo User ID (matches the user in database)
// This user has sample expenses for testing
export const DEMO_USER_ID = '2e1562f2-dedb-400a-9bc0-a1b647e26e32'

// App Settings
export const APP_NAME = 'ExTracker'
export const APP_DESCRIPTION = 'Track your expenses and payments with ease'

// Currency Settings
export const DEFAULT_CURRENCY = 'USD'
export const SUPPORTED_CURRENCIES = ['USD', 'EUR', 'GBP', 'JPY'] as const

// Notification Settings
export const DEFAULT_NOTIFY_BEFORE_DAYS = 3

// Pagination
export const EXPENSES_PER_PAGE = 20
export const DASHBOARD_RECENT_LIMIT = 10

// Date Formats
export const DATE_FORMAT = 'MMM dd, yyyy'
export const DATE_TIME_FORMAT = 'MMM dd, yyyy HH:mm'

// Authentication
export const MIN_PASSWORD_LENGTH = 8
export const PASSWORD_RESET_TOKEN_EXPIRY_MINUTES = 15
export const EMAIL_VERIFICATION_TOKEN_EXPIRY_MINUTES = 15

// Rate Limiting (windows in milliseconds)
export const RATE_LIMIT_LOGIN = { limit: 10, windowMs: 15 * 60 * 1000 } // 10 / 15 min
export const RATE_LIMIT_SIGNUP = { limit: 5, windowMs: 60 * 60 * 1000 } // 5 / hour
export const RATE_LIMIT_RESET = { limit: 3, windowMs: 60 * 60 * 1000 } // 3 / hour
export const RATE_LIMIT_VERIFY = { limit: 10, windowMs: 15 * 60 * 1000 } // 10 / 15 min
// Wrong-code attempts per email before outstanding reset codes are invalidated
export const RESET_CODE_MAX_ATTEMPTS = 5
// Email change: code requests per user, and wrong-code attempts per user
// before the pending change is cancelled
export const RATE_LIMIT_EMAIL_CHANGE = { limit: 5, windowMs: 60 * 60 * 1000 } // 5 / hour
export const EMAIL_CHANGE_CODE_MAX_ATTEMPTS = 5
// Password change attempts per signed-in user
export const RATE_LIMIT_CHANGE_PASSWORD = { limit: 5, windowMs: 15 * 60 * 1000 } // 5 / 15 min
