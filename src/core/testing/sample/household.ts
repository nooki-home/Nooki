import type {
  Household,
  HouseholdInvite,
  Member,
  NotificationChannel,
  NotificationEventType,
  NotificationPreference,
} from '../../domain/types.ts';

export const HOUSEHOLD_ID = 'hh-tan';

export const household: Household = {
  id: HOUSEHOLD_ID,
  name: 'The Tan household',
  currency: 'SGD',
  timezone: 'Asia/Singapore',
  gstRate: 0.09,
  membershipPrograms: ['FairPrice Plus!', 'yuu Rewards'],
  createdAt: '2026-04-28T20:14:00+08:00',
  // D43: the owner's own rate for Johor Bahru, typed in Settings.
  exchangeRate: { myrPerSgd: 3.3, setAt: '2026-11-10T09:12:00+08:00' },
};

/** Three members, equal rights (D16): no role field. */
export const members: Member[] = [
  {
    householdId: HOUSEHOLD_ID,
    userId: 'usr-daniel',
    displayName: 'Daniel Tan',
    email: 'daniel.tan@example.com',
    telegramUserId: 482011937,
    status: 'active',
    joinedAt: '2026-04-28T20:14:00+08:00',
  },
  {
    householdId: HOUSEHOLD_ID,
    userId: 'usr-grace',
    displayName: 'Grace Lim-Tan',
    email: 'grace.lim@example.com',
    telegramUserId: 482055120,
    status: 'active',
    joinedAt: '2026-04-28T21:02:00+08:00',
  },
  {
    householdId: HOUSEHOLD_ID,
    userId: 'usr-marcus',
    displayName: 'Marcus Tan',
    email: 'marcus.tan@example.com',
    status: 'active',
    joinedAt: '2026-05-03T09:40:00+08:00',
  },
];

export const invites: HouseholdInvite[] = [
  {
    id: 'inv-001',
    householdId: HOUSEHOLD_ID,
    email: 'marcus.tan@example.com',
    invitedByMemberId: 'usr-daniel',
    expiresAt: '2026-05-10T20:00:00+08:00',
    acceptedAt: '2026-05-03T09:40:00+08:00',
  },
];

export const notificationChannels: NotificationChannel[] = [
  {
    id: 'chn-telegram-family',
    householdId: HOUSEHOLD_ID,
    kind: 'telegram',
    externalRef: '-1002847163905',
    displayName: 'Tan family chat (Telegram group)',
    verifiedAt: '2026-04-29T08:12:00+08:00',
    enabled: true,
  },
];

const prefDefaults: Record<NotificationEventType, NotificationPreference['params']> = {
  price_drop: { dropPct: 10 },
  warranty_expiry: { leadDays: 30 },
  maintenance_due: { leadDays: 14 },
  weekly_digest: { digestDow: 0, digestHour: 9 },
  running_out: { leadDays: 2 },
  receipt_processed: {},
  receipt_needs_review: {},
  scraper_alert: {},
};

export const notificationPreferences: NotificationPreference[] = (
  Object.keys(prefDefaults) as NotificationEventType[]
).map((eventType) => ({
  householdId: HOUSEHOLD_ID,
  eventType,
  channelId: 'chn-telegram-family',
  enabled: eventType !== 'receipt_processed',
  params: prefDefaults[eventType],
  quietStart: '22:00',
  quietEnd: '08:00',
}));
