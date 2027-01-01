"use client";

import { Fold, Panel, Section } from "@/components/layout/Screen";
import { RemoveButton, ROW_WITH_REMOVE } from "@/components/ui/RemoveButton";
import { primaryBtn } from "@/components/appliances/fields";
import type { Asset, AssetDocumentRole } from "@/core/domain/types";
import { formatDate } from "@/lib/format";
import { documentKind, storedAsset } from "./model";
import { Field, Select, picked, text } from "./fields";
import { StoredFile } from "./StoredFile";
import { save, saveDocument, useWrite, WriteStatus } from "./useWrite";

const ROLE: Record<AssetDocumentRole, string> = { receipt: "Purchase receipt", manual: "Manual", warranty_card: "Warranty card", installation: "Installation record", service_report: "Service report", photo: "Photo" };

export function AssetDocuments({ asset }: { asset: Asset }) {
  const w = useWrite();

  async function add(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const ok = await w.run(async (store) => {
      const file = picked(fd, "file");
      if (!file) throw new Error("Choose a photo or PDF first.");
      const role = text(fd, "role") as AssetDocumentRole;
      const documentId = await saveDocument(store, file, documentKind(role));
      const a = store.dataset().assets.find((x) => x.id === asset.id);
      if (!a) throw new Error("That appliance has been removed.");
      await save(store, "asset", storedAsset({ ...a, documents: [...a.documents, { assetId: a.id, documentId, role }] }));
      return "Saved.";
    });
    if (ok) form.reset();
  }

  const remove = (documentId: string) =>
    w.run(async (store) => {
      const a = store.dataset().assets.find((x) => x.id === asset.id);
      if (!a) return;
      await save(store, "asset", storedAsset({ ...a, documents: a.documents.filter((d) => d.documentId !== documentId) }));
      if (a.documents.find((d) => d.documentId === documentId)?.document) await store.remove("document", documentId);
    });

  return (
    <Section title="Documents">
      <Panel flush>
        {asset.documents.length === 0 ? (
          <div className="px-4 py-6"><p className="font-semibold">No documents yet</p><p className="mt-1 text-[0.9375rem] text-muted">Receipts, manuals and warranty cards you add are kept here.</p></div>
        ) : (
          <ul className="divide-y divide-hairline">
            {asset.documents.map((d) => (
              <li key={d.documentId} className={ROW_WITH_REMOVE}>
                <p className="text-[1rem] font-semibold">{ROLE[d.role] ?? d.role}</p>
                {d.document && (
                  <>
                    <p className="text-[0.875rem] text-muted">
                      {d.document.mimeType === "application/pdf" ? "PDF" : "Image"}, {Math.max(1, Math.round(d.document.byteSize / 1024))} KB, added {formatDate(d.document.createdAt)}
                    </p>
                    <StoredFile path={d.document.storagePath} mimeType={d.document.mimeType} label={ROLE[d.role] ?? d.role} />
                  </>
                )}
                <RemoveButton disabled={w.readOnly || w.busy} what={`${ROLE[d.role] ?? d.role}`} onRemove={() => void remove(d.documentId)} />
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <div className="mt-3">
      <Fold title="Add document">
      <form onSubmit={(e) => void add(e)} noValidate className="sheet p-4">
        <fieldset disabled={w.readOnly || w.busy} className="grid gap-4 sm:grid-cols-2">
          <Select label="What it is" name="role" options={Object.entries(ROLE).map(([id, label]) => ({ id, label }))} />
          <Field label="Photo or PDF" name="file" type="file" accept="image/*,application/pdf" />
          <div className="sm:col-span-2"><button type="submit" className={primaryBtn}>Save document</button></div>
        </fieldset>
      </form>
      </Fold>
      </div>
      <div className="mt-2"><WriteStatus w={w} /></div>
    </Section>
  );
}
