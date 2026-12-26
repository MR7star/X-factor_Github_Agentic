# X-Factor

X-Factor is a support workspace for customer issues involving orders, stock, and payments. A customer describes a problem in plain language. X-Factor checks the order, looks up the relevant policy, and shows what can happen next. If an action needs approval, the app records who decided, what was approved, and whether the action worked.

**Example:** A customer reports a damaged headset. X-Factor finds the order and checks the replacement policy and available stock. If the request is eligible, an assigned approver reviews it. After approval, the customer resumes the request. The app reserves stock and independently checks that the reservation was saved.

[See the app](#app-preview) · [Follow the replacement workflow](#how-a-request-works) · [Run the demo](#run-the-demo) · [See the architecture](#how-its-built)

## App preview

These dashboards use fictional demo data with the same production build as the deployed app.

### Replacement request demo

In 14 seconds, follow a fictional replacement from customer submission to human approval, customer resume, and independent verification.

![Customer submits a replacement request, an approver approves it, and the customer resumes and opens the verified reservation evidence](docs/media/replacement-workflow.gif)

### Simulated refund demo

The replacement demo reserves one item. In this 16-second refund demo, the approver reviews the exact amount of **19.98** against the payment. The customer resumes the request, checks the verified amount, and finds the record in **My Refunds**. Stock stays unchanged and no money moves.

![Customer requests a simulated refund, an approver reviews the payment and approves 19.98, and the customer resumes, checks verification, and opens My Refunds](docs/media/refund-workflow.gif)

### Rejected request demo

In this 12-second demo, the approver rejects a proposed replacement and records a reason. The customer sees **Escalated**, the recorded rejection, and a disabled **Resume execution** button. No stock is reserved, and the record shows no independent verification attempt.

![Approver rejects a replacement request; the customer sees the escalated execution, recorded rejection, and disabled Resume execution button](docs/media/rejection-workflow.gif)

### Customer dashboard

Start a request, track its status, and review recent orders.

![X-Factor customer dashboard showing recent requests, order summaries, and a New Resolution Request button](docs/media/customer-workspace.png)

<details>
<summary>See a completed replacement and its verification result</summary>

![Replacement execution record showing stock reserved, human approval granted, and independent verification passed](docs/media/verified-replacement.png)

</details>

### Approver dashboard

See requests waiting for a decision and open the approval inbox to review a proposed action.

![Approver dashboard showing a pending replacement reservation, its expiry, and a Review button](docs/media/approver-workspace.png)

### Administrator dashboard

Monitor service health, execution activity, and the distribution of request statuses.

![Administrator dashboard showing service readiness, workspace totals, an execution activity chart, and a status breakdown](docs/media/admin-workspace.png)

### Woven X on login and signup

The animation was captured from the deployed app.

![Woven X draws inward on the X-Factor login screen, followed by the signup screen](docs/media/woven-x.gif)

## How a request works

This diagram follows the replacement example. Some requests only need an answer. Others need more information or end because the requested action is ineligible.

```mermaid
flowchart TD
    Submit["Customer submits a request"] --> Check["X-Factor checks the order, stock and policy"]
    Check -->|Replacement eligible| Review{"Human approval?"}
    Check -->|More information needed or ineligible| Explain["Explain the outcome to the customer"]
    Review -->|Rejected, expired or cancelled| Stop["Record the outcome without reserving stock"]
    Review -->|Approved| Resume["Customer resumes the request"]
    Resume --> Reserve["Server rechecks eligibility and reserves stock"]
    Reserve --> Verify["Independently verify and show the audit trail"]
```

Approval records a decision. **The customer must resume** before an approved replacement can reserve stock. At resume, changed stock or policy can still block the replacement. An independent check reports whether the saved records confirm the action, fail the check, or leave the result inconclusive.

### What each person does

| Role | What they can do |
| --- | --- |
| **Customer** | Submit a request, view their own orders and request history, and resume an approved request or cancel an eligible one. |
| **Approver** | Review the exact action and approve or reject pending requests for assigned customers. |
| **Administrator** | Monitor the workspace, review enterprise records, and inspect approvals and evidence across customer accounts. |

Open **Execution History** to find a request, **Verification Center** to see what was independently checked, and **Audit Center** to follow the recorded events and decisions.

## Run the demo

The demo uses fictional records and runs locally with Docker. It needs no OpenAI or Gemini key. Refunds are simulated database operations.

Start Docker with the Linux engine running. With Python 3.12 installed, run these commands from the repository root in PowerShell on a **fresh demo project**:

```powershell
$env:AUTH_SIGNING_KEY = (python -c "import secrets; print(secrets.token_urlsafe(48))")
$env:EXECUTION_MODE = "DEMO"
$env:CUSTOMER_SIGNUP_MODE = "DEMO_ONLY"
docker compose -p xfactor-demo up -d --build --wait
```

Open [the local app](http://127.0.0.1:8080/). Startup creates the database schema, seeds fictional orders, and builds the demo policy index if the store is new. Keep the original signing key when reusing a project. [Deployment and backup guide](docs/DEPLOYMENT.md)

### Try a workflow

- **Try signup.** Use **Sign up** to create a customer account with an empty workspace. You’ll return to login to sign in with your new password.
- **Try a replacement.** Provision the seeded River customer and an approver assigned to River using the [account setup commands](docs/DEPLOYMENT.md#fictional-accounts). Demo orders belong to the seeded customer. Submit the following through **New Resolution** as River:

  > A damaged product needs replacement on DEMO-ORDER-REPLACE.

  Review the proposed replacement as the approver in **Human Approval Center**. Then sign back in as River, open the same request, and select **Resume execution**. Check the resulting entry in **Verification Center** and **Audit Center**. [Step-by-step demo guide](docs/DEMO_GUIDE.md)

## How it’s built

```mermaid
flowchart TD
    User["Customer, approver or administrator"] --> Web["React workspace via Nginx"]
    Web --> API["FastAPI checks access and coordinates services"]
    API --> Agent["LangGraph plans the next step"]
    Agent --> Search["Policy search"]
    Search --> Index[("FAISS index")]
    API --> Services["Business actions, approval and verification"]
    Services --> DB[("SQLite business records and audit history")]
```

FastAPI controls access and checks business rules before any action. The agent can use passages from the FAISS search index as evidence. SQLite holds the source policies, business records, execution history, and verification results. The two Docker services share a local application network, with only the React proxy published to the host.

| Mode | How it works |
| --- | --- |
| **DEMO** | Deterministic reasoning and local test embeddings. Suitable for the fictional walkthrough. |
| **LIVE** | OpenAI or Gemini requires server credentials, a compatible policy index, and separate connectivity checks before use. |

## Developer guide

- [Architecture and data model](docs/ARCHITECTURE.md)
- [Deployment, account provisioning, and backups](docs/DEPLOYMENT.md)
- [API routes](docs/API.md) and [React workspace setup](web/README.md)
- [Testing](docs/TESTING.md) and [end-to-end verification](docs/END_TO_END_VERIFICATION.md)
- [Security and deployment limits](docs/SECURITY.md)

The last complete local regression run recorded **278 backend tests**, **257 frontend unit tests**, and **85 browser tests**. The subsequent login and signup animation update was checked with 26 authentication tests and local Docker browser checks.

The React application lives in [web/](web/), the backend in [backend/app/](backend/app/), and database migrations in [alembic/](alembic/). The original hackathon CLI remains available through `main.py`, alongside the legacy Streamlit code.

<details>
<summary>Run the development servers without Docker</summary>

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --require-hashes -r requirements.lock
python -m pip install --no-deps -e .
npm --prefix web ci
$env:EXECUTION_MODE = "DEMO"
$env:AUTH_SIGNING_KEY = (python -c "import secrets; print(secrets.token_urlsafe(48))")
python -m alembic upgrade head
python -m backend.seed_demo
python -m backend.policy_ingest --provider fake
```

Run `uvicorn backend.app.main:app --reload --port 8000` and `npm --prefix web run dev` in separate terminals. The Vite development proxy serves same-origin `/api` and `/health` requests.

</details>
