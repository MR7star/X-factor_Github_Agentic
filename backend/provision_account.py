"""Create a login using operator-supplied credentials after migrations and demo seed."""
import argparse
from getpass import getpass
from uuid import UUID

from sqlalchemy import select

from backend.app.auth.security import hash_password
from backend.app.core.config import get_settings
from backend.app.db.session import Database
from backend.app.models import AppUser, Customer


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--email", required=True)
    parser.add_argument("--password", help="At least 12 characters; omit to enter it without echoing.")
    parser.add_argument("--role", required=True, choices=("CUSTOMER", "APPROVER", "ADMIN"))
    parser.add_argument("--customer-id", type=UUID, help="Required for CUSTOMER accounts.")
    parser.add_argument("--scope-customer-id", type=UUID, action="append", default=[],
                        help="Repeat to grant APPROVER scope for multiple customers.")
    args = parser.parse_args()
    email = args.email.strip().lower()
    if args.role == "CUSTOMER" and args.customer_id is None:
        parser.error("--customer-id is required for CUSTOMER accounts.")
    if args.role == "APPROVER" and not args.scope_customer_id:
        parser.error("At least one --scope-customer-id is required for APPROVER accounts.")
    if args.role != "CUSTOMER" and args.customer_id is not None:
        parser.error("--customer-id is only valid for CUSTOMER accounts.")
    if args.role != "APPROVER" and args.scope_customer_id:
        parser.error("--scope-customer-id is only valid for APPROVER accounts.")
    password = args.password if args.password is not None else getpass("Password (12+ characters): ")
    db = Database(get_settings().DATABASE_URL)
    try:
        with db.session() as session, session.begin():
            if session.scalar(select(AppUser.id).where(AppUser.email == email)):
                parser.error("An account with this email already exists.")
            customer = session.get(Customer, args.customer_id) if args.customer_id else None
            if args.role == "CUSTOMER" and customer is None:
                parser.error("The requested customer record does not exist.")
            scopes = [session.get(Customer, cid) for cid in args.scope_customer_id]
            if any(scope is None for scope in scopes):
                parser.error("One or more approver scope customer IDs do not exist.")
            user = AppUser(email=email, password_hash=hash_password(password), role=args.role,
                           customer_id=args.customer_id)
            user.scopes = [scope for scope in scopes if scope is not None]
            session.add(user)
            session.flush()
            print(f"Provisioned {args.role} account {user.id} for {email}.")
    finally:
        db.dispose()


if __name__ == "__main__":
    main()
