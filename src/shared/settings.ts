export type SettingValue = string | number | boolean
export type SettingsMap = Record<string, SettingValue>

export interface SettingDef {
  key: string
  label: string
  type: 'text' | 'textarea' | 'number' | 'bool' | 'select'
  default: SettingValue
  group: 'Canteen' | 'Receipt' | 'Counter' | 'Security' | 'Backups'
  hint?: string
  options?: { value: string; label: string }[]
  min?: number
  max?: number
  /** Visible to every signed-in user (the counter and receipts need these). */
  public?: boolean
}

export const SETTINGS: SettingDef[] = [
  { key: 'business.name', label: 'Canteen name', type: 'text', default: 'My Canteen', group: 'Canteen', public: true },
  { key: 'business.address', label: 'Address', type: 'text', default: '', group: 'Canteen', public: true },
  { key: 'business.phone', label: 'Phone', type: 'text', default: '', group: 'Canteen', public: true },
  { key: 'receipt.header', label: 'Receipt header line', type: 'text', default: 'Thank you for visiting!', group: 'Receipt', public: true, hint: 'Printed under the canteen name' },
  { key: 'receipt.footer', label: 'Receipt footer', type: 'textarea', default: 'Please come again', group: 'Receipt', public: true },
  {
    key: 'receipt.paper', label: 'Receipt paper', type: 'select', default: '80mm', group: 'Receipt', public: true,
    options: [{ value: '80mm', label: '80 mm thermal roll' }, { value: '58mm', label: '58 mm thermal roll' }, { value: 'A5', label: 'A5 sheet' }, { value: 'A4', label: 'A4 sheet' }]
  },
  { key: 'receipt.ask_printer', label: 'Show the print dialog for receipts', type: 'bool', default: true, group: 'Receipt', public: true, hint: 'Turn off to print straight to the receipt printer below' },
  { key: 'receipt.printer', label: 'Receipt printer name', type: 'text', default: '', group: 'Receipt', public: true, hint: 'Leave empty to use the Windows default printer' },
  { key: 'receipt.auto_print', label: 'Print a receipt after every sale', type: 'bool', default: false, group: 'Receipt', public: true },
  { key: 'sales.tax_percent', label: 'Sales tax %', type: 'number', default: 0, group: 'Counter', public: true, min: 0, max: 50, hint: '0 for no tax' },
  { key: 'sales.allow_no_stock', label: 'Allow selling when stock shows zero', type: 'bool', default: true, group: 'Counter', public: true, hint: 'Useful when purchases are entered later in the day' },
  { key: 'sales.default_payment', label: 'Default payment', type: 'select', default: 'cash', group: 'Counter', public: true, options: [{ value: 'cash', label: 'Cash' }, { value: 'card', label: 'Card / online' }, { value: 'credit', label: 'Credit (khata)' }] },
  { key: 'security.idle_lock_minutes', label: 'Sign out after minutes of no use', type: 'number', default: 30, group: 'Security', public: true, min: 0, max: 600, hint: '0 = never' },
  { key: 'backup.folder', label: 'Backup folder', type: 'text', default: '', group: 'Backups', hint: 'Empty = Documents\\Canteen Manager Backups. A USB drive path also works.' },
  { key: 'backup.keep_days', label: 'Keep backups for days', type: 'number', default: 60, group: 'Backups', min: 3, max: 3650 }
]

export const SETTING_DEFAULTS: SettingsMap = Object.fromEntries(SETTINGS.map((s) => [s.key, s.default]))
