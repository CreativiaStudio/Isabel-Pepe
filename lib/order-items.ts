import { supabaseAdmin } from '@/lib/supabase';

export type OrderItemLike = {
  id?: string;
  slug?: string;
  name?: string;
  price?: number;
  quantity?: number;
  image?: string;
  [key: string]: any;
};

function isValidImageUrl(url: unknown): url is string {
  return typeof url === 'string' && /^https?:\/\//i.test(url.trim());
}

/**
 * Arricchisce gli articoli di un ordine con `image` presa da `products.image_primary`
 * quando assente (es. ricostruzione da Stripe listLineItems o metadata compatti).
 */
export async function enrichOrderItemsWithImages<T extends OrderItemLike>(items: T[]): Promise<T[]> {
  if (!Array.isArray(items) || items.length === 0) return [];

  const needsLookup = items.some((item) => !isValidImageUrl(item?.image));
  if (!needsLookup) return items;

  try {
    const { data: catalogProducts, error } = await supabaseAdmin
      .from('products')
      .select('id, slug, name, image_primary');

    if (error || !catalogProducts) {
      if (error) console.warn('enrichOrderItemsWithImages warning:', error.message);
      return items;
    }

    const byId = new Map<string, string>();
    const bySlug = new Map<string, string>();
    const byName = new Map<string, string>();

    for (const prod of catalogProducts as Array<{
      id?: string;
      slug?: string;
      name?: string;
      image_primary?: string | null;
    }>) {
      if (!isValidImageUrl(prod?.image_primary)) continue;
      const img = prod.image_primary.trim();
      if (prod.id) byId.set(prod.id.trim().toLowerCase(), img);
      if (prod.slug) bySlug.set(prod.slug.trim().toLowerCase(), img);
      if (prod.name) byName.set(prod.name.trim().toLowerCase(), img);
    }

    return items.map((item) => {
      if (isValidImageUrl(item?.image)) return item;
      const idKey = typeof item?.id === 'string' ? item.id.trim().toLowerCase() : '';
      const slugKey = typeof item?.slug === 'string' ? item.slug.trim().toLowerCase() : '';
      const nameKey = typeof item?.name === 'string' ? item.name.trim().toLowerCase() : '';

      const resolved =
        (idKey && byId.get(idKey)) ||
        (slugKey && bySlug.get(slugKey)) ||
        (nameKey && byName.get(nameKey)) ||
        '';

      return resolved ? { ...item, image: resolved } : item;
    });
  } catch (err: any) {
    console.warn('enrichOrderItemsWithImages exception:', err?.message || err);
    return items;
  }
}
