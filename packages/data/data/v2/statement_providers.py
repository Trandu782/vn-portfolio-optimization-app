"""Pluggable FinancialStatementProvider protocol and registry (V2).

Follows the repo's interface + registry extension pattern: adding a new financial
statement source (for example a live anonymous API adapter later) means one
adapter class plus one ``@statement_providers.register(...)`` entry.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from datetime import date
from pathlib import Path
from typing import Any, Protocol, runtime_checkable

from pydantic import BaseModel, Field

from core.registry import Registry
from data.v2.precompute_schemas import StatementRecord
from data.v2.tcbs_statements_import import parse_tcbs_statement_payload


@runtime_checkable
class FinancialStatementProvider(Protocol):
    """Publishes normalized financial statement records for one ticker."""

    id: str
    display_name: str

    def get_statements(
        self,
        ticker: str,
        *,
        sector: str | None = None,
        data_as_of: date | None = None,
    ) -> list[StatementRecord]:
        """Return all available statement records (IS/BS/CF, annual/quarter) for ``ticker``."""


statement_providers: Registry[FinancialStatementProvider] = Registry()


class TcbsMcpCacheParams(BaseModel):
    """Parameters for the local TCBS MCP statement cache adapter."""

    cache_dir: Path = Field(
        default=Path("data/cache/tcbs_statements"),
        description="Directory containing per-ticker {TICKER}.json TCBS statement dumps.",
    )


@statement_providers.register(
    id="tcbs_mcp_cache",
    name="TCBS MCP local cache",
    description="Reads locally cached TCBS MCP statement JSON dumps from disk.",
    parameter_schema=TcbsMcpCacheParams,
)
class TcbsMcpCacheStatementProvider:
    """Adapter reading locally cached TCBS MCP statement files."""

    id = "tcbs_mcp_cache"
    display_name = "TCBS MCP local cache"

    def __init__(self, params: Mapping[str, Any] | None = None) -> None:
        parsed = TcbsMcpCacheParams(**dict(params or {}))
        self.cache_dir = parsed.cache_dir

    def get_statements(
        self,
        ticker: str,
        *,
        sector: str | None = None,
        data_as_of: date | None = None,
    ) -> list[StatementRecord]:
        """Load and normalize ``{cache_dir}/{TICKER}.json`` for ``ticker``."""
        code = ticker.strip().upper()
        path = self.cache_dir / f"{code}.json"
        if not path.exists():
            return []
        payload = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(payload, Mapping):
            return []
        return parse_tcbs_statement_payload(
            payload,
            symbol=code,
            sector=sector,
            data_as_of=data_as_of,
            source="tcbs",
        )


def build_statement_provider(
    provider_id: str, params: Mapping[str, Any] | None = None
) -> FinancialStatementProvider:
    """Instantiate a registered statement provider by ``provider_id``."""
    cls = statement_providers.get(provider_id)
    return cls(params)  # type: ignore[call-arg]


__all__ = [
    "FinancialStatementProvider",
    "TcbsMcpCacheParams",
    "TcbsMcpCacheStatementProvider",
    "build_statement_provider",
    "statement_providers",
]
