"use client";

import { useState } from "react";
import {
  DateLabelType,
  GroceryItem,
  UNIT_OPTIONS,
  getQuantityInputProps,
  validateQuantityForUnit,
} from "@/app/grocery/types";

type EditGroceryModalProps = {
  item: GroceryItem;
  onClose: () => void;
  onSave: (itemId: string, updates: Record<string, unknown>) => Promise<void>;
};

export default function EditGroceryModal({
  item,
  onClose,
  onSave,
}: EditGroceryModalProps) {
  const [productName, setProductName] = useState(item.product_name);
  const [brand, setBrand] = useState(item.brand || "");
  const [category, setCategory] = useState(item.category || "");
  const [quantityText, setQuantityText] = useState(String(item.quantity));
  const [unit, setUnit] = useState(item.unit || "pcs");
  const [expiryDate, setExpiryDate] = useState(item.expiry_date || "");
  const [dateLabelType, setDateLabelType] = useState<DateLabelType>(item.date_label_type);
  const [notifyDaysBefore, setNotifyDaysBefore] = useState(item.notify_days_before);
  const [notificationEnabled, setNotificationEnabled] = useState(item.notification_enabled);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const qtyInputProps = getQuantityInputProps(unit);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!productName.trim()) {
      setError("Product name is required.");
      return;
    }

    const qtyCheck = validateQuantityForUnit(quantityText, unit);
    if (!qtyCheck.valid || qtyCheck.value === undefined) {
      setError(qtyCheck.error || "Invalid quantity.");
      return;
    }

    setSaving(true);
    try {
      await onSave(item.id, {
        product_name: productName.trim(),
        brand: brand.trim() || null,
        category: category.trim() || null,
        quantity: qtyCheck.value,
        unit,
        expiry_date: expiryDate || null,
        date_label_type: dateLabelType,
        notify_days_before: notifyDaysBefore,
        notification_enabled: notificationEnabled,
      });
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not save changes.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl border border-slate-200 shadow-xl max-h-[90vh] overflow-y-auto p-5 sm:p-6 space-y-4">
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
          <div>
            <h3 className="text-base font-bold text-slate-900">Edit Grocery Item</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Updates apply directly to this inventory batch without creating duplicates.
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 text-sm font-bold px-2 py-1"
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-medium text-rose-800">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
              Product Name *
            </label>
            <input
              type="text"
              required
              disabled={saving}
              value={productName}
              onChange={(e) => setProductName(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
                Brand
              </label>
              <input
                type="text"
                disabled={saving}
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                placeholder="Optional"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
                Category
              </label>
              <input
                type="text"
                disabled={saving}
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="e.g. Dairy, Produce"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
                Quantity *
              </label>
              <input
                type="number"
                required
                disabled={saving}
                step={qtyInputProps.step}
                min={qtyInputProps.min}
                inputMode={qtyInputProps.inputMode}
                value={quantityText}
                onChange={(e) => {
                  setQuantityText(e.target.value);
                  setError(null);
                }}
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
                Unit
              </label>
              <select
                disabled={saving}
                value={unit}
                onChange={(e) => {
                  setUnit(e.target.value);
                  setError(null);
                }}
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
              >
                {UNIT_OPTIONS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
                Expiry Date
              </label>
              <input
                type="date"
                disabled={saving}
                value={expiryDate}
                onChange={(e) => setExpiryDate(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
                Date Label Type
              </label>
              <select
                disabled={saving}
                value={dateLabelType}
                onChange={(e) => setDateLabelType(e.target.value as DateLabelType)}
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
              >
                <option value="EXP">EXP (Expiry Date)</option>
                <option value="BEST_BEFORE">Best Before</option>
                <option value="USE_BY">Use By</option>
                <option value="MFD">MFD (Manufactured)</option>
                <option value="UNKNOWN">Unlabeled</option>
                <option value="MANUAL">Manual Entry</option>
              </select>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                disabled={saving}
                checked={notificationEnabled}
                onChange={(e) => setNotificationEnabled(e.target.checked)}
                className="h-4 w-4 accent-emerald-600 rounded"
              />
              Expiry alert reminder
            </label>
            {notificationEnabled && (
              <div className="flex items-center gap-2 text-xs text-slate-600">
                <span>Alert</span>
                <select
                  disabled={saving}
                  value={notifyDaysBefore}
                  onChange={(e) => setNotifyDaysBefore(parseInt(e.target.value, 10))}
                  className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
                >
                  <option value={1}>1 day</option>
                  <option value={3}>3 days</option>
                  <option value={5}>5 days</option>
                  <option value={7}>7 days</option>
                </select>
                <span>before expiry</span>
              </div>
            )}
          </div>

          <div className="flex flex-col-reverse sm:flex-row items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs disabled:opacity-60 flex items-center justify-center gap-2"
            >
              {saving ? (
                <>
                  <span className="h-3.5 w-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  Saving Changes...
                </>
              ) : (
                "Save Changes"
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
