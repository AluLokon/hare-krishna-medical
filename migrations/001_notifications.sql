ALTER TABLE orders ADD COLUMN IF NOT EXISTS admin_note TEXT, ADD COLUMN IF NOT EXISTS note_at TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS notifications (
  id BIGSERIAL PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  notification_type VARCHAR(40) NOT NULL,
  message TEXT NOT NULL,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS notifications_unread_idx ON notifications(customer_id, is_read, created_at DESC);
CREATE OR REPLACE FUNCTION notify_order_change() RETURNS trigger AS $$
DECLARE t TEXT; m TEXT;
BEGIN
  IF NEW.customer_id IS NULL THEN RETURN NEW; END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    t := NEW.status;
    m := CASE NEW.status WHEN 'confirmed' THEN 'Your order is confirmed.'
      WHEN 'dispatched' THEN 'Your order is out for delivery.'
      WHEN 'delivered' THEN 'Your order has been delivered.'
      WHEN 'cancelled' THEN 'Your order has been cancelled.'
      ELSE 'Your order status is now ' || NEW.status || '.' END;
  ELSIF NEW.prescription_status IS DISTINCT FROM OLD.prescription_status THEN
    t := 'prescription';
    m := 'Prescription update: ' || replace(COALESCE(NEW.prescription_status,'updated'),'_',' ') || '.';
  END IF;
  IF m IS NOT NULL THEN
    INSERT INTO notifications(customer_id,order_id,notification_type,message) VALUES (NEW.customer_id,NEW.id,t,m);
  END IF;
  IF NEW.admin_note IS DISTINCT FROM OLD.admin_note AND NEW.admin_note IS NOT NULL THEN
    INSERT INTO notifications(customer_id,order_id,notification_type,message) VALUES (NEW.customer_id,NEW.id,'message',NEW.admin_note);
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS orders_notify ON orders;
CREATE TRIGGER orders_notify AFTER UPDATE ON orders FOR EACH ROW EXECUTE FUNCTION notify_order_change();

-- Cancelling an order returns its stock (once); cancelled orders stay cancelled
CREATE OR REPLACE FUNCTION restock_cancelled() RETURNS trigger AS $$
BEGIN
  IF OLD.status = 'cancelled' AND NEW.status IS DISTINCT FROM 'cancelled' THEN
    RAISE EXCEPTION 'A cancelled order cannot be reopened. Place a new order.';
  END IF;
  IF NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled' THEN
    UPDATE medicines m SET stock = m.stock + i.qty
    FROM (SELECT (x->>'id')::int AS id, SUM((x->>'qty')::int) AS qty
          FROM jsonb_array_elements(NEW.items::jsonb) x GROUP BY 1) i
    WHERE m.id = i.id;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS orders_restock ON orders;
CREATE TRIGGER orders_restock BEFORE UPDATE ON orders FOR EACH ROW EXECUTE FUNCTION restock_cancelled();
