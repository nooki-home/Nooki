/** Asset register: 5 household appliances with warranties, serials, service records and reminders. */
import type { Asset, AssetDocument, AssetDocumentRole, DocumentKind, ServiceRecord, StoredDocument, Warranty } from '../../domain/types.ts';
import { catId } from './catalogue.ts';
import { HOUSEHOLD_ID } from './household.ts';
import { addMonths, fakeSha256 } from '../../domain/helpers.ts';
import { retailerId } from './retailers.ts';

export const assetDocuments: StoredDocument[] = [];

function doc(assetKey: string, n: number, kind: DocumentKind, createdAt: string, mime: StoredDocument['mimeType'] = 'application/pdf'): StoredDocument {
  const id = `doc-asset-${assetKey}-${n}`;
  const d: StoredDocument = {
    id,
    householdId: HOUSEHOLD_ID,
    kind,
    storagePath: `assets/${assetKey}/${id}.${mime === 'application/pdf' ? 'pdf' : 'jpg'}`,
    mimeType: mime,
    byteSize: 120_000 + n * 91_337,
    sha256: fakeSha256(id),
    captureChannel: 'app_upload_pdf',
    uploadedByMemberId: 'usr-grace',
    createdAt,
  };
  assetDocuments.push(d);
  return d;
}
const link = (assetId: string, role: AssetDocumentRole, d: StoredDocument): AssetDocument => ({ assetId, documentId: d.id, role, document: d });

function svc(assetId: string, n: number, serviceType: ServiceRecord['serviceType'], performedOn: string, provider: string, cost: number | undefined, description: string, by = 'usr-grace'): ServiceRecord {
  return { id: `svc-${assetId.slice(6)}-${n}`, assetId, serviceType, performedOn, provider, cost, description, createdByMemberId: by };
}

// A1 — kitchen fridge (old; replacement shortlist open)
const a1 = 'asset-kitchen-fridge';
const a1doc = doc('kitchen-fridge', 1, 'receipt', '2026-05-02T10:00:00+08:00');
// A2 — washer: extended warranty ends 2026-12-08 (21 days from "today")
const a2 = 'asset-washer';
const a2doc = doc('washer', 1, 'warranty_card', '2026-05-02T10:10:00+08:00');
const a2doc2 = doc('washer', 2, 'service_report', '2026-05-02T10:12:00+08:00');
// A3 — living room aircon: maintenance due 2026-11-26 (9 days)
const a3 = 'asset-aircon-living';
const a3doc = doc('aircon-living', 1, 'invoice', '2026-05-02T10:20:00+08:00');
// A4 — bedroom aircon
const a4 = 'asset-aircon-bedroom';
const a4doc = doc('aircon-bedroom', 1, 'invoice', '2026-05-02T10:21:00+08:00');
// A5 — vacuum bought 2026-08-22
const a5 = 'asset-vacuum';
const a5doc = doc('vacuum', 1, 'receipt', '2026-08-22T20:14:00+08:00', 'image/jpeg');
const a5doc2 = doc('vacuum', 2, 'warranty_card', '2026-08-22T20:16:00+08:00', 'image/jpeg');

const living: ServiceRecord[] = [svc(a3, 0, 'installation', '2023-05-26', 'Courts installation team', 280, 'System 2 install, 4 m piping, drain line')];
for (let i = 1; i <= 6; i++) {
  const on = addMonths('2023-05-26', i * 6);
  living.push(svc(a3, i, 'maintenance', on, 'CoolBreeze Aircon Services', on >= '2025-05-26' ? 150 : 120, `Chemical wash, ${on >= '2025-05-26' ? 'both indoor units + ' : ''}gas pressure check`));
}

const warranty = (id: string, assetId: string, kind: Warranty['kind'], provider: string, startsOn: string, endsOn: string, coverage: string, claimContact: string, documentId?: string): Warranty => ({ id, assetId, kind, provider, startsOn, endsOn, coverage, claimContact, documentId });

export const assets: Asset[] = [
  {
    id: a1, householdId: HOUSEHOLD_ID, categoryId: catId('refrigerators'), brand: 'Panasonic', modelNumber: 'NR-BX418GKMS', nickname: 'Kitchen fridge', room: 'Kitchen',
    serialNumber: 'PA16C0X1234', purchasePrice: 1288, retailerId: retailerId('courts'), purchasedOn: '2016-03-12', installedOn: '2016-03-12', status: 'active',
    notes: 'Compressor louder since September. Replacement shortlist is open.',
    warranties: [warranty('war-fridge-1', a1, 'manufacturer', 'Panasonic Singapore', '2016-03-12', '2018-03-12', 'Parts and labour', '+65 6202 3000')],
    documents: [link(a1, 'receipt', a1doc)],
    serviceRecords: [svc(a1, 1, 'repair', '2025-07-14', 'Panasonic authorised service', 85, 'Door gasket replaced')],
    reminders: [{ id: 'rem-fridge-coils', householdId: HOUSEHOLD_ID, assetId: a1, kind: 'maintenance', title: 'Clean condenser coils', intervalMonths: 12, dueOn: '2026-12-30', leadDays: 14, lastCompletedOn: '2025-12-30', active: true }],
    createdAt: '2026-05-02T10:00:00+08:00',
  },
  {
    id: a2, householdId: HOUSEHOLD_ID, categoryId: catId('washers'), brand: 'Electrolux', modelNumber: 'EWF1141SR', nickname: 'Washing machine', room: 'Service yard',
    serialNumber: 'E21H0342', purchasePrice: 1049, retailerId: retailerId('courts'), purchasedOn: '2021-12-08', installedOn: '2021-12-10', status: 'active',
    warranties: [
      warranty('war-washer-1', a2, 'manufacturer', 'Electrolux Singapore', '2021-12-08', '2023-12-08', 'Parts and labour', '1800 727 8233'),
      warranty('war-washer-2', a2, 'extended', 'Courts Max Care', '2023-12-08', '2026-12-08', 'Parts and labour, 1 service call/yr', '1800 225 5855', a2doc.id),
    ],
    documents: [link(a2, 'warranty_card', a2doc), link(a2, 'service_report', a2doc2)],
    serviceRecords: [svc(a2, 1, 'installation', '2021-12-10', 'Courts delivery', 0, 'Delivered and installed'), svc(a2, 2, 'repair', '2024-02-19', 'Electrolux authorised service', 0, 'Drain pump replaced under the extended warranty')],
    reminders: [{ id: 'rem-washer-warranty', householdId: HOUSEHOLD_ID, assetId: a2, kind: 'warranty_expiry', title: 'Washer extended warranty ends', dueOn: '2026-12-08', leadDays: 30, active: true }],
    createdAt: '2026-05-02T10:10:00+08:00',
  },
  {
    id: a3, householdId: HOUSEHOLD_ID, categoryId: catId('air-conditioners'), brand: 'Daikin', modelNumber: '2MKM50RVMG', nickname: 'Living room aircon', room: 'Living room',
    serialNumber: 'DK23E55120', purchasePrice: 2180, retailerId: retailerId('courts'), purchasedOn: '2023-05-20', installedOn: '2023-05-26', status: 'active',
    warranties: [warranty('war-ac-living-1', a3, 'manufacturer', 'Daikin Singapore', '2023-05-26', '2028-05-26', '5-year compressor, 1-year parts', '+65 6544 5555', a3doc.id)],
    documents: [link(a3, 'installation', a3doc)],
    serviceRecords: living,
    reminders: [{ id: 'rem-ac-living-service', householdId: HOUSEHOLD_ID, assetId: a3, kind: 'maintenance', title: 'Aircon chemical wash', intervalMonths: 6, dueOn: '2026-11-26', leadDays: 14, lastCompletedOn: '2026-05-26', active: true }],
    createdAt: '2026-05-02T10:20:00+08:00',
  },
  {
    id: a4, householdId: HOUSEHOLD_ID, categoryId: catId('air-conditioners'), brand: 'Daikin', modelNumber: '2MKM50RVMG', nickname: 'Bedroom aircon', room: 'Master bedroom',
    serialNumber: 'DK23E55121', purchasePrice: 0, retailerId: retailerId('courts'), purchasedOn: '2023-05-20', installedOn: '2023-05-26', status: 'active',
    notes: 'Second indoor unit of the same System 2 outdoor unit; price is on the living room record.',
    warranties: [warranty('war-ac-bed-1', a4, 'manufacturer', 'Daikin Singapore', '2023-05-26', '2028-05-26', '5-year compressor, 1-year parts', '+65 6544 5555', a4doc.id)],
    documents: [link(a4, 'installation', a4doc)],
    serviceRecords: [svc(a4, 1, 'repair', '2026-08-30', 'CoolBreeze Aircon Services', 95, 'Drain blockage cleared after water drip'), svc(a4, 2, 'maintenance', '2026-09-12', 'CoolBreeze Aircon Services', 80, 'Chemical wash of bedroom indoor unit')],
    reminders: [{ id: 'rem-ac-bed-service', householdId: HOUSEHOLD_ID, assetId: a4, kind: 'maintenance', title: 'Bedroom aircon chemical wash', intervalMonths: 6, dueOn: '2027-03-12', leadDays: 14, lastCompletedOn: '2026-09-12', active: true }],
    createdAt: '2026-05-02T10:21:00+08:00',
  },
  {
    id: a5, householdId: HOUSEHOLD_ID, categoryId: catId('vacuums'), brand: 'Dyson', modelNumber: 'V15 Detect', nickname: 'Cordless vacuum', room: 'Living room',
    serialNumber: 'DY-V15-8841207', purchasePrice: 749, retailerId: retailerId('best-denki'), purchasedOn: '2026-08-22', installedOn: '2026-08-22', status: 'active',
    warranties: [warranty('war-vac-1', a5, 'manufacturer', 'Dyson Singapore', '2026-08-22', addMonths('2026-08-22', 24), 'Parts and labour', '1800 735 1888', a5doc2.id)],
    documents: [link(a5, 'receipt', a5doc), link(a5, 'warranty_card', a5doc2)],
    serviceRecords: [],
    reminders: [{ id: 'rem-vac-filter', householdId: HOUSEHOLD_ID, assetId: a5, kind: 'maintenance', title: 'Wash post-motor filter', intervalMonths: 12, dueOn: '2027-08-22', leadDays: 14, active: true }],
    createdAt: '2026-08-22T20:14:00+08:00',
  },
];
