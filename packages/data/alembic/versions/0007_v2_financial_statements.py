"""V2 financial statements: per-ticker income statement, balance sheet, and cash flow.

Revision ID: 0007_v2_financial_statements
Revises: 0006_v2_query_indexes
Create Date: 2026-12-10
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0007_v2_financial_statements"
down_revision: str | None = "0006_v2_query_indexes"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "v2_financial_statements",
        sa.Column("symbol_code", sa.String(length=16), primary_key=True),
        sa.Column("statement_type", sa.String(length=32), primary_key=True),
        sa.Column("period", sa.Date(), primary_key=True),
        sa.Column("period_type", sa.String(length=16), primary_key=True),
        sa.Column("template_group", sa.String(length=16), nullable=False),
        sa.Column("items", sa.JSON(), nullable=False),
        sa.Column("source", sa.String(length=48), nullable=False),
        sa.Column("data_as_of", sa.Date(), nullable=False),
    )
    op.create_index(
        "ix_v2_financial_statements_lookup",
        "v2_financial_statements",
        ["symbol_code", "statement_type", "period_type", "period"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_v2_financial_statements_lookup", table_name="v2_financial_statements"
    )
    op.drop_table("v2_financial_statements")
