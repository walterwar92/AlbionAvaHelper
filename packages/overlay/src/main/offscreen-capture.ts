import { desktopCapturer, nativeImage, screen } from 'electron';

interface ScanZone {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Captures screen regions using desktopCapturer.getSources() directly in the main
 * process. Returns NativeImage thumbnails at full resolution, then crops zones
 * for OCR or brightness analysis.
 */
export class OffscreenCapture {
  private scaleFactor = 1;
  private logicalWidth = 1920;
  private logicalHeight = 1080;
  private initialized = false;

  async initialize(): Promise<void> {
    const display = screen.getPrimaryDisplay();
    this.scaleFactor = display.scaleFactor;
    this.logicalWidth = display.size.width;
    this.logicalHeight = display.size.height;
    this.initialized = true;
    console.log(
      `[OffscreenCapture] Ready. Screen: ${this.logicalWidth}x${this.logicalHeight} @ ${this.scaleFactor}x`
    );
  }

  /**
   * Capture a scan zone and return it as a PNG Buffer (for OCR).
   * Pre-processes the image: converts to high-contrast grayscale to improve
   * digit recognition on dark game icons.
   */
  async captureZonePNG(zone: ScanZone): Promise<Buffer | null> {
    if (!this.initialized) return null;
    if (zone.width <= 0 || zone.height <= 0) return null;
    try {
      const physW = Math.round(this.logicalWidth * this.scaleFactor);
      const physH = Math.round(this.logicalHeight * this.scaleFactor);

      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: physW, height: physH },
      });
      if (!sources.length) return null;

      const thumb = sources[0].thumbnail;
      const thumbSize = thumb.getSize();

      const scaleX = thumbSize.width / this.logicalWidth;
      const scaleY = thumbSize.height / this.logicalHeight;
      const sx = Math.round(zone.x * scaleX);
      const sy = Math.round(zone.y * scaleY);
      const sw = Math.max(1, Math.round(zone.width * scaleX));
      const sh = Math.max(1, Math.round(zone.height * scaleY));

      if (sx < 0 || sy < 0 || sx + sw > thumbSize.width || sy + sh > thumbSize.height) {
        return null;
      }

      const cropped = thumb.crop({ x: sx, y: sy, width: sw, height: sh });

      // Step 1: Upscale 4x for better OCR (Tesseract needs at least ~30px char height)
      const SCALE = 4;
      const upW = sw * SCALE;
      const upH = sh * SCALE;
      const upscaled = cropped.resize({ width: upW, height: upH, quality: 'best' });

      // Step 2: Threshold + INVERT (Tesseract expects dark text on white background)
      // Albion cooldown digits are white/bright on dark overlay → invert to black on white
      const bitmap = upscaled.toBitmap(); // BGRA
      const threshold = 140;
      for (let i = 0; i < bitmap.length; i += 4) {
        const b = bitmap[i];
        const g = bitmap[i + 1];
        const r = bitmap[i + 2];
        const luma = 0.299 * r + 0.587 * g + 0.114 * b;
        // INVERTED: bright pixels → black (text), dark pixels → white (background)
        const val = luma > threshold ? 0 : 255;
        bitmap[i] = val;     // B
        bitmap[i + 1] = val; // G
        bitmap[i + 2] = val; // R
        // alpha stays 255
      }

      // Step 3: Add white padding (10px border) — Tesseract works better with margins
      const PAD = 10;
      const padW = upW + PAD * 2;
      const padH = upH + PAD * 2;
      const padded = Buffer.alloc(padW * padH * 4, 255); // all white (BGRA 255)
      // Copy processed bitmap into center of padded buffer
      for (let y = 0; y < upH; y++) {
        const srcOffset = y * upW * 4;
        const dstOffset = ((y + PAD) * padW + PAD) * 4;
        bitmap.copy(padded, dstOffset, srcOffset, srcOffset + upW * 4);
      }

      const processed = nativeImage.createFromBitmap(padded, {
        width: padW,
        height: padH,
      });

      return processed.toPNG();
    } catch (err: any) {
      console.error('[OffscreenCapture] captureZonePNG error:', err.message);
      return null;
    }
  }

  /** Capture a scan zone and return its average brightness (0–255). Returns -1 on error. */
  async captureZone(zone: ScanZone): Promise<number> {
    if (!this.initialized) return -1;
    if (zone.width <= 0 || zone.height <= 0) return -1;
    try {
      const physW = Math.round(this.logicalWidth * this.scaleFactor);
      const physH = Math.round(this.logicalHeight * this.scaleFactor);

      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: physW, height: physH },
      });
      if (!sources.length) return -1;

      const thumb = sources[0].thumbnail;
      const thumbSize = thumb.getSize();

      const scaleX = thumbSize.width / this.logicalWidth;
      const scaleY = thumbSize.height / this.logicalHeight;
      const sx = Math.round(zone.x * scaleX);
      const sy = Math.round(zone.y * scaleY);
      const sw = Math.max(1, Math.round(zone.width * scaleX));
      const sh = Math.max(1, Math.round(zone.height * scaleY));

      if (sx < 0 || sy < 0 || sx + sw > thumbSize.width || sy + sh > thumbSize.height) return -1;

      const cropped = thumb.crop({ x: sx, y: sy, width: sw, height: sh });
      const buffer = cropped.toBitmap();

      let total = 0;
      const pixelCount = sw * sh;
      for (let i = 0; i < buffer.length; i += 4) {
        const b = buffer[i];
        const g = buffer[i + 1];
        const r = buffer[i + 2];
        total += 0.299 * r + 0.587 * g + 0.114 * b;
      }
      return pixelCount > 0 ? total / pixelCount : -1;
    } catch (err: any) {
      return -1;
    }
  }

  /** Capture a full-screen screenshot as base64 JPEG data URL (for zone setup UI). */
  async captureFullScreen(): Promise<string> {
    if (!this.initialized) return '';
    try {
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: this.logicalWidth, height: this.logicalHeight },
      });
      if (!sources.length) return '';
      const jpeg = sources[0].thumbnail.toJPEG(70);
      return `data:image/jpeg;base64,${jpeg.toString('base64')}`;
    } catch (err: any) {
      console.error('[OffscreenCapture] captureFullScreen error:', err.message);
      return '';
    }
  }

  destroy(): void {
    this.initialized = false;
  }
}
