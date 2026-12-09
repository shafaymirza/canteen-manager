# Canteen Manager

Desktop inventory and point-of-sale software for a canteen. It runs on one Windows laptop and keeps
all data in one local file, with no internet or cloud. Designed and developed by Muhammad Shafay Mirza (0310-0780886).

See [DESIGN.md](DESIGN.md) for the full design.

## What it does

| Area | Features |
|---|---|
| **Counter (POS)** | Tap-to-sell item tiles by category, search or short code (F2), quantity +/−, price change and discount (if allowed), Cash / Bank / Cash + Bank / Khata, change calculation, 80 mm / 58 mm / A4 receipts, F9 save without printing, F10 save & print |
| **Menu & recipes** | Ready items (cold drinks, chips), dishes made from recipes (tea, samosa, biryani), ingredients. Recipes in grams and ml, for one serving or a whole pot; kitchen batches (gravy, marinated chicken). Cost and profit per serving shown live; warns when a cost is missing, so profit is never overstated unnoticed. One-click starter menu. Bulk price change by % or rupees |
| **Stock** | Live stock from every movement, low-stock alerts, full history per item, moving-average cost |
| **Purchases** | Stock-in from suppliers or the market, pays now or on credit; last cost filled in automatically |
| **Wastage & counts** | Spoiled, damaged, expired, staff meal, kitchen use; physical stock count posts the differences; opening stock |
| **Cash & banks** | Any number of banks, each with its balance and statement; move money between cash and banks; owner adds or takes out money. Every sale, purchase, expense and payment says which account it used, and can be part cash and part bank |
| **No duplicates** | The same bank, item, customer, supplier or supplier bill cannot be entered twice; a payment, expense or similar entry that looks repeated is questioned first |
| **Money** | Expenses by category, customer khata with credit limits and statements, supplier balances and statements, payments |
| **Reports** | Daily sales, sales by item / category / payment / cashier, profit & loss, stock valuation, reorder list, expected vs actual usage, wastage, purchases, expenses, balances. Print, PDF, Excel (CSV) |
| **Control** | Users and editable roles/permissions, audit log, idle sign-out, settings, daily automatic backups with restore |

Everything is editable from the app: items, prices, recipes, categories, units, suppliers, customers,
users, roles and settings. Mistakes are fixed by editing, or by voiding with a reason. Nothing is silently deleted.

## For the developer

Requires Node.js 22+ on Windows.

```powershell
npm install          # also builds the SQLite driver for Electron
npm run dev          # run with live reload
npm run demo         # run with sample data (separate demo database)
npm run typecheck    # strict TypeScript, both sides
npm run selftest     # back-end checks against a throwaway database
npm run dist         # Windows installer → release\Canteen-Manager-Setup-1.2.1.exe
```

Screen test on a fresh demo (opens every page, makes sales, purchases and payments, checks the results, saves PNGs and log.txt):

```powershell
$env:CANTEEN_DEMO=1; $env:CANTEEN_E2E="$PWD\out\tour"; npx electron .
```

### Where data lives

| | Path |
|---|---|
| Real data | `%APPDATA%\Canteen Manager\data\canteen.db` |
| Daily backups | `Documents\Canteen Manager Backups` (changeable in the app) |
| Demo data | `%APPDATA%\Canteen Manager Demo` |

### Code layout

```
src/shared      types, permissions, settings, formatting (used by both sides)
src/main        Electron main process: database, services (all business rules), printing, backups
src/preload     the one bridge the screen may call
src/renderer    React screens (Tailwind CSS)
scripts         self-test, demo runner, icon generator
```

Money is stored in paisa and quantities in thousandths of a unit (integers, so there are no rounding errors).
The screen never touches the database. Every call is permission-checked in the main process.
