# Fictional data and demonstration walkthrough

All seeded records are synthetic. The repeatable `backend.seed_demo` command inserts deterministic UUID records only when absent and does not overwrite prior demo operations.

## Gemini demonstration isolation

Keep Gemini's embedding space separate from existing demo/OpenAI data. Configure `EXECUTION_MODE=LIVE`, `AI_PROVIDER=gemini`, `EMBEDDING_PROVIDER=gemini`, and Gemini credentials/models. Use a separate database and index:

```env
DATABASE_URL=sqlite:///./data/xfactor-gemini.db
POLICY_INDEX_DIRECTORY=./data/policy-index-gemini
```

Then run `python -m alembic upgrade head`, `python -m backend.seed_demo`, and `python -m backend.policy_ingest --provider gemini`. Ingestion makes embedding API calls and is never automatic at startup. Use only fictional data.

## Scenarios

| Scenario | Seeded account | Expected use |
|---|---|---|
| `DEMO-ORDER-REPLACE` | River Example | Damaged headset, stock available, approval required before reservation |
| `DEMO-ORDER-OOS` | River Example | Damaged cable, no stock, separate refund eligibility and approval |
| `DEMO-ORDER-REFUND` | Avery Example | Full simulated refund scenario |
| `DEMO-ORDER-PARTIAL` | Avery Example | Partial refund balance scenario |

The UUIDs are stable within the demo seed implementation and can be printed without accessing user data:

```powershell
python -c "from backend.seed_demo import DEMO_CUSTOMER_IDS; print('River:', DEMO_CUSTOMER_IDS[0]); print('Avery:', DEMO_CUSTOMER_IDS[1])"
```

After applying migrations, running the idempotent seed, and ingesting the policy directory with fake embeddings, provision a customer bound to River's UUID and an approver scoped to River and Avery. Provisioner passwords are entered interactively. No user account is created automatically.

## Approval and verification flow

1. Sign in as `river@example.test` and submit: `A damaged product needs replacement on DEMO-ORDER-REPLACE.`
2. Confirm the execution pauses and exposes the exact approval status.
3. Sign in as the scoped reviewer. Review operation, amount/quantity, customer, expiry, and policy references; approve or reject with a reason.
4. Sign back in as River. For an approved request, resume it from the workspace.
5. Confirm the operation status and final response; open Verification & audit and confirm `VERIFIED` plus the ordered timeline.
6. Repeat with `DEMO-ORDER-OOS` to see a distinct refund approval. Rejecting it should not change the payment; approving and resuming records a simulated refund and is independently verified.

If an operation is rejected, cancelled, expired, or unavailable, it must not be presented as completed or verified. Data belongs to local demo database volumes; reset only by deliberately removing the named volume after confirming that its contents are disposable.
