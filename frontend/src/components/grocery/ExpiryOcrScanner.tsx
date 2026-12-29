"use client";

import { useEffect, useRef, useState } from "react";

type ExpiryOcrScannerProps = {
  onOcrCaptured: (rawText: string) => Promise<void> | void;
  onSkipManual: () => void;
  processing?: boolean;
};

/**
 * Preprocess a canvas image into high-contrast grayscale to improve OCR accuracy
 * on printed EXP / Best Before / Use By / MFD labels.
 */
function enhanceContrastForOcr(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = imgData.data;

  for (let i = 0; i < data.length; i += 4) {
    // Perceived luminance
    const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    // Mild contrast stretch around midpoint
    const contrasted = Math.max(0, Math.min(255, (gray - 128) * 1.45 + 128));
    data[i] = contrasted;
    data[i + 1] = contrasted;
    data[i + 2] = contrasted;
  }
  ctx.putImageData(imgData, 0, 0);
}

export default function ExpiryOcrScanner({
  onOcrCaptured,
  onSkipManual,
  processing = false,
}: ExpiryOcrScannerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [ocrRunning, setOcrRunning] = useState(false);
  const [ocrProgress, setOcrProgress] = useState<number>(0);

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

  const runTesseractOnCanvas = async (canvas: HTMLCanvasElement) => {
    setOcrRunning(true);
    setOcrProgress(0);
    setCameraError(null);

    try {
      enhanceContrastForOcr(canvas);
      const { createWorker } = await import("tesseract.js");
      const worker = await createWorker("eng", 1, {
        logger: (m) => {
          if (m.status === "recognizing text" && typeof m.progress === "number") {
            setOcrProgress(Math.round(m.progress * 100));
          }
        },
      });
      try {
        const {
          data: { text },
        } = await worker.recognize(canvas);
        stopCamera();
        await onOcrCaptured(text.trim());
      } finally {
        await worker.terminate();
      }
    } catch {
      setCameraError(
        "OCR could not read the label image. Try holding the label steady in bright light or enter the date manually."
      );
    } finally {
      setOcrRunning(false);
      setOcrProgress(0);
    }
  };

  const startCamera = async () => {
    setCameraError(null);

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        "Live camera access is unavailable here (HTTPS is required on mobile browsers). Use 'Take / Upload Label Photo' or enter the date manually."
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
      await new Promise((r) => setTimeout(r, 80));

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
    } catch (err: unknown) {
      stopCamera();
      if (err instanceof DOMException && err.name === "NotAllowedError") {
        setCameraError(
          "Camera permission was denied. Please allow camera access or upload a photo of the expiry label below."
        );
      } else {
        setCameraError(
          "Could not start the camera. You can upload a photo of the expiry label or enter it manually."
        );
      }
    }
  };

  const captureFromVideoAndRead = async () => {
    const video = videoRef.current;
    if (!video || video.readyState < 2) return;

    const vw = video.videoWidth;
    const vh = video.videoHeight;
    // Crop center strip matching the on-screen alignment guide
    const cropW = Math.round(vw * 0.8);
    const cropH = Math.round(vh * 0.42);
    const sx = Math.round((vw - cropW) / 2);
    const sy = Math.round((vh - cropH) / 2);

    const canvas = document.createElement("canvas");
    canvas.width = cropW;
    canvas.height = cropH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.drawImage(video, sx, sy, cropW, cropH, 0, 0, cropW, cropH);
    await runTesseractOnCanvas(canvas);
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCameraError(null);

    const imgUrl = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("Failed to load image"));
        img.src = imgUrl;
      });

      // Cap large phone photos at 1400px wide for fast mobile OCR
      const maxWidth = 1400;
      const scale = img.width > maxWidth ? maxWidth / img.width : 1;
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      await runTesseractOnCanvas(canvas);
    } catch {
      setCameraError("Could not process the selected photo. Please try again.");
    } finally {
      URL.revokeObjectURL(imgUrl);
      e.target.value = "";
    }
  };

  const busy = ocrRunning || processing;

  return (
    <div className="space-y-4">
      {cameraError && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
          {cameraError}
        </div>
      )}

      {cameraActive ? (
        <div className="space-y-3">
          <div className="relative rounded-2xl overflow-hidden bg-slate-950 border-2 border-emerald-500 shadow-sm">
            <video
              ref={videoRef}
              playsInline
              muted
              className="w-full h-64 sm:h-72 object-cover"
            />
            <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
              <div className="w-[80%] h-[42%] border-2 border-emerald-400 rounded-xl shadow-[0_0_0_9999px_rgba(2,6,23,0.45)] flex items-end justify-center pb-2">
                <span className="text-[11px] font-semibold text-emerald-200 bg-slate-950/75 px-2.5 py-0.5 rounded-full">
                  Align EXP / Best Before / Use By date here
                </span>
              </div>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={stopCamera}
              className="absolute top-3 right-3 px-3 py-1.5 rounded-lg bg-slate-900/80 text-white text-xs font-semibold hover:bg-slate-900"
            >
              Cancel
            </button>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={captureFromVideoAndRead}
            className="w-full py-3 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
          >
            {busy ? (
              <>
                <span className="h-4 w-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                {ocrRunning ? `Reading Expiry Label (${ocrProgress}%)...` : "Analyzing Date..."}
              </>
            ) : (
              <>📸 Capture &amp; Read Expiry Date</>
            )}
          </button>
        </div>
      ) : (
        <div className="border-2 border-dashed border-emerald-200 bg-emerald-50/40 rounded-2xl p-6 text-center space-y-4">
          <div className="h-12 w-12 rounded-2xl bg-emerald-600 text-white flex items-center justify-center text-2xl mx-auto shadow-xs">
            🗓️
          </div>
          <div>
            <h4 className="text-sm font-bold text-slate-900">Scan Printed Expiry Date</h4>
            <p className="text-xs text-slate-600 mt-1 max-w-sm mx-auto">
              Capture the printed <span className="font-semibold">EXP</span>,{" "}
              <span className="font-semibold">Best Before</span>,{" "}
              <span className="font-semibold">Use By</span>, or{" "}
              <span className="font-semibold">MFD</span> label for automatic OCR date extraction.
            </p>
          </div>

          {busy ? (
            <div className="py-2 flex items-center justify-center gap-2 text-xs font-semibold text-emerald-700">
              <span className="h-4 w-4 border-2 border-emerald-600 border-t-transparent rounded-full animate-spin" />
              {ocrRunning ? `Reading Expiry Label (${ocrProgress}%)...` : "Interpreting Date..."}
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
              <button
                type="button"
                onClick={startCamera}
                className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition-colors"
              >
                Open Expiry Camera
              </button>

              <label className="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-emerald-300 bg-white hover:bg-emerald-50 text-emerald-800 text-xs font-semibold cursor-pointer transition-colors text-center">
                Take / Upload Label Photo
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handlePhotoUpload}
                  className="hidden"
                />
              </label>
            </div>
          )}
        </div>
      )}

      <div className="flex items-center justify-end pt-1">
        <button
          type="button"
          disabled={busy}
          onClick={onSkipManual}
          className="text-xs font-semibold text-slate-500 hover:text-emerald-700 hover:underline disabled:opacity-50"
        >
          Label unreadable or fresh produce? Enter date manually →
        </button>
      </div>
    </div>
  );
}
