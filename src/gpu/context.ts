/** WebGPU device, adapter, and canvas context management. */

export interface GpuContext {
  readonly adapter: GPUAdapter;
  readonly device: GPUDevice;
  readonly canvas: HTMLCanvasElement;
  readonly context: GPUCanvasContext;
  readonly format: GPUTextureFormat;
  readonly adapterInfo: string;
}

export async function initWebGpu(
  canvas: HTMLCanvasElement,
  onError?: (msg: string) => void,
): Promise<GpuContext | null> {
  if (!("gpu" in navigator) || !navigator.gpu) {
    return null;
  }
  const adapter = await navigator.gpu.requestAdapter({
    powerPreference: "high-performance",
  });
  if (!adapter) return null;

  const device = await adapter.requestDevice({
    requiredLimits: {
      maxStorageBufferBindingSize: Math.min(
        adapter.limits.maxStorageBufferBindingSize,
        256 * 1024 * 1024,
      ),
      maxBufferSize: Math.min(adapter.limits.maxBufferSize, 256 * 1024 * 1024),
      maxStorageBuffersPerShaderStage: Math.min(
        adapter.limits.maxStorageBuffersPerShaderStage,
        8,
      ),
    },
  });

  device.addEventListener("uncapturederror", (ev) => {
    const msg = ev.error?.message ?? String(ev.error);
    console.error("[WebGPU uncapturederror]", msg);
    onError?.(msg);
  });

  const context = canvas.getContext("webgpu");
  if (!context) return null;

  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({
    device,
    format,
    alphaMode: "opaque",
  });

  const info = adapter.info;
  const adapterInfo =
    [info?.vendor, info?.architecture, info?.description]
      .filter(Boolean)
      .join(" / ") || "WebGPU";

  return { adapter, device, canvas, context, format, adapterInfo };
}
