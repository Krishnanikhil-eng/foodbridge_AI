"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";
import BarcodeScanner from "@/components/grocery/BarcodeScanner";
import ExpiryOcrScanner from "@/components/grocery/ExpiryOcrScanner";
import EditGroceryModal from "@/components/grocery/EditGroceryModal";
import ConfirmDialog from "@/components/grocery/ConfirmDialog";
import {
  BarcodeProduct,
  DateLabelType,
  ExpiryParseResult,
  GroceryItem,
  LABEL_BADGES,
  OcrConfidence,
  UNIT_OPTIONS,
  getQuantityInputProps,
  validateQuantityForUnit,
} from "./types";

type ActiveTab = "add" | "inventory";
type ActiveScanner = "none" | "barcode" | "ocr";
type InventoryFilter = "all" | "expiring_soon" | "expired" | "consumed";

type PendingConfirmation =
  | { kind: "delete"; item: GroceryItem }
  | { kind: "zero_qty"; item: GroceryItem };

export default function GroceryManagementPage() {
  const router = useRouter();
  const apiUrl = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

  const [loadingAuth, setLoadingAuth] = useState(true);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>("add");
  const [activeScanner, setActiveScanner] = useState<ActiveScanner>("none");

  const [lookingUpBarcode, setLookingUpBarcode] = useState(false);
  const [parsingExpiry, setParsingExpiry] = useState(false);
  const [savingItem, setSavingItem] = useState(false);

  const [barcodeResult, setBarcodeResult] = useState<BarcodeProduct | null>(null);
  const [expiryResult, setExpiryResult] = useState<ExpiryParseResult | null>(null);

  // Add Grocery form state (manual Product Name first, Quantity defaults to "1")
  const [barcode, setBarcode] = useState("");
  const [productName, setProductName] = useState("");
  const [brand, setBrand] = useState("");
  const [category, setCategory] = useState("");
  const [quantityText, setQuantityText] = useState("1");
  const [unit, setUnit] = useState("pcs");
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [nutritionSummary, setNutritionSummary] = useState<Record<string, unknown>>({});
  const [expiryDate, setExpiryDate] = useState("");
  const [manufacturedDate, setManufacturedDate] = useState("");
  const [dateLabelType, setDateLabelType] = useState<DateLabelType>("EXP");
  const [ocrRawText, setOcrRawText] = useState("");
  const [ocrConfidence, setOcrConfidence] = useState<OcrConfidence>("manual");
  const [notifyDaysBefore, setNotifyDaysBefore] = useState<number>(3);
  const [notificationEnabled, setNotificationEnabled] = useState<boolean>(true);

  // Inventory state
  const [items, setItems] = useState<GroceryItem[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [inventoryFilter, setInventoryFilter] = useState<InventoryFilter>("all");
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [editingItem, setEditingItem] = useState<GroceryItem | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmation | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  // Feedback banner
  const [banner, setBanner] = useState<{ type: "success" | "error" | "info"; text: string } | null>(
    null
  );

  const getFreshToken = useCallback(async (): Promise<string | null> => {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    return session?.access_token || accessToken;
  }, [accessToken]);

  const fetchInventory = useCallback(
    async (tokenOverride?: string) => {
      const token = tokenOverride || (await getFreshToken());
      if (!token) return;
      setLoadingItems(true);
      try {
        const res = await fetch(`${apiUrl}/api/grocery/items`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        if (res.ok) {
          const data: GroceryItem[] = await res.json();
          setItems(data);
        } else {
          const body = await res.json().catch(() => null);
          setBanner({
            type: "error",
            text: body?.detail || "Could not load grocery inventory.",
          });
        }
      } catch {
        setBanner({
          type: "info",
          text: "Backend API is unreachable. Start FastAPI on port 8000 to sync inventory.",
        });
      } finally {
        setLoadingItems(false);
      }
    },
    [apiUrl, getFreshToken]
  );

  useEffect(() => {
    async function init() {
      const {
        data: { session },
        error,
      } = await supabase.auth.getSession();
      if (error || !session?.user) {
        router.replace("/login");
        return;
      }
      setAccessToken(session.access_token);
      setLoadingAuth(false);
      fetchInventory(session.access_token);
    }
    init();
  }, [router, fetchInventory]);

  const resetForm = () => {
    setActiveScanner("none");
    setBarcodeResult(null);
    setExpiryResult(null);
    setBarcode("");
    setProductName("");
    setBrand("");
    setCategory("");
    setQuantityText("1");
    setUnit("pcs");
    setImageUrl(null);
    setNutritionSummary({});
    setExpiryDate("");
    setManufacturedDate("");
    setDateLabelType("EXP");
    setOcrRawText("");
    setOcrConfidence("manual");
    setNotifyDaysBefore(3);
    setNotificationEnabled(true);
  };

  // Optional Barcode Lookup
  const handleBarcodeDetected = async (detectedCode: string) => {
    setBanner(null);
    setLookingUpBarcode(true);
    setBarcode(detectedCode);

    const token = await getFreshToken();
    if (!token) {
      router.replace("/login");
      return;
    }

    try {
      const res = await fetch(
        `${apiUrl}/api/grocery/barcode/${encodeURIComponent(detectedCode)}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        throw new Error(data?.detail || `Barcode lookup failed (HTTP ${res.status}).`);
      }

      const product: BarcodeProduct = data;
      setBarcodeResult(product);
      if (product.product_name) setProductName(product.product_name);
      if (product.brand) setBrand(product.brand);
      if (product.category) setCategory(product.category);
      if (product.image_url) setImageUrl(product.image_url);
      if (product.nutrition_summary) setNutritionSummary(product.nutrition_summary);

      setBanner({
        type: product.found ? "success" : "info",
        text: product.found
          ? `Found "${product.product_name}"${product.brand ? ` (${product.brand})` : ""}. Review or edit details below.`
          : product.message,
      });
      setActiveScanner("none");
    } catch (err: unknown) {
      setBanner({
        type: "info",
        text:
          err instanceof Error
            ? `${err.message} You can still enter product details manually.`
            : "Barcode lookup failed; please enter the product name manually.",
      });
      setActiveScanner("none");
    } finally {
      setLookingUpBarcode(false);
    }
  };

  // Optional Expiry Date OCR Scan
  const handleOcrCaptured = async (rawText: string) => {
    setBanner(null);
    setOcrRawText(rawText);

    if (!rawText.trim()) {
      setExpiryResult({
        raw_text: "",
        expiry_date: null,
        manufactured_date: null,
        label_type: "UNKNOWN",
        confidence: "none",
        needs_confirmation: true,
        precision: "none",
        candidates: [],
        message: "No readable text found on the label. Please enter or confirm the expiry date manually.",
      });
      setOcrConfidence("low");
      setDateLabelType("UNKNOWN");
      setActiveScanner("none");
      return;
    }

    const token = await getFreshToken();
    if (!token) {
      router.replace("/login");
      return;
    }

    setParsingExpiry(true);
    try {
      const res = await fetch(`${apiUrl}/api/grocery/parse-expiry`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ raw_text: rawText }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        throw new Error(data?.detail || "Could not analyze expiry text.");
      }

      const parsed: ExpiryParseResult = data;
      setExpiryResult(parsed);
      setExpiryDate(parsed.expiry_date || "");
      setManufacturedDate(parsed.manufactured_date || "");
      setDateLabelType(parsed.label_type);
      setOcrConfidence(parsed.confidence === "none" ? "low" : parsed.confidence);

      setBanner({
        type: parsed.needs_confirmation ? "info" : "success",
        text: parsed.message,
      });
      setActiveScanner("none");
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text:
          err instanceof Error
            ? err.message
            : "Failed to parse scanned expiry label. Please verify manually.",
      });
      setOcrConfidence("low");
      setActiveScanner("none");
    } finally {
      setParsingExpiry(false);
    }
  };

  // Save Grocery Item (creates a distinct batch row so separate expiry dates are preserved)
  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);

    if (!productName.trim()) {
      setBanner({ type: "error", text: "Product name is required." });
      return;
    }

    const qtyCheck = validateQuantityForUnit(quantityText, unit);
    if (!qtyCheck.valid || qtyCheck.value === undefined) {
      setBanner({ type: "error", text: qtyCheck.error || "Please enter a valid positive quantity." });
      return;
    }

    const token = await getFreshToken();
    if (!token) {
      router.replace("/login");
      return;
    }

    setSavingItem(true);
    try {
      const payload = {
        barcode: barcode.trim() || null,
        product_name: productName.trim(),
        brand: brand.trim() || null,
        category: category.trim() || null,
        quantity: qtyCheck.value,
        unit,
        image_url: imageUrl,
        nutrition_summary: nutritionSummary,
        expiry_date: expiryDate || null,
        manufactured_date: manufacturedDate || null,
        date_label_type: expiryDate ? dateLabelType : "MANUAL",
        ocr_raw_text: ocrRawText || null,
        ocr_confidence: ocrConfidence,
        source: barcode.trim() ? "barcode_scan" : "manual",
        notify_days_before: Number(notifyDaysBefore) || 3,
        notification_enabled: notificationEnabled,
      };

      const res = await fetch(`${apiUrl}/api/grocery/items`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });

      const body = await res.json().catch(() => null);
      if (!res.ok) {
        const msg =
          typeof body?.detail === "string"
            ? body.detail
            : Array.isArray(body?.detail)
            ? body.detail.map((d: { msg?: string }) => d.msg).filter(Boolean).join("; ")
            : `Failed to save item (HTTP ${res.status}).`;
        throw new Error(msg);
      }

      setItems((prev) => [body, ...prev]);
      await fetchInventory(token);
      resetForm();
      setActiveTab("inventory");
      setBanner({
        type: "success",
        text: `Added "${body.product_name}" (${body.quantity} ${body.unit}) to your pantry inventory.`,
      });
    } catch (err: unknown) {
      // Keep user's typed form values intact on error!
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Could not save grocery item.",
      });
    } finally {
      setSavingItem(false);
    }
  };

  // Update item (used by Edit modal, +1, -1, and Mark Consumed)
  const patchGroceryItem = async (itemId: string, updates: Record<string, unknown>) => {
    const token = await getFreshToken();
    if (!token) {
      router.replace("/login");
      return;
    }

    const res = await fetch(`${apiUrl}/api/grocery/items/${itemId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(updates),
    });

    const body = await res.json().catch(() => null);
    if (!res.ok) {
      const msg =
        typeof body?.detail === "string"
          ? body.detail
          : `Failed to update item (HTTP ${res.status}).`;
      throw new Error(msg);
    }

    const updated: GroceryItem = body;
    setItems((prev) => prev.map((it) => (it.id === itemId ? updated : it)));
  };

  const handleEditSave = async (itemId: string, updates: Record<string, unknown>) => {
    await patchGroceryItem(itemId, updates);
    await fetchInventory();
    setBanner({
      type: "success",
      text: `Updated "${String(updates.product_name || "grocery item")}".`,
    });
  };

  const handleAdjustQuantity = async (item: GroceryItem, delta: 1 | -1) => {
    setBanner(null);
    const nextQty = Math.round((item.quantity + delta) * 100) / 100;

    // Prevent negative or zero quantities — prompt user cleanly!
    if (nextQty <= 0) {
      setPendingConfirm({ kind: "zero_qty", item });
      return;
    }

    setBusyItemId(item.id);
    try {
      await patchGroceryItem(item.id, { quantity: nextQty });
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to update quantity.",
      });
    } finally {
      setBusyItemId(null);
    }
  };

  const handlePermanentDelete = async (item: GroceryItem) => {
    const token = await getFreshToken();
    if (!token) return;
    setConfirmBusy(true);
    try {
      const res = await fetch(`${apiUrl}/api/grocery/items/${item.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.detail || "Could not remove item.");
      }
      setItems((prev) => prev.filter((it) => it.id !== item.id));
      setPendingConfirm(null);
      setBanner({
        type: "success",
        text: `Removed "${item.product_name}" from your pantry inventory.`,
      });
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to delete grocery item.",
      });
    } finally {
      setConfirmBusy(false);
    }
  };

  const handleMarkConsumedFromDialog = async (item: GroceryItem) => {
    setConfirmBusy(true);
    try {
      await patchGroceryItem(item.id, { status: "consumed" });
      setPendingConfirm(null);
      setBanner({
        type: "success",
        text: `Marked "${item.product_name}" as consumed.`,
      });
    } catch (err: unknown) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Could not update item status.",
      });
    } finally {
      setConfirmBusy(false);
    }
  };

  if (loadingAuth) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center font-sans text-slate-600">
        <div className="flex items-center gap-2 text-sm">
          <span className="h-4 w-4 border-2 border-emerald-600 border-t-transparent rounded-full animate-spin" />
          Loading Smart Grocery Management...
        </div>
      </div>
    );
  }

  const qtyInputProps = getQuantityInputProps(unit);
  const activeItems = items.filter((i) => i.status === "active");
  const expiringSoonCount = activeItems.filter((i) => i.expiry_status === "expiring_soon").length;
  const expiredCount = activeItems.filter((i) => i.expiry_status === "expired").length;

  const filteredItems = items.filter((item) => {
    if (inventoryFilter === "consumed") return item.status === "consumed";
    if (item.status !== "active") return false;
    if (inventoryFilter === "expiring_soon") return item.expiry_status === "expiring_soon";
    if (inventoryFilter === "expired") return item.expiry_status === "expired";
    return true;
  });

  return (
    <div className="min-h-screen bg-slate-50 font-sans text-slate-900 pb-16">
      {/* Header */}
      <header className="h-16 border-b border-slate-200 bg-white px-4 sm:px-8 flex items-center justify-between sticky top-0 z-20">
        <div className="flex items-center gap-2.5 min-w-0">
          <Link href="/" className="flex items-center gap-2 shrink-0">
            <div className="h-8 w-8 rounded-lg bg-emerald-600 flex items-center justify-center text-white font-bold text-lg shadow-xs">
              F
            </div>
            <span className="text-base sm:text-lg font-bold tracking-tight text-slate-900">
              FoodBridge AI
            </span>
          </Link>
          <span className="text-slate-300 hidden sm:inline">/</span>
          <span className="text-xs sm:text-sm font-semibold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full truncate">
            Smart Grocery
          </span>
        </div>

        <Link
          href="/"
          className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 transition-colors shrink-0"
        >
          Dashboard
        </Link>
      </header>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 pt-6 space-y-6">
        {/* Title & Mode Switcher */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
              Smart Grocery Management
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              Add groceries manually or use optional barcode &amp; expiry OCR camera scanning.
            </p>
          </div>

          <div className="inline-flex p-1 rounded-xl bg-slate-200/80 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setActiveTab("add")}
              className={`px-4 py-2 rounded-lg text-xs font-semibold transition-all ${
                activeTab === "add"
                  ? "bg-white text-emerald-700 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              ➕ Add Grocery
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab("inventory");
                fetchInventory();
              }}
              className={`px-4 py-2 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 ${
                activeTab === "inventory"
                  ? "bg-white text-emerald-700 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              📦 Pantry ({activeItems.length})
            </button>
          </div>
        </div>

        {/* Status Banner */}
        {banner && (
          <div
            className={`p-3.5 rounded-xl border text-xs font-medium flex items-start justify-between gap-3 ${
              banner.type === "success"
                ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                : banner.type === "error"
                ? "bg-rose-50 border-rose-200 text-rose-800"
                : "bg-amber-50 border-amber-200 text-amber-900"
            }`}
          >
            <span>{banner.text}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="opacity-70 hover:opacity-100 shrink-0"
            >
              ✕
            </button>
          </div>
        )}

        {/* TAB 1: ADD GROCERY WORKFLOW */}
        {activeTab === "add" && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 sm:p-7 space-y-5">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
              <div>
                <h2 className="text-base font-bold text-slate-900">Add Grocery Item</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Enter the product name directly, or optionally scan a barcode and expiry label to auto-fill.
                </p>
              </div>
              {(productName || barcode || expiryDate) && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-xs font-semibold text-slate-500 hover:text-slate-800 shrink-0"
                >
                  Clear Form
                </button>
              )}
            </div>

            {/* Optional Barcode Scanner Panel */}
            {activeScanner === "barcode" && (
              <div className="rounded-2xl border-2 border-emerald-500 bg-slate-50/70 p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-emerald-800">
                    Optional Barcode Scanner
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveScanner("none")}
                    className="text-xs font-semibold text-slate-600 hover:text-slate-900"
                  >
                    ✕ Close Scanner
                  </button>
                </div>
                {lookingUpBarcode ? (
                  <div className="py-10 text-center space-y-2 text-xs text-slate-600">
                    <div className="h-6 w-6 border-2 border-emerald-600 border-t-transparent rounded-full animate-spin mx-auto" />
                    <p className="font-semibold">Looking up barcode {barcode} in Open Food Facts...</p>
                  </div>
                ) : (
                  <BarcodeScanner onDetected={handleBarcodeDetected} />
                )}
              </div>
            )}

            {/* Optional Expiry Date OCR Panel */}
            {activeScanner === "ocr" && (
              <div className="rounded-2xl border-2 border-emerald-500 bg-slate-50/70 p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-emerald-800">
                    Expiry Date OCR Scanner
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveScanner("none")}
                    className="text-xs font-semibold text-slate-600 hover:text-slate-900"
                  >
                    ✕ Close Scanner
                  </button>
                </div>
                <ExpiryOcrScanner
                  processing={parsingExpiry}
                  onOcrCaptured={handleOcrCaptured}
                  onSkipManual={() => {
                    setDateLabelType("MANUAL");
                    setOcrConfidence("manual");
                    setActiveScanner("none");
                  }}
                />
              </div>
            )}

            {/* Detected Barcode Product Banner (if scanned) */}
            {barcodeResult && (
              <div className="flex items-center gap-3 p-3.5 rounded-xl bg-emerald-50/50 border border-emerald-200">
                {imageUrl ? (
                  <img
                    src={imageUrl}
                    alt={productName || "Product"}
                    className="h-12 w-12 rounded-xl object-cover border border-slate-200 bg-white shrink-0"
                  />
                ) : (
                  <div className="h-12 w-12 rounded-xl bg-emerald-600 text-white flex items-center justify-center text-xl shrink-0">
                    🛒
                  </div>
                )}
                <div className="min-w-0 flex-1 text-xs">
                  <div className="font-bold text-slate-900 truncate">
                    {barcodeResult.found
                      ? `${productName || barcodeResult.product_name}`
                      : `Unknown Barcode: ${barcode}`}
                  </div>
                  <div className="text-slate-600 truncate">
                    {barcodeResult.found
                      ? `${brand || "Brand N/A"} ${category ? `• ${category}` : ""}`
                      : "Not found in Open Food Facts — please fill product name below."}
                  </div>
                </div>
                <span className="text-[11px] font-mono text-slate-500 shrink-0 hidden sm:inline">
                  #{barcode}
                </span>
              </div>
            )}

            {/* OCR Extraction Result & Confirmation Box */}
            {expiryResult && (
              <div
                className={`p-3.5 rounded-xl border text-xs space-y-2 ${
                  expiryResult.needs_confirmation
                    ? "bg-amber-50 border-amber-200 text-amber-900"
                    : "bg-emerald-50 border-emerald-200 text-emerald-900"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold">
                    {expiryResult.needs_confirmation
                      ? "⚠️ Please Confirm or Correct Expiry Date"
                      : "✓ Expiry Date Extracted"}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-white/80 text-[11px] font-semibold border border-current/20">
                    {LABEL_BADGES[dateLabelType]} • {ocrConfidence.toUpperCase()} confidence
                  </span>
                </div>
                <p>{expiryResult.message}</p>

                {expiryResult.candidates.length > 1 && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <span className="text-[11px] font-semibold">Detected options:</span>
                    {expiryResult.candidates.map((cand) => (
                      <button
                        key={cand}
                        type="button"
                        onClick={() => setExpiryDate(cand)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
                          expiryDate === cand
                            ? "bg-emerald-600 border-emerald-600 text-white"
                            : "bg-white border-amber-300 text-amber-900 hover:bg-amber-100"
                        }`}
                      >
                        {cand}
                      </button>
                    ))}
                  </div>
                )}

                {ocrRawText && (
                  <details className="text-[11px] opacity-80">
                    <summary className="cursor-pointer font-semibold">View raw OCR text</summary>
                    <pre className="mt-1 whitespace-pre-wrap font-mono bg-white/70 p-2 rounded-lg border border-black/10">
                      {ocrRawText}
                    </pre>
                  </details>
                )}
              </div>
            )}

            {/* Main Add Grocery Form */}
            <form onSubmit={handleSaveItem} className="space-y-4">
              {/* Product Name + Optional Scan Barcode Button */}
              <div>
                <label
                  htmlFor="productName"
                  className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1"
                >
                  Product Name *
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    id="productName"
                    type="text"
                    required
                    value={productName}
                    onChange={(e) => setProductName(e.target.value)}
                    placeholder="e.g. Organic Whole Milk, Rolled Oats, Greek Yogurt"
                    className="flex-1 px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setActiveScanner(activeScanner === "barcode" ? "none" : "barcode")
                    }
                    className={`px-4 py-2.5 rounded-lg text-xs font-semibold border transition-colors shrink-0 flex items-center justify-center gap-1.5 ${
                      activeScanner === "barcode"
                        ? "bg-emerald-600 border-emerald-600 text-white"
                        : "bg-emerald-50 border-emerald-300 text-emerald-800 hover:bg-emerald-100"
                    }`}
                  >
                    📷 {activeScanner === "barcode" ? "Hide Scanner" : "Scan Barcode (Optional)"}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
                    Brand <span className="text-slate-400 font-normal lowercase">(optional)</span>
                  </label>
                  <input
                    type="text"
                    value={brand}
                    onChange={(e) => setBrand(e.target.value)}
                    placeholder="e.g. Amul, Horizon, Store Brand"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
                    Category <span className="text-slate-400 font-normal lowercase">(optional)</span>
                  </label>
                  <input
                    type="text"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    placeholder="e.g. Dairy, Produce, Grains"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>

              {/* Expiry Date + Optional Scan Expiry OCR Button */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
                    Expiry Date {expiryResult?.needs_confirmation ? "(Confirm)" : "(Optional)"}
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="date"
                      value={expiryDate}
                      onChange={(e) => setExpiryDate(e.target.value)}
                      className={`flex-1 px-3.5 py-2.5 rounded-lg border text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                        !expiryDate && expiryResult?.needs_confirmation
                          ? "border-amber-400 bg-amber-50/40"
                          : "border-slate-300"
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setActiveScanner(activeScanner === "ocr" ? "none" : "ocr")
                      }
                      className={`px-4 py-2.5 rounded-lg text-xs font-semibold border transition-colors shrink-0 flex items-center justify-center gap-1.5 ${
                        activeScanner === "ocr"
                          ? "bg-emerald-600 border-emerald-600 text-white"
                          : "bg-emerald-50 border-emerald-300 text-emerald-800 hover:bg-emerald-100"
                      }`}
                    >
                      🗓️ {activeScanner === "ocr" ? "Hide OCR" : "Scan Expiry Date"}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
                    Date Label Type
                  </label>
                  <select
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

              {/* Quantity (fixed unit-aware step & min, defaults to 1) & Unit */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div>
                  <label
                    htmlFor="groceryQuantity"
                    className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1"
                  >
                    Quantity *
                  </label>
                  <input
                    id="groceryQuantity"
                    type="number"
                    required
                    step={qtyInputProps.step}
                    min={qtyInputProps.min}
                    inputMode={qtyInputProps.inputMode}
                    value={quantityText}
                    onChange={(e) => {
                      setQuantityText(e.target.value);
                      setBanner(null);
                    }}
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label
                    htmlFor="groceryUnit"
                    className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1"
                  >
                    Unit
                  </label>
                  <select
                    id="groceryUnit"
                    value={unit}
                    onChange={(e) => {
                      setUnit(e.target.value);
                      setBanner(null);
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

                {/* Alert Preference */}
                <div className="col-span-2 flex flex-col justify-end">
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                    <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={notificationEnabled}
                        onChange={(e) => setNotificationEnabled(e.target.checked)}
                        className="h-4 w-4 accent-emerald-600 rounded"
                      />
                      Expiry alert
                    </label>
                    {notificationEnabled && (
                      <select
                        value={notifyDaysBefore}
                        onChange={(e) => setNotifyDaysBefore(parseInt(e.target.value, 10))}
                        className="px-2 py-1 rounded border border-slate-300 bg-white text-xs font-semibold"
                        aria-label="Notify days before expiry"
                      >
                        <option value={1}>1d before</option>
                        <option value={3}>3d before</option>
                        <option value={5}>5d before</option>
                        <option value={7}>7d before</option>
                      </select>
                    )}
                  </div>
                </div>
              </div>

              {/* Pre-Save Summary Preview */}
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-slate-800">Ready to save:</span>{" "}
                  {productName.trim() || "Untitled product"} • {quantityText || "1"} {unit}
                  {expiryDate ? ` • ${LABEL_BADGES[dateLabelType]} ${expiryDate}` : " • No expiry set"}
                </div>
                {barcode.trim() && (
                  <span className="font-mono text-[11px] text-slate-400">#{barcode.trim()}</span>
                )}
              </div>

              <div className="flex flex-col sm:flex-row items-center justify-end gap-3 pt-2 border-t border-slate-100">
                <button
                  type="submit"
                  disabled={savingItem}
                  className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  {savingItem ? (
                    <>
                      <span className="h-3.5 w-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      Saving to Pantry...
                    </>
                  ) : (
                    <>✓ Save to Pantry Inventory</>
                  )}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* TAB 2: PANTRY INVENTORY */}
        {activeTab === "inventory" && (
          <div className="space-y-4">
            {/* Summary Metrics */}
            <div className="grid grid-cols-3 gap-3 text-xs">
              <div className="p-4 rounded-xl bg-white border border-slate-200 shadow-2xs">
                <span className="text-slate-400 uppercase font-semibold text-[10px] block">
                  Active Items
                </span>
                <span className="text-xl font-bold text-slate-900 mt-0.5 block">
                  {activeItems.length}
                </span>
              </div>
              <div className="p-4 rounded-xl bg-amber-50/70 border border-amber-200 shadow-2xs">
                <span className="text-amber-700 uppercase font-semibold text-[10px] block">
                  Expiring Soon
                </span>
                <span className="text-xl font-bold text-amber-900 mt-0.5 block">
                  {expiringSoonCount}
                </span>
              </div>
              <div className="p-4 rounded-xl bg-rose-50/70 border border-rose-200 shadow-2xs">
                <span className="text-rose-700 uppercase font-semibold text-[10px] block">
                  Expired
                </span>
                <span className="text-xl font-bold text-rose-900 mt-0.5 block">
                  {expiredCount}
                </span>
              </div>
            </div>

            {/* Filter Pills & Add Shortcut */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: "all" as InventoryFilter, label: "All Active" },
                  { id: "expiring_soon" as InventoryFilter, label: "Expiring Soon" },
                  { id: "expired" as InventoryFilter, label: "Expired" },
                  { id: "consumed" as InventoryFilter, label: "Consumed" },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setInventoryFilter(f.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                      inventoryFilter === f.id
                        ? "bg-emerald-600 border-emerald-600 text-white"
                        : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => {
                  resetForm();
                  setActiveTab("add");
                }}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs"
              >
                + Add Grocery
              </button>
            </div>

            {/* Inventory List */}
            {loadingItems ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-xs text-slate-500">
                <div className="h-5 w-5 border-2 border-emerald-600 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
                Loading your grocery inventory...
              </div>
            ) : filteredItems.length === 0 ? (
              <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center space-y-3">
                <div className="text-3xl">🧺</div>
                <p className="text-sm font-semibold text-slate-800">No items match this view</p>
                <p className="text-xs text-slate-500">
                  Add groceries manually or scan barcodes &amp; expiry dates to keep track of freshness.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    resetForm();
                    setActiveTab("add");
                  }}
                  className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                >
                  ➕ Add Grocery Item
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredItems.map((item) => {
                  const isRowBusy = busyItemId === item.id;
                  const cardHighlight =
                    item.expiry_status === "expired" && item.status === "active"
                      ? "border-rose-300 bg-rose-50/20"
                      : item.expiry_status === "expiring_soon" && item.status === "active"
                      ? "border-amber-300 bg-amber-50/20"
                      : "border-slate-200 bg-white";

                  const statusBadge =
                    item.expiry_status === "expired"
                      ? "bg-rose-100 text-rose-800 border-rose-200"
                      : item.expiry_status === "expiring_soon"
                      ? "bg-amber-100 text-amber-800 border-amber-200"
                      : item.expiry_status === "fresh"
                      ? "bg-emerald-100 text-emerald-800 border-emerald-200"
                      : "bg-slate-100 text-slate-600 border-slate-200";

                  const expiryText =
                    item.days_until_expiry === null
                      ? "No expiry date"
                      : item.days_until_expiry < 0
                      ? `Expired ${Math.abs(item.days_until_expiry)}d ago`
                      : item.days_until_expiry === 0
                      ? "Expires today"
                      : `Expires in ${item.days_until_expiry}d`;

                  return (
                    <div
                      key={item.id}
                      className={`rounded-2xl border p-4 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${cardHighlight}`}
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        {item.image_url ? (
                          <img
                            src={item.image_url}
                            alt={item.product_name}
                            className="h-12 w-12 rounded-xl object-cover border border-slate-200 shrink-0 bg-white"
                          />
                        ) : (
                          <div className="h-12 w-12 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center text-xl shrink-0">
                            🥫
                          </div>
                        )}
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h4 className="text-sm font-bold text-slate-900 truncate">
                              {item.product_name}
                            </h4>
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${statusBadge}`}
                            >
                              {expiryText}
                            </span>
                          </div>
                          <div className="text-xs text-slate-500">
                            {[item.brand, item.category].filter(Boolean).join(" • ") || "Grocery Item"}
                            {item.expiry_date
                              ? ` • ${LABEL_BADGES[item.date_label_type]}: ${item.expiry_date}`
                              : ""}
                          </div>
                          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                            <span>
                              Qty:{" "}
                              <strong className="text-slate-700">
                                {item.quantity} {item.unit}
                              </strong>
                            </span>
                            {item.notification_enabled && (
                              <span>🔔 Alert {item.notify_days_before}d before</span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Quantity Controls (-1 / +1), Edit, and Remove */}
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {item.status === "active" && (
                          <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white overflow-hidden">
                            <button
                              type="button"
                              disabled={isRowBusy}
                              onClick={() => handleAdjustQuantity(item, -1)}
                              className="px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                              title="Decrease quantity by 1"
                            >
                              -1
                            </button>
                            <span className="px-2.5 py-1.5 text-xs font-semibold text-slate-900 border-x border-slate-200 bg-slate-50">
                              {item.quantity} {item.unit}
                            </span>
                            <button
                              type="button"
                              disabled={isRowBusy}
                              onClick={() => handleAdjustQuantity(item, 1)}
                              className="px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                              title="Increase quantity by 1"
                            >
                              +1
                            </button>
                          </div>
                        )}

                        <button
                          type="button"
                          disabled={isRowBusy}
                          onClick={() => setEditingItem(item)}
                          className="px-3 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs font-semibold hover:bg-emerald-100 disabled:opacity-50"
                        >
                          Edit
                        </button>

                        <button
                          type="button"
                          disabled={isRowBusy}
                          onClick={() => setPendingConfirm({ kind: "delete", item })}
                          className="px-3 py-1.5 rounded-lg bg-rose-50 text-rose-700 text-xs font-semibold hover:bg-rose-100 disabled:opacity-50"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Edit Item Modal */}
      {editingItem && (
        <EditGroceryModal
          item={editingItem}
          onClose={() => setEditingItem(null)}
          onSave={handleEditSave}
        />
      )}

      {/* Confirmation Dialogs (Permanent Deletion & Zero-Quantity Check) */}
      {pendingConfirm?.kind === "delete" && (
        <ConfirmDialog
          title="Remove Grocery Item?"
          message={`Are you sure you want to permanently remove "${pendingConfirm.item.product_name}" (${pendingConfirm.item.quantity} ${pendingConfirm.item.unit}) from your pantry inventory?`}
          busy={confirmBusy}
          onCancel={() => setPendingConfirm(null)}
          actions={[
            {
              label: "Yes, Remove",
              variant: "danger",
              onClick: () => handlePermanentDelete(pendingConfirm.item),
            },
          ]}
        />
      )}

      {pendingConfirm?.kind === "zero_qty" && (
        <ConfirmDialog
          title="Quantity Reached Zero"
          message={`Reducing "${pendingConfirm.item.product_name}" by 1 brings the quantity to zero or below. Would you like to remove it from your inventory or mark it as consumed?`}
          busy={confirmBusy}
          onCancel={() => setPendingConfirm(null)}
          actions={[
            {
              label: "Mark Consumed",
              variant: "primary",
              onClick: () => handleMarkConsumedFromDialog(pendingConfirm.item),
            },
            {
              label: "Remove Item",
              variant: "danger",
              onClick: () => handlePermanentDelete(pendingConfirm.item),
            },
          ]}
        />
      )}
    </div>
  );
}
