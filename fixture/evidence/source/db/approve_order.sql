-- Records one approver's decision on a submitted order.
-- An order over the threshold needs a second approval from a different approver.
CREATE OR REPLACE FUNCTION approve_order(
    p_order_id BIGINT,
    p_approver VARCHAR,
    p_decision VARCHAR,
    p_comment  VARCHAR DEFAULT NULL
) RETURNS VARCHAR AS $$
DECLARE
    v_order            purchase_order%ROWTYPE;
    v_threshold        CONSTANT NUMERIC := 5000.00;
    v_required         INTEGER;
    v_existing         INTEGER;
    v_first_approver   VARCHAR;
BEGIN
    SELECT * INTO v_order FROM purchase_order WHERE id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Order % does not exist', p_order_id;
    END IF;
    IF v_order.status <> 'SUBMITTED' THEN
        RAISE EXCEPTION 'Order % is % and cannot be decided', v_order.order_number, v_order.status;
    END IF;
    IF v_order.requested_by = p_approver THEN
        RAISE EXCEPTION 'Approver % requested order %', p_approver, v_order.order_number;
    END IF;

    SELECT count(*) INTO v_existing FROM approval WHERE order_id = p_order_id;

    IF p_decision = 'REJECTED' THEN
        INSERT INTO approval (order_id, approver, approval_level, decision, comment)
        VALUES (p_order_id, p_approver,
                CASE WHEN v_existing = 0 THEN 'FIRST' ELSE 'SECOND' END,
                'REJECTED', p_comment);
        UPDATE purchase_order SET status = 'REJECTED' WHERE id = p_order_id;
        RETURN 'REJECTED';
    END IF;

    v_required := CASE WHEN v_order.total_amount > v_threshold THEN 2 ELSE 1 END;

    IF v_existing > 0 THEN
        SELECT approver INTO v_first_approver FROM approval
            WHERE order_id = p_order_id AND approval_level = 'FIRST';
        IF v_first_approver = p_approver THEN
            RAISE EXCEPTION 'Order % needs a second, different approver', v_order.order_number;
        END IF;
    END IF;

    INSERT INTO approval (order_id, approver, approval_level, decision, comment)
    VALUES (p_order_id, p_approver,
            CASE WHEN v_existing = 0 THEN 'FIRST' ELSE 'SECOND' END,
            'APPROVED', p_comment);

    IF v_existing + 1 >= v_required THEN
        UPDATE purchase_order SET status = 'APPROVED' WHERE id = p_order_id;
        RETURN 'APPROVED';
    END IF;
    RETURN 'SUBMITTED';
END;
$$ LANGUAGE plpgsql;
