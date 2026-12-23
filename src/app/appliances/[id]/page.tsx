import { ApplianceDetailScreen } from "@/features/appliances/ApplianceDetailScreen";
import { applianceIds, appliancePageTitle } from "@/lib/staticParams";

/** Static export: only the sample appliance ids exist as pages. */
export const dynamicParams = false;

export function generateStaticParams() {
  return applianceIds().map((id) => ({ id }));
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return { title: appliancePageTitle(id) };
}

export default async function ApplianceDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ApplianceDetailScreen id={id} />;
}
