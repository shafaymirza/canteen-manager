import type Database from 'better-sqlite3'

/**
 * Each entry upgrades the database by one version. Never change a released entry:
 * add a new one at the end instead.
 */
const MIGRATIONS: string[] = [
  /* 1 */ `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE app_state (key TEXT PRIMARY KEY, value TEXT);

  CREATE TABLE roles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    is_system INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE role_permissions (
    role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    permission TEXT NOT NULL,
    PRIMARY KEY (role_id, permission)
  );
  CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    full_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role_id INTEGER NOT NULL REFERENCES roles(id),
    is_active INTEGER NOT NULL DEFAULT 1,
    must_change_password INTEGER NOT NULL DEFAULT 0,
    failed_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until TEXT,
    last_login_at TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    user_id INTEGER REFERENCES users(id),
    action TEXT NOT NULL,
    entity TEXT,
    entity_id INTEGER,
    note TEXT
  );
  CREATE INDEX audit_at ON audit_log(at);

  CREATE TABLE units (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    short TEXT NOT NULL,
    allow_decimal INTEGER NOT NULL DEFAULT 1,
    is_active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL COLLATE NOCASE,
    kind TEXT NOT NULL CHECK (kind IN ('item', 'expense')),
    color TEXT NOT NULL DEFAULT '#64748b',
    sort INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    UNIQUE (kind, name)
  );
  CREATE TABLE items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    kind TEXT NOT NULL CHECK (kind IN ('ingredient', 'ready', 'dish')),
    category_id INTEGER REFERENCES categories(id),
    unit_id INTEGER NOT NULL REFERENCES units(id),
    code TEXT,
    sale_price INTEGER NOT NULL DEFAULT 0,
    reorder_level INTEGER NOT NULL DEFAULT 0,
    avg_cost INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    show_on_counter INTEGER NOT NULL DEFAULT 1,
    sort INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE recipe_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    dish_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    item_id INTEGER NOT NULL REFERENCES items(id),
    qty INTEGER NOT NULL CHECK (qty > 0),
    UNIQUE (dish_id, item_id)
  );

  CREATE TABLE suppliers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    phone TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL DEFAULT '',
    opening_balance INTEGER NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );
  CREATE TABLE customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    phone TEXT NOT NULL DEFAULT '',
    type TEXT NOT NULL DEFAULT '',
    credit_limit INTEGER NOT NULL DEFAULT 0,
    opening_balance INTEGER NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE purchases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    no INTEGER NOT NULL UNIQUE,
    date TEXT NOT NULL,
    supplier_id INTEGER REFERENCES suppliers(id),
    bill_no TEXT NOT NULL DEFAULT '',
    total INTEGER NOT NULL,
    paid INTEGER NOT NULL DEFAULT 0,
    note TEXT NOT NULL DEFAULT '',
    voided_at TEXT, void_reason TEXT,
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX purchases_date ON purchases(date);
  CREATE TABLE purchase_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
    item_id INTEGER NOT NULL REFERENCES items(id),
    qty INTEGER NOT NULL CHECK (qty > 0),
    unit_cost INTEGER NOT NULL CHECK (unit_cost >= 0),
    amount INTEGER NOT NULL
  );

  CREATE TABLE sales (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    no INTEGER NOT NULL UNIQUE,
    date TEXT NOT NULL,
    at TEXT NOT NULL,
    customer_id INTEGER REFERENCES customers(id),
    subtotal INTEGER NOT NULL,
    discount INTEGER NOT NULL DEFAULT 0,
    tax INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL,
    payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'card', 'credit')),
    paid INTEGER NOT NULL,
    received INTEGER NOT NULL DEFAULT 0,
    note TEXT NOT NULL DEFAULT '',
    voided_at TEXT, void_reason TEXT,
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX sales_date ON sales(date);
  CREATE TABLE sale_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
    item_id INTEGER NOT NULL REFERENCES items(id),
    name TEXT NOT NULL,
    qty INTEGER NOT NULL CHECK (qty > 0),
    price INTEGER NOT NULL,
    amount INTEGER NOT NULL,
    cost INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE adjustments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL,
    item_id INTEGER NOT NULL REFERENCES items(id),
    qty INTEGER NOT NULL CHECK (qty <> 0),
    unit_cost INTEGER,
    value INTEGER NOT NULL DEFAULT 0,
    reason TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    voided_at TEXT, void_reason TEXT,
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL
  );
  CREATE INDEX adjustments_date ON adjustments(date);

  -- Every change to stock. The stock of an item is SUM(qty).
  CREATE TABLE stock_movements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id INTEGER NOT NULL REFERENCES items(id),
    date TEXT NOT NULL,
    qty INTEGER NOT NULL,
    unit_cost INTEGER,
    source TEXT NOT NULL CHECK (source IN ('purchase', 'sale', 'adjustment')),
    source_id INTEGER NOT NULL
  );
  CREATE INDEX movements_item ON stock_movements(item_id, date, id);
  CREATE INDEX movements_source ON stock_movements(source, source_id);

  CREATE TABLE expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL,
    category_id INTEGER NOT NULL REFERENCES categories(id),
    amount INTEGER NOT NULL CHECK (amount > 0),
    paid_to TEXT NOT NULL DEFAULT '',
    method TEXT NOT NULL DEFAULT 'cash',
    note TEXT NOT NULL DEFAULT '',
    voided_at TEXT, void_reason TEXT,
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL
  );
  CREATE INDEX expenses_date ON expenses(date);

  CREATE TABLE payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL,
    party_type TEXT NOT NULL CHECK (party_type IN ('customer', 'supplier')),
    party_id INTEGER NOT NULL,
    amount INTEGER NOT NULL CHECK (amount > 0),
    method TEXT NOT NULL DEFAULT 'cash',
    note TEXT NOT NULL DEFAULT '',
    voided_at TEXT, void_reason TEXT,
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL
  );
  CREATE INDEX payments_party ON payments(party_type, party_id);
  `,
  /* 2: cash & bank accounts; every payment says which account(s) it went through */ `
  CREATE TABLE accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    kind TEXT NOT NULL CHECK (kind IN ('cash', 'bank')),
    account_no TEXT NOT NULL DEFAULT '',
    opening_balance INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX accounts_one_cash ON accounts(kind) WHERE kind = 'cash';
  INSERT INTO accounts (name, kind, created_at) VALUES ('Cash', 'cash', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
  -- Older records only said "card" or "bank", not which bank.
  INSERT INTO accounts (name, kind, created_at)
    SELECT 'Bank (older records)', 'bank', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE EXISTS (SELECT 1 FROM sales WHERE payment_method = 'card') OR EXISTS (SELECT 1 FROM payments WHERE method = 'bank') OR EXISTS (SELECT 1 FROM expenses WHERE method = 'bank');

  CREATE TABLE account_transfers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL,
    from_id INTEGER REFERENCES accounts(id),
    to_id INTEGER REFERENCES accounts(id),
    amount INTEGER NOT NULL CHECK (amount > 0),
    note TEXT NOT NULL DEFAULT '',
    voided_at TEXT, void_reason TEXT,
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL
  );
  -- Every change to the money in an account (+ in, - out). Balance = opening_balance + SUM(amount) of entries that are not voided.
  CREATE TABLE account_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL REFERENCES accounts(id),
    date TEXT NOT NULL,
    amount INTEGER NOT NULL CHECK (amount <> 0),
    source TEXT NOT NULL CHECK (source IN ('sale', 'purchase', 'payment', 'expense', 'transfer')),
    source_id INTEGER NOT NULL,
    voided INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX entries_account ON account_entries(account_id, date, id);
  CREATE INDEX entries_source ON account_entries(source, source_id);

  INSERT INTO account_entries (account_id, date, amount, source, source_id, voided)
    SELECT (SELECT id FROM accounts WHERE kind = CASE payment_method WHEN 'card' THEN 'bank' ELSE 'cash' END), date, paid, 'sale', id, voided_at IS NOT NULL FROM sales WHERE paid > 0;
  INSERT INTO account_entries (account_id, date, amount, source, source_id, voided)
    SELECT (SELECT id FROM accounts WHERE kind = 'cash'), date, -paid, 'purchase', id, voided_at IS NOT NULL FROM purchases WHERE paid > 0;
  INSERT INTO account_entries (account_id, date, amount, source, source_id, voided)
    SELECT (SELECT id FROM accounts WHERE kind = CASE method WHEN 'bank' THEN 'bank' ELSE 'cash' END), date,
           CASE party_type WHEN 'customer' THEN amount ELSE -amount END, 'payment', id, voided_at IS NOT NULL FROM payments;
  INSERT INTO account_entries (account_id, date, amount, source, source_id, voided)
    SELECT (SELECT id FROM accounts WHERE kind = CASE method WHEN 'bank' THEN 'bank' ELSE 'cash' END), date, -amount, 'expense', id, voided_at IS NOT NULL FROM expenses;

  ALTER TABLE sales DROP COLUMN payment_method;
  ALTER TABLE payments DROP COLUMN method;
  ALTER TABLE expenses DROP COLUMN method;

  UPDATE settings SET value = '"bank"' WHERE key = 'sales.default_payment' AND value = '"card"';
  DELETE FROM settings WHERE key = 'receipt.auto_print';
  INSERT OR IGNORE INTO role_permissions (role_id, permission) SELECT role_id, 'accounts.manage' FROM role_permissions WHERE permission = 'reports.view';
  `,
  /* 3: kitchen batches, recipes that make several servings, buying prices, and a cost on every stock movement */ `
  ALTER TABLE items ADD COLUMN is_prep INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE items ADD COLUMN recipe_yield INTEGER NOT NULL DEFAULT 1000;
  -- The price typed on the item itself, used until the first purchase.
  ALTER TABLE items ADD COLUMN start_cost INTEGER NOT NULL DEFAULT 0;
  -- What each movement out was worth (paisa), kept up to date when purchase prices are entered late or corrected; NULL = not known yet.
  -- line_id is the bill line it belongs to. Sales made before this version have none, and keep the cost they were saved with.
  ALTER TABLE stock_movements ADD COLUMN cost REAL;
  ALTER TABLE stock_movements ADD COLUMN line_id INTEGER;
  CREATE INDEX movements_line ON stock_movements(line_id);
  -- Every item counted, including those that matched.
  CREATE TABLE stock_counts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id INTEGER NOT NULL REFERENCES items(id),
    date TEXT NOT NULL,
    counted INTEGER NOT NULL,
    recorded INTEGER NOT NULL,
    at TEXT NOT NULL
  );
  CREATE INDEX counts_item ON stock_counts(item_id, date);
  INSERT INTO stock_counts (item_id, date, counted, recorded, at) SELECT item_id, date, 0, -qty, created_at FROM adjustments WHERE reason = 'count' AND voided_at IS NULL;
  `
]

export const LATEST_VERSION = MIGRATIONS.length

/** `upTo` is for the self-test, which upgrades a database of an earlier version. */
export function runMigrations(db: Database.Database, upTo = MIGRATIONS.length): void {
  const current = db.pragma('user_version', { simple: true }) as number
  for (let v = current; v < upTo; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v])
      db.pragma(`user_version = ${v + 1}`)
    })()
  }
}
