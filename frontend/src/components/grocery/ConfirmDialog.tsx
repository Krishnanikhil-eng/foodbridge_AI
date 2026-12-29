"use client";

type ConfirmDialogAction = {
  label: string;
  variant: "danger" | "primary" | "secondary";
  onClick: () => void | Promise<void>;
};

type ConfirmDialogProps = {
  title: string;
  message: string;
  busy?: boolean;
  onCancel: () => void;
  actions: ConfirmDialogAction[];
};

export default function ConfirmDialog({
  title,
  message,
  busy = false,
  onCancel,
  actions,
}: ConfirmDialogProps) {
  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[1px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white w-full max-w-md rounded-2xl border border-slate-200 shadow-xl p-5 sm:p-6 space-y-4">
        <div>
          <h3 className="text-base font-bold text-slate-900">{title}</h3>
          <p className="text-xs sm:text-sm text-slate-600 mt-1.5 leading-relaxed">{message}</p>
        </div>

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Cancel
          </button>
          {actions.map((action) => {
            const style =
              action.variant === "danger"
                ? "bg-rose-600 hover:bg-rose-700 text-white"
                : action.variant === "primary"
                ? "bg-emerald-600 hover:bg-emerald-700 text-white"
                : "bg-slate-800 hover:bg-slate-900 text-white";
            return (
              <button
                key={action.label}
                type="button"
                disabled={busy}
                onClick={action.onClick}
                className={`px-4 py-2 rounded-xl text-xs font-bold shadow-xs transition-colors disabled:opacity-50 ${style}`}
              >
                {action.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
