---
policy_id: DEMO-REPLACE-001
title: Demonstration Replacement Eligibility
version: 1.0
effective_date: 2026-01-01
category: replacement
active: true
---
# Fictional demonstration policy

This fictional policy describes demonstration handling. It does not ship goods or authorize
inventory changes. The application independently checks ownership, delivery, quantities, and stock.

## Damaged and defective products

Customers reporting a damaged or defective product may request a replacement after delivery. The
current schema does not record defect evidence or delivery dates, so those facts require clarification
or human review when they affect eligibility.

## Replacement quantity

Replacement quantity cannot exceed the eligible purchased quantity after prior replacements. Only
delivered orders and order items belonging to the authenticated customer can be considered.

## Out-of-stock fallback

If replacement stock is unavailable, explain that a stock reservation cannot be made. The customer
may ask about a refund; refund eligibility and its separate exact trusted approval must then be
evaluated independently. Lack of replacement stock never creates a refund approval.

## Restricted operations

The demonstration records a stock reservation only. It does not create a shipment, return label, or
physical return. Do not promise dispatch or delivery dates.
