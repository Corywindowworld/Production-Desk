CREATE TABLE IF NOT EXISTS production.inventory_trim_checkouts (
  id uuid PRIMARY KEY,
  receipt_number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  payload jsonb NOT NULL
);

ALTER TABLE production.inventory_trim_checkouts ENABLE ROW LEVEL SECURITY;
