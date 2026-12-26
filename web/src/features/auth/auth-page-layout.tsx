import type { CSSProperties, ReactNode } from "react";
import { BrandMark } from "@/components/shared/brand-mark";
import { ThemeSwitcher } from "@/components/shared/theme-switcher";

function Wordmark({ compact = false }: { compact?: boolean }) {
  return (
    <div className="inline-flex items-center gap-2.5">
      {compact ? <WovenX compact /> : <BrandMark label={false} className="[&_svg]:size-7" />}
      <span className="text-lg font-semibold tracking-[-0.05em]">X-Factor</span>
    </div>
  );
}

// Two sets of strokes weave the same letterform as the navigation mark.
function WovenX({ compact = false }: { compact?: boolean }) {
  // Keep the same silhouette with fewer, heavier strands at phone sizes.
  const count = compact ? 8 : 32;
  return (
    <svg
      viewBox="0 0 480 400"
      fill="none"
      aria-hidden="true"
      className={compact ? "size-7" : "w-[77%] max-w-[38rem]"}
    >
      <g stroke="currentColor" strokeWidth={compact ? 10 : 1.3}>
        {Array.from({ length: count }, (_, i) => {
          const strand = (i * 31) / (count - 1);
          const x = 37 + strand * 4.2;
          const upper = (480 - x - 167 - 14) / 2;
          const lower = (480 - x - 37 + 14) / 2;
          const slope = 336 / 275;
          return (
            <g key={i} className="woven-strand" style={{ "--strand": strand } as CSSProperties}>
              <path pathLength="1" d={`M${x} 32 l275 336`} />
              <path pathLength="1" d={`M${480 - x} 32 l-${lower} ${lower * slope}`} />
              <path
                pathLength="1"
                d={`M${205 - x} 368 L${480 - x - upper} ${32 + upper * slope}`}
              />
            </g>
          );
        })}
      </g>
    </svg>
  );
}

export function AuthPageLayout({ children }: { children: ReactNode }) {
  return (
    <main className="grid min-h-dvh min-w-0 bg-background text-foreground lg:grid-cols-[minmax(0,0.93fr)_minmax(0,1.07fr)]">
      <div className="m-3 mr-0 hidden min-w-0 grid-rows-[auto_1fr_auto] rounded-[10px] bg-[#151517] p-10 text-[#fafafa] lg:grid">
        <Wordmark />
        <div className="grid place-items-center py-10 text-[#e4e4e7]">
          <WovenX />
        </div>
        <span className="text-xs text-[#a1a1aa]">&copy; {new Date().getFullYear()} X-Factor</span>
      </div>
      <div className="grid min-w-0 grid-rows-[auto_1fr_auto]">
        <header className="flex items-center justify-between gap-2 p-5 sm:p-8 lg:justify-end">
          <div className="lg:hidden">
            <Wordmark compact />
          </div>
          <ThemeSwitcher compact />
        </header>
        <div className="grid min-w-0 place-items-center px-6 py-8">
          <section className="auth-panel grid w-full max-w-[23rem] min-w-0 gap-6">
            {children}
          </section>
        </div>
        <footer className="grid min-h-16 place-items-center text-xs text-muted-foreground sm:min-h-24">
          <span className="lg:hidden">&copy; {new Date().getFullYear()} X-Factor</span>
        </footer>
      </div>
    </main>
  );
}
