"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import * as THREE from "three";
import { ModelCanvas } from "./ModelCanvas";
import { ArchitecturalHotspots } from "./ArchitecturalHotspots";
import { ModelLoadingState } from "./ModelLoadingState";
import { loadGLTFModel, disposeHierarchy } from "@/lib/3d/modelLoader";
import { projectWorldToScreen, SmoothCameraController } from "@/lib/3d/cameraController";
import { Monument3DManifestEntry, ArchitecturalHotspot3D, LightingPreset } from "@/lib/3d/types";

interface MonumentModelViewerProps {
  entry: Monument3DManifestEntry;
  modelUrl: string;
  lightingPreset?: LightingPreset;
  isWireframe?: boolean;
  showHotspots?: boolean;
  cameraPresetTarget?: "front" | "top" | "fountain" | null;
  onSelectHotspot?: (hotspot: ArchitecturalHotspot3D) => void;
}

export function MonumentModelViewer({
  entry,
  modelUrl,
  lightingPreset = "studio",
  isWireframe = false,
  showHotspots = true,
  cameraPresetTarget,
  onSelectHotspot,
}: MonumentModelViewerProps) {
  const [isLoading, setIsLoading] = useState(true);
  const [loadProgress, setLoadProgress] = useState(0);
  const [activeHotspot, setActiveHotspot] = useState<ArchitecturalHotspot3D | null>(null);
  const [projectedPositions, setProjectedPositions] = useState<
    Record<string, { x: number; y: number; visible: boolean }>
  >({});

  const raycasterRef = useRef(new THREE.Raycaster());
  const hotspotVecRef = useRef(new THREE.Vector3());
  const camDirRef = useRef(new THREE.Vector3());

  const threeRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    modelGroup: THREE.Group;
    cameraController: SmoothCameraController;
    isOrbiting: boolean;
    orbitStart: { x: number; y: number; theta: number; phi: number };
    theta: number; // azimuth
    phi: number; // elevation
    radius: number;
    target: THREE.Vector3;
  } | null>(null);

  const loadedUrlRef = useRef<string | null>(null);

  // Apply wireframe to all child meshes
  function applyWireframe(group: THREE.Group, wireframe: boolean) {
    group.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        if (mesh.material) {
          const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          materials.forEach((m) => {
            if ("wireframe" in m) {
              (m as THREE.MeshStandardMaterial).wireframe = wireframe;
              m.needsUpdate = true;
            }
          });
        }
      }
    });
  }

  // Load or Swap 3D Model into the existing Three.js Scene
  const loadModel = useCallback(
    async (url: string) => {
      if (!threeRef.current) return;
      const { modelGroup } = threeRef.current;

      try {
        setIsLoading(true);
        setLoadProgress(0);

        // Safely dispose old model hierarchy and clear children
        disposeHierarchy(modelGroup);
        while (modelGroup.children.length > 0) {
          modelGroup.remove(modelGroup.children[0]);
        }

        const gltfScene = await loadGLTFModel(url, (pct) => setLoadProgress(pct));
        if (threeRef.current) {
          modelGroup.add(gltfScene);
          applyWireframe(modelGroup, isWireframe);
          loadedUrlRef.current = url;

          // Automatically frame the monument based on its measured 3D bounding geometry
          const box = new THREE.Box3().setFromObject(gltfScene);
          const center = new THREE.Vector3();
          const size = new THREE.Vector3();
          box.getCenter(center);
          box.getSize(size);

          if (entry.monumentSlug === "taj-mahal") {
            // Frame directly on the main marble mausoleum across the reflecting pool
            const initialTarget = new THREE.Vector3(0, 32, 0);
            const initialRadius = 150;
            threeRef.current.target.copy(initialTarget);
            threeRef.current.radius = initialRadius;
            threeRef.current.theta = 0;
            threeRef.current.phi = 0.14;

            const { camera } = threeRef.current;
            camera.position.x = initialTarget.x + initialRadius * Math.sin(0) * Math.cos(0.14);
            camera.position.y = initialTarget.y + initialRadius * Math.sin(0.14);
            camera.position.z = initialTarget.z + initialRadius * Math.cos(0) * Math.cos(0.14);
            camera.lookAt(initialTarget);
          } else if (entry.monumentSlug === "konark-sun-temple") {
            // Frame on the Jagamohana, South Chariot Wheels & Eastern Stairway inside the 520m coastal terrain
            const initialTarget = new THREE.Vector3(8, 12, 0);
            const initialRadius = 115;
            const initialTheta = 0.68;
            const initialPhi = 0.24;
            threeRef.current.target.copy(initialTarget);
            threeRef.current.radius = initialRadius;
            threeRef.current.theta = initialTheta;
            threeRef.current.phi = initialPhi;

            const { camera } = threeRef.current;
            camera.position.x = initialTarget.x + initialRadius * Math.sin(initialTheta) * Math.cos(initialPhi);
            camera.position.y = initialTarget.y + initialRadius * Math.sin(initialPhi);
            camera.position.z = initialTarget.z + initialRadius * Math.cos(initialTheta) * Math.cos(initialPhi);
            camera.lookAt(initialTarget);
          } else {
            const maxDim = Math.max(size.x, size.y, size.z);
            const initialRadius = Math.max(30, maxDim * 1.15);
            const initialTarget = new THREE.Vector3(
              center.x,
              Math.max(3, size.y > size.x ? center.y * 0.9 : center.y),
              center.z
            );

            threeRef.current.target.copy(initialTarget);
            threeRef.current.radius = initialRadius;
            threeRef.current.theta = 0;
            threeRef.current.phi = size.y > size.x ? 0.16 : 0.26;

            const { camera, theta, phi } = threeRef.current;
            camera.position.x = initialTarget.x + initialRadius * Math.sin(theta) * Math.cos(phi);
            camera.position.y = initialTarget.y + initialRadius * Math.sin(phi);
            camera.position.z = initialTarget.z + initialRadius * Math.cos(theta) * Math.cos(phi);
            camera.lookAt(initialTarget);
          }
        }
      } catch (err) {
        console.error("Failed to load model:", err);
      } finally {
        setIsLoading(false);
      }
    },
    [isWireframe, entry.monumentSlug]
  );

  // Initialize Three.js Scene once WebGL Canvas is ready
  const handleSceneReady = useCallback(
    (scene: THREE.Scene, camera: THREE.PerspectiveCamera, renderer: THREE.WebGLRenderer) => {
      const cameraController = new SmoothCameraController(camera);
      const modelGroup = new THREE.Group();
      scene.add(modelGroup);

      threeRef.current = {
        scene,
        camera,
        renderer,
        modelGroup,
        cameraController,
        isOrbiting: false,
        orbitStart: { x: 0, y: 0, theta: 0, phi: 0 },
        theta: 0,
        phi: 0.26,
        radius: 52,
        target: new THREE.Vector3(0, 4.5, 12),
      };

      loadModel(modelUrl);
    },
    [modelUrl, loadModel]
  );

  // When modelUrl changes after initial load, swap model seamlessly without recreating the canvas
  useEffect(() => {
    if (threeRef.current && loadedUrlRef.current !== modelUrl) {
      loadModel(modelUrl);
    }
  }, [modelUrl, loadModel]);

  useEffect(() => {
    if (threeRef.current?.modelGroup) {
      applyWireframe(threeRef.current.modelGroup, isWireframe);
    }
  }, [isWireframe]);

  const containerRef = useRef<HTMLDivElement>(null);

  // Native non-passive wheel event listener to avoid Chrome passive listener errors
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const onWheelNative = (e: WheelEvent) => {
      e.preventDefault();
      if (!threeRef.current) return;
      const zoomSpeed = 0.035;
      const maxZoom =
        entry.monumentSlug === "taj-mahal"
          ? 480
          : entry.monumentSlug === "konark-sun-temple"
          ? 360
          : 180;
      const minZoom =
        entry.monumentSlug === "qutub-minar" || entry.monumentSlug === "konark-sun-temple"
          ? 6
          : 12;
      threeRef.current.radius = Math.max(
        minZoom,
        Math.min(maxZoom, threeRef.current.radius + e.deltaY * zoomSpeed)
      );

      const { camera, theta, phi, radius, target } = threeRef.current;
      camera.position.x = target.x + radius * Math.sin(theta) * Math.cos(phi);
      camera.position.y = target.y + radius * Math.sin(phi);
      camera.position.z = target.z + radius * Math.cos(theta) * Math.cos(phi);
      camera.lookAt(target);
    };

    el.addEventListener("wheel", onWheelNative, { passive: false });
    return () => el.removeEventListener("wheel", onWheelNative);
  }, [entry.monumentSlug]);

  // Fly smoothly to a camera pose while keeping orbit spherical coordinates in sync
  const flyToPose = useCallback(
    (camPos: [number, number, number], lookAt: [number, number, number]) => {
      if (!threeRef.current) return;
      const dx = camPos[0] - lookAt[0];
      const dy = camPos[1] - lookAt[1];
      const dz = camPos[2] - lookAt[2];
      const r = Math.max(1, Math.hypot(dx, dy, dz));
      threeRef.current.target.set(lookAt[0], lookAt[1], lookAt[2]);
      threeRef.current.radius = r;
      threeRef.current.theta = Math.atan2(dx, dz);
      threeRef.current.phi = Math.max(0.05, Math.min(Math.PI / 2 - 0.05, Math.asin(Math.max(-1, Math.min(1, dy / r)))));
      threeRef.current.cameraController.flyTo(camPos, lookAt, 0.08);
    },
    []
  );

  // Camera Presets
  useEffect(() => {
    if (!threeRef.current || !cameraPresetTarget) return;

    if (entry.monumentSlug === "qutub-minar") {
      switch (cameraPresetTarget) {
        case "front":
          flyToPose([0, 10, 32], [0, 6.0, 4]);
          break;
        case "top":
          flyToPose([25, 42, 45], [0, 36, 0]);
          break;
        case "fountain":
          flyToPose([0, 66, 26], [0, 62, 0]);
          break;
      }
    } else if (entry.monumentSlug === "taj-mahal") {
      switch (cameraPresetTarget) {
        case "front":
          flyToPose([0, 22, 140], [0, 32, 0]);
          break;
        case "top":
          flyToPose([0, 260, 320], [0, 15, 60]);
          break;
        case "fountain":
          flyToPose([0, 68, 55], [0, 58, 0]);
          break;
      }
    } else if (entry.monumentSlug === "konark-sun-temple") {
      switch (cameraPresetTarget) {
        case "front":
          flyToPose([78, 38, 86], [8, 12, 0]);
          break;
        case "top":
          flyToPose([120, 145, 135], [6, 6, 0]);
          break;
        case "fountain":
          flyToPose([4, 4.5, 29], [4, 2.2, 14.5]);
          break;
      }
    } else {
      switch (cameraPresetTarget) {
        case "front":
          flyToPose([0, 8.5, 36], [0, 5.0, 14]);
          break;
        case "top":
          flyToPose([0, 55, 30], [0, 2, -10]);
          break;
        case "fountain":
          flyToPose([0, 7, 7], [0, 1.2, -5]);
          break;
      }
    }
  }, [cameraPresetTarget, entry.monumentSlug, flyToPose]);

  // Per-Frame Render Tick: Updates camera transitions & projects 3D hotspot coordinates
  // Incorporates Raycast Depth Occlusion Culling and Screen-Space Proximity De-duplication
  const handleRenderTick = useCallback(() => {
    if (!threeRef.current) return;
    const { camera, cameraController, modelGroup } = threeRef.current;

    // Smooth camera interpolation
    cameraController.update();

    // Hotspot screen projection with Depth Occlusion Culling & De-duplication
    if (showHotspots && entry.exteriorHotspots && entry.exteriorHotspots.length > 0) {
      const newPositions: Record<string, { x: number; y: number; visible: boolean }> = {};
      const raycaster = raycasterRef.current;
      const camPos = camera.position;

      // 1. Project to screen and test line-of-sight occlusion
      entry.exteriorHotspots.forEach((hotspot) => {
        const screen = projectWorldToScreen(hotspot.position, camera);
        if (!screen.visible) {
          newPositions[hotspot.id] = { ...screen, visible: false };
          return;
        }

        // Raycast from camera to hotspot world position
        hotspotVecRef.current.set(hotspot.position[0], hotspot.position[1], hotspot.position[2]);
        camDirRef.current.subVectors(hotspotVecRef.current, camPos);
        const dist = camDirRef.current.length();
        camDirRef.current.normalize();

        raycaster.set(camPos, camDirRef.current);
        raycaster.far = dist;

        // Check if blocked by any opaque mesh in the monument (walls, gates, bastions)
        const intersects = raycaster.intersectObjects(modelGroup.children, true);
        let isOccluded = false;
        for (let i = 0; i < intersects.length; i++) {
          const hit = intersects[i];
          if (hit.distance < dist - 0.65) {
            isOccluded = true;
            break;
          }
        }

        newPositions[hotspot.id] = {
          x: screen.x,
          y: screen.y,
          visible: !isOccluded,
        };
      });

      // 2. Screen-Space De-duplication: Prevent any 2 visible pins from overlapping (< 4.5% screen distance)
      const visibleIds = Object.keys(newPositions).filter((id) => newPositions[id].visible);
      for (let i = 0; i < visibleIds.length; i++) {
        const idA = visibleIds[i];
        const pA = newPositions[idA];
        if (!pA.visible) continue;

        for (let j = i + 1; j < visibleIds.length; j++) {
          const idB = visibleIds[j];
          const pB = newPositions[idB];
          if (!pB.visible) continue;

          const dx = pA.x - pB.x;
          const dy = pA.y - pB.y;
          const distSq = dx * dx + dy * dy;

          if (distSq < 20.25) { // 4.5% screen distance threshold
            if (activeHotspot?.id === idB) {
              pA.visible = false;
            } else {
              pB.visible = false;
            }
          }
        }
      }

      setProjectedPositions(newPositions);
    } else if (!showHotspots) {
      setProjectedPositions({});
    }
  }, [entry.exteriorHotspots, showHotspots, activeHotspot]);

  // Orbit Drag Controls via Mouse / Touch
  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!threeRef.current || activeHotspot) return;
    threeRef.current.isOrbiting = true;
    threeRef.current.orbitStart = {
      x: e.clientX,
      y: e.clientY,
      theta: threeRef.current.theta,
      phi: threeRef.current.phi,
    };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!threeRef.current || !threeRef.current.isOrbiting) return;
    const dx = e.clientX - threeRef.current.orbitStart.x;
    const dy = e.clientY - threeRef.current.orbitStart.y;

    const sensitivity = 0.007;
    threeRef.current.theta = threeRef.current.orbitStart.theta - dx * sensitivity;
    threeRef.current.phi = Math.max(
      0.05,
      Math.min(Math.PI / 2 - 0.05, threeRef.current.orbitStart.phi + dy * sensitivity)
    );

    const { camera, theta, phi, radius, target } = threeRef.current;
    camera.position.x = target.x + radius * Math.sin(theta) * Math.cos(phi);
    camera.position.y = target.y + radius * Math.sin(phi);
    camera.position.z = target.z + radius * Math.cos(theta) * Math.cos(phi);
    camera.lookAt(target);
  };

  const handleMouseUp = () => {
    if (threeRef.current) threeRef.current.isOrbiting = false;
  };

  const handleHotspotClick = (hotspot: ArchitecturalHotspot3D) => {
    setActiveHotspot(hotspot);
    if (onSelectHotspot) onSelectHotspot(hotspot);

    const targetPos: [number, number, number] = hotspot.cameraPosition || [
      hotspot.position[0],
      hotspot.position[1] + 2,
      hotspot.position[2] + 8,
    ];
    const targetLookAt = hotspot.cameraTarget || hotspot.position;
    flyToPose(targetPos, targetLookAt);
  };

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (threeRef.current?.modelGroup) {
        disposeHierarchy(threeRef.current.modelGroup);
      }
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className="relative w-full h-full select-none"
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      style={{ cursor: isLoading ? "wait" : "grab" }}
    >
      <ModelCanvas
        onSceneReady={handleSceneReady}
        onRenderTick={handleRenderTick}
        lightingPreset={lightingPreset}
      />

      {isLoading && (
        <ModelLoadingState progress={loadProgress} monumentName={entry.name} />
      )}

      {!isLoading && showHotspots && entry.exteriorHotspots && (
        <ArchitecturalHotspots
          hotspots={entry.exteriorHotspots}
          projectedPositions={projectedPositions}
          activeHotspot={activeHotspot}
          onSelectHotspot={handleHotspotClick}
          onCloseHotspot={() => setActiveHotspot(null)}
        />
      )}

      {/* Subtle Hint HUD */}
      {!isLoading && (
        <div className="absolute bottom-6 right-6 hidden sm:flex items-center gap-2 bg-[#181615]/80 backdrop-blur-md border border-[#3D3835] px-3.5 py-1.5 rounded-xl text-[11px] text-[#A69E96] shadow-xl pointer-events-none z-30">
          <span>Drag to orbit • Scroll to zoom • Click pins for architectural analysis</span>
        </div>
      )}
    </div>
  );
}
