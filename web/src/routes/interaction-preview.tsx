import { PageContainer, PageHeader } from "@/components/layout/page-layout";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";

export function InteractionPreviewPage() {
  return (
    <PageContainer>
      <PageHeader
        section="Development preview"
        title="Confirmation dialog preview"
        description="A visual fixture for checking the shared dialog. It does not submit an operation."
      />
      <ConfirmDialog
        trigger={<Button variant="destructive">Preview destructive confirmation</Button>}
        title="Confirm sample action?"
        description="This isolated preview does not change application or enterprise data."
        confirmLabel="Confirm preview"
        destructive
        onConfirm={() => undefined}
      />
    </PageContainer>
  );
}
