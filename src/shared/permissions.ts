/** Everything a role can be allowed to do. The main process checks these on every call. */
export const PERMISSIONS = {
  'dashboard.view': 'See the dashboard (today\'s sales and profit)',
  'pos.sell': 'Sell at the counter',
  'sales.view': 'See sales history',
  'sales.edit': 'Edit and void sales',
  'sales.price_change': 'Change prices and give discounts at the counter',
  'stock.view': 'See stock levels',
  'stock.adjust': 'Record wastage, adjustments, stock counts and opening stock',
  'purchases.manage': 'Enter, edit and void purchases',
  'items.manage': 'Add and edit items, prices, recipes, categories and units',
  'customers.manage': 'Manage customers (khata accounts)',
  'suppliers.manage': 'Manage suppliers',
  'payments.manage': 'Receive from customers and pay suppliers',
  'accounts.manage': 'Manage cash & bank accounts, see balances and transfer money',
  'expenses.manage': 'Enter, edit and void expenses',
  'reports.view': 'See reports, costs and profit',
  'users.manage': 'Manage user accounts',
  'roles.manage': 'Manage roles and permissions',
  'settings.manage': 'Change settings and manage backups',
  'audit.view': 'See the audit log'
} as const

export type Permission = keyof typeof PERMISSIONS
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[]

/** The owner role always has every permission and cannot be changed or removed. */
export const OWNER_ROLE = 'owner'

export const DEFAULT_ROLES: { code: string; name: string; permissions: Permission[] }[] = [
  { code: OWNER_ROLE, name: 'Owner', permissions: ALL_PERMISSIONS },
  {
    code: 'manager',
    name: 'Manager',
    permissions: ALL_PERMISSIONS.filter((p) => !['users.manage', 'roles.manage', 'settings.manage', 'audit.view'].includes(p))
  },
  { code: 'cashier', name: 'Cashier', permissions: ['pos.sell', 'sales.view', 'stock.view'] }
]
