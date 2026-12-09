# Canteen Manager — Design

Desktop inventory and point-of-sale software for a canteen. One Windows laptop, all data stored
locally in a single SQLite file. No internet or cloud needed. Same proven architecture as Poultry ERP.

## 1. Goals

- **Easy for the owner**: big clear screens, a tap-to-sell counter, everything editable from the app
  (items, prices, recipes, categories, units, suppliers, customers, expenses, users, settings).
- **Correct numbers**: stock is never typed by hand; it is the sum of every movement (opening stock,
  purchases, sales, wastage, counts). Money is stored in paisa and quantities in thousandths, so there
  are no rounding errors.
- **Nothing is lost**: mistakes are fixed by editing or voiding (with a reason), never by silently
  deleting. Every change is in the audit log. Daily automatic backup to `Documents\Canteen Manager Backups`.
- **Professional**: Windows installer, app icon, printable 80 mm receipts, CSV/PDF reports, demo mode.

## 2. Technology

| Part | Choice | Why |
|---|---|---|
| Shell | Electron | Real Windows desktop app, prints to any printer |
| Screens | React 19 + TypeScript + Tailwind CSS 4 + lucide icons | Same as Poultry ERP |
| Build | electron-vite, electron-builder (NSIS installer) | Same as Poultry ERP |
| Data | better-sqlite3, WAL mode, one file in `%APPDATA%\Canteen Manager\data\canteen.db` | Fast, local, reliable |
| Security | scrypt password hashes, permission check on every call in the main process, sandboxed screen | |

The screen never touches the database: it makes typed calls (`window.bridge.call`) that the main
process checks against the signed-in user's permissions before running.

## 3. Item model (the heart of a canteen)

Every product is an **item** with a *kind*:

| Kind | Example | Has stock? | Sold at counter? |
|---|---|---|---|
| **Ingredient** | Flour, oil, chicken, tea leaves, milk, sugar | Yes | No |
| **Ready item** | Cold drinks, chips, biscuits, water bottles | Yes | Yes |
| **Dish** (made to order) | Tea, samosa, biryani plate, sandwich | No | Yes — selling it uses up its **recipe** |

- Each item has: name, kind, category, unit (kg, litre, piece, dozen, packet…), sale price,
  reorder level (low-stock alert), active flag, optional short code / colour for the counter.
- A recipe may make several servings (`recipe_yield`). A **kitchen batch** (`is_prep`) is an unsold dish used in other recipes;
  it holds no stock, so selling takes the raw ingredients all the way down (`services/recipes.ts`).
- Costs are replayed from the movements (`recomputeCost`): a late or corrected purchase price also corrects the sales it affects,
  and a recipe added late is applied to past uncosted sales, unless that ingredient has been counted since.
- A buying price typed on the item (`start_cost`) is used until the first purchase.
- A **dish** has a recipe: list of ingredients/ready items with quantity per serving
  (e.g. Tea = 0.150 litre milk + 0.010 kg tea leaves + 0.015 kg sugar). Recipes are editable.
- **Cost**: each stocked item keeps a *moving average cost*, recalculated from its movements.
  A dish's cost = sum of its recipe at current costs. Each sale line stores its cost at the time of
  sale, so profit reports stay stable.

## 4. Modules (sidebar)

**Counter**
1. **Dashboard** — today's sales, profit, number of bills, cash in hand, low-stock list, top sellers,
   last 7 days chart.
2. **New Sale (POS)** — category tabs + item tiles (tap to add), search, cart with +/−, qty, price
   override (if allowed), discount, payment: Cash / Bank (which one) / Cash + Bank / Khata.
   Shows change to return. Save without printing, or save & print (80 mm / 58 mm thermal or A4). Keyboard friendly.
3. **Sales history** — list by date, open a bill, reprint, edit, void with reason.

**Stock**
4. **Stock** — current quantity, value, average cost, status (OK / Low / Out) for every item; movement
   history per item.
5. **Purchases** — stock-in from suppliers: lines (item, qty, unit cost), amount paid now, the rest goes to the
   supplier's balance. Edit / void.
6. **Wastage & adjustments** — spoiled, damaged, staff meal, used in kitchen, count correction.
7. **Stock count** — enter the physical count for many items at once; the app posts the differences.

**Money**
8. **Expenses** — rent, electricity, gas, salaries, repairs… (categories editable).
8b. **Cash & banks** — the cash drawer and each bank: balance, statement, transfers. A balance is the opening
   balance plus every non-voided `account_entries` row; documents hold one entry per account they were paid with.
9. **Payment history** — receive from customers (khata), pay suppliers.
10. **Customers (khata)** — students/staff on credit: balance, statement, credit limit.
11. **Suppliers** — balance, statement.
12. **Reports** — Sales summary (daily), sales by item, sales by category, profit & loss, stock valuation,
    low stock / reorder list, purchases by supplier, wastage, expenses by category, customer balances,
    supplier balances. Every report: date range, print, export CSV/PDF.

**Setup**
13. **Items & menu** — add/edit items, prices, recipes, reorder levels; bulk price update by %.
14. **Categories & units** — editable lists.
15. **Opening stock** — starting quantity and cost of each item.

**Administration**
16. **Users** — owner, manager, cashier accounts; reset password; deactivate.
17. **Roles & permissions** — tick boxes per role.
18. **Settings** — canteen name, address, phone, receipt header/footer, tax %, allow price change at
    counter, allow selling with no stock, idle sign-out minutes, receipt paper size, backup folder.
19. **Backups** — back up now, restore, list of backups.
20. **Audit log** — who changed what and when.

## 5. Database tables

```
settings(key, value)                         app_state(key, value)
roles(id, code, name, is_system)             role_permissions(role_id, permission)
users(id, username, full_name, password_hash, role_id, is_active, must_change_password,
      failed_attempts, locked_until, last_login_at, created_at)
audit_log(id, at, user_id, action, entity, entity_id, note)
units(id, name, short, is_active)
categories(id, name, kind('item'|'expense'), sort, color, is_active)
items(id, name, kind('ingredient'|'ready'|'dish'), category_id, unit_id, code, sale_price,
      reorder_level, avg_cost, is_active, sort, created_at, updated_at)
recipe_lines(id, dish_id, item_id, qty)
suppliers(id, name, phone, address, opening_balance, is_active, notes)
customers(id, name, phone, type, credit_limit, opening_balance, is_active, notes)
purchases(id, no, date, supplier_id, total, paid, note, voided_at, void_reason, created_by, ...)
purchase_lines(id, purchase_id, item_id, qty, unit_cost, amount)
sales(id, no, date, at, customer_id, subtotal, discount, tax, total, payment_method,
      paid, change, note, voided_at, void_reason, created_by, ...)
sale_lines(id, sale_id, item_id, name, qty, price, amount, cost)
adjustments(id, date, item_id, qty (+/-), reason, note, voided_at, ...)
stock_movements(id, item_id, date, qty, unit_cost, source, source_id)   -- every in/out
expenses(id, date, category_id, amount, paid_to, note, voided_at, ...)
payments(id, date, party_type('customer'|'supplier'), party_id, amount, method, note, voided_at, ...)
```

Money: integer paisa. Quantities: integer thousandths (1 kg = 1000). Stock of an item =
`SUM(stock_movements.qty)`. Balances: customer = opening + credit sales − receipts;
supplier = opening + purchases − paid at purchase − payments.

## 6. Roles (defaults, all editable)

| Permission | Owner | Manager | Cashier |
|---|---|---|---|
| Sell at counter | ✓ | ✓ | ✓ |
| Edit / void sales | ✓ | ✓ | |
| Change price at counter | ✓ | ✓ | |
| Purchases, adjustments, stock count | ✓ | ✓ | |
| Items, recipes, prices | ✓ | ✓ | |
| Expenses, payments | ✓ | ✓ | |
| Reports & profit | ✓ | ✓ | |
| Users, roles, settings, backups, audit | ✓ | | |

## 7. Quality checks

- `npm run typecheck` — strict TypeScript on both sides.
- `npm run selftest` — runs the services against a temporary database: purchases raise stock and
  average cost, dish sales use recipes, voids reverse everything, balances and profit add up.
- Manual run of the real app in demo mode (`npm run demo`) with sample canteen data.

## 8. Delivery

- GitHub repository `canteen-manager` (private).
- `npm run dist` → `release\Canteen-Manager-Setup-1.0.0.exe` (Windows installer with desktop shortcut).
