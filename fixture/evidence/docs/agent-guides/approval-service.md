# Agent guide: approval service

Written for agents, not for people. It summarises where the approval code lives so that an agent can find it quickly. It is not documentation of Brightwater Orders.

- `ApprovalController` serves the approval queue and posts each decision.
- `ApprovalService` builds the queue and passes each decision to the `approve_order` database function.
- The threshold of 5,000.00 GBP appears in both `ApprovalService` and `approve_order`.
- The template is `templates/approvals/queue.html`.
