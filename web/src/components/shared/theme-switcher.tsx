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

const options: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
  { value: "dark", label: "Dark", icon: Moon },
  { value: "light", label: "Light", icon: Sun },
  { value: "system", label: "System", icon: Monitor },
];

export function ThemeSwitcher() {
  const { theme, setTheme } = useTheme();
  return (
    <div className="flex items-center gap-3">
      <Label className="hidden sm:inline" htmlFor="theme-choice">
        Appearance
      </Label>
      <Select value={theme} onValueChange={(value) => setTheme(value as ThemePreference)}>
        <SelectTrigger id="theme-choice" aria-label="Color theme" className="w-36">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map(({ value, label, icon: Icon }) => (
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
