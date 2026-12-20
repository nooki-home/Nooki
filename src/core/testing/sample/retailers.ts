import type { Retailer } from '../../domain/types.ts';

export const retailerId = (slug: string): string => `ret-${slug}`;

export const GROCERY_SLUGS = ['fairprice', 'sheng-siong', 'cold-storage', 'giant', 'redmart'] as const;
export const APPLIANCE_SLUGS = ['courts', 'harvey-norman', 'best-denki', 'gain-city'] as const;

export const RETAILER_HOSTS: Record<string, string> = {
  fairprice: 'www.fairprice.com.sg',
  'sheng-siong': 'shengsiong.com.sg',
  'cold-storage': 'coldstorage.com.sg',
  giant: 'giant.sg',
  redmart: 'redmart.lazada.sg',
  courts: 'www.courts.com.sg',
  'harvey-norman': 'www.harveynorman.com.sg',
  'best-denki': 'www.bestdenki.com.sg',
  'gain-city': 'www.gaincity.com',
};

function mk(slug: string, name: string, kind: 'grocery' | 'appliance'): Retailer {
  return {
    id: retailerId(slug),
    slug,
    name,
    website: `https://${RETAILER_HOSTS[slug]}`,
    sellsGrocery: kind === 'grocery',
    sellsAppliance: kind === 'appliance',
  };
}

export const retailers: Retailer[] = [
  mk('fairprice', 'FairPrice', 'grocery'),
  mk('sheng-siong', 'Sheng Siong', 'grocery'),
  mk('cold-storage', 'Cold Storage', 'grocery'),
  mk('giant', 'Giant', 'grocery'),
  mk('redmart', 'RedMart', 'grocery'),
  mk('courts', 'Courts', 'appliance'),
  mk('harvey-norman', 'Harvey Norman', 'appliance'),
  mk('best-denki', 'Best Denki', 'appliance'),
  mk('gain-city', 'Gain City', 'appliance'),
];
