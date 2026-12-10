from langsmith import tracing_context

from backend.app.agent.contracts import AgentResult, TrustedCustomerContext
from backend.app.agent.graph import build_graph
from backend.app.agent.nodes import AgentNodes
from backend.app.agent.openai_provider import OpenAIProvider
from backend.app.agent.provider import ModelProvider
from backend.app.agent.state import initialize_state
from backend.app.agent.tool_execution import ToolExecutor
from backend.app.core.config import Settings
from backend.app.db.session import Database


class AgentService:
    """Execute an isolated, bounded run with application-supplied customer identity."""

    def __init__(self, settings: Settings, database: Database, provider: ModelProvider | None = None,
                 *, policy_provider=None) -> None:
        self.settings = settings
        model = provider if provider is not None else OpenAIProvider(settings)
        self._graph = build_graph(AgentNodes(
            settings, model, ToolExecutor(database, settings=settings, policy_provider=policy_provider),
        ))

    async def run(self, request: str, *, trusted_context: TrustedCustomerContext) -> AgentResult:
        initial = initialize_state(request, trusted_context, self.settings.AGENT_TIMEOUT_SECONDS)
        # State contains trusted approvals, which stay inside the application.
        with tracing_context(enabled=False, parent=False):
            state = await self._graph.ainvoke(
                initial, config={"recursion_limit": 4 * self.settings.AGENT_MAX_ITERATIONS + 10},
            )
        return AgentResult(
            execution_id=state["execution_id"], status=state["status"], objective=state["objective"],
            final_response=state["final_response"], iterations=state["iterations"], tool_calls=state["tool_calls"],
            history=state["history"], observations=state["observations"], errors=state["errors"],
            approval_request=state["approval_request"],
        )
