# 0001. Approval threshold for purchase orders

Status: Accepted

Brightwater Trading, decision record for Brightwater Orders. The company and every name here are invented.

## Decision

Every order needs one approval. An order whose total is over 5,000.00 GBP needs a second approval from a different approver.

## Implementation

`ApprovalService.java` gives the number of approvals that an order needs, and passes each decision to the `approve_order` function.
`approve_order.sql` counts the approvals, checks each approver and records each approval in the database.
