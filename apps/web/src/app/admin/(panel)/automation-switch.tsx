// Step 12d: an on/off switch for an automation (operator only; the action re-checks).
import type { ReactNode } from "react";
import type { ActionResult } from "./actions";
import { ActionButton } from "./action-button";

export function AutomationSwitch({
  title,
  on,
  description,
  turnOn,
  turnOff,
  partial = false,
  note,
}: {
  /** Step 15: e.g. the agreement rate, shown under the description. */
  note?: ReactNode;
  title: string;
  on: boolean;
  /** Step 13-5: some (not all) of the switches this one controls are on. */
  partial?: boolean;
  description: string;
  turnOn: () => Promise<ActionResult>;
  turnOff: () => Promise<ActionResult>;
}) {
  return (
    <section
      className={`flex flex-wrap items-center gap-3 rounded border p-3 text-sm ${on ? "border-green-400 bg-green-50 dark:border-green-700 dark:bg-green-950" : "border-neutral-300 dark:border-neutral-700"}`}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="font-semibold">
          {title}:{" "}
          <span className={on ? "text-green-700 dark:text-green-400" : partial ? "text-amber-700 dark:text-amber-400" : "text-neutral-500"}>
            {on ? "켜짐" : partial ? "일부 켜짐" : "꺼짐"}
          </span>
        </p>
        <p className="text-xs text-neutral-500">{description}</p>
        {note}
      </div>
      {on ? (
        <ActionButton action={turnOff} label="끄기" />
      ) : partial ? (
        <span className="flex gap-2">
          <ActionButton action={turnOn} label="모두 켜기" />
          <ActionButton action={turnOff} label="모두 끄기" />
        </span>
      ) : (
        <ActionButton action={turnOn} label="켜기" />
      )}
    </section>
  );
}
