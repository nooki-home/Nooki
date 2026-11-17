"use client";

import { useState } from "react";
import clsx from "clsx";

export type TabItem = { id: string; label: string; content: React.ReactNode };

export function Tabs({ items, defaultId }: { items: TabItem[]; defaultId?: string }) {
  const [active, setActive] = useState(defaultId ?? items[0]?.id);
  const current = items.find((i) => i.id === active);

  return (
    <div>
      <div role="tablist" className="mb-4 flex gap-1 rounded-control bg-surface-2 p-1">
        {items.map((item) => (
          <button
            key={item.id}
            role="tab"
            type="button"
            aria-selected={item.id === active}
            onClick={() => setActive(item.id)}
            className={clsx(
              "flex-1 rounded-control px-3 py-1.5 text-sm font-medium transition-colors",
              item.id === active ? "bg-surface text-text shadow-card" : "text-muted hover:text-text",
            )}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div role="tabpanel">{current?.content}</div>
    </div>
  );
}
