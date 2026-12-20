import { listVendorPartners } from "@/lib/vendor-partners/partners";
import { VENDOR_PARTNER_CATEGORIES, type VendorPartnerCategory } from "@/lib/vendor-partners/categories";
import { PartnerDirectory } from "@/components/vendor-partners/PartnerDirectory";
import { CoupleHeader } from "@/components/couple/CoupleHeader";

export const dynamic = "force-dynamic";

function isVendorPartnerCategory(value: string | undefined): value is VendorPartnerCategory {
  return VENDOR_PARTNER_CATEGORIES.includes(value as VendorPartnerCategory);
}

export default async function CouplePartnersPage({ searchParams }: { searchParams: Promise<{ category?: string }> }) {
  const vendors = await listVendorPartners();
  const { category } = await searchParams;
  const initialCategory = isVendorPartnerCategory(category) ? category : "";
  return (
    <div className="wrap cs-page">
      <CoupleHeader title="Услуги" subtitle="Фотографи, музика, декорација и други соработници" />
      <PartnerDirectory partners={vendors} initialCategory={initialCategory} />
    </div>
  );
}
