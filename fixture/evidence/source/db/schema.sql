CREATE TABLE purchase_order (
    id              BIGSERIAL PRIMARY KEY,
    order_number    VARCHAR(20)    NOT NULL UNIQUE,
    supplier_name   VARCHAR(120)   NOT NULL,
    requested_by    VARCHAR(80)    NOT NULL,
    cost_centre     VARCHAR(20)    NOT NULL,
    total_amount    NUMERIC(12, 2) NOT NULL DEFAULT 0,
    status          VARCHAR(20)    NOT NULL DEFAULT 'DRAFT'
                    CHECK (status IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED')),
    created_at      TIMESTAMP      NOT NULL DEFAULT now()
);

CREATE TABLE order_line (
    id              BIGSERIAL PRIMARY KEY,
    order_id        BIGINT         NOT NULL REFERENCES purchase_order (id) ON DELETE CASCADE,
    line_number     INTEGER        NOT NULL,
    description     VARCHAR(200)   NOT NULL,
    quantity        INTEGER        NOT NULL CHECK (quantity > 0),
    unit_price      NUMERIC(12, 2) NOT NULL CHECK (unit_price >= 0),
    UNIQUE (order_id, line_number)
);

CREATE TABLE approval (
    id              BIGSERIAL PRIMARY KEY,
    order_id        BIGINT         NOT NULL REFERENCES purchase_order (id),
    approver        VARCHAR(80)    NOT NULL,
    approval_level  VARCHAR(10)    NOT NULL CHECK (approval_level IN ('FIRST', 'SECOND')),
    decision        VARCHAR(10)    NOT NULL CHECK (decision IN ('APPROVED', 'REJECTED')),
    comment         VARCHAR(400),
    decided_at      TIMESTAMP      NOT NULL DEFAULT now(),
    UNIQUE (order_id, approval_level)
);

CREATE TABLE order_audit (
    id              BIGSERIAL PRIMARY KEY,
    order_id        BIGINT         NOT NULL,
    old_status      VARCHAR(20),
    new_status      VARCHAR(20)    NOT NULL,
    changed_by      VARCHAR(80)    NOT NULL,
    changed_at      TIMESTAMP      NOT NULL DEFAULT now()
);

CREATE INDEX idx_order_line_order ON order_line (order_id);
CREATE INDEX idx_approval_order ON approval (order_id);
CREATE INDEX idx_order_audit_order ON order_audit (order_id);
