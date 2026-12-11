export function AuthRolePreview() {
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col justify-center gap-4 px-6 py-12">
      <p className="text-xs font-medium uppercase tracking-[0.16em] text-primary">
        Development preview
      </p>
      <h1 className="text-3xl font-semibold tracking-tight">Approver role boundary</h1>
      <p className="max-w-xl leading-7 text-muted-foreground">
        This route verifies the frontend role guard. It has no operational tools and grants no
        server permissions.
      </p>
    </main>
  );
}
