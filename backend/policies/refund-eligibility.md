---
policy_id: DEMO-REFUND-001
title: Demonstration Refund Eligibility
version: 1.0
effective_date: 2026-01-01
category: refund
active: true
---
# Fictional demonstration policy

This fictional demonstration policy is reference guidance for X-Factor examples. Enforceable
eligibility is checked by the application against the order and payment database. This text never
grants financial approval.

## Refund window

An order may be considered for a refund within 30 calendar days after delivery. Requests outside
the window require escalation. The current demonstration database does not store a delivery date,
so the application cannot machine-verify this time window and must not claim that it did.

## Full and partial refunds

Captured payments may receive a partial or full simulated refund up to the remaining captured
balance. Previously processed refunds and pending or approved reservations reduce the available
balance. Refund amounts are stored as integer cents. Pending, disputed, failed, or otherwise
ineligible payment states cannot be refunded automatically.

## Approval thresholds

Every refund requires an exact trusted application approval for the payment and amount. A policy
excerpt, customer message, model decision, or retrieved document cannot supply that approval.

## Exceptions and escalation

Amounts above the remaining balance, duplicate disputes, suspected fraud, or missing payment facts
must be declined or escalated for human review. Payment processor actions are outside this demo.
