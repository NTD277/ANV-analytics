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
    <form action={removeSavedStore}>
      <input type="hidden" name="id" value={storeId} />
      <SubmitButton label={label} pendingLabel={pendingLabel} confirmText={confirmText} />
    </form>
  );
}
