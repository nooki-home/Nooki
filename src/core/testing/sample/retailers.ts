import type { Retailer } from '../../domain/types.ts';

export const retailerId = (slug: string): string => `ret-${slug}`;

export const GROCERY_SLUGS = ['fairprice', 'sheng-siong', 'cold-storage', 'giant', 'redmart'] as const;
export const APPLIANCE_SLUGS = ['courts', 'harvey-norman', 'best-denki', 'gain-city'] as const;
/** Johor Bahru stores (D43): ringgit receipts; Jaya Grocer's online prices are checked nightly. */
export const JB_SLUGS = ['giant-my', 'lotuss', 'aeon-my', 'jaya-grocer'] as const;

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
  'giant-my': 'www.giant.com.my',
  lotuss: 'www.lotuss.com.my',
  'aeon-my': 'www.aeonretail.com.my',
  'jaya-grocer': 'www.jayagrocer.com',
};

function mk(slug: string, name: string, kind: 'grocery' | 'appliance', country: 'SG' | 'MY' = 'SG'): Retailer {
  return {
    id: retailerId(slug),
    slug,
    name,
    website: `https://${RETAILER_HOSTS[slug]}`,
    sellsGrocery: kind === 'grocery',
    sellsAppliance: kind === 'appliance',
    country,
    currency: country === 'MY' ? 'MYR' : 'SGD',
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
  mk('giant-my', 'Giant JB', 'grocery', 'MY'),
  mk('lotuss', "Lotus's", 'grocery', 'MY'),
  mk('aeon-my', 'AEON', 'grocery', 'MY'),
  mk('jaya-grocer', 'Jaya Grocer', 'grocery', 'MY'),
];
