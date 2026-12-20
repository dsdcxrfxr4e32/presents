import Image from "next/image";
import { formatMoney } from "@/lib/money";

export type Option = {
  id: string; title: string; sku: string | null; brand: string | null; image: string | null; status: string;
  quantity: string; price: string | null; currency: string; areas: string[];
};

/** One of the project's products as a choice: a checkbox when adding, a radio when replacing. */
export function ProductOption({ o, type, name, checked }: { o: Option; type: "checkbox" | "radio"; name: string; checked?: boolean }) {
  return (
    <label className="flex items-center gap-4 px-5 py-3 cursor-pointer hover:bg-hover has-[:checked]:bg-subtle" data-option={o.id}>
      <input type={type} name={name} value={o.id} defaultChecked={checked} className="h-4 w-4 accent-[var(--ink-primary)] shrink-0" />
      <span className="relative h-11 w-11 shrink-0 rounded-[10px] bg-matte overflow-hidden">
        {o.image && <Image src={o.image} alt="" fill sizes="44px" className="object-contain p-1 mix-blend-multiply" />}
      </span>
      <span className="flex-1 min-w-0">
        <span className="block text-sm truncate">{o.title}</span>
        <span className="block text-xs text-ink-muted truncate">
          {[o.brand, o.areas.length ? o.areas.join(", ") : "Not in an area"].filter(Boolean).join(" · ")}
        </span>
      </span>
      <span className="text-right shrink-0">
        <span className="block text-sm num">{o.price ? formatMoney(o.price, o.currency) : <span className="text-ink-muted">No client price yet</span>}</span>
        <span className="block text-xs text-ink-muted num">Quantity {Number(o.quantity)}</span>
      </span>
      {o.status === "approved" && <span className="pill pill-green shrink-0">Client approved</span>}
    </label>
  );
}
