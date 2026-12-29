"use client";

import { useEffect, useRef, useState } from "react";

type BarcodeScannerProps = {
  onDetected: (barcode: string) => void;
  disabled?: boolean;
};

declare global {
  interface Window {
    BarcodeDetector?: new (options?: { formats?: string[] }) => {
      detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue: string }>>;
    };
  }
}

export default function BarcodeScanner({ onDetected, disabled }: BarcodeScannerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const detectedRef = useRef(false);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manualBarcode, setManualBarcode] = useState("");
  const [decodingImage, setDecodingImage] = useState(false);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, []);

  const handleCodeFound = (rawCode: string) => {
    const cleaned = rawCode.trim();
    if (!cleaned || detectedRef.current) return;
    detectedRef.current = true;
    stopCamera();
    onDetected(cleaned);
  };

  const startCameraScan = async () => {
    setCameraError(null);
    detectedRef.current = false;

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        "Live camera access is unavailable in this browser/context (HTTPS is required on mobile devices). You can upload a barcode photo or type the barcode below."
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });

      streamRef.current = stream;
      setCameraActive(true);

      // Wait briefly for video element ref to attach
      await new Promise((r) => setTimeout(r, 80));
      const video = videoRef.current;
      if (!video) return;

      video.srcObject = stream;
      await video.play();

      // Prefer native BarcodeDetector when supported (fast hardware path on Android Chrome)
      if (typeof window !== "undefined" && window.BarcodeDetector) {
        const detector = new window.BarcodeDetector({
          formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "qr_code"],
        });

        const scanLoop = async () => {
          if (!streamRef.current || detectedRef.current || !videoRef.current) return;
          try {
            if (videoRef.current.readyState >= 2) {
              const results = await detector.detect(videoRef.current);
              if (results.length > 0 && results[0].rawValue) {
                handleCodeFound(results[0].rawValue);
                return;
              }
            }
          } catch {
            // Ignore transient frame decode errors
          }
          if (streamRef.current && !detectedRef.current) {
            requestAnimationFrame(scanLoop);
          }
        };
        requestAnimationFrame(scanLoop);
        return;
      }

      // Cross-browser fallback (iOS Safari / Firefox / Desktop): @zxing/library
      const { BrowserMultiFormatReader } = await import("@zxing/library");
      const reader = new BrowserMultiFormatReader();
      reader.decodeFromVideoElementContinuously(video, (result) => {
        if (result && !detectedRef.current) {
          reader.reset();
          handleCodeFound(result.getText());
        }
      });
    } catch (err: unknown) {
      stopCamera();
      if (err instanceof DOMException && err.name === "NotAllowedError") {
        setCameraError(
          "Camera permission was denied. Please allow camera access in browser settings, or upload a photo / enter the barcode below."
        );
      } else {
        setCameraError(
          "Could not start the camera. Try uploading a photo of the barcode or enter it manually below."
        );
      }
    }
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCameraError(null);
    setDecodingImage(true);

    try {
      const { BrowserMultiFormatReader } = await import("@zxing/library");
      const reader = new BrowserMultiFormatReader();
      const imageUrl = URL.createObjectURL(file);
      try {
        const result = await reader.decodeFromImageUrl(imageUrl);
        onDetected(result.getText().trim());
      } finally {
        URL.revokeObjectURL(imageUrl);
      }
    } catch {
      setCameraError(
        "Could not detect a clear barcode in that image. Try another photo with good lighting or enter the barcode digits."
      );
    } finally {
      setDecodingImage(false);
      e.target.value = "";
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualBarcode.trim()) return;
    onDetected(manualBarcode.trim());
  };

  return (
    <div className="space-y-4">
      {cameraError && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
          {cameraError}
        </div>
      )}

      {/* Camera Viewfinder */}
      {cameraActive ? (
        <div className="relative rounded-2xl overflow-hidden bg-slate-950 border-2 border-emerald-500 shadow-sm">
          <video
            ref={videoRef}
            playsInline
            muted
            className="w-full h-64 sm:h-72 object-cover"
          />
          {/* Target Overlay */}
          <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
            <div className="w-64 h-28 border-2 border-emerald-400 rounded-xl shadow-[0_0_0_9999px_rgba(2,6,23,0.45)] flex items-end justify-center pb-2">
              <span className="text-[11px] font-semibold text-emerald-200 bg-slate-950/70 px-2.5 py-0.5 rounded-full">
                Align barcode inside frame
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={stopCamera}
            className="absolute top-3 right-3 px-3 py-1.5 rounded-lg bg-slate-900/80 text-white text-xs font-semibold hover:bg-slate-900"
          >
            Stop Camera
          </button>
        </div>
      ) : (
        <div className="border-2 border-dashed border-emerald-200 bg-emerald-50/40 rounded-2xl p-6 text-center space-y-4">
          <div className="h-12 w-12 rounded-2xl bg-emerald-600 text-white flex items-center justify-center text-2xl mx-auto shadow-xs">
            📷
          </div>
          <div>
            <h4 className="text-sm font-bold text-slate-900">Scan Product Barcode</h4>
            <p className="text-xs text-slate-600 mt-1 max-w-sm mx-auto">
              Point your rear camera at the package barcode (EAN/UPC) to automatically identify the product.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <button
              type="button"
              disabled={disabled || decodingImage}
              onClick={startCameraScan}
              className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition-colors disabled:opacity-60"
            >
              Open Camera Scanner
            </button>

            <label className="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-emerald-300 bg-white hover:bg-emerald-50 text-emerald-800 text-xs font-semibold cursor-pointer transition-colors text-center">
              {decodingImage ? "Reading Photo..." : "Take / Upload Photo"}
              <input
                type="file"
                accept="image/*"
                capture="environment"
                disabled={disabled || decodingImage}
                onChange={handlePhotoUpload}
                className="hidden"
              />
            </label>
          </div>
        </div>
      )}

      {/* Fallback Manual Entry */}
      <form onSubmit={handleManualSubmit} className="pt-2 border-t border-slate-100">
        <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
          Fallback: Enter Barcode Digits Manually
        </label>
        <div className="flex gap-2">
          <input
            type="text"
            inputMode="numeric"
            disabled={disabled}
            value={manualBarcode}
            onChange={(e) => setManualBarcode(e.target.value)}
            placeholder="e.g. 3017620422003"
            className="flex-1 px-3.5 py-2 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
          <button
            type="submit"
            disabled={disabled || !manualBarcode.trim()}
            className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold disabled:opacity-50"
          >
            Look Up
          </button>
        </div>
      </form>
    </div>
  );
}
