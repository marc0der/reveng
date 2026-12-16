# Agent guide: order service

Written for agents, not for people. It summarises where the order code lives so that an agent can find it quickly. It is not documentation of Brightwater Orders.

- `OrderController` serves the order list and the order detail screens, and handles submission.
- `PurchaseOrder` and `OrderLine` are the entities; `PurchaseOrderRepository` loads them.
- The templates are under `templates/orders/`.
- Status changes are written to `order_audit` by a database trigger, not by the application.
