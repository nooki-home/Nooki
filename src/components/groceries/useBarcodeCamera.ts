"use client";

import { useEffect, useRef, useState } from "react";

export type CameraState = "off" | "asking" | "on" | "failed";

type Detector = { detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]> };
type DetectorClass = { new (options: { formats: string[] }): Detector; getSupportedFormats(): Promise<string[]> };
type Read = (video: HTMLVideoElement) => Promise<string | undefined>;

/** The browser's own BarcodeDetector where it exists; otherwise ZXing (pure JS), loaded only when needed. */
async function barcodeReader(): Promise<Read> {
  const Native = (window as unknown as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
  if (Native && (await Native.getSupportedFormats()).includes("ean_13")) {
    const detector = new Native({ formats: ["ean_13", "upc_a"] });
    return async (video) => (await detector.detect(video))[0]?.rawValue;
  }
  const zxing = await import("@zxing/library");
  const reader = new zxing.MultiFormatReader();
  reader.setHints(new Map([[zxing.DecodeHintType.POSSIBLE_FORMATS, [zxing.BarcodeFormat.EAN_13, zxing.BarcodeFormat.UPC_A]]]));
  const canvas = document.createElement("canvas");
  return async (video) => {
    if (!video.videoWidth) return undefined;
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d", { willReadFrequently: true })!.drawImage(video, 0, 0);
    try {
      const bitmap = new zxing.BinaryBitmap(new zxing.HybridBinarizer(new zxing.HTMLCanvasElementLuminanceSource(canvas)));
      return reader.decodeWithState(bitmap).getText();
    } catch {
      return undefined; // no barcode in this frame
    }
  };
}

/** Camera preview that calls `onCode` with the first barcode it reads, then switches itself off. */
export function useBarcodeCamera(onCode: (code: string) => void) {
  const [state, setState] = useState<CameraState>("off");
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  /** Bumped on every start and stop, so a stale loop or permission answer does nothing. */
  const session = useRef(0);

  const release = () => {
    session.current++;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  };
  useEffect(() => release, []);

  const stop = () => {
    release();
    setState("off");
  };

  const start = async () => {
    release();
    const mine = session.current;
    if (!navigator.mediaDevices?.getUserMedia) return setState("failed");
    setState("asking");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      // The page may have been left while the permission prompt was open: release the camera at once.
      if (session.current !== mine) return stream.getTracks().forEach((t) => t.stop());
      streamRef.current = stream;
      setState("on");
      const read = await barcodeReader();
      const tick = async () => {
        if (session.current !== mine) return;
        const video = videoRef.current;
        if (video && video.srcObject !== stream) video.srcObject = stream;
        const code = video ? await read(video).catch(() => undefined) : undefined;
        if (session.current !== mine) return;
        if (code) {
          stop();
          onCode(code);
        } else setTimeout(tick, 200);
      };
      void tick();
    } catch {
      if (session.current === mine) {
        release();
        setState("failed");
      }
    }
  };

  return { state, videoRef, start, stop };
}
