import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { ApiError } from "@/api/client";
import { ThemeProvider } from "@/components/shared/theme-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider } from "@/features/auth/auth-provider";
import { InteractionProvider } from "@/features/interactions/interaction-provider";

export function AppProviders({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            refetchOnWindowFocus: false,
            retry: (failureCount, error) => {
              if (
                error instanceof ApiError &&
                error.kind !== "network" &&
                error.kind !== "timeout" &&
                error.kind !== "unavailable"
              ) {
                return false;
              }
              return failureCount < 1;
            },
          },
          mutations: { retry: 0 },
        },
      }),
  );
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <InteractionProvider>
            <TooltipProvider>{children}</TooltipProvider>
          </InteractionProvider>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
