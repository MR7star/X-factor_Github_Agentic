import type { RuntimeInfoResponse } from "@/api/generated";

export function RuntimeInfoPanel({
  loading,
  error,
  data,
}: {
  loading: boolean;
  error: boolean;
  data?: RuntimeInfoResponse;
}) {
  if (loading) return <>Loading runtime status</>;
  if (error || !data) return <>Runtime status unavailable</>;

  const providerName = (provider: RuntimeInfoResponse["reasoning_provider"]) =>
    ({ demo: "Demo", fake: "Fake", openai: "OpenAI", gemini: "Gemini", unknown: "Unknown" })[
      provider
    ];
  const readable = (value: string) =>
    value.replaceAll("_", " ").replace(/^\w/, (character) => character.toUpperCase());

  return (
    <>
      <p>
        Execution mode: {data.execution_mode === "DEMO" ? "Simulation (DEMO)" : "LIVE selected"}
      </p>
      <p className="break-words">
        Reasoning: {providerName(data.reasoning_provider)} /{" "}
        <span className="break-all">{data.reasoning_model}</span>
      </p>
      <p>
        Reasoning credentials: {readable(data.reasoning_configuration)}. Connectivity:{" "}
        {readable(data.reasoning_connectivity)}.
      </p>
      <p className="break-words">
        Embeddings: {providerName(data.embedding_provider)} /{" "}
        <span className="break-all">{data.embedding_model}</span>
        {data.embedding_dimension === null
          ? " · dimension not reported"
          : ` · ${data.embedding_dimension} dimensions`}
      </p>
      <p>
        Embedding credentials: {readable(data.embedding_configuration)}. Connectivity:{" "}
        {readable(data.embedding_connectivity)}.
      </p>
      <p>Agent execution: {readable(data.agent_execution_status)}.</p>
      {data.execution_mode === "LIVE" && (
        <p>Provider connectivity, quota, and successful execution are not tested here.</p>
      )}
    </>
  );
}
