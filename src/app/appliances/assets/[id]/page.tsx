import { AssetDetailScreen } from "@/features/appliances/AssetDetailScreen";
import { assetIds, assetPageTitle } from "@/lib/staticParams";

/** Static export: only the sample asset ids exist as pages. */
export const dynamicParams = false;

export function generateStaticParams() {
  return assetIds().map((id) => ({ id }));
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return { title: assetPageTitle(id) };
}

export default async function AssetDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AssetDetailScreen id={id} />;
}
