import { useEffect, useRef } from "react";
import { SkinViewer, WalkingAnimation } from "skinview3d";

type Props = { skinUrl: string | null; variant?: "classic" | "slim"; width?: number; height?: number };

/**
 * Renders a rotating, walking 3D preview of a skin, like the "Поточний"
 * panel in the official launcher's Skins screen. `skinUrl` must already be
 * a URL the webview can actually fetch (convertFileSrc()'d if it's a local
 * path) -- this component doesn't know or care whether it's local or
 * remote (Mojang CDN).
 */
export default function SkinViewer3D({ skinUrl, variant, width = 260, height = 340 }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewerRef = useRef<SkinViewer | null>(null);

  useEffect(() => {
    if (!canvasRef.current) return;
    const viewer = new SkinViewer({ canvas: canvasRef.current, width, height });
    viewer.animation = new WalkingAnimation();
    viewer.animation.speed = 0.6;
    viewer.autoRotate = true;
    viewer.autoRotateSpeed = 0.8;
    viewer.controls.enableZoom = false;
    viewerRef.current = viewer;
    return () => { viewer.dispose(); viewerRef.current = null; };
    // Only the canvas size is a real dependency here -- skin/variant are
    // applied via loadSkin in the effect below so switching skins doesn't
    // tear down and recreate the whole WebGL context every time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width, height]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !skinUrl) return;
    viewer.loadSkin(skinUrl, { model: variant === "slim" ? "slim" : "default" }).catch(() => {});
  }, [skinUrl, variant]);

  return <canvas ref={canvasRef} width={width} height={height} style={{ display: "block" }} />;
}
