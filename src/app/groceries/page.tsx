import { ScreenHeader } from "@/components/layout/Screen";
import { ProductDashboard, ScanLink } from "@/components/groceries/ProductDashboard";
import { dashboardData } from "@/lib/groceries";

export const metadata = { title: "Groceries" };

export default function GroceriesPage() {
  const data = dashboardData();
  return (
    <div>
      <ScreenHeader title="Groceries" subline="What you buy, how often, and what you paid.">
        <ScanLink className="w-full sm:w-auto" />
      </ScreenHeader>
      <ProductDashboard data={data} />
    </div>
  );
}
