import { ProductScreen } from "@/features/groceries/ProductScreen";
import { productIds, productPageTitle } from "@/lib/staticParams";

/** Static export: only the sample product ids exist as pages. */
export const dynamicParams = false;

export function generateStaticParams() {
  return productIds().map((productId) => ({ productId }));
}

export async function generateMetadata({ params }: { params: Promise<{ productId: string }> }) {
  const { productId } = await params;
  return { title: productPageTitle(productId) };
}

export default async function ProductPage({ params }: { params: Promise<{ productId: string }> }) {
  const { productId } = await params;
  return <ProductScreen productId={productId} />;
}
