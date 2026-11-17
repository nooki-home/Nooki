import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/ui/EmptyState";

export const metadata = { title: "Insights" };

export default function Page() {
  return (
    <>
      <PageHeader title="Insights" />
      <EmptyState title="Coming soon" description="This screen is a placeholder." />
    </>
  );
}
