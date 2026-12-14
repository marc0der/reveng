# Approval policy

Brightwater Trading, internal policy for purchase orders. The company and every name here are invented.

## Roles

| Role | May do |
|------|--------|
| Requester | Create, edit and submit their own draft orders |
| Approver | Approve or reject submitted orders that they did not request |
| Administrator | Correct data directly in the database; no screen exists for this |

## Order statuses

| Status | Meaning |
|--------|---------|
| `DRAFT` | The requester is still editing the order |
| `SUBMITTED` | The order waits in the approval queue |
| `APPROVED` | The order holds every approval its total requires |
| `REJECTED` | An approver rejected the order; it is final |

A draft becomes `SUBMITTED` when the requester submits it. A submitted order becomes `APPROVED` or `REJECTED`. No other transition is allowed.

## Approval thresholds

| Order total (GBP) | Approvals required |
|-------------------|--------------------|
| Up to and including 5,000.00 | 1 |
| Over 5,000.00 | 2, from two different approvers |

- An approver never approves an order that they requested.
- One rejection ends the approval, whatever approvals the order already holds.
- The first approval is level `FIRST` and the second is level `SECOND`.

## Audit

Every change of order status is recorded with the time and the database user who made it.
