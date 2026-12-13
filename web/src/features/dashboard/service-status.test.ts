import { describe, expect, it } from "vitest";
import { ApiError } from "@/api/client";
import {
  backendHealthLabel,
  databaseReadinessLabel,
  overallServiceStatus,
  serviceStatusDetail,
} from "./service-status";

const success = { isFetching: false, isSuccess: true, isError: false };
const pending = { isFetching: true, isSuccess: false, isError: false };
const failed = (error: unknown) => ({ isFetching: false, isSuccess: false, isError: true, error });

describe("service status interpretation", () => {
  it("reports ready only when the readiness check succeeds", () => {
    expect(overallServiceStatus(failed(new TypeError("offline")), success)).toBe("Ready");
    expect(databaseReadinessLabel(success)).toBe("Ready");
  });

  it("reports degradation only for an actual HTTP 503 readiness response", () => {
    const databaseUnavailable = failed(
      new ApiError("unavailable", "safe message", { status: 503 }),
    );
    expect(overallServiceStatus(success, databaseUnavailable)).toBe("Degraded");
    expect(databaseReadinessLabel(databaseUnavailable)).toBe("Not ready");
  });

  it("distinguishes failed readiness requests from database unavailability", () => {
    const networkFailure = failed(new TypeError("socket details"));
    expect(overallServiceStatus(success, networkFailure)).toBe("Status check failed");
    expect(databaseReadinessLabel(networkFailure)).toBe("Status unavailable");
    expect(serviceStatusDetail("Status check failed")).toContain("not confirmed");
  });

  it("reports unreachable only when both status requests fail at the network layer", () => {
    const networkFailure = failed(new TypeError("offline"));
    expect(overallServiceStatus(networkFailure, networkFailure)).toBe("Unreachable");
    expect(backendHealthLabel(networkFailure)).toBe("Unreachable");
  });

  it("does not call an HTTP status error unreachable", () => {
    const serverError = failed(new ApiError("server_error", "safe message", { status: 500 }));
    expect(backendHealthLabel(serverError)).toBe("Status request failed");
    expect(overallServiceStatus(serverError, serverError)).toBe("Status check failed");
  });

  it("keeps pending and unchecked states explicit", () => {
    const unchecked = { isFetching: false, isSuccess: false, isError: false };
    expect(overallServiceStatus(pending, pending)).toBe("Checking");
    expect(overallServiceStatus(unchecked, unchecked)).toBe("Unknown");
  });
});
