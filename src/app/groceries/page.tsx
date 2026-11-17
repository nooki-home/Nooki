import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/ui/EmptyState";

export const metadata = { title: "Groceries" };

export default function Page() {
  return (
    <>
      <PageHeader title="Groceries" />
      <EmptyState title="Coming soon" description="This screen is a placeholder." />
    </>
  );
}
