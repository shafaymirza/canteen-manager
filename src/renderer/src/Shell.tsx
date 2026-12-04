import { useEffect, useMemo, useState, type ComponentType } from 'react'
import {
  ArrowLeftRight, BarChart3, BookUser, Boxes, ClipboardCheck, ClipboardList, DatabaseBackup, KeyRound, LayoutDashboard, LogOut, PackageOpen,
  Receipt, ScrollText, Settings, ShieldCheck, ShoppingBasket, ShoppingCart, Tags, Trash2, Truck, UtensilsCrossed, Users, Wallet
} from 'lucide-react'
import { DEVELOPER } from '@shared/brand'
import type { Permission } from '@shared/permissions'
import { can, useSession } from './lib/session'
import { useIdleSignOut } from './lib/useIdleSignOut'
import { DashboardPage } from './pages/DashboardPage'
import { PosPage } from './pages/PosPage'
import { SalesPage } from './pages/SalesPage'
import { StockPage } from './pages/StockPage'
import { PurchasesPage } from './pages/PurchasesPage'
import { AdjustmentsPage } from './pages/AdjustmentsPage'
import { StockCountPage } from './pages/StockCountPage'
import { ExpensesPage } from './pages/ExpensesPage'
import { PaymentsPage } from './pages/PaymentsPage'
import { CustomersPage } from './pages/CustomersPage'
import { SuppliersPage } from './pages/SuppliersPage'
import { ReportsPage } from './pages/ReportsPage'
import { ItemsPage } from './pages/ItemsPage'
import { CategoriesPage } from './pages/CategoriesPage'
import { OpeningStockPage } from './pages/OpeningStockPage'
import { UsersPage } from './pages/UsersPage'
import { RolesPage } from './pages/RolesPage'
import { SettingsPage } from './pages/SettingsPage'
import { BackupsPage } from './pages/BackupsPage'
import { AuditPage } from './pages/AuditPage'
import { AccountPage } from './pages/AccountPage'

export type PageId =
  | 'dashboard' | 'pos' | 'sales' | 'stock' | 'purchases' | 'adjustments' | 'count' | 'expenses' | 'payments' | 'customers' | 'suppliers'
  | 'reports' | 'items' | 'categories' | 'opening' | 'users' | 'roles' | 'settings' | 'backups' | 'audit' | 'account'

type Section = 'counter' | 'stock' | 'money' | 'setup' | 'admin'
const SECTION_LABEL: Record<Section, string | null> = { counter: null, stock: 'Stock', money: 'Money', setup: 'Setup', admin: 'Administration' }

interface NavItem { id: PageId; label: string; icon: ComponentType<{ size?: number }>; anyOf: Permission[]; section: Section }

const NAV: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, anyOf: ['dashboard.view'], section: 'counter' },
  { id: 'pos', label: 'New sale', icon: ShoppingCart, anyOf: ['pos.sell'], section: 'counter' },
  { id: 'sales', label: 'Sales history', icon: Receipt, anyOf: ['sales.view'], section: 'counter' },
  { id: 'stock', label: 'Stock', icon: Boxes, anyOf: ['stock.view', 'stock.adjust'], section: 'stock' },
  { id: 'purchases', label: 'Purchases', icon: ShoppingBasket, anyOf: ['purchases.manage'], section: 'stock' },
  { id: 'adjustments', label: 'Wastage & adjustments', icon: Trash2, anyOf: ['stock.adjust'], section: 'stock' },
  { id: 'count', label: 'Stock count', icon: ClipboardCheck, anyOf: ['stock.adjust'], section: 'stock' },
  { id: 'expenses', label: 'Expenses', icon: Wallet, anyOf: ['expenses.manage'], section: 'money' },
  { id: 'payments', label: 'Payments', icon: ArrowLeftRight, anyOf: ['payments.manage'], section: 'money' },
  { id: 'customers', label: 'Customers (khata)', icon: BookUser, anyOf: ['customers.manage'], section: 'money' },
  { id: 'suppliers', label: 'Suppliers', icon: Truck, anyOf: ['suppliers.manage'], section: 'money' },
  { id: 'reports', label: 'Reports', icon: BarChart3, anyOf: ['reports.view'], section: 'money' },
  { id: 'items', label: 'Items & menu', icon: UtensilsCrossed, anyOf: ['items.manage'], section: 'setup' },
  { id: 'categories', label: 'Categories & units', icon: Tags, anyOf: ['items.manage'], section: 'setup' },
  { id: 'opening', label: 'Opening stock', icon: PackageOpen, anyOf: ['stock.adjust'], section: 'setup' },
  { id: 'users', label: 'Users', icon: Users, anyOf: ['users.manage'], section: 'admin' },
  { id: 'roles', label: 'Roles & permissions', icon: ShieldCheck, anyOf: ['roles.manage'], section: 'admin' },
  { id: 'settings', label: 'Settings', icon: Settings, anyOf: ['settings.manage'], section: 'admin' },
  { id: 'backups', label: 'Backups', icon: DatabaseBackup, anyOf: ['settings.manage'], section: 'admin' },
  { id: 'audit', label: 'Audit log', icon: ClipboardList, anyOf: ['audit.view'], section: 'admin' }
]

export function Shell({ version }: { version: string }) {
  const { user, settings, signOut } = useSession()
  const items = useMemo(() => NAV.filter((n) => can(user, ...n.anyOf)), [user])
  const first: PageId = items.find((i) => i.id === 'dashboard')?.id ?? items.find((i) => i.id === 'pos')?.id ?? items[0]?.id ?? 'account'
  const [page, setPage] = useState<PageId>(first)

  useEffect(() => {
    if (page !== 'account' && !items.some((i) => i.id === page)) setPage(first)
  }, [items, page, first])

  useIdleSignOut(Number(settings['security.idle_lock_minutes'] ?? 30), () => void signOut('Inactivity'))

  const navButton = (id: PageId, label: string, Icon: ComponentType<{ size?: number }>) => {
    const active = page === id
    return (
      <button key={id} onClick={() => setPage(id)} aria-current={active ? 'page' : undefined}
        className={`flex w-full items-center gap-2.5 rounded-md px-3 py-1.5 text-sm ${active ? 'bg-brand-600 text-white' : 'text-stone-300 hover:bg-stone-800 hover:text-white'}`}>
        <Icon size={17} />{label}
      </button>
    )
  }

  // The counter uses the whole window; other pages scroll inside a padded area.
  const fullBleed = page === 'pos'

  return (
    <div className="flex h-full">
      <aside className="flex w-60 shrink-0 flex-col bg-stone-900 text-stone-100">
        <div className="flex items-center gap-2 px-4 py-4">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-600"><UtensilsCrossed size={18} /></div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold">{String(settings['business.name'] || 'Canteen Manager')}</div>
            <div className="text-xs text-stone-400">Canteen Manager v{version}</div>
          </div>
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-3">
          {(Object.keys(SECTION_LABEL) as Section[]).map((s) => {
            const list = items.filter((i) => i.section === s)
            if (!list.length) return null
            return (
              <div key={s}>
                {SECTION_LABEL[s] && <div className="px-3 pt-4 pb-1 text-[11px] font-semibold uppercase tracking-wider text-stone-500">{SECTION_LABEL[s]}</div>}
                {list.map((n) => navButton(n.id, n.label, n.icon))}
              </div>
            )
          })}
        </nav>
        <div className="border-t border-stone-800 p-3">
          <div className="mb-1 px-1">
            <div className="truncate text-sm font-medium">{user.fullName}</div>
            <div className="text-xs text-stone-400">{user.roleName}</div>
          </div>
          {navButton('account', 'My account', KeyRound)}
          <button onClick={() => void signOut()} className="flex w-full items-center gap-2.5 rounded-md px-3 py-1.5 text-sm text-stone-300 hover:bg-stone-800 hover:text-white">
            <LogOut size={17} /> Sign out
          </button>
          <div className="mt-3 border-t border-stone-800 px-1 pt-2 text-[11px] leading-snug text-stone-500">
            <ScrollText size={11} className="mr-1 inline" />Developed by
            <div className="text-stone-300">{DEVELOPER.name}</div>
            <div>Contact: {DEVELOPER.phone}</div>
          </div>
        </div>
      </aside>
      <main className={`min-w-0 flex-1 ${fullBleed ? 'overflow-hidden' : 'overflow-y-auto p-8'}`}>
        {page === 'dashboard' && <DashboardPage go={setPage} />}
        {page === 'pos' && <PosPage />}
        {page === 'sales' && <SalesPage />}
        {page === 'stock' && <StockPage />}
        {page === 'purchases' && <PurchasesPage />}
        {page === 'adjustments' && <AdjustmentsPage />}
        {page === 'count' && <StockCountPage />}
        {page === 'expenses' && <ExpensesPage />}
        {page === 'payments' && <PaymentsPage />}
        {page === 'customers' && <CustomersPage />}
        {page === 'suppliers' && <SuppliersPage />}
        {page === 'reports' && <ReportsPage />}
        {page === 'items' && <ItemsPage />}
        {page === 'categories' && <CategoriesPage />}
        {page === 'opening' && <OpeningStockPage />}
        {page === 'users' && <UsersPage />}
        {page === 'roles' && <RolesPage />}
        {page === 'settings' && <SettingsPage />}
        {page === 'backups' && <BackupsPage />}
        {page === 'audit' && <AuditPage />}
        {page === 'account' && <AccountPage />}
      </main>
    </div>
  )
}
