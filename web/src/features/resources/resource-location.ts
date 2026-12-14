import { useSearchParams } from "react-router";

export function useResourceReference() {
  const [params, setParams] = useSearchParams();
  return { reference: params.get("id"), clearReference: () => setParams({}, { replace: true }) };
}
