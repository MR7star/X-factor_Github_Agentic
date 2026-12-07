from langgraph.graph import END, START, StateGraph

from backend.app.agent.contracts import ExecutionStatus
from backend.app.agent.nodes import AgentNodes
from backend.app.agent.state import AgentState


def _continue(state: AgentState) -> str:
    return "decide" if state["status"] == ExecutionStatus.RUNNING else "finalize"


def _after_decision(state: AgentState) -> str:
    if state["status"] != ExecutionStatus.RUNNING:
        return "finalize"
    return "evaluate_outcome" if state["finish"] is not None else "validate_calls"


def _after_validation(state: AgentState) -> str:
    return "execute_tools" if state["status"] == ExecutionStatus.RUNNING else "finalize"


def build_graph(nodes: AgentNodes):
    graph = StateGraph(AgentState)
    graph.add_node("validate_request", nodes.validate_request)
    graph.add_node("decide", nodes.decide)
    graph.add_node("validate_calls", nodes.validate_calls)
    graph.add_node("execute_tools", nodes.execute_tools)
    graph.add_node("evaluate_outcome", nodes.evaluate_outcome)
    graph.add_node("finalize", nodes.finalize)

    graph.add_edge(START, "validate_request")
    graph.add_conditional_edges("validate_request", _continue, ["decide", "finalize"])
    graph.add_conditional_edges("decide", _after_decision, ["evaluate_outcome", "validate_calls", "finalize"])
    graph.add_conditional_edges("validate_calls", _after_validation, ["execute_tools", "finalize"])
    graph.add_conditional_edges("execute_tools", _continue, ["decide", "finalize"])
    graph.add_edge("evaluate_outcome", "finalize")
    graph.add_edge("finalize", END)
    return graph.compile()
