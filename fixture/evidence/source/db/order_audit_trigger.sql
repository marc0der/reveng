CREATE OR REPLACE FUNCTION record_order_status_change() RETURNS TRIGGER AS $$
BEGIN
    IF NEW.status IS DISTINCT FROM OLD.status THEN
        INSERT INTO order_audit (order_id, old_status, new_status, changed_by)
        VALUES (NEW.id, OLD.status, NEW.status, current_user);
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_order_status_audit
    AFTER UPDATE OF status ON purchase_order
    FOR EACH ROW
    EXECUTE FUNCTION record_order_status_change();
