from fastapi import Request

from backend.app.agent.service import AgentService
from backend.app.db.session import Database


def database(request: Request) -> Database:
    return request.app.state.database


def agent_service(request: Request) -> AgentService:
    return AgentService(request.app.state.settings, request.app.state.database,
                        provider=request.app.state.agent_provider,
                        policy_provider=request.app.state.embedding_provider)
