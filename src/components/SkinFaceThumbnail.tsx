import { useEffect, useRef } from "react";

type Props = { skinUrl: string; size?: number };

/**
 * Crops just the head/face region out of a skin texture sheet and draws it
 * scaled up, pixelated -- the little square portraits in the "Бібліотека"
 * grid (screenshot reference: official launcher's skins screen). Works
 * off the *front* face layer at (8,8)-(16,16) in the standard 64-wide skin
 * layout, scaled for whatever the actual image's pixel size turns out to
 * be (some skins are exported at 128/256 wide).
 */
export default function SkinFaceThumbnail({ skinUrl, size = 64 }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const scale = img.naturalWidth / 64;
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, size, size);
      ctx.drawImage(img, 8 * scale, 8 * scale, 8 * scale, 8 * scale, 0, 0, size, size);
    };
    img.src = skinUrl;
  }, [skinUrl, size]);

  return <canvas ref={canvasRef} width={size} height={size} className="skin-face-thumb" />;
}
