import { useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  ArrowLeft,
  ArrowUpRight,
  Bell,
  Check,
  Command,
  Download,
  MoreHorizontal,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { Link } from "react-router";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { BrandMark } from "@/components/shared/brand-mark";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { ThemeSwitcher } from "@/components/shared/theme-switcher";

function Section({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-8 border-t border-border pt-8">
      <div className="mb-5">
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{description}</p>
      </div>
      {children}
    </section>
  );
}

export function DesignSystemPage() {
  const [dialogOpen, setDialogOpen] = useState(false);
  const reduceMotion = useReducedMotion();
  return (
    <main className="min-h-screen">
      <header className="sticky top-0 z-40 border-b border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/85">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4 px-4 py-3 sm:px-8">
          <div className="flex min-w-0 items-center gap-4">
            <Button variant="ghost" size="icon" asChild aria-label="Back to foundation home">
              <Link to="/">
                <ArrowLeft aria-hidden="true" />
              </Link>
            </Button>
            <Separator orientation="vertical" className="hidden h-8 sm:block" />
            <BrandMark className="hidden sm:inline-flex" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">Design system</p>
              <p className="hidden text-xs text-muted-foreground sm:block">
                Foundation components and tokens
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <ThemeSwitcher />
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  aria-label="Notifications"
                  variant="outline"
                  size="icon"
                  className="hidden sm:inline-flex"
                >
                  <Bell />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Notifications preview</TooltipContent>
            </Tooltip>
            <Avatar className="hidden sm:flex">
              <AvatarFallback>XF</AvatarFallback>
            </Avatar>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-[1440px] px-4 py-8 sm:px-8 sm:py-10">
        <motion.div
          initial={reduceMotion ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2 }}
          className="mb-10 flex flex-col justify-between gap-6 lg:flex-row lg:items-end"
        >
          <div className="max-w-2xl">
            <div className="mb-4 inline-flex items-center gap-2 text-xs font-medium uppercase tracking-[0.16em] text-primary">
              <Sparkles aria-hidden="true" className="size-4" />
              Development preview
            </div>
            <h1 className="text-3xl font-semibold tracking-[-0.035em] sm:text-4xl">
              A clear system for complex work.
            </h1>
            <p className="mt-3 max-w-xl text-sm leading-6 text-muted-foreground sm:text-base">
              X-Factor is an enterprise resolution platform. This preview demonstrates shared
              interface patterns and semantic design tokens.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge variant="neutral">Foundation only</Badge>
            <Badge variant="info">No live data</Badge>
            <Button variant="outline" size="sm">
              <Download aria-hidden="true" />
              Token reference
            </Button>
          </div>
        </motion.div>

        <div className="grid gap-10 xl:grid-cols-[minmax(0,1fr)_15rem]">
          <div className="min-w-0 space-y-10">
            <Section
              id="identity"
              title="Identity and type"
              description="An original geometric mark, restrained typography, and readable technical references."
            >
              <div className="grid gap-4 md:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardDescription>Product identity</CardDescription>
                    <CardTitle>Enterprise Resolution Platform</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <BrandMark className="rounded-xl border border-border bg-muted/40 p-4" />
                    <p className="mt-4 max-w-lg text-sm leading-6 text-muted-foreground">
                      Designed for accountable workflows, explicit human review, and outcomes that
                      can be checked.
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader>
                    <CardDescription>Type scale</CardDescription>
                    <CardTitle>Built for scanning</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <p className="text-2xl font-semibold tracking-tight">Page title · 24–30</p>
                    <p className="text-lg font-semibold">Section title · 18</p>
                    <p className="text-sm">Body text · 14</p>
                    <p className="text-xs text-muted-foreground">Supporting text · 12</p>
                    <p className="font-mono text-xs text-muted-foreground">
                      exec_8d31 · technical reference
                    </p>
                  </CardContent>
                </Card>
              </div>
            </Section>

            <Section
              id="tokens"
              title="Semantic tokens"
              description="Surface and status colors adapt to the selected light, dark, or system theme."
            >
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                {[
                  ["Canvas", "bg-background"],
                  ["Surface", "bg-card"],
                  ["Primary", "bg-primary"],
                  ["Secondary", "bg-secondary"],
                  ["Muted", "bg-muted"],
                  ["Success", "bg-success"],
                  ["Warning", "bg-warning"],
                  ["Information", "bg-information"],
                  ["Destructive", "bg-destructive"],
                  ["Border", "bg-border"],
                ].map(([name, color]) => (
                  <div
                    key={name}
                    className="flex items-center gap-3 rounded-lg border border-border bg-card p-3"
                  >
                    <span
                      aria-hidden="true"
                      className={`size-7 shrink-0 rounded-md border border-border ${color}`}
                    />
                    <span className="text-xs font-medium">{name}</span>
                  </div>
                ))}
              </div>
            </Section>

            <Section
              id="actions"
              title="Actions and controls"
              description="Visible labels, consistent focus treatment, and touch-friendly control sizes."
            >
              <Card>
                <CardContent className="flex flex-col gap-6 pt-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button>
                      <Plus />
                      Primary action
                    </Button>
                    <Button variant="secondary">Secondary</Button>
                    <Button variant="outline">Outline</Button>
                    <Button variant="ghost">Quiet action</Button>
                    <Button variant="destructive">Destructive</Button>
                    <Button size="icon" variant="outline" aria-label="Search">
                      <Search />
                    </Button>
                    <Button variant="link">Text link</Button>
                  </div>
                  <Separator />
                  <div className="grid gap-5 md:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="sample-search">Search field</Label>
                      <div className="relative">
                        <Search
                          aria-hidden="true"
                          className="absolute left-3 top-3 size-4 text-muted-foreground"
                        />
                        <Input
                          id="sample-search"
                          className="pl-9"
                          placeholder="Search by reference"
                        />
                        <kbd className="absolute right-3 top-2.5 hidden rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground sm:inline-flex">
                          <Command className="mr-1 size-3" />K
                        </kbd>
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="sample-select">Select control</Label>
                      <Select defaultValue="standard">
                        <SelectTrigger id="sample-select">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="standard">Standard review</SelectItem>
                          <SelectItem value="expanded">Expanded review</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
                      <DialogTrigger asChild>
                        <Button variant="outline">Open dialog</Button>
                      </DialogTrigger>
                      <DialogContent>
                        <DialogHeader>
                          <DialogTitle>Dialog pattern</DialogTitle>
                          <DialogDescription>
                            Accessible dialog with managed focus, Escape handling, and a labelled
                            close button.
                          </DialogDescription>
                        </DialogHeader>
                        <div className="rounded-lg border border-border bg-muted/40 p-4 text-sm text-muted-foreground">
                          This is an interface demonstration. No action will be submitted.
                        </div>
                        <div className="flex justify-end">
                          <Button onClick={() => setDialogOpen(false)}>Close preview</Button>
                        </div>
                      </DialogContent>
                    </Dialog>
                    <Sheet>
                      <SheetTrigger asChild>
                        <Button variant="outline">Open drawer</Button>
                      </SheetTrigger>
                      <SheetContent>
                        <SheetHeader>
                          <SheetTitle>Side panel</SheetTitle>
                          <SheetDescription>
                            Responsive drawer foundation with keyboard-managed focus.
                          </SheetDescription>
                        </SheetHeader>
                        <div className="mt-6 rounded-lg border border-border bg-muted/50 p-4 text-sm text-muted-foreground">
                          Useful for contextual details in a later application stage.
                        </div>
                      </SheetContent>
                    </Sheet>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="outline">
                          More actions
                          <MoreHorizontal />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start">
                        <DropdownMenuItem>
                          <SlidersHorizontal className="mr-2 size-4" />
                          Preferences
                        </DropdownMenuItem>
                        <DropdownMenuItem>
                          <ArrowUpRight className="mr-2 size-4" />
                          Open reference
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem disabled>Unavailable action</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </CardContent>
              </Card>
            </Section>

            <Section
              id="status"
              title="Status language"
              description="Backend status values use text and icons as well as color. Unknown values remain safe and legible."
            >
              <Card>
                <CardContent className="grid gap-5 pt-5 md:grid-cols-3">
                  <div className="space-y-3">
                    <h3 className="text-sm font-semibold">Execution</h3>
                    <div className="flex flex-wrap gap-2">
                      <StatusBadge kind="execution" status="RUNNING" />
                      <StatusBadge kind="execution" status="PAUSED_FOR_APPROVAL" />
                      <StatusBadge kind="execution" status="COMPLETED" />
                      <StatusBadge kind="execution" status="UNKNOWN_FUTURE" />
                    </div>
                  </div>
                  <div className="space-y-3">
                    <h3 className="text-sm font-semibold">Approval</h3>
                    <div className="flex flex-wrap gap-2">
                      <StatusBadge kind="approval" status="PENDING" />
                      <StatusBadge kind="approval" status="APPROVED" />
                      <StatusBadge kind="approval" status="REJECTED" />
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Approval does not itself complete a paused operation.
                    </p>
                  </div>
                  <div className="space-y-3">
                    <h3 className="text-sm font-semibold">Verification</h3>
                    <div className="flex flex-wrap gap-2">
                      <StatusBadge kind="verification" status="VERIFIED" />
                      <StatusBadge kind="verification" status="INCONCLUSIVE" />
                      <StatusBadge kind="verification" status="NOT_APPLICABLE" />
                    </div>
                  </div>
                </CardContent>
              </Card>
            </Section>

            <Section
              id="feedback"
              title="Feedback and states"
              description="Loading, empty, error, and informational presentations for future data-driven screens."
            >
              <div className="grid gap-4 lg:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle>Feedback components</CardTitle>
                    <CardDescription>
                      Illustrative interface states · not live application data
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <Alert>
                      <Check aria-hidden="true" />
                      <AlertTitle>Ready for review</AlertTitle>
                      <AlertDescription>
                        Informational feedback uses clear copy and a semantic icon.
                      </AlertDescription>
                    </Alert>
                    <ErrorState
                      title="Unable to load preview"
                      description="A safe error state avoids displaying technical exception details."
                    />
                    <EmptyState
                      title="No items to show"
                      description="An empty state explains what is absent without implying an error."
                    />
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader>
                    <CardTitle>Loading pattern</CardTitle>
                    <CardDescription>Announced status and neutral skeleton shapes</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <LoadingState label="Loading illustrative preview" />
                    <Skeleton className="mt-3 h-3 w-1/2" />
                  </CardContent>
                  <CardFooter>
                    <span className="text-xs text-muted-foreground">
                      No simulated progress or execution activity
                    </span>
                  </CardFooter>
                </Card>
              </div>
            </Section>

            <Section
              id="data-display"
              title="Data display"
              description="Compact rows, explicit sample labels, and a layout that can scroll on narrow viewports."
            >
              <Tabs defaultValue="table">
                <TabsList aria-label="Data display examples">
                  <TabsTrigger value="table">Table</TabsTrigger>
                  <TabsTrigger value="avatars">Identity</TabsTrigger>
                </TabsList>
                <TabsContent value="table">
                  <Card>
                    <CardHeader className="flex-row items-start justify-between">
                      <div>
                        <CardTitle>Table pattern</CardTitle>
                        <CardDescription>Illustrative sample · not live data</CardDescription>
                      </div>
                      <Button variant="outline" size="sm">
                        <SlidersHorizontal />
                        Columns
                      </Button>
                    </CardHeader>
                    <CardContent>
                      <Table>
                        <caption className="sr-only">
                          Illustrative table row, not live enterprise data
                        </caption>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Reference</TableHead>
                            <TableHead>Category</TableHead>
                            <TableHead>Status</TableHead>
                            <TableHead className="text-right">Updated</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          <TableRow>
                            <TableCell className="font-mono text-xs">sample_ref_01</TableCell>
                            <TableCell>Illustrative item</TableCell>
                            <TableCell>
                              <Badge variant="neutral">Sample only</Badge>
                            </TableCell>
                            <TableCell className="text-right text-muted-foreground">
                              Example
                            </TableCell>
                          </TableRow>
                        </TableBody>
                      </Table>
                    </CardContent>
                  </Card>
                </TabsContent>
                <TabsContent value="avatars">
                  <Card>
                    <CardContent className="flex items-center gap-4 pt-5">
                      <Avatar>
                        <AvatarFallback>XF</AvatarFallback>
                      </Avatar>
                      <div>
                        <p className="text-sm font-medium">Avatar fallback</p>
                        <p className="text-xs text-muted-foreground">
                          No profile photo or identity is implied.
                        </p>
                      </div>
                    </CardContent>
                  </Card>
                </TabsContent>
              </Tabs>
            </Section>
          </div>

          <aside className="hidden xl:block" aria-label="Design system contents">
            <div className="sticky top-24 space-y-1 rounded-xl border border-border bg-card p-3">
              <p className="px-3 pb-2 pt-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                On this page
              </p>
              {[
                ["identity", "Identity and type"],
                ["tokens", "Semantic tokens"],
                ["actions", "Actions and controls"],
                ["status", "Status language"],
                ["feedback", "Feedback and states"],
                ["data-display", "Data display"],
              ].map(([id, label]) => (
                <a
                  className="block rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  key={id}
                  href={`#${id}`}
                >
                  {label}
                </a>
              ))}
            </div>
          </aside>
        </div>
        <footer className="mt-12 flex flex-col gap-2 border-t border-border pt-5 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <span>Development-only foundation preview · no business workflows connected</span>
          <Link to="/" className="inline-flex items-center gap-1 hover:text-foreground">
            Back to start
            <ArrowUpRight aria-hidden="true" className="size-3" />
          </Link>
        </footer>
      </div>
    </main>
  );
}
