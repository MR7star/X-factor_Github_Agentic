import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

describe("shared UI primitives", () => {
  it("renders labelled form, card, alert, badge, avatar, separator, skeleton and table", () => {
    render(
      <>
        <Card>
          <CardHeader>
            <CardTitle>Sample card</CardTitle>
            <CardDescription>Supporting text</CardDescription>
          </CardHeader>
          <CardContent>
            <Label htmlFor="name">Name</Label>
            <Input id="name" />
          </CardContent>
        </Card>
        <Badge variant="success">Verified</Badge>
        <Alert>
          <AlertTitle>Notice</AlertTitle>
          <AlertDescription>Accessible feedback</AlertDescription>
        </Alert>
        <Avatar>
          <AvatarFallback>XF</AvatarFallback>
        </Avatar>
        <Separator />
        <Skeleton />
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Reference</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell>sample</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </>,
    );
    expect(screen.getByRole("textbox", { name: "Name" })).toBeInTheDocument();
    expect(screen.getByText("Sample card")).toBeInTheDocument();
    expect(screen.getByText("Verified")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Accessible feedback");
    expect(screen.getByText("XF")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Reference" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "sample" })).toBeInTheDocument();
  });

  it("opens dialog and sheet with accessible names and dismisses them", async () => {
    const user = userEvent.setup();
    render(
      <>
        <Dialog>
          <DialogTrigger asChild>
            <Button>Show dialog</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Details</DialogTitle>
              <DialogDescription>Dialog description</DialogDescription>
            </DialogHeader>
          </DialogContent>
        </Dialog>
        <Sheet>
          <SheetTrigger asChild>
            <Button>Show sheet</Button>
          </SheetTrigger>
          <SheetContent>
            <SheetTitle>Side details</SheetTitle>
            <SheetDescription>Sheet description</SheetDescription>
          </SheetContent>
        </Sheet>
      </>,
    );
    await user.click(screen.getByRole("button", { name: "Show dialog" }));
    expect(screen.getByRole("dialog", { name: "Details" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Show sheet" }));
    expect(screen.getByRole("dialog", { name: "Side details" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
  });

  it("supports keyboard-operable menu, select, tabs and tooltip trigger", async () => {
    const user = userEvent.setup();
    render(
      <TooltipProvider>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button>Menu</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem>Preferences</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Select defaultValue="one">
          <SelectTrigger aria-label="Example select">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="one">Option one</SelectItem>
            <SelectItem value="two">Option two</SelectItem>
          </SelectContent>
        </Select>
        <Tabs defaultValue="first">
          <TabsList>
            <TabsTrigger value="first">First</TabsTrigger>
            <TabsTrigger value="second">Second</TabsTrigger>
          </TabsList>
          <TabsContent value="first">First content</TabsContent>
          <TabsContent value="second">Second content</TabsContent>
        </Tabs>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="outline">Help</Button>
          </TooltipTrigger>
          <TooltipContent>Helpful context</TooltipContent>
        </Tooltip>
      </TooltipProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Menu" }));
    expect(screen.getByRole("menuitem", { name: "Preferences" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("combobox", { name: "Example select" }));
    await user.click(screen.getByRole("option", { name: "Option two" }));
    expect(screen.getByRole("combobox", { name: "Example select" })).toHaveTextContent(
      "Option two",
    );
    await user.click(screen.getByRole("tab", { name: "Second" }));
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Second content");
    await user.hover(screen.getByRole("button", { name: "Help" }));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Helpful context");
  });
});
