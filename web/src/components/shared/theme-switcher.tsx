import { Moon, Monitor, Sun } from "lucide-react";
import { useTheme, type ThemePreference } from "@/components/shared/theme-provider";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const options = {
  dark: { label: "Dark", icon: Moon },
  light: { label: "Light", icon: Sun },
  system: { label: "System", icon: Monitor },
} satisfies Record<ThemePreference, { label: string; icon: typeof Sun }>;

export function ThemeSwitcher({ compact = false }: { compact?: boolean }) {
  const { theme, setTheme } = useTheme();
  const { label, icon: ThemeIcon } = options[theme];
  return (
    <div className="flex items-center gap-3">
      <Label className={compact ? "sr-only" : "hidden sm:inline"} htmlFor="theme-choice">
        Appearance
      </Label>
      <Select value={theme} onValueChange={(value) => setTheme(value as ThemePreference)}>
        <SelectTrigger
          id="theme-choice"
          aria-label="Color theme"
          className={
            compact
              ? "h-10 w-24 gap-1 border-transparent bg-transparent px-2 text-xs shadow-none hover:bg-accent sm:h-8 sm:w-24"
              : "w-36"
          }
        >
          <SelectValue>
            <span className="flex items-center gap-1.5 whitespace-nowrap sm:gap-2">
              <ThemeIcon aria-hidden="true" className="size-3.5 shrink-0 sm:size-4" />
              {label}
            </span>
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {Object.entries(options).map(([value, { label, icon: Icon }]) => (
            <SelectItem value={value} key={value}>
              <Icon aria-hidden="true" className="mr-2 size-4" />
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
