"use client";

import { useFormStatus } from "react-dom";
import { buttonClass } from "@/components/ui/primitives";
import { removeSavedStore } from "./actions";

function SubmitButton({ label, pendingLabel, confirmText }: { label: string; pendingLabel: string; confirmText: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      onClick={(e) => {
        if (!window.confirm(confirmText)) e.preventDefault();
      }}
      className={buttonClass("tertiary", "sm")}
    >
      <span className="text-negative">{pending ? pendingLabel : label}</span>
    </button>
  );
}

/** Remove a store saved on this server (file source only). Confirms first. */
export function RemoveStoreButton({
  storeId,
  label,
  pendingLabel,
  confirmText,
}: {
  storeId: string;
  label: string;
  pendingLabel: string;
  confirmText: string;
}) {
  return (
    // relative z-[1]: above the row's stretched "Open" link, so a click here removes instead of opening the store
    <form action={removeSavedStore} className="relative z-[1]">
      <input type="hidden" name="id" value={storeId} />
      <SubmitButton label={label} pendingLabel={pendingLabel} confirmText={confirmText} />
    </form>
  );
}
